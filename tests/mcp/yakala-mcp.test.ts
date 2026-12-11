/**
 * The MCP bridge (mcp/yakala-mcp.mjs) that lets AI apps use Yakala.
 *  - in process: the bridge against the real API server with a scripted download manager;
 *  - as a program: the same script over stdio, run by Node and by Electron-as-Node (which is how the
 *    installed Yakala.exe runs it).
 * Nothing here starts or talks to an installed Yakala: every test uses its own port.
 */
import { afterEach, describe, expect, test } from 'vitest'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { getEventListeners } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders } from 'node:http'
import { createServer as createNetServer, type AddressInfo, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { API_PORT_DEFAULT, API_PORT_RANGE, EXTENSION_ORIGINS } from '../../src/shared/constants'
import type { DownloadItem, DownloadRequest, MediaInfo, ProbeResult, Settings } from '../../src/shared/types'
import type { ApiServer } from '../../src/main/contracts'
import { keyProof, startApiServer } from '../../src/main/core/api-server'
import { createUpdateStore } from '../../src/main/update/state'
import { fakeManager, fakeSettings, freePortWindow, recordingLogger, type FakeManager, type Recorder, type RecordingLogger } from '../api/helpers'
// Plain JavaScript on purpose (it ships as it is and runs without a build step).
// @ts-expect-error no type declarations
import { API_PORTS, BRIDGE_VERSION, CALL_MS, choose, createBridge, dataDirs, HOME_URL, LATE_MS, localKeys, proofOf, qualityIdOf, refusalOf, seenAfter, startYakala, ToolError, uiWords, yakalaExe } from '../../mcp/yakala-mcp.mjs'

const ROOT = resolve(__dirname, '..', '..')
const SCRIPT = join(ROOT, 'mcp', 'yakala-mcp.mjs')
const URL_1 = 'https://www.youtube.com/watch?v=jNQXAC9IVRw'
/** The local key of the app under test; the bridge is handed it instead of reading anyone's files. */
const KEY = 'c0ffee11'.repeat(8)
const OTHER_KEY = 'deadbeef'.repeat(8)

interface Rpc {
  jsonrpc: '2.0'
  id?: number | string | null
  method?: string
  params?: Record<string, unknown>
  result?: Record<string, unknown>
  error?: { code: number; message: string }
}
interface ToolAnswer {
  isError: boolean
  text: string
  /** The JSON the tool returned (undefined for an error message). */
  data?: Record<string, unknown> & { downloads?: Array<Record<string, unknown>> }
}

let server: ApiServer | undefined
let manager: FakeManager
let rec: Recorder
/** What the app under test logged (it logs every refused key). */
let logged: RecordingLogger
const cleanups: Array<() => void | Promise<void>> = []

afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c()
  await server?.close()
  server = undefined
})

async function bootApp(port?: number, settings: Partial<Settings> = {}): Promise<ApiServer> {
  manager = fakeManager()
  rec = { intents: [], seen: [] }
  logged = recordingLogger()
  server = await startApiServer({
    manager,
    settings: fakeSettings({ apiPort: port ?? (await freePortWindow()), ...settings }),
    log: logged,
    appVersion: '1.0.4',
    allowedOrigins: [...EXTENSION_ORIGINS],
    localToken: KEY,
    emitIntent: (i) => rec.intents.push(i),
    onExtensionSeen: (s) => rec.seen.push(s)
  })
  return server
}

interface BridgeOptions {
  start?: () => boolean | 'not-installed' | 'updating'
  startTimeoutMs?: number
  keys?: () => string[]
  pollMs?: number
  /** The time one tool call may take (the bridge's default is 55 s). */
  callMs?: number
  /** How long a ping may take before the port is asked again, more patiently (default 1 s). */
  pingMs?: number
}

/** The bridge in process, wired to `ports`; answers are matched to requests by id. */
function bridgeOn(ports: number[], opts: BridgeOptions = {}) {
  const sent: Rpc[] = []
  const waiting = new Map<number, (m: Rpc) => void>()
  let nextId = 0
  const bridge = createBridge({
    send: (m: Rpc) => {
      sent.push(m)
      if (typeof m.id === 'number') waiting.get(m.id)?.(m)
    },
    ports,
    start: opts.start ?? (() => false),
    startTimeoutMs: opts.startTimeoutMs ?? 1_500,
    keys: opts.keys ?? (() => [KEY]),
    ...(opts.pollMs === undefined ? {} : { pollMs: opts.pollMs }),
    ...(opts.callMs === undefined ? {} : { callMs: opts.callMs }),
    ...(opts.pingMs === undefined ? {} : { pingMs: opts.pingMs })
  })
  const request = (method: string, params?: Record<string, unknown>): { id: number; reply: Promise<Rpc> } => {
    const id = ++nextId
    const reply = new Promise<Rpc>((done) => waiting.set(id, done))
    bridge.handle({ jsonrpc: '2.0', id, method, params })
    return { id, reply }
  }
  const call = async (name: string, args: Record<string, unknown> = {}, meta?: Record<string, unknown>): Promise<ToolAnswer> => {
    const m = await request('tools/call', { name, arguments: args, ...(meta ? { _meta: meta } : {}) }).reply
    const result = m.result as { isError: boolean; content: Array<{ type: string; text: string }> }
    expect(result.content).toHaveLength(1)
    expect(result.content[0].type).toBe('text')
    const text = result.content[0].text
    return { isError: result.isError, text, data: result.isError ? undefined : JSON.parse(text) }
  }
  return { bridge, sent, request, call }
}

/** Moves a download of the scripted manager on, like the real one would. */
function advance(id: string, patch: Partial<DownloadItem>): void {
  const item = manager.items.find((i) => i.id === id)
  if (!item) throw new Error(`no item ${id}`)
  Object.assign(item, patch, { updatedAt: Date.now() })
}

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))

/**
 * Changes a download `ms` after it is in the list. A fixed time from the start of a call is not
 * enough: the bridge first asks whether the video is downloaded already, reads the page and queues
 * it, which on a busy machine (the whole suite at once) can take longer. Kept to the manager of the
 * test that asked, should that test end first.
 */
function later(find: string | ((i: DownloadItem) => boolean), patch: Partial<DownloadItem>, ms: number): void {
  const m = manager
  const match = typeof find === 'string' ? (i: DownloadItem): boolean => i.id === find : find
  void (async () => {
    const t0 = Date.now()
    let item: DownloadItem | undefined
    while (!(item = m.items.find(match))) {
      if (Date.now() - t0 > 30_000) return
      await sleep(10)
    }
    await sleep(ms)
    Object.assign(item, patch, { updatedAt: Date.now() })
  })()
}

/** What the scripted manager's probe answers for an ordinary video page. */
const videoInfo = (url: string): MediaInfo => ({
  url,
  id: 'x',
  title: 'Video',
  extractor: 'Youtube',
  site: 'YouTube',
  qualities: [{ id: 'compat-best', kind: 'video', label: '1080p', ext: 'mp4', lossless: true, compatible: true, recommended: true }],
  formats: [],
  subtitles: []
})

describe('protocol', () => {
  test('initialize: answers with the client’s protocol version when it knows it, else with the newest one it speaks', async () => {
    const { request } = bridgeOn([1])
    for (const [asked, expected] of [
      ['2025-11-25', '2025-11-25'],
      ['2025-06-18', '2025-06-18'],
      ['2024-11-05', '2024-11-05'],
      ['2025-03-26', '2025-03-26'],
      // A newer client (some AI apps first try 2026-07-28) is answered as MCP says: with the newest version known here.
      ['2026-07-28', '2025-11-25'],
      ['2099-01-01', '2025-11-25'],
      [undefined, '2025-11-25']
    ] as const) {
      const m = await request('initialize', { protocolVersion: asked, capabilities: {}, clientInfo: { name: 't', version: '1' } }).reply
      expect(m.result, String(asked)).toMatchObject({
        protocolVersion: expected,
        capabilities: { tools: {} },
        serverInfo: { name: 'yakala', version: BRIDGE_VERSION }
      })
      expect(typeof m.result?.instructions).toBe('string')
    }
  })

  test('tools/list: download, status and info, each with an object schema', async () => {
    const { request } = bridgeOn([1])
    const tools = (await request('tools/list').reply).result?.tools as Array<{ name: string; description: string; inputSchema: { type: string; properties: object; required?: string[] } }>
    expect(tools.map((t) => t.name)).toEqual(['download', 'status', 'info'])
    for (const t of tools) {
      expect(t.inputSchema.type).toBe('object')
      expect(t.description.length).toBeGreaterThan(40)
    }
    expect(tools[0].inputSchema.required).toEqual(['url'])
    expect(Object.keys(tools[0].inputSchema.properties)).toEqual(['url', 'quality', 'folder', 'start', 'end', 'wait_seconds'])
    expect(tools[2].inputSchema.required).toEqual(['url'])
  })

  test('the tool descriptions say what the tools really do', async () => {
    const { request } = bridgeOn([1])
    type Tool = { description: string; inputSchema: { properties: Record<string, { description: string }> } }
    const [download, status, info] = (await request('tools/list').reply).result?.tools as Tool[]
    // One video per call: a playlist or channel is refused, and `info` lists its videos.
    expect(download.description).not.toMatch(/queues every video/)
    expect(download.description).toMatch(/playlist or channel link is refused; list its videos with `info`/)
    // A call may first start Yakala, and answers within the time a client gives it.
    expect(download.description).toMatch(/not running it is started first/)
    expect(download.description).toMatch(/answers within about a minute/)
    // What "already downloaded" covers: a finished download whose file is unchanged, handed over before the page is read
    // (see 'a video downloaded before …'), and a download still in Yakala.
    expect(download.description).toMatch(
      /What was downloaded through this connection is not downloaded again to the same folder in the same quality \(another part of it is\): a finished download asked for through this connection before, of the same link, whose file is still there, unchanged, is returned at once, also when the page cannot be read any more; one that is still in progress or paused in Yakala is returned once Yakala has read the page/
    )
    expect(download.description).not.toMatch(/As long as Yakala can still read the page/)
    // What the app saves for a program (docs §7): media files only, every other kind is refused.
    expect(download.description).toMatch(
      /Only video, audio, image and subtitle files are saved: a link that is such a file itself is saved as it is, any other kind of file \(programs, documents, archives …\) is refused/
    )
    expect(download.inputSchema.properties.quality.description).toMatch(/"m4a".*"4k".*Other words are refused/)
    expect(download.inputSchema.properties.folder.description).toMatch(
      /drive letter.*Network paths \(\\\\server\\share\) are refused, a mapped network drive letter works; folders that Windows starts programs from \(Startup\) are refused too/
    )
    expect(download.inputSchema.properties.wait_seconds.description).toMatch(/counted from the start of the call: starting Yakala and reading the page are part of it/)
    // Without ids, status lists the app's recent list of this connection's downloads: at most 5, finished ones of the last 30 minutes.
    expect(status.description).toMatch(/the recent downloads asked for through this connection: at most 5, running, waiting and paused ones first, finished ones only from the last 30 minutes/)
    expect(status.description).toMatch(/up to 500/)
    expect(status.description).toMatch(/never starts Yakala/)
    expect(info.description).toMatch(/first 30 videos of a playlist or channel/)
    expect(info.description).toMatch(/not running it is started first/)
  })

  test('written for any AI app: no app is named, the rights are in the download tool too, "compatible" is the main word', async () => {
    const { request } = bridgeOn([1])
    const init = (await request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } }).reply).result as { instructions: string }
    type Tool = { description: string; inputSchema: { properties: Record<string, { description: string }> } }
    const tools = (await request('tools/list').reply).result?.tools as Tool[]
    const texts = [init.instructions, ...tools.flatMap((t) => [t.description, ...Object.values(t.inputSchema.properties).map((p) => p.description)])]
    for (const text of texts) {
      expect(text).not.toMatch(/Claude|Cursor|ChatGPT|Copilot|Gemini/)
      // An example folder of no one in particular.
      expect(text).not.toMatch(/Kurgu/)
    }
    expect(init.instructions).toMatch(/Only download content the user has the right to use/)
    expect(init.instructions).toMatch(/quality "compatible"/)
    expect(init.instructions).not.toMatch(/video edit/)
    expect(tools[0].description).toMatch(/Only download content the user has the right to use/)
    expect(tools[0].inputSchema.properties.quality.description).toMatch(/^"compatible" \(default; "edit" means the same\): H\.264 \+ AAC in MP4, the version that plays everywhere: phones, TVs, messaging apps, players and editing programs/)
    expect(tools[0].inputSchema.properties.folder.description).toMatch(/\(D:\\Videolar\)/)
    expect(BRIDGE_VERSION).toBe('1.5.0')
  })

  test('ping, unknown methods, notifications and junk', async () => {
    const { bridge, sent, request } = bridgeOn([1])
    expect((await request('ping').reply).result).toEqual({})
    expect((await request('resources/list').reply).error).toMatchObject({ code: -32601 })
    expect((await request('tools/call', { name: 'format-disk', arguments: {} }).reply).error).toMatchObject({ code: -32602 })
    const before = sent.length
    bridge.handle({ jsonrpc: '2.0', method: 'notifications/initialized' })
    bridge.handle({ jsonrpc: '2.0', method: 'notifications/whatever', params: { x: 1 } })
    bridge.handle({ jsonrpc: '2.0', id: 99, result: {} }) // an answer to nothing
    expect(sent).toHaveLength(before)
    bridge.handle('hello')
    bridge.handle({ id: 5, method: 'ping' })
    expect(sent.slice(before)).toEqual([
      { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } },
      { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } }
    ])
  })

  test('a request id of 0 is a request, not a notification', async () => {
    const { bridge, sent } = bridgeOn([1])
    bridge.handle({ jsonrpc: '2.0', id: 0, method: 'ping' })
    expect(sent).toEqual([{ jsonrpc: '2.0', id: 0, result: {} }])
  })

  test('the port window is the app’s', () => {
    expect(API_PORTS).toEqual(Array.from({ length: API_PORT_RANGE }, (_, i) => API_PORT_DEFAULT + i))
  })
})

describe('qualities', () => {
  test('friendly names map to the app’s ids; ids from `info` pass through', () => {
    const cases: Record<string, string> = {
      // The main word, its Turkish twin, and the older words AI apps and prompts already use.
      compatible: 'compat-best',
      ' Compatible ': 'compat-best',
      Uyumlu: 'compat-best',
      edit: 'compat-best',
      Kurgu: 'compat-best',
      best: 'best',
      ' BEST ': 'best',
      audio: 'audio',
      m4a: 'audio-m4a',
      mp3: 'audio-mp3',
      '4K': 'h2160',
      '1080p': 'h1080',
      '720': 'h720',
      '2160P': 'h2160',
      // The frame rate chooses nothing: the best streams up to that height.
      '1080p60': 'h1080',
      '720p30': 'h720',
      // The app's own ids, as it spells them.
      compat: 'compat-best',
      'compat-best': 'compat-best',
      'compat-h720': 'compat-h720',
      'COMPAT-H720': 'compat-h720',
      h1440: 'h1440',
      H1440: 'h1440',
      'audio-m4a': 'audio-m4a',
      'audio-mp3': 'audio-mp3',
      'fmt:137': 'fmt:137',
      'FMT:hls-1080p': 'fmt:hls-1080p',
      'fmt:dash-video=4000000': 'fmt:dash-video=4000000',
      // yt-dlp's format ids are case-sensitive: only the "fmt:" is the bridge's to spell.
      'fmt:HLS-Audio_EN': 'fmt:HLS-Audio_EN',
      'FMT:HLS-Audio_EN': 'fmt:HLS-Audio_EN'
    }
    for (const [given, id] of Object.entries(cases)) expect(qualityIdOf(given), given).toBe(id)
    expect(qualityIdOf(undefined)).toBe('compat-best')
    expect(qualityIdOf(null)).toBe('compat-best')
    expect(qualityIdOf(720)).toBe('h720')
  })

  test('anything else is refused with what is accepted, instead of quietly becoming "best" in Yakala', () => {
    const words: unknown[] = ['hd', 'high', '2k', '8k', 'mp4', 'low', 'worst', 'original', 'true', true, 'ultra hd', 'the best one']
    // Near misses of the app's grammar (src/main/engine/ytdlp/selectors.ts parseQualityId) are no ids either.
    const nearMisses: unknown[] = ['fmt:137+140', 'fmt:', 'h1', 'h12345', 'compat-', 'compat-h', 'audio-opus', '10800', '0720', '720i', '1080p6']
    const junk: unknown[] = ['', '   ', 'x'.repeat(201), 'kalite;rm', ['best'], { height: 720 }, 1.5]
    for (const bad of [...words, ...nearMisses, ...junk]) {
      expect(() => qualityIdOf(bad), JSON.stringify(bad)).toThrow(ToolError)
    }
    expect(() => qualityIdOf('hd')).toThrow(/Unknown quality "hd"\. Use "compatible" .*"edit" means the same.*"best", "audio", "m4a", "mp3", "4k", a height such as "720p".* id listed by `info`/)
  })

  test('a download in a quality the bridge does not know: nothing is asked of Yakala', async () => {
    const app = await bootApp()
    const { call } = bridgeOn([app.port])
    const res = await call('download', { url: URL_1, quality: 'hd' })
    expect(res).toMatchObject({ isError: true, text: expect.stringMatching(/^Unknown quality "hd"/) })
    expect(manager.addCalls).toHaveLength(0)
    expect(manager.probeCalls).toHaveLength(0)
  })
})

describe('download', () => {
  test('queues the most compatible version as a local program and returns the file once it is finished', async () => {
    const app = await bootApp()
    const { call } = bridgeOn([app.port])
    const folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'yakala-mcp-'))) // the app answers with the long name
    cleanups.push(() => rmSync(folder, { recursive: true, force: true }))
    // The manager finishes the download a moment after it was queued.
    const timer = setInterval(() => {
      const item = manager.items[0]
      if (!item) return
      if (item.status === 'queued') advance(item.id, { status: 'downloading', title: 'Me at the zoo', progress: { downloadedBytes: 100, totalBytes: 400, percent: 25, speed: 2_097_152, eta: 3 } })
      else if (item.status === 'downloading') {
        advance(item.id, { status: 'completed', filePath: join(folder, 'Me at the zoo.mp4'), qualityLabel: '240p', qualityDetail: 'H.264 · AAC', duration: 19, site: 'YouTube', progress: { downloadedBytes: 400, totalBytes: 791_000, percent: 100 } })
        clearInterval(timer)
      }
    }, 300)
    cleanups.push(() => clearInterval(timer))

    const res = await call('download', { url: URL_1, folder, wait_seconds: 20 })
    expect(res.isError).toBe(false)
    expect(res.data).toEqual({
      downloads: [
        { id: 'item-1', title: 'Me at the zoo', status: 'completed', file: join(folder, 'Me at the zoo.mp4'), size_mb: 0.8, quality: '240p · H.264 · AAC', duration_seconds: 19, site: 'YouTube' }
      ]
    })
    // What the app was asked: the most compatible version by default, one video, the folder, marked as a local program.
    expect(manager.addCalls).toEqual([[{ url: URL_1, qualityId: 'compat-best', noPlaylist: true, outputDir: folder, source: 'api' }]])
    // The bridge is not the browser extension: the setup guide must not say "Eklenti bağlandı".
    expect(rec.seen).toHaveLength(0)
    expect(rec.intents).toHaveLength(0)
  })

  test('still running when the wait is over: the answer says so, and `status` follows it to the end', async () => {
    const app = await bootApp()
    const { call } = bridgeOn([app.port])
    const first = await call('download', { url: URL_1, quality: 'best', wait_seconds: 0 })
    expect(first.data).toEqual({
      downloads: [{ id: 'item-1', title: 'Untitled', status: 'queued', folder: 'C:\\Users\\test\\Downloads\\Yakala' }],
      note: expect.stringMatching(/Still downloading/)
    })
    expect(manager.addCalls[0][0]).toMatchObject({ qualityId: 'best' })

    advance('item-1', { status: 'downloading', progress: { downloadedBytes: 1, percent: 41.6, speed: 5 * 1024 * 1024, eta: 12.4 } })
    expect((await call('status', { ids: ['item-1'] })).data?.downloads).toEqual([
      { id: 'item-1', title: 'Untitled', status: 'downloading', folder: 'C:\\Users\\test\\Downloads\\Yakala', percent: 42, speed_mb_per_second: 5, seconds_left: 12 }
    ])

    setTimeout(() => advance('item-1', { status: 'completed', filePath: 'D:\\Kurgu\\video.mkv', progress: { downloadedBytes: 5 * 1024 * 1024 } }), 700)
    const done = await call('status', { ids: ['item-1'], wait_seconds: 20 })
    expect(done.data).toEqual({ downloads: [{ id: 'item-1', title: 'Untitled', status: 'completed', file: 'D:\\Kurgu\\video.mkv', size_mb: 5 }] })
  })

  test('a download that is already in Yakala is reported as such', async () => {
    const app = await bootApp()
    const { call } = bridgeOn([app.port])
    await call('download', { url: URL_1, wait_seconds: 0 })
    const again = await call('download', { url: URL_1, wait_seconds: 0 })
    expect(again.data).toMatchObject({ downloads: [{ id: 'item-1' }], already_in_yakala: ['item-1'] })
    expect(manager.items).toHaveLength(1)
  })

  test('failed downloads explain themselves, with what to do next', async () => {
    const app = await bootApp()
    const { call } = bridgeOn([app.port])
    for (const [code, hint] of [
      ['drm', /DRM-protected content cannot be downloaded/],
      ['login-required', /Yakala extension/],
      // A link that turned out to be a program, document or archive: the user can still get it themselves.
      ['blocked-type', /never saved through this connection: the user can paste the link into Yakala's window/],
      ['network', /^network: /]
    ] as const) {
      const url = `${URL_1}&case=${code}`
      later((i) => i.request.url === url, { status: 'failed', error: { code, message: `the ${code} problem`, detail: 'stderr: C:\\secret\\path' } }, 200)
      const res = await call('download', { url, wait_seconds: 20 })
      expect(res.isError, code).toBe(false)
      const d = res.data?.downloads?.[0] as { status: string; error: string }
      expect(d.status).toBe('failed')
      expect(d.error).toMatch(new RegExp(`^${code}: the ${code} problem`))
      expect(d.error).toMatch(hint)
      expect(res.text).not.toContain('secret')
    }
  })

  test('a download removed in Yakala while it is followed: the id is named as not found, and the answer says where to look', async () => {
    const app = await bootApp()
    const { call } = bridgeOn([app.port])
    setTimeout(() => manager.items.splice(0, 1), 300) // the user removes it from the list
    const res = await call('download', { url: URL_1, wait_seconds: 20 })
    expect(res.data).toEqual({ downloads: [], not_found: ['item-1'], note: expect.stringMatching(/removed there\), or come from Yakala 1\.0\.3 or older, whose downloads this connection does not see\. Call `status` without ids/) })
  })

  test('bad arguments and what the app refuses come back as tool errors, and nothing is queued', async () => {
    const app = await bootApp()
    const { call } = bridgeOn([app.port])
    const cases: Array<[Record<string, unknown>, RegExp]> = [
      [{}, /"url" must be a non-empty string/],
      [{ url: 'ftp://example.com/a.mp4' }, /http or https/],
      [{ url: 'youtube.com/watch?v=1' }, /http or https/],
      [{ url: URL_1, quality: 'ultra hd' }, /Unknown quality/],
      [{ url: URL_1, wait_seconds: 'long' }, /"wait_seconds" must be a number/],
      [{ url: URL_1, folder: '' }, /"folder" must be a non-empty string/],
      [{ url: URL_1, folder: join(tmpdir(), 'yakala-mcp-no-such-folder') }, /Yakala refused the request: Invalid request\.outputDir: the folder does not exist/],
      [{ url: URL_1, folder: 'Videos' }, /expected an absolute folder path/]
    ]
    for (const [args, message] of cases) {
      const res = await call('download', args)
      expect(res.isError, JSON.stringify(args)).toBe(true)
      expect(res.text, JSON.stringify(args)).toMatch(message)
    }
    expect(manager.addCalls).toHaveLength(0)
  })

  test('wait_seconds is clamped: a huge value does not hold the call longer than the limit allows a finished download', async () => {
    const app = await bootApp()
    const { call } = bridgeOn([app.port])
    later('item-1', { status: 'canceled' }, 300)
    const t0 = Date.now()
    const res = await call('download', { url: URL_1, wait_seconds: 99_999 })
    expect(res.data?.downloads).toEqual([{ id: 'item-1', title: 'Untitled', status: 'canceled', folder: 'C:\\Users\\test\\Downloads\\Yakala' }])
    expect(Date.now() - t0).toBeLessThan(10_000)
  })

  test('the words of Yakala’s window it quotes are in Yakala’s language (the ping tells it)', async () => {
    expect(uiWords('en')).toEqual({ quit: 'Quit', download: 'Download', resume: 'Resume', engine: 'Settings › Engine' })
    expect(uiWords('tr')).toEqual({ quit: 'Çıkış', download: 'İndir', resume: 'Sürdür', engine: 'Ayarlar › Motor' })
    // Not known yet: the app's first language. One this bridge does not know (a newer Yakala's): English.
    expect(uiWords(undefined)).toEqual(uiWords('tr'))
    expect(uiWords('fr')).toEqual(uiWords('en'))
    expect(uiWords('constructor')).toEqual(uiWords('en'))
    // In every language of the app, the app's own words: the tray's Quit, the extension's Download, a row's Resume, Settings › Engine.
    const { strings } = await import('../../src/main/core/strings')
    const { dicts } = await import('../../src/renderer/src/i18n')
    const g = globalThis as unknown as { chrome?: unknown; YakalaI18n?: { STRINGS: Record<string, Record<string, string>> } }
    g.chrome ??= { i18n: { getUILanguage: () => 'en' } }
    await import('../../extension/lib/i18n.js' as string)
    for (const [lang, d] of Object.entries(dicts)) {
      const words = { quit: strings(lang as keyof typeof dicts).trayQuit, download: g.YakalaI18n!.STRINGS[lang].download, resume: d.row.resume, engine: `${d.settings.title} › ${d.settings.sections.engine}` }
      expect(uiWords(lang), lang).toEqual(words)
    }
    expect(refusalOf({ type: 'error', error: { code: 'engine-missing', message: 'no engine' } }, 'en')).toBe("engine-missing: no engine. Yakala’s engine is not ready: open Yakala, Settings › Engine.")
    expect(refusalOf({ type: 'error', error: { code: 'engine-missing', message: 'no engine' } })).toMatch(/Ayarlar › Motor\.$/)

    const app = await bootApp(undefined, { language: 'en' })
    const { call } = bridgeOn([app.port])
    manager.probeImpl = async () => ({ type: 'error', error: { code: 'login-required', message: 'Sign in to confirm your age' } })
    const refused = await call('download', { url: URL_1 })
    expect(refused.text).toMatch(/Yakala extension's Download button/)
    expect(refused.text).not.toMatch(/İndir/)
    manager.probeImpl = async (req) => ({ type: 'video', info: videoInfo(req.url) })
    later('item-1', { status: 'paused', progress: { downloadedBytes: 10, percent: 40 } }, 300)
    const paused = await call('download', { url: URL_1, wait_seconds: 20 })
    expect(paused.data?.note).toMatch(/until it is resumed there \(Resume\)/)
  })

  test('a download paused in Yakala ends the wait with a note on what that means', async () => {
    const app = await bootApp()
    const { call } = bridgeOn([app.port])
    later('item-1', { status: 'paused', progress: { downloadedBytes: 10, percent: 40 } }, 300)
    const res = await call('download', { url: URL_1, wait_seconds: 20 })
    expect(res.data?.downloads).toEqual([{ id: 'item-1', title: 'Untitled', status: 'paused', folder: 'C:\\Users\\test\\Downloads\\Yakala', percent: 40 }])
    expect(res.data?.note).toMatch(/A paused download waits in Yakala until it is resumed there \(Sürdür\)/)
    // The same note when it is looked at later.
    expect((await call('status', { ids: ['item-1'], wait_seconds: 2 })).data?.note).toMatch(/resumed there/)
  })

  test('a finished video that lacks pieces: how many, what that means and what to do, each time it is answered', async () => {
    const app = await bootApp()
    const { call } = bridgeOn([app.port])
    const folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'yakala-mcp-missing-')))
    cleanups.push(() => rmSync(folder, { recursive: true, force: true }))
    const file = join(folder, 'Video.mp4')
    writeFileSync(file, 'x'.repeat(1234))
    const note =
      '`missing_pieces`: this many pieces of the video are not in the file, because the site did not give them. The download is finished, ' +
      'but picture or sound may jump there: tell the user. Another `quality` may be whole; the same one again returns this same file.'
    later('item-1', { status: 'completed', title: 'Video', outputDir: folder, filePath: file, missingPieces: 2, progress: { downloadedBytes: 1234, totalBytes: 1234, percent: 100 } }, 300)
    const res = await call('download', { url: URL_1, folder, wait_seconds: 20 })
    expect(res).toMatchObject({ isError: false, data: { downloads: [{ id: 'item-1', status: 'completed', file, missing_pieces: 2 }], note } })
    // Asked for once more it is handed over as before, and not as a whole one.
    const again = await call('download', { url: URL_1, folder, wait_seconds: 5 })
    expect(again.data).toMatchObject({ already_in_yakala: ['item-1'], downloads: [{ file, missing_pieces: 2 }], note })
    expect(manager.addCalls).toHaveLength(1)

    // Together with a whole one: it is clear which one is meant, and said once.
    await call('download', { url: `${URL_1}&t=2`, wait_seconds: 0 })
    advance('item-2', { status: 'completed', filePath: 'D:\\a.mp4' })
    const both = await call('status', { ids: ['item-1', 'item-2'] })
    expect(both.data?.downloads?.map((d) => d.missing_pieces)).toEqual([2, undefined])
    expect(both.data?.note).toBe(note)
    expect((await call('status', { ids: ['item-2'] })).data).toEqual({ downloads: [{ id: 'item-2', title: 'Untitled', status: 'completed', file: 'D:\\a.mp4' }] })
    // They are counted in the whole video that a part was cut from.
    advance('item-2', { missingPieces: 1, request: { url: `${URL_1}&t=2`, source: 'api', clip: { start: 60, end: 90 } } as DownloadRequest })
    const part = await call('status', { ids: ['item-2'] })
    expect(part.data?.downloads?.[0]).toMatchObject({ missing_pieces: 1, part: '1:00-1:30' })
    expect(part.data?.note).toBe(`${note} With \`part\` they are counted in the whole video: some or all of them may lie outside of that part.`)
    // Once the file is gone that is what there is to say: the same quality would be a new download.
    advance('item-1', { fileMissing: true })
    const gone = await call('status', { ids: ['item-1'] })
    expect(gone.data).toEqual({ downloads: [expect.objectContaining({ id: 'item-1', note: 'The file has been moved or deleted since the download.' })] })
    expect(gone.text).not.toContain('missing_pieces')
  })
})

describe('one video per call', () => {
  const PLAYLIST: ProbeResult = {
    type: 'playlist',
    playlist: {
      id: 'PL1',
      url: 'https://www.youtube.com/playlist?list=PL1',
      title: 'Dersler',
      site: 'YouTube',
      count: 40,
      entries: Array.from({ length: 40 }, (_, i) => ({ id: `v${i}`, url: `https://www.youtube.com/watch?v=v${i}`, title: `Ders ${i + 1}`, index: i + 1 }))
    }
  }

  test('a playlist or channel link is refused before anything is queued; the answer names it and says how to go on', async () => {
    const app = await bootApp()
    manager.probeImpl = async () => PLAYLIST
    const { call } = bridgeOn([app.port])
    const url = 'https://www.youtube.com/playlist?list=PL1'
    const res = await call('download', { url, wait_seconds: 5 })
    expect(res.isError).toBe(true)
    expect(res.text).toBe(
      'This link is a playlist or channel ("Dersler") with 40 videos, and `download` takes one video per call. ' +
        'Call `info` with this link to list its videos, then download the ones that are needed one by one with their own links.'
    )
    // The page was read as one video would be (the app keeps that answer for the download that follows) …
    expect(manager.probeCalls).toEqual([{ url, noPlaylist: true }])
    // … and nothing went into Yakala's list.
    expect(manager.addCalls).toHaveLength(0)
  })

  test('a channel the user downloaded a video on with the extension is still refused as a channel; that video is not handed over', async () => {
    const app = await bootApp()
    const folder = mkdtempSync(join(tmpdir(), 'yakala-mcp-channel-'))
    cleanups.push(() => rmSync(folder, { recursive: true, force: true }))
    const file = join(folder, 'Ders 1.mp4')
    writeFileSync(file, 'x')
    const channel = 'https://www.youtube.com/@Kanal/videos'
    manager.items.push({
      id: 'users-1',
      kind: 'media',
      status: 'completed',
      // The extension sends the tab's page with every download.
      request: { url: 'https://www.youtube.com/watch?v=v0', pageUrl: channel, qualityId: 'compat-best', source: 'extension' },
      title: 'Ders 1',
      // Yakala's own folder (the request names none); the file itself only has to be there.
      outputDir: 'C:\\Users\\test\\Downloads\\Yakala',
      filePath: file,
      progress: { downloadedBytes: 1, totalBytes: 1 },
      createdAt: 1,
      updatedAt: 1
    })
    manager.probeImpl = async () => PLAYLIST
    const { call } = bridgeOn([app.port])
    const res = await call('download', { url: channel, wait_seconds: 5 })
    expect(res).toMatchObject({ isError: true, text: expect.stringMatching(/^This link is a playlist or channel \("Dersler"\) with 40 videos/) })
    expect(res.text).not.toContain('Ders 1.mp4')
    expect(manager.addCalls).toHaveLength(0)
    expect((await call('status', { ids: ['users-1'] })).data).toMatchObject({ downloads: [], not_found: ['users-1'] })
  })

  test('a page that cannot be downloaded is answered at once with the problem and what to do, and nothing is queued', async () => {
    const app = await bootApp()
    manager.probeImpl = async () => ({ type: 'error', error: { code: 'login-required', message: 'Sign in to confirm your age', detail: 'stderr: C:\\secret' } })
    const { call } = bridgeOn([app.port])
    const res = await call('download', { url: URL_1 })
    expect(res).toMatchObject({ isError: true, text: expect.stringMatching(/^login-required: Sign in to confirm your age\. .*Yakala extension's İndir button/) })
    expect(res.text).not.toContain('secret')
    expect(manager.addCalls).toHaveLength(0)
  })

  test('one video, one video inside a list and a direct file go on to the download', async () => {
    const app = await bootApp()
    const { call } = bridgeOn([app.port])
    const inList = `${URL_1}&list=PL1`
    const file = 'https://cdn.example/klip.mp4'
    manager.probeImpl = async (req) =>
      req.url === inList
        ? { ...(PLAYLIST as Extract<ProbeResult, { type: 'playlist' }>), video: videoInfo(req.url) }
        : req.url === file
          ? { type: 'file', file: { url: file, filename: 'klip.mp4', size: 1_000, resumable: true } }
          : { type: 'video', info: videoInfo(req.url) }
    for (const url of [URL_1, inList, file]) expect((await call('download', { url, wait_seconds: 0 })).isError, url).toBe(false)
    expect(manager.addCalls.map((c) => c[0].url)).toEqual([URL_1, inList, file])
    expect(manager.addCalls.every((c) => c[0].noPlaylist === true)).toBe(true)
  })

  test('a video downloaded before is handed over without reading its page again, also once the page cannot be read any more', async () => {
    const app = await bootApp()
    const folder = mkdtempSync(join(tmpdir(), 'yakala-mcp-done-'))
    cleanups.push(() => rmSync(folder, { recursive: true, force: true }))
    const file = join(folder, 'Me at the zoo.mp4')
    writeFileSync(file, 'x'.repeat(1234))
    const yesterday = Date.now() - 86_400_000
    manager.items.push({
      id: 'done-1',
      kind: 'media',
      status: 'completed',
      request: { url: URL_1, qualityId: 'compat-best', noPlaylist: true, outputDir: folder, source: 'api' },
      title: 'Me at the zoo',
      outputDir: folder,
      filePath: file,
      progress: { downloadedBytes: 1234, totalBytes: 1234 },
      createdAt: yesterday,
      updatedAt: yesterday
    })
    const { call } = bridgeOn([app.port])
    const again = await call('download', { url: URL_1, folder, wait_seconds: 5 })
    expect(again.data).toMatchObject({ downloads: [{ id: 'done-1', status: 'completed', file }], already_in_yakala: ['done-1'] })
    // The video has been made private since (or the computer is offline, or the site limits requests): the file is
    // still the answer, as the page is not read for it.
    manager.probeImpl = async () => ({ type: 'error', error: { code: 'private', message: 'Video unavailable' } })
    const still = await call('download', { url: URL_1, folder, wait_seconds: 5 })
    expect(still.data).toMatchObject({ downloads: [{ id: 'done-1', status: 'completed', file }], already_in_yakala: ['done-1'] })
    expect(manager.probeCalls).toHaveLength(0)
    // Another quality, or a file that was changed since, is a new download: the page is read for it, and its problem is the answer.
    const best = await call('download', { url: URL_1, folder, quality: 'best', wait_seconds: 5 })
    expect(best).toMatchObject({ isError: true, text: expect.stringMatching(/^private: Video unavailable\. It is private or removed/) })
    writeFileSync(file, 'a different file')
    const changed = await call('download', { url: URL_1, folder, wait_seconds: 5 })
    expect(changed).toMatchObject({ isError: true, text: expect.stringMatching(/^private: Video unavailable/) })
    expect(manager.probeCalls).toHaveLength(2)
    expect(manager.addCalls).toHaveLength(0)
  })

  test('what the page turned out to be, as `download` judges it', () => {
    expect(refusalOf({ type: 'video', info: videoInfo(URL_1) })).toBeUndefined()
    expect(refusalOf({ type: 'file', file: { url: 'https://a/b.zip', filename: 'b.zip', resumable: true } })).toBeUndefined()
    expect(refusalOf({ ...PLAYLIST, video: videoInfo(URL_1) })).toBeUndefined()
    expect(refusalOf({ type: 'playlist', playlist: { id: 'c', url: 'https://x/c', title: '', site: 'x', count: 0, entries: [{ id: '1', url: 'https://x/1', title: '1', index: 1 }] } })).toMatch(
      /^This link is a playlist or channel with 1 video, and/
    )
    // A channel lists only its first videos: the count is the one the site gives for the whole list.
    const list = (PLAYLIST as Extract<ProbeResult, { type: 'playlist' }>).playlist
    expect(refusalOf({ type: 'playlist', playlist: { ...list, count: 1000, entries: list.entries.slice(0, 30) } })).toMatch(
      /^This link is a playlist or channel \("Dersler"\) with 1000 videos, and/
    )
    expect(refusalOf({ type: 'error', error: { code: 'drm', message: 'This site uses DRM' } })).toBe('drm: This site uses DRM. DRM-protected content cannot be downloaded.')
    expect(refusalOf({ type: 'error', error: { code: 'drm', message: 'This site uses DRM.' } })).toBe('drm: This site uses DRM. DRM-protected content cannot be downloaded.')
    expect(refusalOf(undefined)).toBe('unknown: Yakala could not read this page')
  })
})

describe('status', () => {
  test('without ids: the latest downloads, with the file of the finished ones', async () => {
    const app = await bootApp()
    const { call } = bridgeOn([app.port])
    expect((await call('status')).data).toEqual({ downloads: [], note: expect.stringMatching(/No downloads are running/) })
    await call('download', { url: URL_1, wait_seconds: 0 })
    await call('download', { url: `${URL_1}&t=2`, wait_seconds: 0 })
    advance('item-1', { status: 'completed', filePath: 'D:\\a.mp4' })
    const res = await call('status')
    expect(res.data?.downloads?.map((d) => [d.id, d.status, d.file])).toEqual([
      ['item-2', 'queued', undefined],
      ['item-1', 'completed', 'D:\\a.mp4']
    ])
  })

  test('unknown ids are named; malformed ids are refused', async () => {
    const app = await bootApp()
    const { call } = bridgeOn([app.port])
    expect((await call('status', { ids: ['nope'] })).data).toEqual({ downloads: [], not_found: ['nope'], note: expect.any(String) })
    for (const ids of ['item-1', [1], ['']]) {
      const res = await call('status', { ids })
      expect(res.isError).toBe(true)
      expect(res.text).toMatch(/"ids" must be a list of download ids/)
    }
  })

  test('when Yakala is not running it says so and does not start it', async () => {
    const free = await freePortWindow()
    let started = 0
    const { call } = bridgeOn([free], { start: () => (started++, true) })
    const t0 = Date.now()
    expect((await call('status')).data).toEqual({ downloads: [], note: 'Yakala is not running, so nothing is downloading.' })
    // A refused connection is an answer: nothing is asked again.
    expect(Date.now() - t0).toBeLessThan(900)
    expect(started).toBe(0)
  })

  test('more than 50 ids: every one is answered (the app takes 50 per request); beyond 500 the answer says what was left out', async () => {
    const app = await bootApp()
    const { call } = bridgeOn([app.port])
    for (let n = 0; n < 60; n++) await manager.add([{ url: `${URL_1}&n=${n}`, source: 'api', qualityId: 'compat-best' }])
    const ids = manager.items.map((i) => i.id)
    const res = await call('status', { ids: [...ids, ids[0]] })
    expect(res.data?.downloads?.map((d) => d.id)).toEqual(ids)
    expect(res.data?.not_found).toBeUndefined()

    const many = Array.from({ length: 520 }, (_, i) => `nope-${i}`)
    const over = await call('status', { ids: many })
    expect(over.data?.downloads).toEqual([])
    expect(over.data?.not_found).toEqual(many.slice(0, 500))
    expect(over.data?.note).toMatch(/^Only the first 500 of the 520 ids were looked at: ask again for the others\./)
  })
})

describe('starting Yakala', () => {
  test('download starts Yakala when it is not running and goes on once it answers', async () => {
    const port = await freePortWindow()
    let started = 0
    const { call } = bridgeOn([port, port + 1], {
      start: () => {
        started++
        setTimeout(() => void bootApp(port + 1), 600) // the app needs a moment, and binds the next port
        return true
      },
      startTimeoutMs: 15_000
    })
    const res = await call('download', { url: URL_1, wait_seconds: 0 })
    expect(res.isError).toBe(false)
    expect(res.data?.downloads).toHaveLength(1)
    expect(started).toBe(1)
    expect(server?.port).toBe(port + 1)
  })

  test('it cannot be started, or never answers: a clear error instead of hanging', async () => {
    const port = await freePortWindow()
    const cannot = await bridgeOn([port]).call('download', { url: URL_1 })
    expect(cannot).toMatchObject({ isError: true, text: expect.stringMatching(/not running and could not be started/) })
    const t0 = Date.now()
    const silent = await bridgeOn([port], { start: () => true, startTimeoutMs: 1_200 }).call('info', { url: URL_1 })
    expect(silent).toMatchObject({ isError: true, text: expect.stringMatching(/was started but did not answer/) })
    expect(Date.now() - t0).toBeGreaterThanOrEqual(1_100)
  })

  test('there is no Yakala on this computer: it says where to get it, and nothing is queued', async () => {
    const port = await freePortWindow()
    let asked = 0
    const { call } = bridgeOn([port], { start: () => (asked++, 'not-installed') })
    for (const tool of ['download', 'info']) {
      const res = await call(tool, { url: URL_1 })
      expect(res, tool).toMatchObject({ isError: true, text: expect.stringMatching(/^Yakala is not installed on this computer, so nothing was done\./) })
      expect(res.text).toContain(HOME_URL)
    }
    expect(asked).toBe(2)
    // Asking where downloads stand never starts anything.
    expect((await call('status', {})).isError).toBe(false)
    expect(asked).toBe(2)
  })

  test('the program to start: the one running the script, else the usual install folder', () => {
    expect(yakalaExe('C:\\Users\\x\\AppData\\Local\\Programs\\yakala\\Yakala.exe', {})).toBe('C:\\Users\\x\\AppData\\Local\\Programs\\yakala\\Yakala.exe')
    expect(yakalaExe('D:\\apps\\YAKALA.EXE', {})).toBe('D:\\apps\\YAKALA.EXE')
    const home = mkdtempSync(join(tmpdir(), 'yakala-mcp-home-'))
    cleanups.push(() => rmSync(home, { recursive: true, force: true }))
    expect(yakalaExe('C:\\Program Files\\nodejs\\node.exe', { LOCALAPPDATA: home })).toBeUndefined()
    expect(yakalaExe('C:\\Program Files\\nodejs\\node.exe', {})).toBeUndefined()
  })

  /** A Windows user's folders, with a Yakala that is only a file. */
  function windowsUser(): { env: Record<string, string>; exe: string; note: string } {
    const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'yakala-mcp-home-')))
    cleanups.push(() => rmSync(home, { recursive: true, force: true }))
    const env = { SystemRoot: 'C:\\Windows', LOCALAPPDATA: join(home, 'Bir, iki = üç'), APPDATA: join(home, 'Roaming') }
    const exe = join(env.LOCALAPPDATA, 'Programs', 'yakala', 'Yakala.exe')
    const note = join(env.APPDATA, 'Yakala', 'update.json')
    for (const file of [exe, note]) mkdirSync(dirname(file), { recursive: true })
    writeFileSync(exe, '')
    return { env, exe, note }
  }

  /** The bridge's own start with a stand-in for Explorer: what that would be given. Nothing is started. */
  function startFor(env: Record<string, string>, execPath = 'C:\\Program Files\\nodejs\\node.exe'): { answer: unknown; given: unknown[][] } {
    const given: unknown[][] = []
    const child = { on: () => child, unref: () => undefined }
    const answer = startYakala({ env, execPath, run: (...args: unknown[]) => (given.push(args), child) })
    return { answer, given }
  }

  test('Explorer gets the path in quotes, and only of a program that is there: for anything else it opens the Documents folder', () => {
    const { env, exe } = windowsUser()
    const explorer = ['C:\\Windows\\explorer.exe', [`"${exe}"`], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }]
    expect(startFor(env)).toEqual({ answer: true, given: [explorer] })
    expect(startFor(env, exe)).toEqual({ answer: true, given: [explorer] })
    rmSync(exe)
    expect(startFor(env)).toEqual({ answer: 'not-installed', given: [] })
    // The very program that runs the bridge, removed meanwhile.
    expect(startFor(env, exe)).toEqual({ answer: 'not-installed', given: [] })
  })

  test('while Yakala updates itself nothing is started, whether its program is there at that moment or not', () => {
    const { env, exe, note } = windowsUser()
    // The note as the app writes and removes it.
    const store = createUpdateStore(note, { warn: () => undefined })
    const pending = { from: '1.0.6', to: '1.0.7', hidden: false, at: Date.now() }
    expect(store.set({ lastVersion: '1.0.6', pending })).toBe(true)
    expect(startFor(env)).toEqual({ answer: 'updating', given: [] })
    rmSync(exe)
    expect(startFor(env)).toEqual({ answer: 'updating', given: [] })
    expect(startFor(env, exe)).toEqual({ answer: 'updating', given: [] })
    writeFileSync(exe, '')
    expect(store.set({ lastVersion: '1.0.7', pending: undefined })).toBe(true)
    expect(startFor(env).answer).toBe(true)
  })

  const MIN = 60_000
  const PENDING = { from: '1.0.6', to: '1.0.7', hidden: false }
  test.each<[string, number, unknown, 'updating' | true]>([
    ['without a time in it, its file is 9 minutes old', -9 * MIN, () => ({ pending: PENDING }), 'updating'],
    ['without a time in it, its file is 11 minutes old', -11 * MIN, () => ({ pending: PENDING }), true],
    ['without a time in it, its file is from tomorrow', 24 * 60 * MIN, () => ({ pending: PENDING }), true],
    ['9 minutes old, in an older file', -60 * MIN, () => ({ pending: { ...PENDING, at: Date.now() - 9 * MIN } }), 'updating'],
    ['11 minutes old, in a newer file', 0, () => ({ pending: { ...PENDING, at: Date.now() - 11 * MIN } }), true],
    ['from tomorrow', 0, () => ({ pending: { ...PENDING, at: Date.now() + 24 * 60 * MIN } }), true],
    ['of another form', 0, () => ({ pending: true }), true],
    ['none in the file', 0, () => ({ lastVersion: '1.0.6' }), true],
    ['no object in the file', 0, () => null, true],
    ['a damaged file', 0, '{"pending": {"from": "1.0.6", "to"', true]
  ])('how long the note of an update is believed: %s', (_what, fileAge, content, answer) => {
    const { env, note } = windowsUser()
    writeFileSync(note, typeof content === 'function' ? JSON.stringify(content()) : String(content))
    const time = new Date(Date.now() + fileAge)
    utimesSync(note, time, time)
    expect(startFor(env).answer).toBe(answer)
  })

  test('the AI app hears that Yakala is being updated, also when only another user’s Yakala answers', async () => {
    const app = await bootApp()
    for (const [port, keys] of [[await freePortWindow(), [KEY]], [app.port, [OTHER_KEY]]] as const) {
      const { call } = bridgeOn([port], { start: () => 'updating', keys: () => [...keys] })
      for (const tool of ['download', 'info']) {
        const res = await call(tool, { url: URL_1 })
        expect(res, tool).toMatchObject({ isError: true, text: expect.stringMatching(/^Yakala is being updated right now, so nothing was done. .*try again in a minute/) })
      }
    }
    expect(manager.items).toEqual([])
  })

  test('several calls while Yakala is closed: one start for all of them (each extra start would show its window)', async () => {
    const port = await freePortWindow()
    let started = 0
    const { call } = bridgeOn([port], {
      start: () => {
        if (++started === 1) setTimeout(() => void bootApp(port), 1_000)
        return true
      },
      startTimeoutMs: 15_000
    })
    const answers = await Promise.all([0, 1, 2, 3].map((n) => call('download', { url: `${URL_1}&n=${n}`, wait_seconds: 0 })))
    expect(answers.map((a) => a.isError)).toEqual([false, false, false, false])
    expect(started).toBe(1)
    expect(manager.items).toHaveLength(4)
  })

  test('a call cancelled while Yakala starts gets no answer and queues nothing; the start goes on for the next call', async () => {
    const port = await freePortWindow()
    let started = 0
    const b = bridgeOn([port], { start: () => (started++, true), startTimeoutMs: 15_000 })
    const { id } = b.request('tools/call', { name: 'download', arguments: { url: URL_1, wait_seconds: 5 } })
    await sleep(600)
    b.bridge.handle({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id, reason: 'user' } })
    const next = b.call('download', { url: `${URL_1}&n=2`, wait_seconds: 0 })
    await sleep(400)
    await bootApp(port)
    expect((await next).isError).toBe(false)
    expect(started).toBe(1)
    expect(b.sent.filter((m) => m.id === id)).toEqual([])
    expect(manager.addCalls.map((c) => c[0].url)).toEqual([`${URL_1}&n=2`])
  })
})

describe('finding Yakala', () => {
  test('a Yakala whose ping is slower than a second is busy, not closed: status follows it, download does not start it again', async () => {
    const app = await fakeApp(undefined, { delays: { ping: 1_300 } })
    let started = 0
    const { call } = bridgeOn([app.port], { start: () => (started++, true), startTimeoutMs: 2_500 })
    const st = await call('status', { ids: ['a'] })
    expect(st.data).toEqual({ downloads: [{ id: 'a', title: 'Video', status: 'completed', file: 'D:\\x\\Video.mp4' }] })
    const d = await call('download', { url: URL_1, wait_seconds: 0 })
    expect(d.data).toMatchObject({ downloads: [{ id: 'a', status: 'completed' }] })
    expect(started).toBe(0)
  })

  test('a port that takes the connection and never answers is asked again more patiently; status says so, download starts Yakala only then', async () => {
    const hung = await hungPort()
    let started = 0
    const { call } = bridgeOn([hung], { start: () => (started++, false), pingMs: 150 })
    const st = await call('status')
    expect(st).toMatchObject({ isError: true, text: 'Yakala did not answer in time: it may be busy. Try again in a moment.' })
    expect(started).toBe(0)
    const t0 = Date.now()
    // Another program may hold the port without answering: Yakala then takes the next one, so it is started.
    const d = await call('download', { url: URL_1 })
    expect(d).toMatchObject({ isError: true, text: expect.stringMatching(/not running and could not be started/) })
    expect(started).toBe(1)
    expect(Date.now() - t0).toBeGreaterThanOrEqual(150 * 6 - 50)
  })

  test('two Windows users signed in: the Yakala that proves this user’s key is used; the other user’s is never shown it', async () => {
    // Each user's Yakala listens on 127.0.0.1; the one started first holds the lower port.
    const theirs = await fakeApp(undefined, { key: OTHER_KEY })
    const mine = await fakeApp()
    const { call } = bridgeOn([theirs.port, mine.port])
    const res = await call('download', { url: URL_1, folder: 'D:\\x', wait_seconds: 5 })
    expect(res.data).toMatchObject({ downloads: [{ id: 'a', status: 'completed', file: 'D:\\x\\Video.mp4' }] })
    expect((await call('status', { ids: ['a'] })).isError).toBe(false)
    // The other user's Yakala was pinged once, without the key; the next call went straight to this user's.
    expect(shown(theirs)).toEqual([['ping', false]])
    expect(shown(mine)).toEqual([
      ['ping', false],
      ['items', true],
      ['download', true],
      ['probe', true],
      ['download', true],
      ['items', true],
      ['ping', false],
      ['items', true]
    ])
  })

  test('the port of last time now answers for another user: it is passed over unseen, and this user’s Yakala is found on its new port', async () => {
    const base = await freePortWindow()
    const before = await fakeApp(undefined, { port: base })
    const { call } = bridgeOn([base, base + 1])
    expect((await call('status', { ids: ['a'] })).isError).toBe(false)
    // This user's Yakala is closed; another user's takes its port, and this user's opens again on the next one.
    await before.close()
    const theirs = await fakeApp(undefined, { key: OTHER_KEY, port: base })
    const mine = await fakeApp(undefined, { port: base + 1 })
    const res = await call('download', { url: URL_1, folder: 'D:\\x', wait_seconds: 5 })
    expect(res.data).toMatchObject({ downloads: [{ id: 'a', status: 'completed' }] })
    expect(theirs.seen.length).toBeGreaterThan(0)
    expect(theirs.seen.every((s) => s.endpoint === 'ping' && s.key === undefined)).toBe(true)
    expect(mine.seen.map((s) => s.endpoint)).toEqual(['ping', 'items', 'download', 'probe', 'download', 'items'])
  })

  test('a program that hangs holds the port of last time now: this user’s Yakala is found on its new port all the same', async () => {
    const base = await freePortWindow()
    const before = await fakeApp(undefined, { port: base })
    const { call } = bridgeOn([base, base + 1], { pingMs: 150 })
    expect((await call('status', { ids: ['a'] })).isError).toBe(false)
    await before.close()
    await hungPort(base)
    await fakeApp(undefined, { port: base + 1 })
    for (let n = 0; n < 2; n++) expect((await call('status', { ids: ['a'] })).data, String(n)).toMatchObject({ downloads: [{ id: 'a', status: 'completed' }] })
  })

  test.each([
    ['a current one', { key: OTHER_KEY }],
    // Installs are per Windows user, so another account may still run 1.0.3: it proves no key (nor does a program that
    // only answers like Yakala). This user's own Yakala proves its key once it has one.
    ['a 1.0.3, which proves no key', { old: true }]
  ] as const)('only another user’s Yakala runs (%s): status says so, and download starts this user’s, never showing the key to the other', async (_kind, other) => {
    const base = await freePortWindow()
    const theirs = await fakeApp(undefined, { ...other, port: base })
    let started = 0
    let mine: Awaited<ReturnType<typeof fakeApp>> | undefined
    const { call } = bridgeOn([base, base + 1], {
      start: () => {
        started++
        // This user's Yakala takes the next free port.
        setTimeout(() => void fakeApp(undefined, { port: base + 1 }).then((app) => (mine = app)), 500)
        return true
      },
      startTimeoutMs: 10_000
    })
    const st = await call('status', { ids: ['a'] })
    expect(st.data).toEqual({ downloads: [], note: expect.stringMatching(/^Yakala is not running in this Windows account, so nothing is downloading \(.*another Windows user's/) })
    expect(started).toBe(0)
    const res = await call('download', { url: URL_1, folder: 'D:\\x', wait_seconds: 5 })
    expect(res.data).toMatchObject({ downloads: [{ id: 'a', status: 'completed' }] })
    expect(started).toBe(1)
    expect(mine?.seen.filter((s) => s.endpoint !== 'ping').map((s) => [s.endpoint, s.key === KEY])).toEqual([
      ['items', true],
      ['download', true],
      ['probe', true],
      ['download', true],
      ['items', true]
    ])
    expect(theirs.seen.every((s) => s.endpoint === 'ping' && s.key === undefined)).toBe(true)
  })

  test('a program on a lower port that answers like Yakala but proves no key never sees the key', async () => {
    const squatter = await fakeApp(undefined, { old: true })
    const mine = await fakeApp()
    const { call } = bridgeOn([squatter.port, mine.port])
    const res = await call('download', { url: URL_1, folder: 'D:\\x', wait_seconds: 5 })
    expect(res.data).toMatchObject({ downloads: [{ id: 'a', status: 'completed' }] })
    expect(shown(squatter)).toEqual([['ping', false]])
    expect(mine.seen.map((s) => s.endpoint)).toEqual(['ping', 'items', 'download', 'probe', 'download', 'items'])
    // Alone it is not used either while this user has a key: download would start this user's Yakala.
    const alone = await bridgeOn([squatter.port]).call('download', { url: URL_1 })
    expect(alone).toMatchObject({ isError: true, text: expect.stringMatching(/^Yakala is not running in this Windows account \(.*\) and could not be started/) })
    expect(shown(squatter)).toEqual([['ping', false], ['ping', false]])
    // Without a key file nothing can be proved: it is talked to as an app from before the key, and if it wants a key
    // the error says that none was found.
    const wants = await fakeApp((endpoint) => (endpoint === 'items' ? [403, { ok: false, error: { code: 'key-required', message: 'File paths need the local key (X-Yakala-Token)' } }] : undefined), { old: true })
    const refused = await bridgeOn([wants.port], { keys: () => [] }).call('download', { url: URL_1 })
    expect(refused).toMatchObject({ isError: true, text: expect.stringMatching(/^Yakala wants its local key for this and the bridge found none/) })
    expect(shown(wants)).toEqual([['ping', false], ['items', false]])
  })

  test('a Yakala that proves no key, found while this user’s was closed, is not kept: the next call finds this user’s Yakala on its port', async () => {
    const base = await freePortWindow()
    const old = await fakeApp(undefined, { old: true, port: base })
    const { call } = bridgeOn([base, base + 1])
    expect((await call('status', { ids: ['a'] })).data).toEqual({ downloads: [], note: expect.stringMatching(/^Yakala is not running in this Windows account/) })
    const mine = await fakeApp(undefined, { port: base + 1 })
    const res = await call('download', { url: URL_1, folder: 'D:\\x', wait_seconds: 5 })
    expect(res.data).toMatchObject({ downloads: [{ id: 'a', status: 'completed' }] })
    expect(mine.seen.map((s) => s.endpoint)).toEqual(['ping', 'items', 'download', 'probe', 'download', 'items'])
    expect(shown(old)).toEqual([['ping', false], ['ping', false]])
  })

  test('a Yakala that proves no key, used while this user had no key file, is passed over as soon as the key file is there', async () => {
    const base = await freePortWindow()
    const old = await fakeApp(undefined, { old: true, port: base })
    let keyFile: string[] = []
    const { call } = bridgeOn([base, base + 1], { keys: () => keyFile })
    // Without a key nothing can be proved: an app from before the key is talked to, as it wants none.
    expect((await call('status', { ids: ['a'] })).data).toMatchObject({ downloads: [{ id: 'a', status: 'completed' }] })
    // This user's Yakala starts and writes its key file (a profile that was deleted gets a new one).
    const mine = await fakeApp(undefined, { port: base + 1 })
    keyFile = [KEY]
    expect((await call('status', { ids: ['a'] })).data).toMatchObject({ downloads: [{ id: 'a', status: 'completed' }] })
    expect(mine.seen.map((s) => [s.endpoint, s.key])).toEqual([
      ['ping', undefined],
      ['items', KEY]
    ])
    expect(old.seen.slice(2).every((s) => s.endpoint === 'ping')).toBe(true)
  })

  test('another account’s 1.0.3 tells any program about its downloads: none of them reaches this user’s AI app', async () => {
    // 1.0.3 answers status and items without a key, and lists every download, not only the AI app's.
    const THEIRS = { ...VIDEO_ITEM, id: 'theirs-1', title: 'Account A: family video', outputDir: 'C:\\Users\\A\\Downloads\\Yakala', filePath: 'C:\\Users\\A\\Downloads\\Yakala\\family.mp4' }
    const theirs = await fakeApp(
      (endpoint) =>
        endpoint === 'status'
          ? [200, { ok: true, stats: {}, recent: [{ id: THEIRS.id, title: THEIRS.title, status: 'completed', kind: 'media', downloadedBytes: 0 }] }]
          : endpoint === 'items'
            ? [200, { ok: true, items: [THEIRS], missing: [] }]
            : undefined,
      { old: true }
    )
    const { call } = bridgeOn([theirs.port])
    for (const args of [{}, { ids: [THEIRS.id] }]) {
      const res = await call('status', args)
      expect(res.data, JSON.stringify(args)).toEqual({ downloads: [], note: expect.stringMatching(/^Yakala is not running in this Windows account/) })
      expect(res.text).not.toMatch(/Account A|family/)
    }
    expect(shown(theirs)).toEqual([['ping', false], ['ping', false]])
  })

  test('a port that some hung program holds does not slow down finding this user’s Yakala when it proves its key at once', async () => {
    const base = await freePortWindow()
    await hungPort(base)
    await fakeApp(undefined, { port: base + 1 })
    const { call } = bridgeOn([base, base + 1], { pingMs: 400 })
    const t0 = Date.now()
    expect((await call('status', { ids: ['a'] })).data).toMatchObject({ downloads: [{ id: 'a', status: 'completed' }] })
    // One round of pings: the hung port is not asked again, more patiently (5 × 400 ms), when nothing depends on it.
    expect(Date.now() - t0).toBeLessThan(1_500)
  })

  test('a ping that failed: only a late answer on a connection that opened is a busy Yakala', () => {
    const late = (connected: boolean): Error => Object.assign(new Error('Yakala did not answer in time'), { timedOut: true, connected })
    expect(seenAfter(late(true))).toBe('busy')
    // A connection that did not even open in time is no answer at all (Windows can take a while to refuse one).
    expect(seenAfter(late(false))).toBe('none')
    expect(seenAfter(Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:1'), { code: 'ECONNREFUSED' }))).toBe('none')
    expect(seenAfter(new Error('port 1 did not answer with JSON'))).toBe('none')
    expect(seenAfter(undefined)).toBe('none')
  })

  test('the key changed after Yakala proved it (a new profile): nothing was done, so the bridge looks again and asks once more', async () => {
    const NEW_KEY = 'abad1dea'.repeat(8)
    let keyFile = [KEY]
    const opts: FakeAppOptions = { key: KEY }
    const app = await fakeApp((endpoint, _key, body, port) => {
      if (endpoint !== 'ping' || opts.key !== KEY) return undefined
      // Right after its first ping the app gets a new key, and its key file holds it.
      opts.key = NEW_KEY
      keyFile = [NEW_KEY]
      return [200, { ok: true, app: 'yakala', version: '1.0.4', apiVersion: 'v1', proof: keyProof(KEY, port, String(body.nonce)) }]
    }, opts)
    const { call } = bridgeOn([app.port], { keys: () => keyFile })
    const res = await call('download', { url: URL_1, folder: 'D:\\x', wait_seconds: 5 })
    expect(res.data).toMatchObject({ downloads: [{ id: 'a', status: 'completed' }] })
    expect(app.seen.map((s) => [s.endpoint, s.key === undefined ? '-' : s.key === KEY ? 'old key' : 'new key'])).toEqual([
      ['ping', '-'],
      ['items', 'old key'], // refused: nothing was done …
      ['ping', '-'], // … so the bridge looks again …
      ['items', 'new key'], // … and asks once more
      ['download', 'new key'],
      ['probe', 'new key'],
      ['download', 'new key'],
      ['items', 'new key']
    ])
  })

  test('the proof of the key is the app’s own, and decides which Yakala is this user’s', () => {
    const nonce = 'ab'.repeat(16)
    expect(proofOf(KEY, 47821, nonce)).toBe(keyProof(KEY, 47821, nonce))
    expect(proofOf(KEY, 47821, nonce)).not.toBe(proofOf(OTHER_KEY, 47821, nonce))
    // A proof for one port is none for another: a listener that passes a ping on proves nothing.
    expect(proofOf(KEY, 47821, nonce)).not.toBe(proofOf(KEY, 47822, nonce))
    const theirs = { port: 1, seen: 'yakala', foreign: true }
    const old = { port: 2, seen: 'yakala' }
    const ours = { port: 3, seen: 'yakala', key: KEY }
    // With a key of this user only the Yakala that proves it is theirs, wherever it is: another user's is never taken, and
    // neither is one that proves no key (another account's 1.0.3, or a program that answers like Yakala).
    expect(choose([theirs, old, ours], true)).toEqual({ at: { port: 3, key: KEY }, busy: false, foreign: false })
    expect(choose([theirs, old], true)).toEqual({ at: undefined, busy: false, foreign: true })
    expect(choose([old], true)).toEqual({ at: undefined, busy: false, foreign: true })
    expect(choose([theirs], true)).toEqual({ at: undefined, busy: false, foreign: true })
    // Without a key to check against nothing can be proved: an app that wants none, else the first Yakala, shown no
    // key (it then says that the key is missing).
    expect(choose([theirs, old], false)).toEqual({ at: { port: 2 }, busy: false, foreign: false })
    expect(choose([theirs, { ...theirs, port: 2 }], false)).toEqual({ at: { port: 1 }, busy: false, foreign: false })
    expect(choose([{ port: 1, seen: 'busy' }, { port: 2, seen: 'none' }], true)).toEqual({ at: undefined, busy: true, foreign: false })
  })
})

describe('info', () => {
  test('a video: its qualities in a form the model can choose from', async () => {
    const app = await bootApp()
    manager.probeImpl = async (req) => ({
      type: 'video',
      info: {
        url: req.url,
        webpageUrl: URL_1,
        id: 'jNQXAC9IVRw',
        title: 'Me at the zoo',
        extractor: 'Youtube',
        site: 'YouTube',
        uploader: 'jawed',
        duration: 19.4,
        qualities: [
          { id: 'best', kind: 'video', label: '240p', detail: 'AV1 · Opus', ext: 'mkv', height: 240, filesize: 1_572_864, lossless: true, recommended: true },
          { id: 'compat-best', kind: 'video', label: '240p', detail: 'H.264 · AAC', ext: 'mp4', height: 240, filesize: 786_432, lossless: true, compatible: true },
          { id: 'audio-mp3', kind: 'audio', label: 'MP3', detail: '320 kbps', ext: 'mp3', lossless: false }
        ],
        formats: [{ id: '18', ext: 'mp4', hasVideo: true, hasAudio: true, height: 240 }],
        subtitles: [
          { lang: 'en', auto: false },
          { lang: 'tr', auto: true },
          { lang: 'en', auto: true }
        ]
      }
    })
    const { call } = bridgeOn([app.port])
    const res = await call('info', { url: URL_1 })
    expect(res.data).toEqual({
      type: 'video',
      title: 'Me at the zoo',
      site: 'YouTube',
      uploader: 'jawed',
      duration_seconds: 19,
      url: URL_1,
      qualities: [
        { id: 'best', label: '240p', detail: 'AV1 · Opus', container: 'mkv', size_mb: 1.5 },
        { id: 'compat-best', label: '240p', detail: 'H.264 · AAC', container: 'mp4', size_mb: 0.8, edit_friendly: true, compatible: true },
        { id: 'audio-mp3', label: 'MP3', detail: '320 kbps', container: 'mp3', converted: true }
      ],
      subtitles: ['en', 'tr']
    })
    expect(manager.probeCalls).toEqual([{ url: URL_1, noPlaylist: true }])
    expect(manager.addCalls).toHaveLength(0)
  })

  test('a playlist, a direct file and a page that cannot be downloaded', async () => {
    const app = await bootApp()
    const { call } = bridgeOn([app.port])
    const results: ProbeResult[] = [
      {
        type: 'playlist',
        playlist: {
          id: 'PL1',
          url: 'https://www.youtube.com/playlist?list=PL1',
          title: 'Dersler',
          site: 'YouTube',
          count: 40,
          entries: Array.from({ length: 40 }, (_, i) => ({ id: `v${i}`, url: `https://www.youtube.com/watch?v=v${i}`, title: `Ders ${i + 1}`, index: i + 1, duration: 60.4 }))
        }
      },
      { type: 'file', file: { url: 'https://cdn.example/a.mp4', filename: 'a.mp4', size: 10 * 1024 * 1024, mime: 'video/mp4', resumable: true } },
      { type: 'error', error: { code: 'drm', message: 'This site uses DRM' } }
    ]
    manager.probeImpl = async () => results.shift() as ProbeResult

    const playlist = (await call('info', { url: 'https://www.youtube.com/playlist?list=PL1' })).data as { videos: unknown[]; note: string; count: number; type: string }
    expect(playlist).toMatchObject({ type: 'playlist', title: 'Dersler', count: 40, note: 'Only the first 30 of 40 videos are listed.' })
    expect(playlist.videos).toHaveLength(30)
    expect(playlist.videos[0]).toEqual({ index: 1, title: 'Ders 1', url: 'https://www.youtube.com/watch?v=v0', duration_seconds: 60 })

    expect((await call('info', { url: 'https://cdn.example/a.mp4' })).data).toEqual({ type: 'file', name: 'a.mp4', size_mb: 10, mime: 'video/mp4', note: expect.any(String) })

    const drm = await call('info', { url: 'https://www.netflix.com/watch/1' })
    expect(drm).toMatchObject({ isError: true, text: 'drm: This site uses DRM. DRM-protected content cannot be downloaded.' })
  })
})

describe('long calls', () => {
  test('a cancelled call gets no answer and stops asking the app', async () => {
    const app = await bootApp()
    const { bridge, sent, request } = bridgeOn([app.port])
    const { id } = request('tools/call', { name: 'download', arguments: { url: URL_1, wait_seconds: 50 } })
    await expect.poll(() => manager.items.length).toBe(1)
    bridge.handle({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id, reason: 'user' } })
    await new Promise((r) => setTimeout(r, 1_500))
    expect(sent.filter((m) => m.id === id)).toEqual([])
    // The download itself goes on in Yakala; only the waiting stopped.
    expect(manager.items[0].status).toBe('queued')
    // … and the bridge still works.
    expect((await request('ping').reply).result).toEqual({})
  })

  test('progress notifications while waiting, when the client asked for them', async () => {
    const app = await bootApp()
    const { sent, call } = bridgeOn([app.port])
    later('item-1', { status: 'downloading', title: 'Klip', progress: { downloadedBytes: 1, percent: 30 } }, 200)
    later('item-1', { status: 'completed', filePath: 'D:\\klip.mp4' }, 2_400)
    const res = await call('download', { url: URL_1, wait_seconds: 20 }, { progressToken: 'tok-1' })
    expect(res.data?.downloads?.[0]).toMatchObject({ status: 'completed', file: 'D:\\klip.mp4' })
    const progress = sent.filter((m) => m.method === 'notifications/progress')
    expect(progress.length).toBeGreaterThanOrEqual(1)
    expect(progress.at(-1)).toEqual({
      jsonrpc: '2.0',
      method: 'notifications/progress',
      params: { progressToken: 'tok-1', progress: 30, total: 100, message: 'Klip: downloading 30%' }
    })
    // None without a token.
    const quiet = bridgeOn([app.port])
    await quiet.call('status', { ids: ['item-1'], wait_seconds: 1 })
    expect(quiet.sent.filter((m) => m.method === 'notifications/progress')).toEqual([])
  })

  test('the app goes away in the middle: an error that says so, and the next call looks for it again', async () => {
    const app = await bootApp()
    const port = app.port
    const { call } = bridgeOn([port])
    await call('download', { url: URL_1, wait_seconds: 0 })
    await server?.close()
    server = undefined
    const gone = await call('info', { url: URL_1 })
    expect(gone).toMatchObject({ isError: true, text: expect.stringMatching(/not running and could not be started/) })
    await bootApp(port)
    expect((await call('status')).isError).toBe(false)
  })

  test('Yakala goes away while two calls use it: the call that follows a download asks nowhere else in the meantime', async () => {
    const app = await bootApp()
    const port = app.port
    const { call } = bridgeOn([port], { pollMs: 3_000 })
    const following = call('download', { url: URL_1, wait_seconds: 20 })
    await expect.poll(() => manager.items.length).toBe(1)
    await sleep(300)
    await app.close()
    // Another call learns first that Yakala is gone …
    expect((await call('status', { ids: ['item-1'] })).data).toEqual({ downloads: [], note: 'Yakala is not running, so nothing is downloading.' })
    // … and the next look of the first one (which shows the local key) still goes to Yakala's port, not to the one Node picks without it.
    const res = await following
    expect(res.text).toContain(`127.0.0.1:${port})`)
    expect(res.text).toMatch(/queued in Yakala before that \(id item-1\)/)
  })

  test('Yakala goes away while a download is followed: the error names the download that was queued', async () => {
    const app = await bootApp()
    const { call } = bridgeOn([app.port])
    setTimeout(() => void app.close(), 1_200)
    const res = await call('download', { url: URL_1, wait_seconds: 20 })
    expect(res.isError).toBe(true)
    expect(res.text).toMatch(/^Yakala stopped answering \(.+\)\. Is it still open\? The download was queued in Yakala before that \(id item-1\): call `status` with it once Yakala answers again\.$/)
  })
})

describe('time: one deadline per call', () => {
  test('the bridge’s own limits: a call answers before a client that gives it 60 seconds gives up, and fits the longest wait it offers', async () => {
    // MCP clients commonly give a tool call 60 s (the official SDK's default); one that has given up never learns the
    // id of a download that was queued in the meantime. The other tests here give the bridge shorter limits.
    expect(CALL_MS + LATE_MS).toBeLessThan(60_000)
    const { request } = bridgeOn([1])
    const tools = (await request('tools/list').reply).result?.tools as Array<{ name: string; inputSchema: { properties: Record<string, { description: string }> } }>
    const longest = tools.flatMap((t) => {
      const most = /\b0 to (\d+)\b/.exec(t.inputSchema.properties.wait_seconds?.description ?? '')
      return most ? [[t.name, Number(most[1])] as const] : []
    })
    expect(longest).toEqual([
      ['download', 55],
      ['status', 55]
    ])
    for (const [, seconds] of longest) expect(seconds * 1000).toBeLessThanOrEqual(CALL_MS)
  })

  test('the time spent starting Yakala counts: the call answers wait_seconds after it began', async () => {
    const port = await freePortWindow()
    const { call } = bridgeOn([port], {
      start: () => {
        setTimeout(() => void bootApp(port), 2_000)
        return true
      },
      startTimeoutMs: 15_000
    })
    const t0 = Date.now()
    const res = await call('download', { url: URL_1, wait_seconds: 3 })
    const ms = Date.now() - t0
    expect(res.data).toMatchObject({ downloads: [{ id: 'item-1', status: 'queued' }], note: expect.stringMatching(/Still downloading/) })
    expect(ms).toBeGreaterThanOrEqual(2_900)
    expect(ms).toBeLessThan(4_500)
  })

  test('info stops waiting when the call’s time is up and says to ask again; Yakala goes on reading the page', async () => {
    const app = await bootApp()
    let read = false
    manager.probeImpl = async (req) => {
      await sleep(4_000)
      read = true
      return { type: 'video', info: videoInfo(req.url) }
    }
    const { call } = bridgeOn([app.port], { callMs: 1_500 })
    const t0 = Date.now()
    const res = await call('info', { url: URL_1 })
    expect(res).toMatchObject({
      isError: true,
      text: 'Yakala is still reading this page (some sites take a minute). Call `info` again in a moment: Yakala goes on reading it and keeps the answer.'
    })
    expect(Date.now() - t0).toBeLessThan(3_000)
    expect(read).toBe(false)
    await expect.poll(() => read).toBe(true)
  })

  test('download: a page Yakala is still reading when the time is up is not queued, and the answer says to call again', async () => {
    const app = await bootApp()
    manager.probeImpl = async (req) => {
      await sleep(4_000)
      return { type: 'video', info: videoInfo(req.url) }
    }
    const { call } = bridgeOn([app.port], { callMs: 1_500 })
    const res = await call('download', { url: URL_1, wait_seconds: 2 })
    expect(res).toMatchObject({ isError: true, text: expect.stringMatching(/^Yakala is still reading this page \(.*\), so nothing was queued yet\. Call `download` again in a moment/) })
    expect(manager.addCalls).toHaveLength(0)
  })

  test('a download queued when the time is up is answered at once, with its id and the note to follow it', async () => {
    const app = await bootApp()
    manager.probeImpl = async (req) => {
      await sleep(1_400)
      return { type: 'video', info: videoInfo(req.url) }
    }
    const { call } = bridgeOn([app.port], { callMs: 2_000 })
    const t0 = Date.now()
    const res = await call('download', { url: URL_1, wait_seconds: 20 })
    expect(res.data).toEqual({
      downloads: [{ id: 'item-1', title: 'Untitled', status: 'queued', folder: 'C:\\Users\\test\\Downloads\\Yakala' }],
      note: 'Still downloading: call `status` with these ids (and wait_seconds) to follow it.'
    })
    expect(Date.now() - t0).toBeLessThan(3_000)
  })

  test('a download queued at the last moment still gets its answer from Yakala, a little after the deadline', async () => {
    // Yakala reads the page until just before the deadline and is slow to queue: it already has the file.
    const app = await fakeApp(
      (endpoint, _key, body) =>
        endpoint === 'download' && body.mode !== 'reuse'
          ? [200, { ok: true, action: 'queued', items: [{ id: 'a', title: 'Video', status: 'completed', duplicate: true }] }]
          : endpoint === 'download'
            ? [200, { ok: true, action: 'none' }]
            : undefined,
      { delays: { probe: 1_500, download: 700 } }
    )
    const { call } = bridgeOn([app.port], { callMs: 2_000 })
    const res = await call('download', { url: URL_1, wait_seconds: 20 })
    expect(res.data).toEqual({ downloads: [{ id: 'a', title: 'Video', status: 'completed', file: 'D:\\x\\Video.mp4' }], already_in_yakala: ['a'] })
  })

  test('a Yakala that does not say in time whether it has the video already: nothing is queued, and the answer says to try again', async () => {
    const app = await fakeApp(undefined, { delays: { reuse: 3_000 } })
    const { call } = bridgeOn([app.port], { callMs: 1_000 })
    const t0 = Date.now()
    const res = await call('download', { url: URL_1, wait_seconds: 20 })
    expect(res).toMatchObject({ isError: true, text: 'Yakala did not answer in time. Try again in a moment.' })
    expect(Date.now() - t0).toBeLessThan(2_000)
    expect(app.seen.map((s) => s.endpoint)).toEqual(['ping', 'items', 'download'])
  })

  test('a request Yakala answers slowly (after a start it first loads its list) is waited for until the deadline, not given up after 15 s', async () => {
    const app = await fakeApp(undefined, { delays: { items: 16_000 } })
    const { call } = bridgeOn([app.port])
    const t0 = Date.now()
    const res = await call('status', { ids: ['a'] })
    expect(res.data).toEqual({ downloads: [{ id: 'a', title: 'Video', status: 'completed', file: 'D:\\x\\Video.mp4' }] })
    expect(Date.now() - t0).toBeGreaterThanOrEqual(16_000)
  }, 40_000)

  test('status gives up waiting at the deadline too, with what it knows', async () => {
    const app = await bootApp()
    await manager.add([{ url: URL_1, source: 'api', qualityId: 'best' }])
    const { call } = bridgeOn([app.port], { callMs: 1_200 })
    const t0 = Date.now()
    const res = await call('status', { ids: ['item-1'], wait_seconds: 30 })
    expect(res.data).toMatchObject({ downloads: [{ id: 'item-1', status: 'queued' }], note: expect.stringMatching(/Still downloading/) })
    expect(Date.now() - t0).toBeLessThan(2_500)
  })
})

/* ------------------------------------------------------------------------------------ */
/* The local key                                                                          */
/* ------------------------------------------------------------------------------------ */

interface Seen {
  endpoint: string
  key: string | undefined
  headers: IncomingHttpHeaders
  body: Record<string, unknown>
}

const VIDEO_ITEM = { id: 'a', title: 'Video', status: 'completed', kind: 'media', outputDir: 'D:\\x', filePath: 'D:\\x\\Video.mp4', downloadedBytes: 0 }

interface FakeAppOptions {
  /** This app's local key (another Windows user's Yakala has another one). Default KEY; read for every request, so a test may change it. */
  key?: string
  /** A Yakala from before the key (1.0.3): it proves no key and wants none. */
  old?: boolean
  /** Milliseconds an endpoint takes to answer; "reuse" is /v1/download asked with that mode, "download" the others. */
  delays?: Record<string, number>
  /** The port to listen on; default any free one. */
  port?: number
}

type FakeAnswer = (endpoint: string, key: string | undefined, body: Record<string, unknown>, port: number) => [number, unknown] | undefined

/**
 * A stand-in for the app that writes down what it is shown: which endpoint, with which key and body.
 * `answer` decides the reply; where it returns nothing the stand-in behaves like a current Yakala whose
 * key is `opts.key` (a ping with a nonce is answered with the proof of that key for the port it listens on),
 * or like 1.0.3 with `opts.old`.
 */
async function fakeApp(answer?: FakeAnswer, opts: FakeAppOptions = {}): Promise<{ port: number; seen: Seen[]; close: () => Promise<void> }> {
  const seen: Seen[] = []
  const current = (endpoint: string, key: string | undefined, body: Record<string, unknown>, port: number): [number, unknown] => {
    const appKey = opts.key ?? KEY
    if (!opts.old && key !== undefined && key !== appKey) return [403, { ok: false, error: { code: 'invalid-key', message: 'Invalid local key' } }]
    if (endpoint === 'ping') {
      const proof = !opts.old && typeof body.nonce === 'string' ? { proof: keyProof(appKey, port, body.nonce) } : {}
      return [200, { ok: true, app: 'yakala', version: opts.old ? '1.0.3' : '1.0.4', apiVersion: 'v1', ...proof }]
    }
    if (endpoint === 'probe') return [200, { ok: true, result: { type: 'video', info: videoInfo(URL_1) } }]
    if (endpoint === 'download' && body.mode === 'reuse') return [200, { ok: true, action: 'none' }]
    if (endpoint === 'download') return [200, { ok: true, action: 'queued', items: [{ id: 'a', title: 'Video', status: 'queued', duplicate: false }] }]
    if (endpoint !== 'items') return [200, { ok: true, stats: {}, recent: [] }]
    if (!opts.old && key !== appKey) return [403, { ok: false, error: { code: 'key-required', message: 'File paths need the local key (X-Yakala-Token)' } }]
    return [200, { ok: true, items: [VIDEO_ITEM], missing: [] }]
  }
  const http = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const endpoint = (req.url ?? '').replace('/v1/', '')
      const key = req.headers['x-yakala-token'] as string | undefined
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>
      seen.push({ endpoint, key, headers: req.headers, body })
      const port = req.socket.localPort ?? 0
      const [status, reply] = answer?.(endpoint, key, body, port) ?? current(endpoint, key, body, port)
      setTimeout(() => {
        if (!res.destroyed) res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(reply))
      }, opts.delays?.[endpoint === 'download' && body.mode === 'reuse' ? 'reuse' : endpoint] ?? 0)
    })
  })
  await new Promise<void>((done) => http.listen(opts.port ?? 0, '127.0.0.1', done))
  let closing: Promise<void> | undefined
  const close = (): Promise<void> =>
    (closing ??= new Promise<void>((done) => {
      http.close(() => done())
      http.closeAllConnections()
    }))
  cleanups.push(close)
  return { port: (http.address() as AddressInfo).port, seen, close }
}

/** The endpoints a stand-in was asked, and whether it was shown a key. */
const shown = (app: { seen: Seen[] }): Array<[string, boolean]> => app.seen.map((s) => [s.endpoint, s.key !== undefined])

/** A port that takes every connection and never answers (a hung program, or a Yakala that is stuck). */
async function hungPort(port = 0): Promise<number> {
  const sockets = new Set<Socket>()
  const tcp = createNetServer((s) => void sockets.add(s.on('error', () => undefined)))
  await new Promise<void>((done) => tcp.listen(port, '127.0.0.1', done))
  cleanups.push(
    () =>
      new Promise<void>((done) => {
        for (const s of sockets) s.destroy()
        tcp.close(() => done())
      })
  )
  return (tcp.address() as AddressInfo).port
}

describe('the local key', () => {
  test('where it is looked for: the data folder the app uses, a development build after the installed app', () => {
    const home = mkdtempSync(join(tmpdir(), 'yakala-mcp-appdata-'))
    cleanups.push(() => rmSync(home, { recursive: true, force: true }))
    expect(dataDirs({ APPDATA: home })).toEqual([join(home, 'Yakala'), join(home, 'Yakala-dev')])
    expect(dataDirs({ APPDATA: home, YAKALA_USER_DATA: 'D:\\profil' })).toEqual(['D:\\profil'])
    expect(dataDirs({})).toEqual([])
    expect(localKeys({})).toEqual([])
    expect(localKeys({ APPDATA: home })).toEqual([])

    mkdirSync(join(home, 'Yakala'))
    mkdirSync(join(home, 'Yakala-dev'))
    writeFileSync(join(home, 'Yakala-dev', 'api-token'), `${OTHER_KEY}\r\n`)
    expect(localKeys({ APPDATA: home })).toEqual([OTHER_KEY])
    writeFileSync(join(home, 'Yakala', 'api-token'), `${KEY}\n`)
    expect(localKeys({ APPDATA: home })).toEqual([KEY, OTHER_KEY])
    expect(localKeys({ APPDATA: home, YAKALA_USER_DATA: join(home, 'Yakala-dev') })).toEqual([OTHER_KEY])
    // Anything that is not a key is no key: a damaged file must not be shown to the app as one.
    for (const junk of ['', 'not a key', KEY.slice(1), `${KEY}0`, KEY.toUpperCase(), `${KEY}\n${KEY}`]) {
      writeFileSync(join(home, 'Yakala', 'api-token'), junk)
      expect(localKeys({ APPDATA: home }), junk.slice(0, 12)).toEqual([OTHER_KEY])
    }
    // The same key twice is one key.
    writeFileSync(join(home, 'Yakala', 'api-token'), OTHER_KEY)
    expect(localKeys({ APPDATA: home })).toEqual([OTHER_KEY])
  })

  test('it is shown where it is needed and not when looking for the app; it never reaches the AI app', async () => {
    const app = await fakeApp()
    const { call, sent } = bridgeOn([app.port])
    const res = await call('download', { url: URL_1, folder: 'D:\\x', wait_seconds: 5 })
    expect(res.data).toMatchObject({ downloads: [{ id: 'a', status: 'completed', file: 'D:\\x\\Video.mp4' }] })
    expect(app.seen.map((s) => [s.endpoint, s.key])).toEqual([
      ['ping', undefined], // is it this user's Yakala? It proves it has the key, without being shown it
      ['items', KEY], // may I learn file paths? asked before anything is queued
      ['download', KEY], // downloaded already? (mode "reuse": nothing is queued)
      ['probe', KEY], // one video, not a playlist?
      ['download', KEY],
      ['items', KEY]
    ])
    expect(app.seen[0].body).toEqual({ nonce: expect.stringMatching(/^[0-9a-f]{32}$/) })
    expect(app.seen.filter((s) => s.endpoint === 'download').map((s) => s.body.mode)).toEqual(['reuse', 'quick'])
    expect(app.seen[2].body).toEqual({ request: { url: URL_1, qualityId: 'compat-best', noPlaylist: true, outputDir: 'D:\\x' }, mode: 'reuse' })
    for (const s of app.seen) {
      expect(s.headers.origin).toBeUndefined()
      expect(s.headers['x-yakala-client']).toBe(`mcp/${BRIDGE_VERSION}`)
    }
    expect(JSON.stringify(sent)).not.toContain(KEY)
  })

  test('without a key a current Yakala is not asked to download at all: the error says what is missing', async () => {
    const app = await bootApp()
    const none = bridgeOn([app.port], { keys: () => [] })
    for (const args of [{ url: URL_1 }, { url: URL_1, folder: tmpdir() }]) {
      const res = await none.call('download', args)
      expect(res.isError).toBe(true)
      expect(res.text).toMatch(/wants its local key .* found none .*api-token/)
    }
    expect(manager.addCalls).toHaveLength(0)
    // Asking about a page needs no key, and neither does "is anything running?" …
    expect((await none.call('info', { url: URL_1 })).isError).toBe(false)
    expect((await none.call('status')).data).toEqual({ downloads: [], note: expect.stringMatching(/No downloads are running/) })
    // … but where a file is does.
    const where = await none.call('status', { ids: ['item-1'] })
    expect(where).toMatchObject({ isError: true, text: expect.stringMatching(/wants its local key/) })
  })

  test('a Yakala that does not have this user’s key is never shown one, and nothing is asked of it', async () => {
    const app = await bootApp()
    const stale = bridgeOn([app.port], { keys: () => [OTHER_KEY] })
    for (const tool of ['download', 'info'] as const) {
      const res = await stale.call(tool, { url: URL_1 })
      expect(res, tool).toMatchObject({ isError: true, text: expect.stringMatching(/^Yakala is not running in this Windows account \(.*another Windows user's.*\) and could not be started/) })
      expect(res.text).not.toContain(OTHER_KEY)
    }
    expect((await stale.call('status', { ids: ['item-1'] })).data).toEqual({ downloads: [], note: expect.stringMatching(/^Yakala is not running in this Windows account/) })
    expect(manager.addCalls).toHaveLength(0)
    expect(manager.probeCalls).toHaveLength(0)
    // The app refuses (and logs) every key that is not its own: it was never shown one.
    expect(logged.lines.filter((l) => /Invalid local key/.test(l))).toEqual([])
  })

  test('two profiles on one computer: only the key the app proves is shown', async () => {
    const app = await fakeApp()
    const { call } = bridgeOn([app.port], { keys: () => [OTHER_KEY, KEY] })
    expect((await call('download', { url: URL_1, wait_seconds: 5 })).isError).toBe(false)
    expect((await call('status', { ids: ['a'] })).isError).toBe(false)
    expect(app.seen.filter((s) => s.endpoint !== 'ping').map((s) => [s.endpoint, s.key === KEY ? 'right' : 'other'])).toEqual([
      ['items', 'right'],
      ['download', 'right'],
      ['probe', 'right'],
      ['download', 'right'],
      ['items', 'right'],
      ['items', 'right']
    ])
  })

  test('an app from before the key (1.0.3) proves none and wants none: it works for a user without a key file, and is never shown one', async () => {
    const old = await fakeApp(undefined, { old: true })
    const res = await bridgeOn([old.port], { keys: () => [] }).call('download', { url: URL_1, folder: 'D:\\x', wait_seconds: 5 })
    expect(res.data).toMatchObject({ downloads: [{ file: 'D:\\x\\Video.mp4' }] })
    expect(old.seen.map((s) => s.endpoint)).toEqual(['ping', 'items', 'probe', 'download', 'items'])
    expect(old.seen.every((s) => s.key === undefined)).toBe(true)
    // It does not know "reuse" (it would refuse the request): only the usual download was asked of it.
    expect(old.seen.filter((s) => s.endpoint === 'download').map((s) => s.body.mode)).toEqual(['quick'])
    // A user with a key file has a Yakala that proves it: a 1.0.3 that answers then is someone else's, and is not used.
    expect((await bridgeOn([old.port]).call('status', { ids: ['a'] })).data).toEqual({ downloads: [], note: expect.stringMatching(/^Yakala is not running in this Windows account/) })
    expect(old.seen.slice(5).map((s) => [s.endpoint, s.key])).toEqual([['ping', undefined]])
  })

  test('an app from before AI connections (no /v1/items) is not asked to download', async () => {
    const older = await fakeApp((endpoint) => (endpoint === 'items' ? [404, { ok: false, error: { code: 'not-found', message: 'Unknown endpoint' } }] : undefined), { old: true })
    const refused = await bridgeOn([older.port], { keys: () => [] }).call('download', { url: URL_1 })
    expect(refused).toMatchObject({ isError: true, text: expect.stringMatching(/too old for AI connections \(MCP\)/) })
    expect(older.seen.map((s) => s.endpoint)).toEqual(['ping', 'items'])
  })

  test('looking at a running download many times leaves no listener behind on the call', async () => {
    // The bridge makes one AbortController per tool call: collect them to look at their signals afterwards.
    const Original = globalThis.AbortController
    const made: AbortController[] = []
    globalThis.AbortController = class extends Original {
      constructor() {
        super()
        made.push(this)
      }
    }
    cleanups.push(() => void (globalThis.AbortController = Original))
    const app = await bootApp()
    const { call } = bridgeOn([app.port], { pollMs: 5 })
    let looks = 0
    const get = manager.get.bind(manager)
    manager.get = (id) => (looks++, get(id))
    later('item-1', { status: 'completed', filePath: 'D:\a.mp4' }, 600)
    const res = await call('download', { url: URL_1, wait_seconds: 20 })
    expect(res.data?.downloads?.[0]).toMatchObject({ status: 'completed' })
    expect(looks).toBeGreaterThan(20)
    expect(made).toHaveLength(1)
    // (Node's own listener for the last request goes a moment after its answer.)
    await expect.poll(() => getEventListeners(made[0].signal, 'abort').length).toBe(0)
  })
})

/* ------------------------------------------------------------------------------------ */
/* As a program over stdio                                                                */
/* ------------------------------------------------------------------------------------ */

const ELECTRON = join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
const runtimes: Array<[string, string, Record<string, string>]> = [['node', process.execPath, {}]]
if (existsSync(ELECTRON)) runtimes.push(['Electron as Node (how the installed Yakala.exe runs it)', ELECTRON, { ELECTRON_RUN_AS_NODE: '1' }])

describe.each(runtimes)('over stdio with %s', (_name, exe, extraEnv) => {
  function start(port: number, key: string | null = KEY): { child: ChildProcessWithoutNullStreams; lines: string[]; stderr: string[]; exit: Promise<number | null> } {
    // Its own data folder with the app's key file: the program must never read the real profile.
    const profile = mkdtempSync(join(tmpdir(), 'yakala-mcp-profile-'))
    cleanups.push(() => rmSync(profile, { recursive: true, force: true }))
    if (key !== null) writeFileSync(join(profile, 'api-token'), `${key}\n`)
    const child = spawn(exe, [SCRIPT], {
      env: { ...process.env, ...extraEnv, YAKALA_API_PORT: String(port), YAKALA_MCP_AUTOSTART: '0', YAKALA_USER_DATA: profile },
      windowsHide: true
    })
    const lines: string[] = []
    const stderr: string[] = []
    let buffer = ''
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      buffer += chunk
      const parts = buffer.split('\n')
      buffer = parts.pop() ?? ''
      lines.push(...parts)
    })
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => stderr.push(chunk))
    const exit = new Promise<number | null>((done) => child.on('exit', (code) => done(code)))
    cleanups.push(() => void child.kill())
    return { child, lines, stderr, exit }
  }
  const say = (child: ChildProcessWithoutNullStreams, message: unknown): void => void child.stdin.write(`${typeof message === 'string' ? message : JSON.stringify(message)}\n`)

  test('a whole conversation: handshake, tools, a download, and a clean exit when the client hangs up', async () => {
    const app = await bootApp()
    const { child, lines, stderr, exit } = start(app.port)
    const answerTo = async (id: number): Promise<Rpc> => {
      await expect.poll(() => lines.some((l) => (JSON.parse(l) as Rpc).id === id), { timeout: 20_000 }).toBe(true)
      return JSON.parse(lines.find((l) => (JSON.parse(l) as Rpc).id === id) as string) as Rpc
    }
    say(child, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } })
    expect((await answerTo(1)).result).toMatchObject({ protocolVersion: '2025-06-18', serverInfo: { name: 'yakala' } })
    say(child, { jsonrpc: '2.0', method: 'notifications/initialized' })
    say(child, { jsonrpc: '2.0', id: 2, method: 'tools/list' })
    expect(((await answerTo(2)).result?.tools as unknown[]).length).toBe(3)

    // Turkish characters survive both directions.
    later('item-1', { status: 'completed', title: 'Çığlık – İşte Güneş', filePath: 'D:\\Kurgu\\Çığlık – İşte Güneş.mp4' }, 500)
    say(child, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'download', arguments: { url: `${URL_1}&q=şöğü`, wait_seconds: 20 } } })
    const result = (await answerTo(3)).result as { isError: boolean; content: Array<{ text: string }> }
    expect(result.isError).toBe(false)
    expect(JSON.parse(result.content[0].text)).toEqual({
      downloads: [{ id: 'item-1', title: 'Çığlık – İşte Güneş', status: 'completed', file: 'D:\\Kurgu\\Çığlık – İşte Güneş.mp4' }]
    })
    expect(manager.addCalls[0][0].url).toBe(`${URL_1}&q=şöğü`)

    say(child, 'this is not JSON')
    await expect.poll(() => lines.some((l) => l.includes('-32700'))).toBe(true)

    // stdout carries protocol messages only, one JSON object per line; nothing on stderr.
    for (const line of lines) expect((JSON.parse(line) as Rpc).jsonrpc).toBe('2.0')
    expect(stderr.join('')).toBe('')
    // The key it read from the data folder went to the app only.
    expect(lines.join('\n')).not.toContain(KEY)
    child.stdin.end()
    expect(await exit).toBe(0)
  }, 60_000)

  test('waiting for a running download writes nothing to stderr; without the key file a clear error and nothing queued', async () => {
    const app = await bootApp()
    const { child, lines, stderr } = start(app.port)
    type Result = { isError: boolean; content: Array<{ text: string }> }
    const answerTo = async (from: string[], id: number): Promise<Result> => {
      await expect.poll(() => from.some((l) => (JSON.parse(l) as Rpc).id === id), { timeout: 30_000 }).toBe(true)
      return (JSON.parse(from.find((l) => (JSON.parse(l) as Rpc).id === id) as string) as Rpc).result as unknown as Result
    }
    say(child, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'download', arguments: { url: URL_1, wait_seconds: 3 } } })
    const waited = await answerTo(lines, 1)
    expect(waited.isError).toBe(false)
    expect(JSON.parse(waited.content[0].text)).toMatchObject({ downloads: [{ id: 'item-1', status: 'queued' }], note: expect.stringMatching(/Still downloading/) })
    expect(stderr.join('')).toBe('')

    const bare = start(app.port, null)
    say(bare.child, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'download', arguments: { url: `${URL_1}&n=2`, wait_seconds: 0 } } })
    const refused = await answerTo(bare.lines, 1)
    expect(refused.isError).toBe(true)
    expect(refused.content[0].text).toMatch(/local key/)
    expect(manager.addCalls).toHaveLength(1)
    expect(bare.stderr.join('')).toBe('')
  }, 90_000)
})

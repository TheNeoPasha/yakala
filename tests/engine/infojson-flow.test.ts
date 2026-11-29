/**
 * No second extraction, through the real queue and the real engine facade: the probe's yt-dlp -J output
 * starts the download (`--load-info-json`) for the Add dialog (probe, then a chosen row) and for the
 * quick flow (a link added without a row: the manager probes, applies the result and queues it).
 * A stand-in for the yt-dlp process prints a real (trimmed) YouTube -J and records each command line.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunHandle, RunOptions, RunResult } from '../../src/main/engine/ytdlp/run'
import type { Logger } from '../../src/main/contracts'
import type { CookieRecord, DownloadItem, EngineStatus } from '../../src/shared/types'

const SECRET = 'SIGTOKEN0123456789'
const FUTURE = Math.floor(Date.now() / 1000) + 6 * 3600
/** The real "Me at the zoo" -J, its format URLs signed (a token in the query) and expiring in 6 h. */
const PROBE_JSON = (() => {
  const j = JSON.parse(readFileSync(join(__dirname, '..', 'fixtures', 'ytdlp', 'youtube-zoo.json'), 'utf8')) as { formats: Array<{ url?: string }> }
  for (const f of j.formats) if (f.url) f.url = `${f.url.replace(/\/expire\/\d+/, `/expire/${FUTURE}`)}${f.url.includes('?') ? '&' : '?'}expire=${FUTURE}&sig=${SECRET}`
  return JSON.stringify(j)
})()

interface Call {
  args: string[]
  /** The info JSON handed to the download, as yt-dlp would read it. */
  infoText?: string
}
const calls: Call[] = []

vi.mock('../../src/main/engine/ytdlp/run', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/main/engine/ytdlp/run')>()
  return {
    ...real,
    run(opts: RunOptions): RunHandle {
      const call: Call = { args: opts.args }
      calls.push(call)
      const probe = opts.args.includes('-J')
      const i = opts.args.indexOf('--load-info-json')
      if (i >= 0) call.infoText = readFileSync(opts.args[i + 1], 'utf8')
      let finish!: (r: RunResult) => void
      const done = new Promise<RunResult>((r) => (finish = r))
      setTimeout(() => {
        const result = (stdout = ''): RunResult => ({ code: 0, signal: null, stdout, stderrTail: [], timedOut: false, aborted: false, killed: false, durationMs: 5 })
        if (probe) return finish(result(PROBE_JSON))
        const out = opts.args[opts.args.indexOf('-o') + 1] ?? ''
        const base = out.replace(/\.%\(ext\)s$/, '')
        // what yt-dlp prints: a warning naming a signed URL, the chosen format, the final file
        opts.onStderrLine?.(`WARNING: [youtube] retrying https://rr2---sn-x.googlevideo.com/videoplayback?expire=${FUTURE}&sig=${SECRET}`)
        opts.onStdoutLine?.('YKF {"format_id": "395+140", "ext": "mp4"}')
        writeFileSync(`${base}.mp4`, 'video')
        opts.onStdoutLine?.(`YKDONE ${JSON.stringify(`${base}.mp4`)}`)
        finish(result())
      }, 5)
      return { pid: undefined, done, kill: async () => {} }
    }
  }
})

const { createEngineWith } = await import('../../src/main/engine/ytdlp/facade')
const { createDownloadManagerWith } = await import('../../src/main/core/manager')
const { createSettingsStore } = await import('../../src/main/core/settings')
const { createRateLimiter } = await import('../../src/main/core/limiter')
const { DEFAULT_SETTINGS } = await import('../../src/shared/constants')

const root = mkdtempSync(join(tmpdir(), 'yakala-infoflow-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

/** Every line any part logged (engine and manager), to prove the JSON never reaches the log. */
const logged: string[] = []
const log: Logger = {
  debug: (...a) => void logged.push(a.map(String).join(' ')),
  info: (...a) => void logged.push(a.map(String).join(' ')),
  warn: (...a) => void logged.push(a.map(String).join(' ')),
  error: (...a) => void logged.push(a.map(String).join(' ')),
  child: () => log
}

const status: EngineStatus = { state: 'ready', components: [] }
const binaries = {
  init: async () => status,
  getStatus: () => status,
  update: async () => status,
  ready: async () => ({ ytdlp: 'yt-dlp.exe' }),
  current: () => ({ ytdlp: 'yt-dlp.exe' }),
  track: () => () => {},
  active: 0,
  processEnv: () => ({}),
  commonArgs: () => ({ jsRuntimeArgs: [], cacheDir: '' }),
  sweepRuntimeTemp: async () => {}
}

let n = 0
async function setup() {
  const dir = join(root, `m${++n}`)
  mkdirSync(dir, { recursive: true })
  const tempDir = join(dir, 'tmp')
  const engine = createEngineWith({ userDataDir: join(dir, 'user'), bundledBinDir: null, tempDir, log }, { binaries })
  await engine.init(() => {})
  const settings = createSettingsStore({ filePath: join(dir, 'settings.json'), defaults: { ...DEFAULT_SETTINGS, downloadDir: join(dir, 'Yakala') }, log })
  const manager = createDownloadManagerWith({ engine, settings, limiter: createRateLimiter(0), storePath: join(dir, 'downloads.json'), log })
  await manager.init()
  const finished = async (id: string): Promise<DownloadItem> => {
    for (let i = 0; i < 400; i++) {
      const item = manager.list().find((x) => x.id === id)
      if (item && ['completed', 'failed', 'canceled'].includes(item.status)) return item
      await new Promise((r) => setTimeout(r, 10))
    }
    throw new Error('timed out')
  }
  const infoFiles = (): string[] => (existsSync(tempDir) ? readdirSync(tempDir).filter((f) => f.startsWith('yk-info-')) : [])
  return { engine, manager, finished, infoFiles, dispose: () => engine.dispose() }
}

const probes = (): Call[] => calls.filter((c) => c.args.includes('-J'))
const downloads = (): Call[] => calls.filter((c) => !c.args.includes('-J'))

beforeEach(() => {
  calls.length = 0
  logged.length = 0
})

describe('the download starts from the probe’s info JSON', () => {
  it('quick flow: a youtu.be link added without a row is probed once, queued, and downloaded from that probe', async () => {
    const t = await setup()
    try {
      const [item] = await t.manager.add([{ url: 'https://youtu.be/jNQXAC9IVRw?si=shared-link', source: 'app' }])
      const done = await t.finished(item.id)
      expect(done.status).toBe('completed')
      // the manager rewrote the link (youtube.com/watch, the youtu.be one as the page): still the same request
      expect(done.request.url).toBe('https://www.youtube.com/watch?v=jNQXAC9IVRw')
      expect(probes()).toHaveLength(1)
      expect(downloads()).toHaveLength(1)
      const dl = downloads()[0]
      expect(dl.args).toContain('--load-info-json')
      expect(dl.args).not.toContain('--')
      expect(dl.infoText).toBe(PROBE_JSON)
      expect(dl.args[dl.args.indexOf('--extractor-args') + 1]).toBe('youtube:formats=dashy')
      // no cookies in it: kept (young) for another download of this video, inside the engine temp folder
      expect(t.infoFiles()).toHaveLength(1)
    } finally {
      await t.dispose()
    }
    expect(t.infoFiles()).toEqual([]) // quit deletes it
  })

  it('Add dialog: probe, then the chosen row (exact format ids) → from the same JSON', async () => {
    const t = await setup()
    try {
      const r = await t.manager.probe({ url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw' })
      expect(r.type).toBe('video')
      if (r.type !== 'video') return
      const row = r.info.qualities.find((q) => q.id === 'h240') ?? r.info.qualities[0]
      expect(row.formatSelector).toMatch(/^\d+(\+\d+)?\//)
      const [item] = await t.manager.add([{ url: r.info.url, kind: 'media', qualityId: row.id, formatSelector: row.formatSelector, title: r.info.title, source: 'app' }])
      expect((await t.finished(item.id)).status).toBe('completed')
      expect(probes()).toHaveLength(1)
      expect(downloads()[0].args).toContain('--load-info-json')
      expect(downloads()[0].args[downloads()[0].args.indexOf('-f') + 1]).toBe(row.formatSelector)
    } finally {
      await t.dispose()
    }
  })

  it('asked another way (the browser’s cookies now): the page is extracted again, not the cookie-less JSON used', async () => {
    const t = await setup()
    try {
      const r = await t.manager.probe({ url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw' })
      if (r.type !== 'video') throw new Error('expected a video')
      const cookies: CookieRecord[] = [{ name: 'SID', value: 'COOKIEVALUE42', domain: '.youtube.com', path: '/', secure: true, httpOnly: true }]
      const [item] = await t.manager.add([{ url: r.info.url, kind: 'media', qualityId: 'best', formatSelector: r.info.qualities[0].formatSelector, cookies, source: 'extension' }])
      expect((await t.finished(item.id)).status).toBe('completed')
      expect(downloads()[0].args).not.toContain('--load-info-json')
      expect(downloads()[0].args.slice(-2)).toEqual(['--', r.info.url])
    } finally {
      await t.dispose()
    }
  })

  it('probed with the browser’s cookies: that JSON serves the one download, is deleted right after, and nothing of it is logged', async () => {
    const t = await setup()
    try {
      const cookies: CookieRecord[] = [{ name: 'SID', value: 'COOKIEVALUE42', domain: '.youtube.com', path: '/', secure: true, httpOnly: true }]
      const [item] = await t.manager.add([{ url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw', cookies, source: 'extension' }])
      expect((await t.finished(item.id)).status).toBe('completed')
      expect(downloads()[0].args).toContain('--load-info-json')
      expect(t.infoFiles()).toEqual([])
      expect(logged.length).toBeGreaterThan(3)
      const all = logged.join('\n')
      expect(all).not.toContain(SECRET)
      expect(all).not.toContain('COOKIEVALUE42')
      expect(all).not.toContain('"formats"')
      expect(all).not.toContain('yk-info-')
    } finally {
      await t.dispose()
    }
  })
})

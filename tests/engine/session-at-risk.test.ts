/**
 * A site that complains ("too many requests", "are you a bot") to a request with the person's session is not asked
 * again by itself, nor in another way: that is how accounts get locked. The queue's half of this rule is in
 * core/manager.ts (tests/core/manager-take.test.ts), the engine's is here: the other ways a run falls back to, the look
 * before a download, the probe. Every case also runs without a session, where nothing is asked less than before.
 * A stand-in for the yt-dlp process says, byte for byte, what the real one says.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HttpEngine, HttpProbeResult } from '../../src/main/contracts'
import type { RunHandle, RunOptions, RunResult } from '../../src/main/engine/ytdlp/run'
import type { CookieRecord, DownloadItem, EngineStatus, ProbeRequest } from '../../src/shared/types'

interface Step {
  /** stderr as it came out of the real program. */
  err?: string
  /** What -J prints. */
  json?: object
  /** It got past the page: the chosen format was printed. */
  chose?: boolean
  code: number
}
interface Call {
  args: string[]
  /** The cookies it was given. */
  jar?: string
}
const script: Step[] = []
const calls: Call[] = []

vi.mock('../../src/main/engine/ytdlp/run', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/main/engine/ytdlp/run')>()
  const { LineSplitter } = await import('../../src/main/engine/ytdlp/lines')
  return {
    ...real,
    run(opts: RunOptions): RunHandle {
      const jar = opts.args.indexOf('--cookies')
      calls.push({ args: opts.args, ...(jar >= 0 ? { jar: readFileSync(opts.args[jar + 1], 'utf8') } : {}) })
      const step = script.shift() ?? { code: 0, chose: true }
      const stderrTail: string[] = []
      const lines = new LineSplitter((l) => void (l && stderrTail.push(l)))
      lines.push(Buffer.from(step.err ?? ''))
      lines.end()
      let finish!: (r: RunResult) => void
      const done = new Promise<RunResult>((r) => (finish = r))
      setTimeout(() => {
        if (step.chose) opts.onStdoutLine?.('YKF {"format_id": "399+251", "ext": "mkv"}')
        for (const l of stderrTail) opts.onStderrLine?.(l)
        const out = opts.args.indexOf('-o')
        if (step.code === 0 && out >= 0) {
          const file = opts.args[out + 1].replace(/\.%\(ext\)s$/, '.mkv')
          writeFileSync(file, 'video')
          opts.onStdoutLine?.(`YKDONE ${JSON.stringify(file)}`)
        }
        finish({ code: step.code, signal: null, stdout: step.json ? JSON.stringify(step.json) : '', stderrTail, timedOut: false, aborted: false, killed: false, durationMs: 5 })
      }, 2)
      return { pid: undefined, done, kill: async () => {} }
    }
  }
})

const { createEngineWith } = await import('../../src/main/engine/ytdlp/facade')
const { createDownloadManagerWith } = await import('../../src/main/core/manager')
const { createSettingsStore } = await import('../../src/main/core/settings')
const { createRateLimiter } = await import('../../src/main/core/limiter')
const { mapYtDlpError } = await import('../../src/main/engine/ytdlp/errors')
const { DEFAULT_SETTINGS } = await import('../../src/shared/constants')
const { mediaItem, recorder, testLog } = await import('./helpers/engine')

/** A piece refused as often as yt-dlp asks for it; the '\r' is its own. */
const PIECE = 'ERROR: \r[download] Got error: HTTP Error 429: Too Many Requests. Giving up after 10 retries\r\nERROR: fragment 3 not found, unable to continue\r\n'
const WHOLE = 'ERROR: unable to download video data: HTTP Error 429: Too Many Requests\r\n'
const BOT = 'ERROR: [youtube] jNQXAC9IVRw: Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for the authentication.\r\n'
const PAGE = 'ERROR: [generic] Unable to download webpage: HTTP Error 429: Too Many Requests (caused by <HTTPError 429: Too Many Requests>)\r\n'
const FORBIDDEN = 'ERROR: \r[download] Got error: HTTP Error 403: Forbidden. Giving up after 10 retries\r\nERROR: fragment 3 not found, unable to continue\r\n'
const NO_VIDEO = 'ERROR: Unsupported URL: https://www.site.test/haber\r\n'

const YT = 'https://www.youtube.com/watch?v=jNQXAC9IVRw'
const cookie = (domain: string): CookieRecord => ({ domain, name: 'session', value: 'SECRET', path: '/', secure: true, httpOnly: true, hostOnly: !domain.startsWith('.') })
const OWN = [cookie('.youtube.com')]

const root = mkdtempSync(join(tmpdir(), 'yakala-session-'))
afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }))
beforeEach(() => {
  script.length = 0
  calls.length = 0
})

let n = 0
function setup(http?: HttpEngine) {
  const dir = join(root, `t${++n}`)
  mkdirSync(dir)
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
  const engine = createEngineWith({ userDataDir: join(dir, 'user'), bundledBinDir: null, tempDir: join(dir, 'tmp'), log: testLog }, { binaries, httpEngine: http })
  return { dir, engine, settings: { ...DEFAULT_SETTINGS, downloadDir: dir } }
}

const has = (c: Call, flag: string): boolean => c.args.includes(flag)
const value = (c: Call, flag: string): string => c.args[c.args.indexOf(flag) + 1]
const probes = (): Call[] => calls.filter((c) => has(c, '-J'))
const downloads = (): Call[] => calls.filter((c) => !has(c, '-J'))
const asked = (list: Call[]): string[] => list.map((c) => c.args[c.args.length - 1])

describe('what yt-dlp says about a piece it was refused', () => {
  const gone = (why: string): string[] => ['ERROR: ', `[download] Got error: ${why}. Giving up after 10 retries`]
  const NO_PIECE = 'ERROR: fragment 3 not found, unable to continue'
  const code = (lines: string[]): string => mapYtDlpError(lines, 1).code

  it('its last word, "fragment 3 not found", does not mean that the video is gone: what the site said stands before it', () => {
    expect(PIECE.split(/[\r\n]+/).filter(Boolean)).toEqual([...gone('HTTP Error 429: Too Many Requests'), NO_PIECE])
    expect(code([...gone('HTTP Error 429: Too Many Requests'), NO_PIECE])).toBe('rate-limited')
    expect(code([...gone('HTTP Error 403: Forbidden'), NO_PIECE])).toBe('login-required')
    expect(code([...gone('HTTP Error 404: Not Found'), NO_PIECE])).toBe('not-found')
    expect(code([...gone('The read operation timed out'), NO_PIECE])).toBe('network')
    expect(code([NO_PIECE])).toBe('network')
    // Several at once: the complaint counts.
    expect(code([...gone('HTTP Error 429: Too Many Requests'), ...gone('The read operation timed out'), NO_PIECE])).toBe('rate-limited')
  })

  it('only what the run failed with counts: no refused subtitle, no attempt that was repeated', () => {
    const subtitle = "WARNING: Unable to download video subtitles for 'tr': HTTP Error 429: Too Many Requests"
    expect(code([subtitle, NO_PIECE])).toBe('network')
    expect(code([subtitle, ...gone('The read operation timed out')])).toBe('network')
    expect(code(['[download] Got error: HTTP Error 429: Too Many Requests. Retrying fragment 3 (1/10)...', NO_PIECE])).toBe('network')
    expect(code([...gone('HTTP Error 429: Too Many Requests'), 'ERROR: unable to write data: [Errno 28] No space left on device'])).toBe('disk-full')
  })
})

describe('a download', () => {
  /** Adds what the probe of a video leaves behind (its plan and its details), as the Add dialog does. */
  async function probed(t: ReturnType<typeof setup>, cookies?: CookieRecord[]): Promise<string> {
    const far = Math.floor(Date.now() / 1000) + 6 * 3600
    const json = JSON.parse(readFileSync(join(__dirname, '..', 'fixtures', 'ytdlp', 'youtube-zoo.json'), 'utf8').replace(/\/expire\/\d+/g, `/expire/${far}`)) as object
    script.push({ json, code: 0 })
    const r = await t.engine.probe({ url: YT, cookies, noPlaylist: true }, t.settings)
    if (r.type !== 'video') throw new Error(JSON.stringify(r))
    calls.length = 0
    return r.info.qualities[0].formatSelector!
  }
  function start(t: ReturnType<typeof setup>, over: { url?: string; formatSelector?: string; engineState?: Record<string, unknown>; cookies?: CookieRecord[] }) {
    const cb = recorder()
    const item = mediaItem({ url: over.url ?? YT, qualityId: 'best', formatSelector: over.formatSelector }, t.dir, over.engineState ? { engineState: over.engineState } : {})
    const task = t.engine.start(item, { settings: t.settings, limiter: createRateLimiter(0), cookies: over.cookies }, cb)
    return { done: task.done, cb }
  }

  it.each([
    ['a piece', PIECE],
    ['the whole file', WHOLE]
  ])('YouTube, %s refused: with a session it ends there, and the person’s next try goes the gentler way', async (_, err) => {
    const t = setup()
    const formatSelector = await probed(t, OWN)
    script.push({ chose: true, err, code: 1 })
    const first = start(t, { formatSelector, cookies: OWN })
    await expect(first.done).rejects.toMatchObject({ code: 'rate-limited' })
    expect(calls).toHaveLength(1)
    expect(has(calls[0], '--load-info-json')).toBe(true)
    expect(calls[0].jar).toContain('SECRET')
    expect(first.cb.engineState).toMatchObject({ yt: 'plain' })

    // …and once more, and once more: one request each, never the fast way again.
    script.push({ chose: true, err: WHOLE, code: 1 }, { chose: true, err: WHOLE, code: 1 })
    const second = start(t, { formatSelector, cookies: OWN, engineState: first.cb.engineState })
    await expect(second.done).rejects.toMatchObject({ code: 'rate-limited' })
    const third = start(t, { formatSelector, cookies: OWN, engineState: second.cb.engineState })
    await expect(third.done).rejects.toMatchObject({ code: 'rate-limited' })
    expect(calls).toHaveLength(3)
    expect(calls.map((c) => value(c, '-N'))).toEqual(['4', '1', '1'])
    expect(calls.map((c) => has(c, '--force-ipv4'))).toEqual([false, false, true])
    expect(third.cb.engineState).toMatchObject({ yt: 'ipv4' })
  })

  it.each([
    ['a piece', PIECE],
    ['the whole file', WHOLE]
  ])('YouTube, %s refused: without a session every way is tried, as ever', async (_, err) => {
    const t = setup()
    const formatSelector = await probed(t)
    for (let i = 0; i < 4; i++) script.push({ chose: true, err, code: 1 })
    const { done, cb } = start(t, { formatSelector })
    await expect(done).rejects.toMatchObject({ code: 'rate-limited' })
    // The probe's addresses, the page, one connection, IPv4.
    expect(calls.map((c) => [has(c, '--load-info-json'), value(c, '-N'), has(c, '--force-ipv4')])).toEqual([
      [true, '4', false],
      [false, '4', false],
      [false, '1', false],
      [false, '1', true]
    ])
    expect(cb.engineState).toMatchObject({ yt: 'ipv4' })
  })

  it('YouTube, refused for another reason (403): every way is tried, also with a session', async () => {
    const t = setup()
    const formatSelector = await probed(t, OWN)
    script.push({ chose: true, err: FORBIDDEN, code: 1 }, { chose: true, err: FORBIDDEN, code: 1 })
    const { done, cb } = start(t, { formatSelector, cookies: OWN })
    await done
    expect(calls.map((c) => value(c, '-N'))).toEqual(['4', '4', '1'])
    expect(cb.engineState).toMatchObject({ yt: 'plain' })
  })

  it('a check for bots on the page: the way it fetches is not what it was about', async () => {
    const t = setup()
    script.push({ err: BOT, code: 1 })
    const { done, cb } = start(t, { cookies: OWN })
    await expect(done).rejects.toMatchObject({ code: 'rate-limited' })
    expect(calls).toHaveLength(1)
    expect(cb.engineState).toMatchObject({ yt: 'dashy' })
  })

  describe('a row from the picker whose details are gone (Yakala was started again): the page is read for its container first', () => {
    const url = 'https://www.site.test/v/1'
    const row = { url, formatSelector: 'hd+a/bv*+ba/b' }
    it('with a session the answer "too many requests" is the download’s', async () => {
      const t = setup()
      script.push({ err: PAGE, code: 1 })
      const { done, cb } = start(t, { ...row, cookies: [cookie('www.site.test')] })
      await expect(done).rejects.toMatchObject({ code: 'rate-limited', detail: expect.stringContaining('429') as string })
      expect([probes().length, downloads().length]).toEqual([1, 0])
      expect(cb.engineState, 'nothing was begun').toBeUndefined()
    })
    it('without one, or for another reason, the download itself is tried', async () => {
      const t = setup()
      script.push({ err: PAGE, code: 1 })
      await start(t, row).done
      expect([probes().length, downloads().length]).toEqual([1, 1])
      script.push({ err: 'ERROR: [generic] Unable to download webpage: The read operation timed out\r\n', code: 1 })
      await start(t, { ...row, cookies: [cookie('www.site.test')] }).done
      expect([probes().length, downloads().length]).toEqual([2, 2])
    })
  })

  it('through the real queue: one run with a session, everything and the automatic retries without', async () => {
    const t = setup()
    const settings = createSettingsStore({ filePath: join(t.dir, 'settings.json'), defaults: { ...DEFAULT_SETTINGS, downloadDir: t.dir }, log: testLog })
    const manager = createDownloadManagerWith({ engine: t.engine, settings, limiter: createRateLimiter(0), storePath: join(t.dir, 'downloads.json'), log: testLog }, { autoRetryDelaysMs: [5, 5] })
    await manager.init()
    const failed = async (id: string): Promise<DownloadItem> => {
      await vi.waitFor(() => expect(manager.get(id)?.status).toBe('failed'), { timeout: 10_000 })
      return manager.get(id)!
    }
    try {
      const media = { kind: 'media' as const, qualityId: 'best', source: 'extension' as const, noPlaylist: true }
      for (let i = 0; i < 12; i++) script.push({ chose: true, err: PIECE, code: 1 })
      const [own] = await manager.add([{ url: YT, ...media, title: 'Klip', cookies: OWN }])
      expect((await failed(own.id)).error?.code).toBe('rate-limited')
      await new Promise((r) => setTimeout(r, 60))
      expect(calls).toHaveLength(1)
      const [plain] = await manager.add([{ url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ', ...media, title: 'Film' }])
      expect((await failed(plain.id)).error?.code).toBe('rate-limited')
      // Three ways at the first start; the last way goes on at each of the two retries.
      expect(calls.slice(1).map((c) => [value(c, '-N'), has(c, '--force-ipv4')])).toEqual([
        ['4', false],
        ['1', false],
        ['1', true],
        ['1', true],
        ['1', true]
      ])
    } finally {
      await manager.dispose()
    }
  })
})

describe('the look at a link', () => {
  const PAGE_URL = 'https://www.site.test/haber'
  const OWN_SITE = [cookie('.site.test')]
  const FILM = { id: 'f', title: 'Film', extractor: 'generic', extractor_key: 'Generic', formats: [{ format_id: 'hd', ext: 'mp4', protocol: 'https', url: 'https://cdn.test/f.mp4', vcodec: 'avc1.640028', acodec: 'mp4a.40.2', width: 1920, height: 1080 }] }

  /** An HTTP engine whose looks are answered by `answer`, with what they carried. */
  function http(answer: (url: string) => Partial<HttpProbeResult>): HttpEngine & { looks: Array<[string, boolean]> } {
    const looks: Array<[string, boolean]> = []
    return {
      looks,
      async probe(url, opts) {
        looks.push([url, !!opts?.cookies?.length])
        return { status: 200, finalUrl: url, isFile: false, isHtml: false, ...answer(url) }
      },
      start() {
        throw new Error('not here')
      },
      async discard() {},
      async dispose() {}
    }
  }
  const tooMany = { status: 429 }
  const page = { isHtml: true }
  const file = (url: string): Partial<HttpProbeResult> => ({ isFile: true, file: { url, filename: 'film.mp4', size: 1234, resumable: true } })
  const look = async (h: HttpEngine, req: Partial<ProbeRequest>): Promise<string> => {
    const t = setup(h)
    const r = await t.engine.probe({ url: PAGE_URL, ...req }, t.settings)
    return r.type === 'error' ? r.error.code : r.type
  }

  it('refused with the session: yt-dlp does not ask the same address with it once more', async () => {
    const h = http(() => tooMany)
    expect(await look(h, { cookies: OWN_SITE })).toBe('rate-limited')
    expect(h.looks).toEqual([[PAGE_URL, true]])
    expect(calls).toEqual([])
  })

  it('refused without a session, or with one that is not for the address that refused: yt-dlp tries, as ever', async () => {
    script.push({ json: FILM, code: 0 }, { json: FILM, code: 0 }, { json: FILM, code: 0 })
    expect(await look(http(() => tooMany), {})).toBe('video')
    expect(await look(http(() => tooMany), { cookies: [cookie('.other.test')] })).toBe('video')
    expect(await look(http(() => ({ ...tooMany, finalUrl: 'https://elsewhere.test/x' })), { cookies: OWN_SITE })).toBe('video')
    expect(calls).toHaveLength(3)
  })

  it('refused in another way (a server error, a sign-in): yt-dlp tries, also with the session', async () => {
    script.push({ json: FILM, code: 0 }, { json: FILM, code: 0 })
    expect(await look(http(() => ({ status: 503 })), { cookies: OWN_SITE })).toBe('video')
    expect(await look(http(() => ({ status: 403 })), { cookies: OWN_SITE })).toBe('video')
    expect(calls).toHaveLength(2)
  })

  it('a page that wants to see a browser, with 429: that is what is said', async () => {
    const h = http(() => ({ ...tooMany, refusal: 'browser-check' }))
    expect(await look(h, { cookies: OWN_SITE })).toBe('browser-check')
    expect(calls).toEqual([])
  })

  describe('the streams the browser played, after the page was refused', () => {
    const own = 'https://media.site.test/own.mp4'
    const ownList = 'https://media.site.test/own.m3u8'
    const other = 'https://cdn.test/other.mp4'
    const otherList = 'https://cdn.test/other.m3u8'
    const candidates = [
      { url: own, kind: 'video' as const, size: 9 },
      { url: ownList, kind: 'hls' as const },
      { url: other, kind: 'video' as const, size: 5 },
      { url: otherList, kind: 'hls' as const }
    ]

    it.each([
      ['by the look', () => tooMany, 0],
      ['when yt-dlp read it', () => page, 1]
    ])('with the session (%s): only what gets nothing of it, and without it', async (_, atPage, pageRuns) => {
      const h = http((url) => (url === PAGE_URL ? atPage() : url === other ? file(url) : tooMany))
      if (pageRuns) script.push({ err: PAGE, code: 1 })
      script.push({ err: NO_VIDEO, code: 1 })
      expect(await look(h, { cookies: OWN_SITE, candidates })).toBe('file')
      expect(h.looks).toEqual([
        [PAGE_URL, true],
        [other, false]
      ])
      expect(asked(calls)).toEqual([...(pageRuns ? [PAGE_URL] : []), otherList])
      expect(calls.at(-1)!.jar).toBeUndefined()
    })

    it('with the session, and nothing is left to ask: the site’s answer', async () => {
      script.push({ err: PAGE, code: 1 })
      expect(await look(http(() => page), { cookies: OWN_SITE, candidates: candidates.slice(0, 2) })).toBe('rate-limited')
      expect(asked(calls)).toEqual([PAGE_URL])
    })

    it('without a session: all of them, as ever', async () => {
      const h = http((url) => (url === PAGE_URL ? page : tooMany))
      script.push({ err: PAGE, code: 1 }, ...Array.from({ length: 4 }, () => ({ err: NO_VIDEO, code: 1 })))
      expect(await look(h, { candidates })).toBe('rate-limited')
      expect(h.looks.map(([u]) => u)).toEqual([PAGE_URL, own, other])
      expect(asked(calls)).toEqual([PAGE_URL, ownList, otherList, own, other])
    })
  })

  describe('a stream that is refused itself, on a page without a video', () => {
    const first = 'https://media.site.test/1.mp4'
    const second = 'https://media.site.test/2.mp4'
    const other = 'https://cdn.test/3.mp4'
    const candidates = [
      { url: first, kind: 'video' as const, size: 9 },
      { url: second, kind: 'video' as const, size: 8 },
      { url: other, kind: 'video' as const, size: 7 }
    ]
    it('with the session: neither it nor the next one of that site is asked again', async () => {
      const h = http((url) => (url === PAGE_URL ? page : url === other ? file(url) : tooMany))
      script.push({ err: NO_VIDEO, code: 1 })
      expect(await look(h, { cookies: OWN_SITE, candidates })).toBe('file')
      expect(h.looks).toEqual([
        [PAGE_URL, true],
        [first, true],
        [other, false]
      ])
      expect(asked(calls)).toEqual([PAGE_URL])
    })
    it('with the session, refused when yt-dlp asked: the same', async () => {
      const h = http((url) => (url === PAGE_URL ? page : url === other ? file(url) : { status: 403 }))
      script.push({ err: NO_VIDEO, code: 1 }, { err: PAGE, code: 1 })
      expect(await look(h, { cookies: OWN_SITE, candidates })).toBe('file')
      expect(h.looks.map(([u]) => u)).toEqual([PAGE_URL, first, other])
      expect(asked(calls)).toEqual([PAGE_URL, first])
    })
    it('without a session: each is asked in both ways, as ever', async () => {
      const h = http((url) => (url === PAGE_URL ? page : tooMany))
      for (let i = 0; i < 4; i++) script.push({ err: i ? PAGE : NO_VIDEO, code: 1 })
      expect(await look(h, { candidates })).toBe('unsupported')
      expect(h.looks.map(([u]) => u)).toEqual([PAGE_URL, first, second, other])
      expect(asked(calls)).toEqual([PAGE_URL, first, second, other])
    })
  })

  it('a channel: refused with the session, its address without the tab is not asked as well', async () => {
    const channel = 'https://www.youtube.com/@NatGeo'
    script.push({ err: PAGE, code: 1 })
    expect(await look(http(() => page), { url: channel, cookies: OWN })).toBe('rate-limited')
    expect(asked(calls)).toEqual([`${channel}/videos`])
    script.push({ err: PAGE, code: 1 }, { err: PAGE, code: 1 })
    expect(await look(http(() => page), { url: channel })).toBe('rate-limited')
    expect(asked(calls.slice(1))).toEqual([`${channel}/videos`, channel])
  })
})

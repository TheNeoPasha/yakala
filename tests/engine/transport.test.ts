/**
 * How a YouTube download fetches (download.ts, YouTubeTransport): 10 MiB range fragments ("dashy")
 * several at a time from the probe's info JSON (the page once more when that run fails), then —
 * once each, on HTTP 403 / 429 or fragments that could not be fetched — whole formats over one
 * connection, then IPv4. A stand-in for the yt-dlp process records every command line and answers
 * as the script says.
 */
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SubtitleOptions } from '../../src/shared/types'
import type { RunHandle, RunOptions, RunResult } from '../../src/main/engine/ytdlp/run'

/** One scripted yt-dlp run: what it prints (stdout, stderr), whether it writes the file, its exit code. */
interface Step {
  out?: string[]
  err?: string[]
  file?: boolean
  /** Files this run leaves next to the video (suffixes after the base). */
  leaves?: string[]
  code: number
}
const script: Step[] = []
const calls: string[][] = []

vi.mock('../../src/main/engine/ytdlp/run', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/main/engine/ytdlp/run')>()
  return {
    ...real,
    run(opts: RunOptions): RunHandle {
      calls.push(opts.args)
      const step = script.shift() ?? { code: 0, file: true }
      const out = opts.args[opts.args.indexOf('-o') + 1] ?? ''
      const base = out.replace(/\.%\(ext\)s$/, '')
      let finish!: (r: RunResult) => void
      const done = new Promise<RunResult>((r) => (finish = r))
      setTimeout(() => {
        for (const l of step.out ?? []) opts.onStdoutLine?.(l.replace('[base]', base.replace(/\\/g, '\\\\')))
        for (const l of step.err ?? []) opts.onStderrLine?.(l)
        for (const s of step.leaves ?? []) writeFileSync(`${base}${s}`, 'x')
        if (step.file) writeFileSync(`${base}.mkv`, 'video')
        finish({ code: step.code, signal: null, stdout: '', stderrTail: step.err ?? [], timedOut: false, aborted: false, killed: false, durationMs: 5 })
      }, 5)
      return { pid: undefined, done, kill: async () => {} }
    }
  }
})

const { createMediaTask, nextTransport, transportFailure } = await import('../../src/main/engine/ytdlp/download')
const { createRateLimiter } = await import('../../src/main/core/limiter')
const { DEFAULT_SETTINGS, youtubeConnections } = await import('../../src/shared/constants')

const root = mkdtempSync(join(tmpdir(), 'yakala-transport-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))
let dir = ''
let n = 0
const infoFile = join(root, 'yk-info-test.json')
writeFileSync(infoFile, '{}')
let released = 0
let discarded = 0
let offered: Array<{ urls: ReadonlyArray<string | undefined>; fingerprint: string; ids: readonly string[] }> = []
const lines: string[] = []

beforeEach(() => {
  dir = join(root, `t${++n}`)
  mkdirSync(dir)
  script.length = 0
  calls.length = 0
  released = 0
  discarded = 0
  offered = []
  lines.length = 0
})

const log = {
  debug() {},
  info: (...a: unknown[]) => void lines.push(a.join(' ')),
  warn: (...a: unknown[]) => void lines.push(a.join(' ')),
  error() {},
  child() {
    return log
  }
}

function deps(withInfo = true) {
  return {
    binaries: {
      ready: async () => ({ ytdlp: 'yt-dlp.exe' }),
      current: () => ({ ytdlp: 'yt-dlp.exe' }),
      track: () => () => {},
      processEnv: () => ({}),
      commonArgs: () => ({ jsRuntimeArgs: [], cacheDir: '' })
    },
    log,
    tempDir: root,
    reserve: () => () => {},
    reserved: () => new Set<string>(),
    infoJson: (urls: ReadonlyArray<string | undefined>, fingerprint: string, ids: readonly string[]) => {
      offered.push({ urls, fingerprint, ids })
      return withInfo ? { path: infoFile, release: async () => void released++, discard: async () => void discarded++ } : undefined
    }
  } as unknown as Parameters<typeof createMediaTask>[0]
}

const YT = 'https://www.youtube.com/watch?v=jNQXAC9IVRw'
function start(opts: { url?: string; engineState?: Record<string, unknown>; limit?: number; withInfo?: boolean; connections?: number; subtitles?: SubtitleOptions } = {}) {
  const item = {
    id: `y${n}`,
    kind: 'media' as const,
    status: 'queued' as const,
    request: { url: opts.url ?? YT, qualityId: 'best', formatSelector: '399+251/bv*+ba/b', source: 'app' as const, subtitles: opts.subtitles },
    title: 'Klip',
    outputDir: dir,
    progress: { downloadedBytes: 0 },
    createdAt: 1,
    updatedAt: 1,
    ...(opts.engineState ? { engineState: opts.engineState } : {})
  }
  const states: Array<Record<string, unknown>> = []
  const cb = { onProgress() {}, onStatus() {}, onMeta() {}, onEngineState: (s: Record<string, unknown>) => void states.push(s) }
  const settings = { ...DEFAULT_SETTINGS, downloadDir: dir, connections: opts.connections ?? DEFAULT_SETTINGS.connections }
  const task = createMediaTask(deps(opts.withInfo !== false), item, { settings, limiter: createRateLimiter(opts.limit ?? 0) }, cb)
  return { done: task.done, states }
}

const flag = (args: string[], name: string): string | undefined => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const FORMAT = 'YKF {"format_id": "399+251", "ext": "mkv"}'
const DONE = 'YKDONE "[base].mkv"'

describe('YouTube: fragments from the probe’s info JSON, then the fallbacks', () => {
  test('a fresh download starts from the info JSON with 10 MiB fragments, -N 4 and the YouTube guards', async () => {
    script.push({ out: [FORMAT, DONE], file: true, code: 0 })
    const { done, states } = start()
    const r = await done
    expect(r.filePath).toBe(join(dir, 'Klip.mkv'))
    const a = calls[0]
    expect(flag(a, '--load-info-json')).toBe(infoFile)
    expect(a).not.toContain('--')
    expect(flag(a, '--extractor-args')).toBe('youtube:formats=dashy')
    expect(flag(a, '-N')).toBe('4')
    expect(a).toContain('--abort-on-unavailable-fragments')
    expect(a).not.toContain('--throttled-rate')
    expect(a).not.toContain('--force-ipv4')
    expect(states[0]).toMatchObject({ yt: 'dashy' })
    // Asked for exactly this link and the selector's ids; given back once yt-dlp has read it.
    expect(offered).toHaveLength(1)
    expect(offered[0].urls).toEqual([YT])
    expect(offered[0].ids).toEqual(['399', '251'])
    expect(offered[0].fingerprint).toMatch(/^[0-9a-f]{64}$/)
    expect(released).toBe(1)
    expect(discarded).toBe(0)
    expect(lines.some((l) => /youtube:dashy from the probe’s info JSON/.test(l))).toBe(true)
  })

  test('HTTP 403 while downloading: the stored URLs are dropped and the page read once (fragments still), then whole formats over one connection, then IPv4', async () => {
    const forbidden = ['ERROR: unable to download video data: HTTP Error 403: Forbidden']
    for (let i = 0; i < 3; i++) script.push({ out: [FORMAT], err: forbidden, code: 1 })
    script.push({ out: [FORMAT, DONE], file: true, code: 0 })
    const { done, states } = start()
    await done
    expect(calls).toHaveLength(4)
    const [first, second, third, fourth] = calls
    expect(flag(first, '--load-info-json')).toBe(infoFile)
    expect(discarded).toBe(1)
    // the page instead of the stored URLs, the same way otherwise (fragments, -N 4)
    expect(second).not.toContain('--load-info-json')
    expect(second.slice(-2)).toEqual(['--', YT])
    expect(flag(second, '--extractor-args')).toBe('youtube:formats=dashy')
    expect(flag(second, '-N')).toBe('4')
    // plain: no fragments, one connection
    expect(third).not.toContain('--extractor-args')
    expect(flag(third, '-N')).toBe('1')
    expect(third).not.toContain('--load-info-json')
    expect(third.slice(-2)).toEqual(['--', YT])
    expect(third).not.toContain('--force-ipv4')
    // ipv4: the same over IPv4
    expect(fourth).toContain('--force-ipv4')
    expect(flag(fourth, '-N')).toBe('1')
    expect(fourth.slice(-2)).toEqual(['--', YT])
    expect(offered).toHaveLength(1) // only the first run took the JSON
    expect(states.map((s) => s.yt).filter((v, i, all) => v !== all[i - 1])).toEqual(['dashy', 'plain', 'ipv4'])
    expect(lines.filter((l) => /^again /.test(l))).toHaveLength(3)
  })

  test('each way is tried once: after the page, whole formats and IPv4, a fourth refusal is the error', async () => {
    for (let i = 0; i < 4; i++) script.push({ out: [FORMAT], err: ['ERROR: unable to download video data: HTTP Error 429: Too Many Requests'], code: 1 })
    const { done } = start()
    await expect(done).rejects.toMatchObject({ code: 'rate-limited' })
    expect(calls).toHaveLength(4)
  })

  test('fragments that could not be fetched fall back too', async () => {
    script.push({ out: [FORMAT], err: ['ERROR: fragment 3 not found, unable to continue'], code: 1 })
    script.push({ out: [FORMAT, DONE], file: true, code: 0 })
    await start({ withInfo: false }).done
    expect(calls).toHaveLength(2)
    expect(calls[1]).not.toContain('--extractor-args')
  })

  test('no fallback for what fewer connections cannot fix: a bot check before any format was chosen, a full disk', async () => {
    script.push({ err: ['ERROR: [youtube] jNQXAC9IVRw: Sign in to confirm you’re not a bot. Use --cookies-from-browser'], code: 1 })
    await expect(start({ withInfo: false }).done).rejects.toMatchObject({ code: 'rate-limited' })
    expect(calls).toHaveLength(1)
    // a full disk: not the page again either
    script.push({ out: [FORMAT], err: ['ERROR: [Errno 28] No space left on device'], code: 1 })
    await expect(start().done).rejects.toMatchObject({ code: 'disk-full' })
    expect(calls).toHaveLength(2)
    expect(discarded).toBe(0)
  })

  test('a resume goes on the way it went: a fallback state stays without fragments, a state from before dashy too', async () => {
    const st = { v: 1, engine: 'ytdlp', outputDir: dir, base: 'Klip', selector: '399+251/bv*+ba/b', createdAt: 1 }
    for (const engineState of [{ ...st, yt: 'plain' }, st]) {
      calls.length = 0
      offered = []
      script.push({ out: [FORMAT, DONE], file: true, code: 0 })
      const { done, states } = start({ engineState })
      await done
      expect(calls[0]).not.toContain('--extractor-args')
      expect(calls[0]).not.toContain('--load-info-json')
      expect(flag(calls[0], '-N')).toBe('1')
      expect(states.at(-1)).toMatchObject({ yt: 'plain' })
      expect(offered).toEqual([]) // a plain run never takes the dashy info JSON
    }
    // An IPv4 state stays IPv4.
    calls.length = 0
    script.push({ out: [FORMAT, DONE], file: true, code: 0 })
    await start({ engineState: { ...st, yt: 'ipv4' } }).done
    expect(calls[0]).toContain('--force-ipv4')
  })

  test('after a fallback that finished, nothing of the fragment run stays, only the video', async () => {
    // What the fragment run leaves when it is refused half-way. (The .part is what the plain run continued: the real
    // yt-dlp puts it into the video.)
    script.push({ out: [FORMAT], err: ['ERROR: unable to download video data: HTTP Error 403: Forbidden'], leaves: ['.f399.mp4.ytdl', '.f399.mp4.part-Frag3.part', '.f399.mp4.part'], code: 1 })
    script.push({ out: [FORMAT, DONE], file: true, code: 0 })
    await start({ withInfo: false }).done
    expect(readdirSync(dir).sort()).toEqual(['Klip.mkv'])
  })

  test('under a speed limit: one connection, the limit, and no throttled-rate', async () => {
    script.push({ out: [FORMAT, DONE], file: true, code: 0 })
    await start({ limit: 200 * 1024 }).done
    expect(flag(calls[0], '-N')).toBe('1')
    expect(flag(calls[0], '--limit-rate')).toBe(String(200 * 1024))
    expect(calls[0]).not.toContain('--throttled-rate')
    expect(calls[0]).toContain('--abort-on-unavailable-fragments')
  })

  test('without a fitting info JSON the page is extracted (dashy still)', async () => {
    script.push({ out: [FORMAT, DONE], file: true, code: 0 })
    await start({ withInfo: false }).done
    expect(calls[0].slice(-2)).toEqual(['--', YT])
    expect(flag(calls[0], '--extractor-args')).toBe('youtube:formats=dashy')
    expect(flag(calls[0], '-N')).toBe('4')
  })
})

describe('other sites', () => {
  test('the connections setting is -N; no YouTube guards; the info JSON is used all the same', async () => {
    script.push({ out: ['YKF {"format_id": "hls-720", "ext": "mp4"}', DONE], file: true, code: 0 })
    await start({ url: 'https://vimeo.example/v/1.m3u8', connections: 12 }).done
    const a = calls[0]
    expect(flag(a, '-N')).toBe('12')
    expect(a).toContain('--abort-on-unavailable-fragments')
    expect(a).not.toContain('--throttled-rate')
    expect(flag(a, '--load-info-json')).toBe(infoFile)
  })

  test('a 403 on another site: the page once instead of the stored URLs, no YouTube fallback; a 403 there too is the error', async () => {
    const url = 'https://vimeo.example/v/1.m3u8'
    for (let i = 0; i < 2; i++) script.push({ out: ['YKF {"format_id": "hls-720", "ext": "mp4"}'], err: ['ERROR: unable to download video data: HTTP Error 403: Forbidden'], code: 1 })
    await expect(start({ url }).done).rejects.toMatchObject({ code: 'login-required' })
    expect(calls).toHaveLength(2)
    expect(flag(calls[0], '--load-info-json')).toBe(infoFile)
    expect(calls[1].slice(-2)).toEqual(['--', url])
    expect(discarded).toBe(1)
    expect(existsSync(join(dir, 'Klip.mkv'))).toBe(false)
  })

  // yt-dlp reads the pieces of subtitles, and ends at one that is none. (With the real one: missing-offline.test.ts.)
  test.each([
    ['from the page', [`ERROR: Parse error at position 0 (near '<!doctype html>')`]],
    ['from the info JSON', [`yt_dlp.webvtt.ParseError: Parse error at position 0 (near '<!doctype html>')`, "[PYI-7:ERROR] Failed to execute script '__main__' due to unhandled exception!"]]
  ])('a page comes instead of a piece of the subtitles (%s): they are asked for alone, and the video comes without them', async (_, err) => {
    script.push({ err, code: 1 }, { err, code: 1 }, { out: ['YKF {"format_id": "hls-720", "ext": "mp4"}', DONE], file: true, code: 0 })
    await start({ url: 'https://vimeo.example/v/1.m3u8', subtitles: { enabled: true, langs: ['tr'], embed: false, auto: false } }).done
    expect(calls.map((a) => [a.includes('--write-subs'), a.includes('--skip-download')])).toEqual([
      [true, false],
      [true, true],
      [false, false]
    ])
    expect(readdirSync(dir)).toEqual(['Klip.mkv'])
  })
})

describe('pure parts', () => {
  test('-N on YouTube: half the connections setting, 1 … 8', () => {
    expect([1, 2, 3, 4, 8, 16, 32].map(youtubeConnections)).toEqual([1, 1, 2, 2, 4, 8, 8])
    expect(youtubeConnections(Number.NaN)).toBe(1)
  })

  test('which failures the fallback answers', () => {
    expect(transportFailure(['ERROR: unable to download video data: HTTP Error 403: Forbidden'])).toBe('HTTP 403')
    // a retry warning is no reason; the ERROR line is
    expect(transportFailure(['[download] Got error: HTTP Error 429: Too Many Requests', 'ERROR: Giving up after 10 fragment retries'])).toBe('fragments')
    expect(transportFailure(['ERROR: Giving up after 10 fragment retries'])).toBe('fragments')
    expect(transportFailure(['ERROR: fragment 2 not found, unable to continue'])).toBe('fragments')
    expect(transportFailure(['ERROR: [Errno 28] No space left on device'])).toBeUndefined()
    expect(nextTransport('dashy')).toBe('plain')
    expect(nextTransport('plain')).toBe('ipv4')
    expect(nextTransport('ipv4')).toBeUndefined()
  })
})

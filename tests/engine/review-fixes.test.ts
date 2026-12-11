/**
 * Fixes from the 1.0.5 review, engine side:
 *  - ENG-1  no --throttled-rate (yt-dlp checks it per request and re-extracts without end on a slow line);
 *  - ENG-2  the probe's info JSON on an item's first start only, and the page once more when a run from it fails;
 *  - ENG-4  only ERROR lines decide a YouTube transport fallback, and never for a local failure;
 *  - ENG-5  `fetch-binaries --verify` fails on any file the lock does not name;
 *  - ENG-6  no mojibake in the sources;
 *  - D5-3   the stored info JSON never holds a cookie, nor does any other file but the download's own
 *           cookie file while yt-dlp runs.
 * A stand-in for the yt-dlp process answers as each test scripts it.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunHandle, RunOptions, RunResult } from '../../src/main/engine/ytdlp/run'
import type { Logger } from '../../src/main/contracts'
import type { CookieRecord, DownloadItem, EngineStatus } from '../../src/shared/types'
// @ts-expect-error plain JavaScript module of the build scripts (no types)
import * as E from '../../scripts/lib/engines.mjs'

/** One scripted yt-dlp run. `during` runs while the process "runs" (it may look at the disk). */
interface Step {
  out?: string[]
  err?: string[]
  file?: boolean
  code: number
  during?: (opts: RunOptions) => void
}
const script: Step[] = []
const calls: string[][] = []
/** What a probe run prints (the -J output). */
let probeJson = '{}'

vi.mock('../../src/main/engine/ytdlp/run', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/main/engine/ytdlp/run')>()
  return {
    ...real,
    run(opts: RunOptions): RunHandle {
      calls.push(opts.args)
      const probe = opts.args.includes('-J')
      const step = probe ? { code: 0 } : (script.shift() ?? { code: 0, file: true, out: ['YKF {"format_id": "18", "ext": "mp4"}', 'YKDONE "[base].mp4"'] })
      const out = opts.args[opts.args.indexOf('-o') + 1] ?? ''
      const base = out.replace(/\.%\(ext\)s$/, '')
      let finish!: (r: RunResult) => void
      const done = new Promise<RunResult>((r) => (finish = r))
      setTimeout(() => {
        const result = (code: number, stdout = '', stderrTail: string[] = []): RunResult => ({ code, signal: null, stdout, stderrTail, timedOut: false, aborted: false, killed: false, durationMs: 5 })
        if (probe) return finish(result(0, probeJson))
        step.during?.(opts)
        for (const l of step.err ?? []) opts.onStderrLine?.(l)
        if (step.file) writeFileSync(`${base}.mp4`, 'video')
        for (const l of step.out ?? []) opts.onStdoutLine?.(l.replace('[base]', base.replace(/\\/g, '\\\\')))
        finish(result(step.code, '', step.err ?? []))
      }, 5)
      return { pid: undefined, done, kill: async () => {} }
    }
  }
})

const { createMediaTask, transportFailure } = await import('../../src/main/engine/ytdlp/download')
const { errorLines } = await import('../../src/main/engine/ytdlp/errors')
const { buildDownloadArgs, EXTRACTOR_ARGS } = await import('../../src/main/engine/ytdlp/args')
const { createInfoJsonStore, requestFingerprint, withoutCookies } = await import('../../src/main/engine/ytdlp/infojson')
const { createEngineWith } = await import('../../src/main/engine/ytdlp/facade')
const { createDownloadManagerWith } = await import('../../src/main/core/manager')
const { createSettingsStore } = await import('../../src/main/core/settings')
const { createRateLimiter } = await import('../../src/main/core/limiter')
const { DEFAULT_SETTINGS } = await import('../../src/shared/constants')

/* eslint-disable @typescript-eslint/no-explicit-any */
const L = E as any
const ROOT_DIR = join(__dirname, '..', '..')
const root = mkdtempSync(join(tmpdir(), 'yakala-review-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))
let n = 0
const fresh = (name = 'd'): string => {
  const d = join(root, `${name}${++n}`)
  mkdirSync(d, { recursive: true })
  return d
}

const logged: string[] = []
const log: Logger = {
  debug: (...a) => void logged.push(a.map(String).join(' ')),
  info: (...a) => void logged.push(a.map(String).join(' ')),
  warn: (...a) => void logged.push(a.map(String).join(' ')),
  error: (...a) => void logged.push(a.map(String).join(' ')),
  child: () => log
}

beforeEach(() => {
  script.length = 0
  calls.length = 0
  logged.length = 0
})

const flag = (args: string[], name: string): string | undefined => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const YT = 'https://www.youtube.com/watch?v=jNQXAC9IVRw'
const FORMAT = 'YKF {"format_id": "18", "ext": "mp4"}'
const DONE = 'YKDONE "[base].mp4"'
const S = { ...DEFAULT_SETTINGS }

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
const status: EngineStatus = { state: 'ready', components: [] }

/** Every file under `dir` whose bytes contain `needle`. */
function filesContaining(dir: string, needle: string): string[] {
  const out: string[] = []
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (readFileSync(p).includes(needle)) out.push(p)
    }
  }
  if (existsSync(dir)) walk(dir)
  return out
}

describe('ENG-1: no --throttled-rate, in any way a download fetches', () => {
  it('fragments (dashy, -N 4), whole formats, IPv4, under a speed limit, other sites', () => {
    const base = { url: YT, settings: S, outputDir: 'C:\\v', base: 'Klip', qualityId: 'best' }
    const runs = [
      buildDownloadArgs({ ...base, youtube: true, connections: 4, extractorArgs: EXTRACTOR_ARGS, infoJson: 'C:\\t\\yk-info-1.json' }),
      buildDownloadArgs({ ...base, youtube: true, connections: 1 }),
      buildDownloadArgs({ ...base, youtube: true, connections: 1, forceIpv4: true }),
      buildDownloadArgs({ ...base, youtube: true, connections: 1, limitBytesPerSec: 50_000 }),
      buildDownloadArgs({ ...base, url: 'https://vimeo.com/1', connections: 8 })
    ]
    for (const a of runs) expect(a.join(' ')).not.toMatch(/throttled-rate/)
    expect(flag(runs[0], '-N')).toBe('4')
  })
})

describe('ENG-4: a fallback answers only why the run failed', () => {
  it('a subtitle refused with 429 is a warning: a full disk after it is no transport failure', () => {
    const tail = [
      "WARNING: Unable to download video subtitles for 'tr': HTTP Error 429: Too Many Requests",
      '[download] Destination: x.f137.mp4',
      'ERROR: unable to write data: [Errno 28] No space left on device'
    ]
    expect(transportFailure(tail)).toBeUndefined()
    expect(transportFailure(["WARNING: Unable to download video subtitles for 'tr': HTTP Error 429: Too Many Requests", 'ERROR: [Errno 28] No space left on device'])).toBeUndefined()
  })

  it('an ERROR line cut in two by its \\r ("ERROR: \\r[download] Got error: …") still counts', () => {
    const tail = ['ERROR: ', '[download] Got error: HTTP Error 403: Forbidden. Giving up after 10 retries', 'ERROR: fragment 1 not found, unable to continue']
    expect(errorLines(tail)).toEqual(['ERROR: [download] Got error: HTTP Error 403: Forbidden. Giving up after 10 retries', 'ERROR: fragment 1 not found, unable to continue'])
    expect(transportFailure(tail)).toBe('HTTP 403')
    expect(transportFailure(['[download] Got error: HTTP Error 403: Forbidden. Retrying fragment 1 (1/10)...'])).toBeUndefined()
  })

  it('a full disk after a subtitle 429: "Not enough disk space" at once, no other run, the transport stays', async () => {
    const dir = fresh()
    script.push({ out: [FORMAT], err: ["WARNING: Unable to download video subtitles for 'tr': HTTP Error 429: Too Many Requests", 'ERROR: unable to write data: [Errno 28] No space left on device'], code: 1 })
    const { done, states } = startMedia(dir, {})
    await expect(done).rejects.toMatchObject({ code: 'disk-full', message: 'Not enough disk space' })
    expect(calls).toHaveLength(1)
    expect(states.at(-1)).toMatchObject({ yt: 'dashy' })
  })
})

/** A media task for `url` in `dir`, with an info JSON store (or none). */
function startMedia(dir: string, o: { url?: string; engineState?: Record<string, unknown>; store?: ReturnType<typeof createInfoJsonStore>; asked?: number[]; limit?: number }) {
  const item: DownloadItem = {
    id: `i${++n}`,
    kind: 'media',
    status: 'queued',
    request: { url: o.url ?? YT, qualityId: 'best', formatSelector: '18/b', source: 'app' },
    title: 'Klip',
    outputDir: dir,
    progress: { downloadedBytes: 0 },
    createdAt: 1,
    updatedAt: 1,
    ...(o.engineState ? { engineState: o.engineState } : {})
  }
  const states: Array<Record<string, unknown>> = []
  const cb = { onProgress() {}, onStatus() {}, onMeta() {}, onEngineState: (s: Record<string, unknown>) => void states.push(s) }
  const deps = {
    binaries,
    log,
    tempDir: dir,
    reserve: () => () => {},
    reserved: () => new Set<string>(),
    infoJson: (urls: ReadonlyArray<string | undefined>, fp: string, ids: readonly string[]) => {
      o.asked?.push(1)
      return o.store?.acquire(urls, fp, ids)
    }
  } as unknown as Parameters<typeof createMediaTask>[0]
  const task = createMediaTask(deps, item, { settings: { ...S, downloadDir: dir }, limiter: createRateLimiter(o.limit ?? 0) }, cb)
  return { done: task.done, states, item }
}

describe('ENG-2: the stored JSON on the first start only; the page once more when a run from it fails', () => {
  const fingerprint = requestFingerprint({ proxy: '', headers: [], extractorArgs: EXTRACTOR_ARGS })
  const json = JSON.stringify({ id: 'jNQXAC9IVRw', webpage_url: YT, formats: [{ format_id: '18', url: 'https://rr1.googlevideo.com/videoplayback?sig=x' }] })

  it('a stored URL refused (403): the entry and its file go, the page is read once, the download completes', async () => {
    const dir = fresh()
    const store = createInfoJsonStore(join(dir, 'tmp'))
    await store.put([YT], { text: json, fingerprint, formatIds: ['18'], withCookies: false })
    script.push({ out: [FORMAT], err: ['ERROR: unable to download video data: HTTP Error 403: Forbidden'], code: 1 })
    script.push({ out: [FORMAT, DONE], file: true, code: 0 })
    const r = await startMedia(dir, { store }).done
    expect(r.filePath).toBe(join(dir, 'Klip.mp4'))
    expect(calls).toHaveLength(2)
    expect(flag(calls[0], '--load-info-json')).toMatch(/yk-info-[0-9a-f]+\.json$/)
    expect(calls[1].slice(-2)).toEqual(['--', YT])
    expect(flag(calls[1], '--extractor-args')).toBe('youtube:formats=dashy') // the page, the same way otherwise
    // forgotten: another download of the video reads the page too
    expect(store.size).toBe(0)
    expect(readdirSync(join(dir, 'tmp')).filter((f) => f.startsWith('yk-info-'))).toEqual([])
    expect(logged.some((l) => /the run from the probe’s info JSON failed; now from the page/.test(l))).toBe(true)
  })

  it('a retry or a resume (the item has its state) never takes the JSON, even a young one', async () => {
    const dir = fresh()
    const store = createInfoJsonStore(join(dir, 'tmp'))
    await store.put([YT], { text: json, fingerprint, formatIds: ['18'], withCookies: false })
    const asked: number[] = []
    const engineState = { v: 1, engine: 'ytdlp', outputDir: dir, base: 'Klip', selector: '18/b', yt: 'dashy', createdAt: 1 }
    script.push({ out: [FORMAT, DONE], file: true, code: 0 })
    await startMedia(dir, { store, asked, engineState }).done
    expect(asked).toEqual([])
    expect(calls[0]).not.toContain('--load-info-json')
    expect(calls[0].slice(-2)).toEqual(['--', YT])
    expect(store.size).toBe(1) // untouched for a first start of another item
  })

  it('another run of the same start that is no failure of the JSON (a name too long for a plain path) takes it again', async () => {
    const dir = fresh()
    const store = createInfoJsonStore(join(dir, 'tmp'))
    await store.put([YT], { text: json, fingerprint, formatIds: ['18'], withCookies: false })
    const deep = `C:\\${'k'.repeat(250)}\\Klip.f18.mp4.part`
    script.push({ err: [`ERROR: unable to open for writing: [Errno 2] No such file or directory: '${deep.replace(/\\/g, '\\\\')}'`], code: 1 })
    script.push({ out: [FORMAT, DONE], file: true, code: 0 })
    await startMedia(dir, { store }).done
    expect(calls).toHaveLength(2)
    expect(flag(calls[0], '--load-info-json')).toBeTruthy()
    expect(flag(calls[1], '--load-info-json')).toBe(flag(calls[0], '--load-info-json'))
    expect(flag(calls[1], '-o')).toMatch(/^\\\\\?\\/)
    expect(store.size).toBe(1) // given back after each run: kept for the next download of this video
  })

  it('a full disk from the JSON: no page run either', async () => {
    const dir = fresh()
    const store = createInfoJsonStore(join(dir, 'tmp'))
    await store.put([YT], { text: json, fingerprint, formatIds: ['18'], withCookies: false })
    script.push({ out: [FORMAT], err: ['ERROR: [Errno 28] No space left on device'], code: 1 })
    await expect(startMedia(dir, { store }).done).rejects.toMatchObject({ code: 'disk-full' })
    expect(calls).toHaveLength(1)
  })
})

describe('D5-3: the stored info JSON never holds a cookie', () => {
  const COOKIE = 'COOKIEVALUE42'
  const yt = (): any => ({
    id: 'jNQXAC9IVRw',
    title: 'Me at the zoo',
    cookies: `SID=${COOKIE}; Domain=.youtube.com; Path=/; Secure`,
    http_headers: { 'User-Agent': 'UA/1', Cookie: `SID=${COOKIE}` },
    formats: [
      { format_id: '18', url: 'https://rr1.googlevideo.com/videoplayback?sig=s', cookies: `SID=${COOKIE}; Domain=.youtube.com`, http_headers: { 'User-Agent': 'UA/1', cookie: `SID=${COOKIE}` } },
      { format_id: '140', url: 'https://rr1.googlevideo.com/videoplayback?sig=t', http_headers: { 'User-Agent': 'UA/1' } }
    ],
    requested_formats: [{ format_id: '18', cookies: `SID=${COOKIE}`, http_headers: { Cookie2: COOKIE, 'Set-Cookie': `SID=${COOKIE}` } }]
  })

  it('withoutCookies: the top level, every format, the chosen formats and Cookie headers in http_headers; the rest stays', () => {
    const text = withoutCookies(JSON.stringify(yt())) as string
    expect(text).not.toContain(COOKIE)
    const j = JSON.parse(text)
    expect(j.cookies).toBeUndefined()
    expect(j.http_headers).toEqual({ 'User-Agent': 'UA/1' })
    expect(j.formats.map((f: any) => [f.format_id, f.url, f.cookies, f.http_headers])).toEqual([
      ['18', 'https://rr1.googlevideo.com/videoplayback?sig=s', undefined, { 'User-Agent': 'UA/1' }],
      ['140', 'https://rr1.googlevideo.com/videoplayback?sig=t', undefined, { 'User-Agent': 'UA/1' }]
    ])
    expect(j.requested_formats).toEqual([{ format_id: '18', http_headers: {} }])
    // no cookie in it: the very text yt-dlp printed
    const plain = '{"id": "x", "formats": [{"format_id": "18", "url": "https://a.example/v.mp4"}]}'
    expect(withoutCookies(plain)).toBe(plain)
    expect(withoutCookies('not json')).toBeUndefined()
  })

  it('the store writes it without cookies; a JSON it cannot read is not kept at all', async () => {
    const dir = fresh()
    const store = createInfoJsonStore(dir)
    await store.put([YT], { text: JSON.stringify(yt()), fingerprint: 'f'.repeat(64), formatIds: ['18', '140'], withCookies: true })
    await store.put(['https://a.example/v'], { text: '{"cookies": "SID=' + COOKIE, fingerprint: 'f'.repeat(64), formatIds: [], withCookies: true })
    expect(filesContaining(dir, COOKIE)).toEqual([])
    expect(readdirSync(dir).filter((f) => f.startsWith('yk-info-'))).toHaveLength(1)
    const lease = store.acquire([YT], 'f'.repeat(64), ['18'])
    expect(JSON.parse(readFileSync(lease!.path, 'utf8')).formats).toHaveLength(2)
    await lease!.release()
    expect(store.size).toBe(0) // probed with cookies: one download only
    await store.dispose()
  })

  it('through the queue: the only file that ever holds the cookie is the download’s own cookie file, while yt-dlp runs', async () => {
    const dir = fresh('flow')
    const tempDir = join(dir, 'tmp')
    const zoo = JSON.parse(readFileSync(join(ROOT_DIR, 'tests', 'fixtures', 'ytdlp', 'youtube-zoo.json'), 'utf8'))
    // What yt-dlp prints for a probe with the browser's cookies (URLs signed for another 6 hours).
    const future = Math.floor(Date.now() / 1000) + 6 * 3600
    zoo.cookies = `SID=${COOKIE}; Domain=.youtube.com; Path=/; Secure`
    for (const f of zoo.formats) {
      if (f.url) f.url = `${f.url.replace(/\/expire\/\d+/, `/expire/${future}`).replace(/([?&])expire=\d+/, `$1expire=${future}`)}`
      f.cookies = `SID=${COOKIE}; Domain=.youtube.com; Path=/; Secure`
      f.http_headers = { ...(f.http_headers ?? {}), Cookie: `SID=${COOKIE}` }
    }
    probeJson = JSON.stringify(zoo)
    const seen: { info?: string; cookieFile?: string; holders?: string[]; error?: string } = {}
    script.push({
      during: (opts) => {
        try {
          seen.info = readFileSync(flag(opts.args, '--load-info-json') as string, 'utf8')
          seen.cookieFile = readFileSync(flag(opts.args, '--cookies') as string, 'utf8')
          seen.holders = filesContaining(dir, COOKIE)
        } catch (e) {
          seen.error = String(e)
        }
      },
      out: ['YKF {"format_id": "18", "ext": "mp4"}', DONE],
      file: true,
      code: 0
    })
    const engine = createEngineWith({ userDataDir: join(dir, 'user'), bundledBinDir: null, tempDir, log }, { binaries })
    await engine.init(() => {})
    const settings = createSettingsStore({ filePath: join(dir, 'settings.json'), defaults: { ...DEFAULT_SETTINGS, downloadDir: join(dir, 'Yakala') }, log })
    const manager = createDownloadManagerWith({ engine, settings, limiter: createRateLimiter(0), storePath: join(dir, 'downloads.json'), log })
    await manager.init()
    try {
      const cookies: CookieRecord[] = [{ name: 'SID', value: COOKIE, domain: '.youtube.com', path: '/', secure: true, httpOnly: true }]
      const [item] = await manager.add([{ url: YT, cookies, source: 'extension', qualityId: 'best' }])
      let done: DownloadItem | undefined
      for (let i = 0; i < 400 && !done; i++) {
        done = manager.list().find((x) => x.id === item.id && ['completed', 'failed', 'canceled'].includes(x.status))
        if (!done) await new Promise((r) => setTimeout(r, 10))
      }
      expect(done?.status).toBe('completed')
      // the download started from the probe's JSON, which holds no cookie, and got the cookies from its cookie file
      expect(seen.error).toBeUndefined()
      expect(seen.info).toBeDefined()
      expect(seen.info).not.toContain(COOKIE)
      expect(JSON.parse(seen.info as string).formats.length).toBe(zoo.formats.length)
      expect(seen.cookieFile).toContain(`SID\t${COOKIE}`)
      expect(seen.holders).toHaveLength(1)
      expect(seen.holders?.[0]).toMatch(/[\\/]tmp[\\/]yk-cookies-[0-9a-f]+\.txt$/)
    } finally {
      await manager.dispose()
      await engine.dispose()
    }
    // afterwards no file holds it: not the list, the settings, the temp folder or the download folder
    expect(filesContaining(dir, COOKIE)).toEqual([])
    expect(existsSync(join(dir, 'downloads.json'))).toBe(true)
    expect(logged.join('\n')).not.toContain(COOKIE)
  })
})

describe('ENG-5: --verify fails on any file the lock does not name', () => {
  const sha = (s: string): string => createHash('sha256').update(s).digest('hex')
  const TAG = 'autobuild-2026-10-31-12-00'
  const content: Record<string, string> = {
    'yt-dlp/yt-dlp.exe': 'yt-dlp exe',
    'yt-dlp/_internal/python314.dll': 'python',
    'ffmpeg.exe': 'ffmpeg exe',
    'ffprobe.exe': 'ffprobe exe',
    'avcodec-63.dll': 'avcodec',
    'deno.exe': 'deno exe'
  }
  const files = (names: string[], strip = ''): Record<string, { size: number; sha256: string }> =>
    Object.fromEntries(names.map((rel) => [rel.slice(strip.length), { size: Buffer.byteLength(content[rel]), sha256: sha(content[rel]) }]))
  const asset = (path: string) => ({ url: `https://example.invalid/${path}`, size: 1, sha256: 'a'.repeat(64) })
  const lock = L.parseLock({
    lockVersion: 1,
    engines: {
      'yt-dlp': {
        version: '2026.11.23',
        tag: '2026.11.23',
        release: 'https://example.invalid/yt',
        asset: asset('yt/yt-dlp_win.zip'),
        checksums: 'https://example.invalid/yt/SHA2-256SUMS',
        install: { layout: 'folder', dir: 'yt-dlp' },
        versionLine: '2026.11.23',
        files: files(['yt-dlp/yt-dlp.exe', 'yt-dlp/_internal/python314.dll'], 'yt-dlp/')
      },
      ffmpeg: {
        version: 'N-1-gabcdef1',
        versionLine: 'ffmpeg version N-1-gabcdef1-20261031',
        ffprobeVersionLine: 'ffprobe version N-1-gabcdef1-20261031',
        commit: 'a'.repeat(40),
        buildTag: TAG,
        buildCommit: 'b'.repeat(40),
        release: `https://example.invalid/ff/releases/tag/${TAG}`,
        asset: asset(`ff/releases/download/${TAG}/ffmpeg.zip`),
        checksums: `https://example.invalid/ff/releases/download/${TAG}/checksums.sha256`,
        install: { layout: 'flat', from: 'bin' },
        files: files(['ffmpeg.exe', 'ffprobe.exe', 'avcodec-63.dll'])
      },
      deno: {
        version: '2.9.8',
        tag: 'v2.9.8',
        release: 'https://example.invalid/deno',
        asset: asset('deno/deno.zip'),
        checksums: 'https://example.invalid/deno/deno.zip.sha256sum',
        install: { layout: 'flat' },
        versionLine: 'deno 2.9.8',
        files: files(['deno.exe'])
      }
    }
  })
  const leftovers = ['.fetch-deno-1a2b3c4d/x/deno.exe', '.fetch-ffmpeg-1a2b3c4d/asset.zip.tmp', 'ffmpeg.exe.tmp', 'run.cmd', 'tools/helper.exe', 'yt-dlp.old-1a2b3c4d/yt-dlp.exe']

  function binWith(extra: string[]): string {
    const bin = fresh('bin')
    for (const [rel, text] of Object.entries({ ...content, ...Object.fromEntries(extra.map((r) => [r, 'left over'])) })) {
      mkdirSync(join(bin, ...rel.split('/').slice(0, -1)), { recursive: true })
      writeFileSync(join(bin, ...rel.split('/')), text)
    }
    L.writeManifest(bin, L.buildManifest(lock))
    return bin
  }

  it('the locked files and manifest.json pass; every leftover is named, in folders and dot folders too', async () => {
    expect(await L.verifyBin(lock, binWith([]))).toEqual([])
    const bin = binWith(leftovers)
    expect(await L.verifyBin(lock, bin)).toEqual(leftovers.map((f) => `${f}: not in the lock`).sort())
    // the command line dist.mjs runs: exit 1
    const lockFile = join(bin, '..', `lock${n}.json`)
    writeFileSync(lockFile, L.formatLock(lock))
    let code = 0
    try {
      execFileSync(process.execPath, [join(ROOT_DIR, 'scripts', 'fetch-binaries.mjs'), '--verify', `--dir=${bin}`, `--lock=${lockFile}`], { stdio: 'pipe' })
    } catch (e) {
      code = (e as { status: number }).status
    }
    expect(code).toBe(1)
  })

  it('the install removes them, and the folders they leave empty', async () => {
    const bin = binWith(leftovers)
    L.removeStale(lock, bin)
    expect(await L.verifyBin(lock, bin)).toEqual([])
    expect(readdirSync(bin).sort()).toEqual(['avcodec-63.dll', 'deno.exe', 'ffmpeg.exe', 'ffprobe.exe', 'manifest.json', 'yt-dlp'])
    expect(statSync(join(bin, 'yt-dlp', '_internal')).isDirectory()).toBe(true)
  })
})

describe('ENG-6: no mojibake (UTF-8 read as Windows-1252 and saved again)', () => {
  // "’" → "â€™", "→" → "â†’", "·" → "Â·", "ü" → "Ã¼", "ı" → "Ä±", "ş" → "ÅŸ"
  const MOJIBAKE =
    /[\u00c2-\u00c5][\u00a0-\u00bf\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u0192\u02c6\u02dc\u2013\u2014\u2018-\u201e\u2020-\u2022\u2026\u2030\u2039\u203a\u20ac\u2122]|\u00e2[\u20ac\u2020\u2021\u201a-\u201e\u2018\u2019\u201c\u201d\u2122]/

  it('in the sources, scripts, extension, bridge and docs', () => {
    const bad: string[] = []
    const walk = (d: string): void => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = join(d, e.name)
        if (e.isDirectory()) {
          if (e.name !== 'node_modules') walk(p)
        } else if (/\.(ts|tsx|mts|mjs|js|cjs|json|md|html|css|nsh|yml|txt)$/.test(e.name)) {
          readFileSync(p, 'utf8')
            .split('\n')
            .forEach((line, i) => {
              if (MOJIBAKE.test(line)) bad.push(`${p.slice(ROOT_DIR.length + 1)}:${i + 1}`)
            })
        }
      }
    }
    for (const d of ['src', 'scripts', 'extension', 'mcp', 'docs']) if (existsSync(join(ROOT_DIR, d))) walk(join(ROOT_DIR, d))
    for (const f of ['README.md', 'CHANGELOG.md', 'GELISTIRME.md', 'CONTRIBUTING.md', 'SECURITY.md', 'electron-builder.yml']) {
      const p = join(ROOT_DIR, f)
      if (existsSync(p) && MOJIBAKE.test(readFileSync(p, 'utf8'))) bad.push(f)
    }
    expect(bad).toEqual([])
    expect(MOJIBAKE.test('the archive is not yt-dlp\u00e2\u20ac\u2122s one-folder build')).toBe(true)
    expect(MOJIBAKE.test('yapay zekâ, hâlâ, yt-dlp’s, deno → node · İndir')).toBe(false)
  })
})

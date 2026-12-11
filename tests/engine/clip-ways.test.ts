/**
 * A part of a video: which way is tried after which refusal, how much is fetched without anybody having been told, and
 * that a pause, a cancel, a crash or a power cut at any moment leaves nothing wrong behind (of a whole video as well).
 * Stand-ins for yt-dlp and for the cut write small files and answer as each case says; the real programs are in
 * clip-offline.test.ts.
 */
import { afterAll, describe, expect, it, vi } from 'vitest'
import { AsyncLocalStorage } from 'node:async_hooks'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type { DownloadItem, DownloadRequest, Settings } from '../../src/shared/types'
import type { DownloadTask, TaskResult } from '../../src/main/contracts'
import type { CutInput, CutResult } from '../../src/main/engine/ytdlp/clip/cut'
import type { RunHandle, RunOptions, RunResult } from '../../src/main/engine/ytdlp/run'

const MIB = 1024 * 1024

/** The site, and what is on the disk of it: the same one for every start of a download. */
interface Site {
  dir: string
  /** What the page says. */
  json: Record<string, unknown>
  /** The probe's details are still kept. */
  kept: boolean
  /** How the next small reads and the next runs for the video end: yt-dlp's reason, or nothing when they work. */
  looks: Array<string | undefined>
  runs: Array<string | undefined>
  /** So many cuts find that the pieces do not have the part; and what the next one ends with. */
  missing: number
  cutFails?: Error
  subtitles: boolean
  /** Another program has the .vtt open that yt-dlp made them of. */
  vttIsOpen?: boolean
  /** What else happens on this computer: called before everything that is waited for. */
  meanwhile?: (step: string) => void
  /** What is on the disk for certain: by its path what was in a file when it was flushed last. And when the disk is slow. */
  onDisk: Map<string, string>
  flushing?: (path: string) => Promise<void>
  /** What was asked of it, in order. */
  asked: string[]
  /** Every command line for yt-dlp, with the details it was given. */
  calls: Array<{ kind: string; args: string[]; info?: { formats: Array<Record<string, unknown>> } }>
  /** Partial files that were continued with other pieces. */
  mixed: string[]
}

interface Start {
  site: Site
  task: DownloadTask
  /** Everything that was waited for, in order. */
  steps: string[]
  stop?: { at: number; how: 'pause' | 'cancel' | 'crash' }
  stopped?: Promise<void>
  /** The program is gone: nothing goes on. */
  over?: () => void
  /** The states it reported, and which of them is on the disk for sure: later ones may be, too. */
  states: unknown[]
  saved: number
}
/** Whose step it is. Not the latest start's: a wait with a limit (saveNow) lets even one that crashed go on after it. */
const flow = new AsyncLocalStorage<Start>()

async function step(name: string): Promise<void> {
  const s = flow.getStore()
  if (!s) return
  s.site.meanwhile?.(name)
  if (s.steps.push(name) - 1 === s.stop?.at) {
    // createMediaTask has returned by then
    await null
    if (s.stop.how === 'crash') s.over?.()
    else s.stopped = s.task[s.stop.how]()
  }
  if (s.stop?.how === 'crash' && s.steps.length > s.stop.at) await new Promise(() => {})
}

vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>()
  const steps = Object.fromEntries(
    Object.entries(real).map(([name, f]) => [
      name,
      typeof f === 'function'
        ? async (...a: unknown[]) => {
            await step(name)
            return (f as (...x: unknown[]) => unknown)(...a)
          }
        : f
    ])
  ) as unknown as typeof import('node:fs/promises')
  const { open, rename } = steps
  Object.assign(steps, {
    // Nothing is really flushed here: that takes its time, and nobody could see it.
    async open(path: string, flags: string) {
      const fh = await open(path, flags)
      fh.datasync = async () => {
        const { site } = flow.getStore() as Start
        const text = readFileSync(path, 'utf8')
        await site.flushing?.(path)
        site.onDisk.set(path, text)
      }
      return fh
    },
    async rename(from: string, to: string) {
      await rename(from, to)
      const { onDisk } = (flow.getStore() as Start).site
      const text = onDisk.get(from)
      onDisk.delete(to)
      if (text !== undefined) onDisk.set(to, text)
    }
  })
  return { ...steps, default: steps }
})

/** When Windows was started last. */
const windows = vi.hoisted(() => ({ started: Date.now() - 3_600_000 }))
vi.mock('node:os', async (original) => ({ ...(await original<typeof import('node:os')>()), uptime: () => (Date.now() - windows.started) / 1000 }))

const HLS = 'https://cdn.site.test/v/index.m3u8'
const PLAYLIST = ['#EXTM3U', '#EXT-X-TARGETDURATION:6', ...Array.from({ length: 100 }, (_x, i) => `#EXTINF:6,\ns${i}.ts`), '#EXT-X-ENDLIST', ''].join('\n')
/** The front of a file that has no index. */
const FRONT = Buffer.concat([Buffer.from([0, 0, 0, 16]), Buffer.from('ftypisom0000'), Buffer.from([0, 0, 1, 0]), Buffer.from('mdat'), Buffer.alloc(200)])

vi.mock('../../src/main/engine/ytdlp/run', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/main/engine/ytdlp/run')>()
  return {
    ...real,
    run(o: RunOptions): RunHandle {
      const { site } = flow.getStore() as Start
      const at = (flag: string): string | undefined => (o.args.includes(flag) ? o.args[o.args.indexOf(flag) + 1] : undefined)
      const json = at('--load-info-json')
      const info = json ? (JSON.parse(readFileSync(json, 'utf8')) as Site['calls'][number]['info']) : undefined
      const pieces = info?.formats[0].hls_media_playlist_data as string | undefined
      const kind = o.args.some((a) => a.includes('YKREAD')) ? 'look' : pieces ? 'pieces' : info ? 'whole' : 'whole from the page'
      site.asked.push(kind)
      site.calls.push({ kind, args: o.args, info })
      let finish!: (r: RunResult) => void
      const done = new Promise<RunResult>((r) => (finish = r))
      let over = false
      const end = (r: Partial<RunResult>): void => {
        if (!over) finish({ code: null, signal: null, stdout: '', stderrTail: [], timedOut: false, aborted: false, killed: false, durationMs: 1, ...r })
        over = true
      }
      const out = (at('-o') as string).replace(/\.%\(ext\)s$/, '').replaceAll('%%', '%')
      const fails = (list: Array<string | undefined>): boolean => {
        const why = list.shift()
        if (why) end({ code: 1, stderrTail: [`ERROR: ${why}`] })
        return !!why
      }
      const work = async (): Promise<void> => {
        await step(`${kind}: begins`)
        if (over) return
        if (kind === 'look') {
          if (fails(site.looks)) return
          for (const f of info?.formats ?? []) {
            writeFileSync(out.replace('%(format_id)s', String(f.format_id)), String(f.url).includes('.m3u8') ? PLAYLIST : FRONT)
            o.onStdoutLine?.(`YKREAD ${String(f.format_id)}`)
          }
          await step('look: ends')
          return end({ code: 0 })
        }
        // What is fetched, and whether what is there already is of the same. A finished file is taken as it is; of one that has begun
        // a byte less is there than had come (joined.ts, oneLess).
        const what = pieces ?? 'whole'
        const [file, partial] = [`${out}.mp4`, `${out}.f0.mp4.part`]
        const there = [file, partial].find((f) => existsSync(f))
        const is = there && readFileSync(there, 'utf8')
        // Of what has not got its name yet the last byte is always still to come (joined.ts).
        if (is !== undefined && (there === file ? is !== what : !is || !what.startsWith(is))) site.mixed.push(`${kind} after ${is.slice(0, 20)}`)
        if (there !== file) writeFileSync(partial, what)
        o.onStdoutLine?.('YKF {"id": "v", "format_id": "0", "ext": "mp4"}')
        await step(`${kind}: half way`)
        if (over || (there !== file && fails(site.runs))) return
        const limit = Number(at('--max-filesize') ?? Infinity)
        if (Number(site.json.reallyBytes ?? 0) > limit) {
          rmSync(partial)
          return end({ code: 0 })
        }
        if (there !== file) writeFileSync(file, what)
        rmSync(partial, { force: true })
        if (site.subtitles) writeFileSync(`${out}.tr.srt`, '1\n00:01:30,000 --> 00:01:32,000\nmerhaba\n')
        if (site.vttIsOpen) {
          writeFileSync(`${out}.tr.vtt`, 'WEBVTT\n\n00:01:30.000 --> 00:01:32.000\nmerhaba\n')
          o.onStderrLine?.(`WARNING: Unable to delete file ${out}.tr.vtt`)
        }
        o.onStdoutLine?.(`YKDONE ${JSON.stringify(file)}`)
        await step(`${kind}: ends`)
        end({ code: 0 })
      }
      o.signal?.addEventListener('abort', () => end({ aborted: true, killed: true }))
      if (o.signal?.aborted) end({ aborted: true, killed: true })
      else void Promise.resolve().then(work)
      return { pid: undefined, done, kill: async () => end({ killed: true }) }
    }
  }
})

vi.mock('../../src/main/engine/ytdlp/clip/cut', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/engine/ytdlp/clip/cut')>()),
  async cutClip(i: CutInput): Promise<CutResult> {
    const { site } = flow.getStore() as Start
    site.asked.push('cut')
    await step('cut: begins')
    const stopped = (): void => {
      if (i.signal?.aborted) throw new Error('stopped')
    }
    stopped()
    if (i.holes && site.missing) {
      site.missing--
      return { missing: 'the sound ends at 100 s instead of 114 s' }
    }
    const why = site.cutFails
    site.cutFails = undefined
    if (why) throw why
    writeFileSync(i.temp, 'half')
    await step('cut: half way')
    try {
      stopped()
    } catch (e) {
      rmSync(i.temp)
      throw e
    }
    writeFileSync(i.temp, `cut of ${readFileSync(i.input, 'utf8')}`)
    return { key: 79.5, size: statSync(i.temp).size }
  }
}))

const { CutError } = await import('../../src/main/engine/ytdlp/clip/cut')
const engine = (): Promise<typeof import('../../src/main/engine/ytdlp/download')> => import('../../src/main/engine/ytdlp/download')
let { createMediaTask } = await engine()
/** What only the process knew is gone with it: whose turn it is in a folder (finish.ts). */
const restart = async (): Promise<void> => {
  vi.resetModules()
  createMediaTask = (await engine()).createMediaTask
}
const { createRateLimiter } = await import('../../src/main/core/limiter')
const { DEFAULT_SETTINGS } = await import('../../src/shared/constants')
const { EngineError } = await import('../../src/main/contracts')

const root = mkdtempSync(join(tmpdir(), 'yk-ways-'))
afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }))
let n = 0

/** 10 minutes, 150 MB, as HLS; `format` and `more` change that. */
function site(o: Partial<Site> & { format?: Record<string, unknown>; more?: Record<string, unknown> } = {}): Site {
  const dir = join(root, `d${++n}`)
  mkdirSync(dir)
  const { format, more, ...rest } = o
  return {
    dir,
    json: { id: 'v', title: 'Başlık', extractor_key: 'Site', duration: 600, formats: [{ format_id: '0', ext: 'mp4', protocol: 'm3u8_native', url: HLS, filesize_approx: 150 * MIB, http_headers: { Referer: 'https://www.site.test/' }, ...format }], ...more },
    ...{ kept: true, looks: [], runs: [], missing: 0, subtitles: false, asked: [], calls: [], mixed: [], onDisk: new Map() },
    ...rest
  }
}
/** One file without an index: only the whole can be fetched. */
const plainFile = (size: number | undefined, duration: number | undefined) => ({ format: { protocol: 'https', url: 'https://cdn.site.test/v.mp4', filesize_approx: undefined, filesize: size }, more: { duration } })

const cookies = [{ domain: '.site.test', name: 'session', value: 'x', path: '/', secure: true, httpOnly: true, hostOnly: false }]
const quiet = { debug() {}, info() {}, warn() {}, error() {}, child: () => quiet }
interface Options {
  request?: Partial<DownloadRequest>
  session?: boolean
  settings?: Partial<Settings>
  state?: unknown
  stop?: Start['stop']
}

function start(s: Site, o: Options = {}): Start & { crashed: Promise<string>; end: Promise<TaskResult | { code: string; message: string; detail?: string }> } {
  let crash!: (v: string) => void
  const crashed = new Promise<string>((r) => (crash = r))
  const me = { site: s, steps: [], stop: o.stop, states: o.state ? [o.state] : [], saved: 0, over: () => crash('crashed') } as unknown as Start
  const lease = (text: string) => {
    const path = join(root, `yk-info-${++n}.json`)
    writeFileSync(path, text)
    const gone = async (): Promise<void> => rmSync(path, { force: true })
    return { path, release: gone, discard: gone }
  }
  const deps = {
    binaries: {
      ready: async () => ({ ytdlp: 'yt-dlp.exe', ffmpeg: 'ffmpeg.exe', ffprobe: 'ffprobe.exe' }),
      current: () => ({ ytdlp: 'yt-dlp.exe' }),
      track: () => () => {},
      processEnv: () => ({}),
      commonArgs: () => ({ jsRuntimeArgs: [], cacheDir: '' })
    },
    log: quiet,
    tempDir: root,
    reserve: () => () => {},
    reserved: () => new Set<string>(),
    infoJson: () => {
      const l = s.kept ? lease(JSON.stringify(s.json)) : undefined
      return l && { ...l, discard: async () => void (s.kept = false) }
    },
    part: {
      readPage: async () => {
        s.asked.push('page')
        await step('page')
        s.kept = true
        return { text: JSON.stringify(s.json) }
      },
      writeInfo: async (text: string) => {
        await step('writeInfo')
        return lease(text)
      }
    }
  } as unknown as Parameters<typeof createMediaTask>[0]
  const request = { url: 'https://www.site.test/v/1', qualityId: 'best', formatSelector: '0/b', source: 'app', duration: 600, clip: { start: 84, end: 114 }, ...o.request } as DownloadRequest
  const item = { id: `w${n}`, kind: 'media', status: 'queued', request, title: 'Başlık', outputDir: s.dir, duration: 30, progress: { downloadedBytes: 0 }, createdAt: 1, updatedAt: 1, ...(o.state ? { engineState: o.state } : {}) } as DownloadItem
  const cb = {
    ...{ onProgress() {}, onStatus() {}, onMeta() {} },
    onEngineState: (state: unknown) => void me.states.push(JSON.parse(JSON.stringify(state))),
    async saveNow() {
      await step('saveNow')
      me.saved = me.states.length - 1
    }
  }
  const ctx = { settings: { ...DEFAULT_SETTINGS, downloadDir: s.dir, ...o.settings }, limiter: createRateLimiter(0), cookies: o.session ? cookies : undefined }
  me.task = flow.run(me, () => createMediaTask(deps, item, ctx, cb))
  const end = me.task.done.catch((e: unknown) => (EngineError.is(e) ? { code: e.code, message: e.message, detail: e.detail } : { code: 'bug', message: String(e) }))
  return Object.assign(me, { crashed, end })
}
/** What a download that nobody stops asks for, and how it ends. */
async function outcome(s: Site, o: Options = {}): Promise<{ asked: string[]; end: string; detail?: string }> {
  const r = await start(s, o).end
  return { asked: s.asked, end: 'code' in r ? r.code : basename(r.filePath), detail: 'code' in r ? r.detail : undefined }
}

/** What its files are called until it is finished. */
const workOf = (d: Start): string => (d.states.at(-1) as { work: string }).work

const NAME = 'Başlık (1.24-1.54).mp4'
const FORBIDDEN = '\r[download] Got error: HTTP Error 403: Forbidden. Giving up after 3 retries'
const TOO_MANY = '\r[download] Got error: HTTP Error 429: Too Many Requests. Giving up after 3 retries'
const BROKEN = "\r[download] Got error: ('Connection aborted.', RemoteDisconnected('Remote end closed connection')). Giving up after 10 retries"

describe('the pieces are refused', () => {
  it('the page is read again, once; then the whole; then it is over', async () => {
    expect(await outcome(site({ runs: [FORBIDDEN] }))).toMatchObject({ asked: ['look', 'pieces', 'page', 'look', 'pieces', 'cut'], end: NAME })
    expect(await outcome(site({ runs: [TOO_MANY, TOO_MANY] }))).toMatchObject({ asked: ['look', 'pieces', 'page', 'look', 'pieces', 'whole', 'cut'], end: NAME })
    const all = await outcome(site({ runs: Array(9).fill(TOO_MANY) as string[] }))
    expect(all).toMatchObject({ asked: ['look', 'pieces', 'page', 'look', 'pieces', 'whole', 'whole from the page'], end: 'rate-limited' })
  })

  it('YouTube: the whole over one connection, as after any other refusal', async () => {
    const s = site({ runs: [FORBIDDEN, FORBIDDEN] })
    const d = start(s, { request: { url: 'https://www.youtube.com/watch?v=clipclipcli' } })
    expect(await d.end).toMatchObject({ filePath: join(s.dir, NAME) })
    expect(s.asked).toEqual(['look', 'pieces', 'page', 'look', 'pieces', 'whole from the page', 'cut'])
    const said = s.calls.filter((c) => c.kind !== 'look').map(({ args }) => [args[args.indexOf('-N') + 1], args.includes('--extractor-args')])
    expect(said).toEqual([['4', true], ['4', true], ['1', false]])
    expect(d.states.at(-1)).toMatchObject({ yt: 'plain', part: { how: 'whole' } })
  })

  it('a site that complains is not asked again with the person’s own session', async () => {
    expect(await outcome(site({ runs: [TOO_MANY] }), { session: true })).toMatchObject({ asked: ['look', 'pieces'], end: 'rate-limited', detail: expect.stringContaining('429') })
    // nor in the small reads, nor for the whole
    expect(await outcome(site({ looks: ['unable to download video data: HTTP Error 429: Too Many Requests'] }), { session: true })).toMatchObject({ asked: ['look'], end: 'rate-limited' })
    expect(await outcome(site({ ...plainFile(150 * MIB, 600), runs: [TOO_MANY] }), { session: true })).toMatchObject({ asked: ['look', 'whole'], end: 'rate-limited' })
    // what is there stays for the person's own new try
    const s = site({ runs: [TOO_MANY] })
    const first = start(s, { session: true })
    await first.end
    expect(readdirSync(s.dir)).toEqual([`${workOf(first)}.f0.mp4.part`])
    expect(await start(s, { session: true, state: first.states.at(-1) }).end).toMatchObject({ filePath: join(s.dir, NAME) })
    expect(s.mixed).toEqual([])
  })

  it('another refusal of it is asked about as without a session', async () => {
    expect(await outcome(site({ runs: [FORBIDDEN, FORBIDDEN] }), { session: true })).toMatchObject({ asked: ['look', 'pieces', 'page', 'look', 'pieces', 'whole', 'cut'], end: NAME })
  })

  it('a broken network is the queue’s: nothing else is tried, what is there is kept', async () => {
    const s = site({ runs: [BROKEN] })
    expect(await outcome(s)).toMatchObject({ asked: ['look', 'pieces'], end: 'network' })
    expect(readdirSync(s.dir)).toHaveLength(1)
    expect(await outcome(site({ looks: ['unable to download video data: timed out'] }))).toMatchObject({ asked: ['look'], end: 'network' })
  })

  it('the small reads: from a page that is read now, then the whole', async () => {
    const gone = 'unable to download video data: HTTP Error 404: Not Found'
    expect(await outcome(site({ looks: [gone] }))).toMatchObject({ asked: ['look', 'page', 'look', 'pieces', 'cut'], end: NAME })
    expect(await outcome(site({ looks: [gone, gone] }))).toMatchObject({ asked: ['look', 'page', 'look', 'whole', 'cut'], end: NAME })
    expect(await outcome(site({ kept: false, looks: [gone] }))).toMatchObject({ asked: ['page', 'look', 'whole', 'cut'], end: NAME })
    // too much for that: the site's own words
    expect(await outcome(site({ kept: false, looks: [gone], format: { filesize_approx: 1025 * MIB } }))).toMatchObject({ asked: ['page', 'look'], end: 'not-found' })
  })

  it('the pieces do not have all of the part: more of them, twice, then the whole', async () => {
    const s = site({ missing: 2 })
    expect(await outcome(s)).toMatchObject({ asked: ['look', 'pieces', 'cut', 'look', 'pieces', 'cut', 'look', 'pieces', 'cut'], end: NAME })
    const count = s.calls.filter((c) => c.kind === 'pieces').map((c) => String(c.info?.formats[0].hls_media_playlist_data).match(/#EXTINF/g)?.length)
    expect(count).toEqual([6, 10, 20])
    expect((await outcome(site({ missing: 3 }))).asked.slice(-3)).toEqual(['cut', 'whole', 'cut'])
    expect(await outcome(site({ missing: 3, format: { filesize_approx: 1025 * MIB } }))).toMatchObject({ end: 'no-parts' })
  })
})

describe('everything goes where the download goes', () => {
  it('the small reads and the pieces: the same proxy, cookies and headers, through yt-dlp', async () => {
    const s = site()
    await start(s, { session: true, settings: { proxy: 'socks5://127.0.0.1:1080' }, request: { headers: { 'User-Agent': 'UA 1.0' }, pageUrl: 'https://www.site.test/feed' } }).end
    const value = (args: string[], flag: string): string[] => args.filter((_a, i) => args[i - 1] === flag).map((a) => a.replace(/yk-cookies-[\w-]+/, 'yk-cookies'))
    const [look, pieces] = s.calls
    expect([look.kind, pieces.kind]).toEqual(['look', 'pieces'])
    for (const flag of ['--proxy', '--cookies', '--add-headers']) {
      expect(value(look.args, flag), flag).toEqual(value(pieces.args, flag))
      expect(value(look.args, flag), flag).not.toEqual([])
    }
    expect(look.info?.formats).toEqual([{ format_id: 'r0', url: HLS, ext: 'mp4', protocol: 'https', http_headers: { Referer: 'https://www.site.test/' } }])
    expect(JSON.stringify([look.info, pieces.info])).not.toContain('session')
  })

  it('the page is read once, whatever is fetched from it', async () => {
    // With the person's session nothing is kept from the probe.
    expect((await outcome(site({ kept: false }), { session: true })).asked).toEqual(['page', 'look', 'pieces', 'cut'])
    expect((await outcome(site({ kept: false, ...plainFile(150 * MIB, 600) }), { session: true })).asked).toEqual(['page', 'look', 'whole', 'cut'])
  })
})

describe('how much is fetched whole for a part that nobody was told about', () => {
  const whole = async (size: number | undefined, seconds: number | undefined, request: Partial<DownloadRequest> = {}, more: Record<string, unknown> = {}) => {
    const s = site(plainFile(size, seconds))
    Object.assign(s.json, more)
    const r = await outcome(s, { request: { duration: seconds, ...request } })
    const limit = s.calls.at(-1)?.args
    return [r.end === NAME ? 'fetched' : r.end, s.calls.filter((c) => c.kind !== 'look').length, limit?.includes('--max-filesize') && !limit.some((a) => a.includes('YKREAD')) ? Number(limit[limit.indexOf('--max-filesize') + 1]) / MIB : undefined]
  }
  const program = { source: 'api' } as const

  it('a program: 300 MB, or 20 minutes when no size is known', async () => {
    expect(await whole(300 * MIB, 600, program)).toEqual(['fetched', 1, undefined])
    expect(await whole(301 * MIB, 600, program)).toEqual(['no-parts', 0, undefined])
    expect(await whole(undefined, 1200, program)).toEqual(['fetched', 1, undefined])
    expect(await whole(undefined, 1201, program)).toEqual(['no-parts', 0, undefined])
    // a small one of two hours is small
    expect(await whole(100 * MIB, 7200, program)).toEqual(['fetched', 1, undefined])
  })

  it('the window and the browser: 1 GB or an hour, and more when the window has said so', async () => {
    for (const source of ['app', 'extension'] as const) {
      expect(await whole(1024 * MIB, 600, { source })).toEqual(['fetched', 1, undefined])
      expect(await whole(1025 * MIB, 600, { source })).toEqual(['no-parts', 0, undefined])
      expect(await whole(undefined, 3600, { source })).toEqual(['fetched', 1, undefined])
      expect(await whole(undefined, 3601, { source })).toEqual(['no-parts', 0, undefined])
    }
    expect(await whole(90_000 * MIB, 600, { clip: { start: 84, end: 114, whole: true } })).toEqual(['fetched', 1, undefined])
  })

  it('what the request said about the part counts when the page says nothing: its estimate, made up to the whole', async () => {
    // 30 s and the 2.5 s before them, of 600: 16 MB are 295 MB of it, 17 MB are 314 MB.
    expect(await whole(undefined, 600, { ...program, expectedSize: 16 * MIB })).toEqual(['fetched', 1, undefined])
    expect(await whole(undefined, 600, { ...program, expectedSize: 17 * MIB })).toEqual(['no-parts', 0, undefined])
  })

  it('neither the size nor the length: yt-dlp stops at the limit when the server says how much it is', async () => {
    const unknown = { duration: undefined }
    expect(await whole(undefined, undefined, { ...program, ...unknown })).toEqual(['fetched', 1, 300])
    expect(await whole(undefined, undefined, { ...program, ...unknown }, { reallyBytes: 301 * MIB })).toEqual(['no-parts', 1, 300])
    expect(await whole(undefined, undefined, unknown, { reallyBytes: 301 * MIB })).toEqual(['fetched', 1, 1024])
    expect(await whole(undefined, undefined, { clip: { start: 84, end: 114, whole: true } }, { reallyBytes: 9000 * MIB })).toEqual(['fetched', 1, undefined])
  })

  it('almost all of a video was asked for: the whole is no surprise, whatever its size', async () => {
    const s = site({ format: { filesize_approx: 5000 * MIB } })
    expect(await outcome(s, { request: { ...program, clip: { start: 0.5, end: 600 } } })).toMatchObject({ asked: ['whole', 'cut'] })
  })
})

describe('the file', () => {
  it.each([
    ['for this computer’s reasons', () => new Error('ENOSPC: no space left on device, write'), 'disk-full', 'ENOSPC'],
    ['because it is not right', () => new CutError('the cut is not what it should be', ['sound (aac): 1.2 s to 30 s instead of 0 s to 30 s']), 'unknown', 'sound (aac): 1.2 s to 30 s instead of 0 s to 30 s']
  ])('a cut that fails %s: why is said, what was downloaded stays, the next start only cuts', async (_what, why, code, detail) => {
    const s = site({ cutFails: why() })
    const first = start(s)
    expect(await first.end).toEqual({ code, message: 'The part could not be cut out', detail: expect.stringContaining(detail) })
    expect(readdirSync(s.dir)).toEqual([`${workOf(first)}.mp4`])
    s.asked = []
    expect(await start(s, { state: first.states.at(-1) }).end).toMatchObject({ filePath: join(s.dir, NAME) })
    expect(s.asked).toEqual(['cut'])
  })

  it('nothing is called fetched, cut or finished before the disk has it, however slow that is', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    try {
      const s = site()
      const waiting: Array<{ file: string; yes: () => void }> = []
      s.flushing = (path) => new Promise((yes) => void waiting.push({ file: basename(path), yes }))
      const d = start(s)
      let over = false
      void d.end.then(() => (over = true))
      const asked = async (n: number): Promise<string[]> => {
        while (waiting.length < n) await new Promise((r) => setImmediate(r))
        return waiting.map((w) => w.file)
      }
      const said = (what: 'fetched' | 'cut'): boolean => d.states.some((x) => !!(x as { part?: Record<string, unknown> }).part?.[what])
      // The last look at the pieces does not wait for longer than 2 s.
      await asked(1)
      const [FETCHED, CUT] = ['.mp4', '.temp.mp4'].map((end) => `${workOf(d)}${end}`)
      expect(await asked(1)).toEqual([FETCHED])
      await vi.advanceTimersByTimeAsync(2000)
      expect(await asked(2)).toEqual([FETCHED, FETCHED])
      expect([said('fetched'), s.asked]).toEqual([false, ['look', 'pieces']])
      for (const w of waiting) w.yes()
      expect((await asked(3))[2]).toBe(CUT)
      expect([said('fetched'), said('cut')]).toEqual([true, false])
      waiting[2].yes()
      expect((await asked(4))[3]).toBe(NAME)
      expect([said('cut'), over]).toEqual([true, false])
      waiting[3].yes()
      expect(await d.end).toMatchObject({ filePath: join(s.dir, NAME) })
    } finally {
      vi.useRealTimers()
    }
  })

  it('subtitles that yt-dlp has no use for any more and cannot delete: none are made of them for the part', async () => {
    const s = site({ subtitles: true, vttIsOpen: true })
    await start(s, { settings: { subtitles: { enabled: true, langs: ['tr'], embed: false, auto: false } } }).task.done
    expect(readdirSync(s.dir).sort()).toEqual([NAME, NAME.replace('.mp4', '.tr.srt')])
  })

  it('somebody else’s file got the name meanwhile: it stays, the part and its subtitles get the next one', async () => {
    const s = site({ subtitles: true })
    // the last moment before the part is named: it is cut, and that is being saved
    s.meanwhile = (step) => void (step === 'saveNow' && s.asked.includes('cut') && writeFileSync(join(s.dir, NAME), 'mine'))
    await start(s, { settings: { subtitles: { enabled: true, langs: ['tr'], embed: false, auto: false } } }).task.done
    expect(readFileSync(join(s.dir, NAME), 'utf8')).toBe('mine')
    expect(readdirSync(s.dir).sort()).toEqual(['Başlık (1.24-1.54) (2).mp4', 'Başlık (1.24-1.54) (2).tr.srt', NAME])
  })
})

interface Scene {
  what: string
  site: Partial<Site>
  request?: Partial<DownloadRequest>
  /** The state that it begins with, and its files. */
  state?(s: Site): unknown
  files?: string[]
  /** The person's own files. */
  mine: string[]
  /** What an undisturbed download asks for, its name, what is in it and in its subtitles; how many things are waited for. */
  asked: string[]
  name: string
  is: RegExp
  subtitles: string
  steps: number
}
const SCENES: Scene[] = [
  {
    // A lot happens: the kept addresses have run out, the pieces are refused, then they do not have the part.
    what: 'a part',
    site: { looks: ['unable to download video data: HTTP Error 403: Forbidden'], runs: [FORBIDDEN], missing: 1 },
    mine: ['Başlık (1.24-1.54) notlarım.docx', 'Başlık (1.24-1.55).yakala-3f9c2a.mp4', 'Başlık.mp4', 'Başlık.mp4.part'],
    asked: ['look', 'page', 'look', 'pieces', 'page', 'look', 'pieces', 'cut', 'look', 'pieces', 'cut'],
    name: NAME,
    is: /^cut of #EXTM3U/,
    subtitles: '1\n00:00:10,500 --> 00:00:12,500\nmerhaba\n',
    steps: 60
  },
  {
    what: 'a whole video',
    site: {},
    request: { clip: undefined },
    mine: ['Başlık notlarım.docx', 'Başlık 2.yakala-3f9c2a.mp4'],
    asked: ['whole'],
    name: 'Başlık.mp4',
    is: /^whole$/,
    subtitles: '1\n00:01:30,000 --> 00:01:32,000\nmerhaba\n',
    steps: 20
  },
  {
    what: 'a whole video that 1.0.5 left unfinished, beside a finished one of that name',
    site: {},
    request: { clip: undefined },
    state: (s) => ({ v: 1, engine: 'ytdlp', outputDir: s.dir, base: 'Başlık', selector: '0/b', formatIds: ['0'], createdAt: 1 }),
    files: ['Başlık.f0.mp4.part', 'Başlık.f0.mp4.ytdl', 'Başlık.f0.mp4.part-Frag3'],
    mine: ['Başlık.mp4', 'Başlık.notlarım.docx', 'Başlık.tr.srt'],
    asked: ['whole from the page'],
    name: 'Başlık (2).mp4',
    is: /^whole$/,
    subtitles: '1\n00:01:30,000 --> 00:01:32,000\nmerhaba\n',
    steps: 20
  }
]

/** It is stopped at every single thing that is waited for (reads and writes of files among them). */
describe.each(SCENES)('stopped at any moment: $what', ({ mine, name, ...sc }) => {
  const SUBS = { settings: { subtitles: { enabled: true, langs: ['tr'], embed: false, auto: false } }, request: sc.request }
  const scene = (): Site => {
    const s = site({ subtitles: true, ...sc.site, ...(sc.site.runs ? { runs: [...sc.site.runs] } : {}), ...(sc.site.looks ? { looks: [...sc.site.looks] } : {}) })
    for (const f of mine) writeFileSync(join(s.dir, f), 'mine')
    for (const f of sc.files ?? []) writeFileSync(join(s.dir, f), 'whole')
    return s
  }
  const left = (s: Site): string[] => readdirSync(s.dir).filter((f) => !mine.includes(f)).sort()
  const right = (s: Site): void => {
    expect(left(s)).toEqual([name, name.replace('.mp4', '.tr.srt')])
    expect(readFileSync(join(s.dir, name), 'utf8')).toMatch(sc.is)
    expect(readFileSync(join(s.dir, name.replace('.mp4', '.tr.srt')), 'utf8')).toBe(sc.subtitles)
    for (const f of mine) expect(readFileSync(join(s.dir, f), 'utf8')).toBe('mine')
    expect(s.mixed).toEqual([])
  }
  const steps = async (): Promise<string[]> => {
    const s = scene()
    const d = start(s, { ...SUBS, state: sc.state?.(s) })
    await d.task.done
    expect(s.asked).toEqual(sc.asked)
    right(s)
    return d.steps
  }

  it('a pause: the next start finishes it', { timeout: 180_000 }, async () => {
    const all = await steps()
    expect(all.length).toBeGreaterThan(sc.steps)
    for (const at of all.keys()) {
      const s = scene()
      const d = start(s, { ...SUBS, state: sc.state?.(s), stop: { at, how: 'pause' } })
      const r = await d.end
      await d.stopped
      const where = `${at}: ${all[at]}`
      if ('code' in r) {
        expect(r.code, where).toBe('paused')
        await start(s, { ...SUBS, state: d.states.at(-1) }).task.done
      }
      right(s)
    }
  })

  it('a cancel: nothing of it is left, and nothing else is gone', { timeout: 180_000 }, async () => {
    const all = await steps()
    let finished = 0
    for (const at of all.keys()) {
      const s = scene()
      const d = start(s, { ...SUBS, state: sc.state?.(s), stop: { at, how: 'cancel' } })
      const r = await d.end
      await d.stopped
      if ('code' in r) {
        expect([r.code, left(s)], `${at}: ${all[at]}`).toEqual(['canceled', []])
        for (const f of mine) expect(readFileSync(join(s.dir, f), 'utf8')).toBe('mine')
      } else {
        finished++
        right(s)
      }
    }
    // only while it is being named
    expect(finished).toBeLessThan(16)
  })

  it('a crash: the next start finishes it, whichever state was saved last', { timeout: 180_000 }, async () => {
    const all = await steps()
    // Before anything that changes the folder: after it, the next of them finds the same.
    const points = [...all.keys()].filter((at) => /^(?:rm|rename|writeFile|saveNow)$|^(?:pieces|whole|whole from the page|cut): /.test(all[at]))
    expect(points.length).toBeGreaterThan(5)
    for (const at of points) {
      // The queue is written every few seconds: any state since the last one that was waited for may be the saved one.
      for (let later = 0, more = true; more; later++) {
        const s = scene()
        const d = start(s, { ...SUBS, state: sc.state?.(s), stop: { at, how: 'crash' } })
        expect(await Promise.race([d.crashed, d.end])).toBe('crashed')
        more = d.saved + later < d.states.length - 1
        await restart()
        const { filePath } = await start(s, { ...SUBS, state: d.states[d.saved + later] }).task.done
        expect(filePath, `${at}: ${all[at]}, ${later} later`).toBe(join(s.dir, name))
        right(s)
      }
    }
  })
})

describe('a power cut', () => {
  const SUBS = { settings: { subtitles: { enabled: true, langs: ['tr'], embed: false, auto: false } } }
  const HOUR = 3_600_000
  /** Windows is started again: names and sizes are right, and what had not been flushed is zeros. */
  const powerCut = async (s: Site): Promise<void> => {
    for (const f of readdirSync(s.dir)) {
      const path = join(s.dir, f)
      if (s.onDisk.get(path) !== readFileSync(path, 'utf8')) writeFileSync(path, Buffer.alloc(statSync(path).size))
    }
    windows.started = Date.now()
    await restart()
  }

  it('the next start finishes a part from what was on the disk for certain, whenever it was', { timeout: 180_000 }, async () => {
    // Its first pieces are found to be too few.
    const once = start(site({ missing: 1 }))
    await once.task.done
    const points = [...once.steps.keys()].filter((at) => /^(?:rm|rename|writeFile|open|saveNow)$|^(?:pieces|cut): /.test(once.steps[at]))
    expect(points.length).toBeGreaterThan(20)
    for (const at of points) {
      for (let later = 0, more = true; more; later++) {
        windows.started = Date.now() - HOUR
        const s = site({ missing: 1 })
        const d = start(s, { stop: { at, how: 'crash' } })
        expect(await Promise.race([d.crashed, d.end])).toBe('crashed')
        more = d.saved + later < d.states.length - 1
        await powerCut(s)
        const { filePath } = await start(s, { state: d.states[d.saved + later] }).task.done
        const where = `${at}: ${once.steps[at]}, ${later} later`
        expect([filePath, readdirSync(s.dir), s.mixed], where).toEqual([join(s.dir, NAME), [NAME], []])
        const text = readFileSync(filePath, 'utf8')
        expect(text, where).toMatch(/^cut of #EXTM3U/)
        expect(s.onDisk.get(filePath), where).toBe(text)
      }
    }
  })

  it('so it is with the subtitles beside it', async () => {
    const once = start(site({ subtitles: true }), SUBS)
    await once.task.done
    windows.started = Date.now() - HOUR
    const s = site({ subtitles: true })
    // It is cut, and that is saved: the subtitles are the first to get their name.
    const d = start(s, { ...SUBS, stop: { at: once.steps.indexOf('rename'), how: 'crash' } })
    expect(await Promise.race([d.crashed, d.end])).toBe('crashed')
    await powerCut(s)
    await start(s, { ...SUBS, state: d.states.at(-1) }).task.done
    expect(readFileSync(join(s.dir, NAME.replace('.mp4', '.tr.srt')), 'utf8')).toContain('merhaba')
  })
})

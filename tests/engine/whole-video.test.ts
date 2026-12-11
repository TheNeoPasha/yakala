/**
 * Downloading a part of a video changed nothing about whole videos: the same command lines for yt-dlp, the
 * same file names, the same saved state as before it (commit 2a02938).
 *
 * The fixture was written by this very file in a checkout of that commit, with YAKALA_WRITE_WHOLE naming it.
 * When an argument changes on purpose, change it in the fixture by hand, so that the difference is seen.
 * Newer, and left out here: the name that a video has while it is being made (files.ts), and what the saved state says about
 * that name and about pieces (joined.ts).
 */
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type { RunHandle, RunOptions, RunResult } from '../../src/main/engine/ytdlp/run'
import type { CookieRecord, DownloadRequest, Settings } from '../../src/shared/types'

const FIXTURE = join(__dirname, '..', 'fixtures', 'ytdlp', 'whole-downloads.json')
const write = process.env.YAKALA_WRITE_WHOLE

/** What each run of the stand-in for yt-dlp answers; the last one writes the file. */
interface Step {
  err?: string[]
  code: number
}
let steps: Step[] = []
let calls: string[][] = []
let ext = 'mp4'

vi.mock('../../src/main/engine/ytdlp/run', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/main/engine/ytdlp/run')>()
  return {
    ...real,
    run(opts: RunOptions): RunHandle {
      calls.push(opts.args)
      const step = steps.shift() ?? { code: 0 }
      const base = opts.args[opts.args.indexOf('-o') + 1].replace(/\.%\(ext\)s$/, '').replaceAll('%%', '%')
      let finish!: (r: RunResult) => void
      const done = new Promise<RunResult>((r) => (finish = r))
      setTimeout(() => {
        opts.onStdoutLine?.(`YKF {"id": "v", "format_id": "399+251", "ext": "${ext}"}`)
        opts.onStdoutLine?.('YKRF [{"format_id": "399", "ext": "mp4", "vcodec": "av01"}, {"format_id": "251", "ext": "webm", "vcodec": "none"}]')
        for (const l of step.err ?? []) opts.onStderrLine?.(l)
        if (step.code === 0) {
          writeFileSync(`${base}.${ext}`, 'video')
          opts.onStdoutLine?.(`YKDONE ${JSON.stringify(`${base}.${ext}`)}`)
        }
        finish({ code: step.code, signal: null, stdout: '', stderrTail: step.err ?? [], timedOut: false, aborted: false, killed: false, durationMs: 5 })
      }, 1)
      return { pid: undefined, done, kill: async () => {} }
    }
  }
})

const { createMediaTask } = await import('../../src/main/engine/ytdlp/download')
const { createRateLimiter } = await import('../../src/main/core/limiter')
const { DEFAULT_SETTINGS } = await import('../../src/shared/constants')

interface Case {
  request: Partial<DownloadRequest>
  title?: string
  settings?: Partial<Settings>
  plan?: { ext?: string; extractAudio?: boolean; merge?: 'mp4' | 'mkv' }
  cookies?: CookieRecord[]
  limit?: number
  /** The probe's info JSON is there. */
  info?: boolean
  engineState?: Record<string, unknown>
  /** A folder whose path has about this many characters. */
  deep?: number
  ext?: string
  steps?: Step[]
}

const YT = 'https://www.youtube.com/watch?v=jNQXAC9IVRw'
const refused = (status: string): Step => ({ code: 1, err: [`ERROR: unable to download video data: HTTP Error ${status}`] })
const cookie: CookieRecord = { domain: '.site.test', name: 'session', value: 'x', path: '/', secure: true, httpOnly: true, hostOnly: false }
const subs = { enabled: true, langs: ['tr', 'en'], embed: true, auto: false }

const CASES: Record<string, Case> = {
  'YouTube, best, from the probe': { request: { url: YT, qualityId: 'best', formatSelector: '399+251/bv*+ba/b' }, plan: { ext: 'mp4', merge: 'mp4' }, info: true },
  'YouTube, best as MKV': { request: { url: YT, qualityId: 'best', formatSelector: '616+251/bv*+ba/b' }, plan: { ext: 'mkv', merge: 'mkv' }, ext: 'mkv', info: true },
  'YouTube, compatible, with subtitles in the file': { request: { url: YT, qualityId: 'compat-best', formatSelector: '137+140/bv*[vcodec^=avc1]+ba[acodec^=mp4a]/b', subtitles: subs }, plan: { ext: 'mp4' }, info: true },
  'YouTube, 720p, under a speed limit': { request: { url: YT, qualityId: 'h720' }, limit: 500_000 },
  'YouTube, one format': { request: { url: YT, qualityId: 'fmt:22', formatSelector: '22' }, settings: { connections: 12 } },
  'YouTube, refused: whole formats, then IPv4': { request: { url: YT, qualityId: 'best', formatSelector: '399+251/bv*+ba/b' }, info: true, steps: [refused('403: Forbidden'), refused('403: Forbidden'), refused('429: Too Many Requests')] },
  'the sound as it is': { request: { url: YT, qualityId: 'audio', formatSelector: '251/ba/b' }, plan: { ext: 'opus', extractAudio: true }, ext: 'opus', info: true },
  'the sound, AAC': { request: { url: YT, qualityId: 'audio-m4a', formatSelector: '140/ba[acodec^=mp4a]/ba/b' }, plan: { ext: 'm4a', extractAudio: true }, ext: 'm4a' },
  'the sound, MP3': { request: { url: YT, qualityId: 'audio-mp3' }, plan: { ext: 'mp3' }, ext: 'mp3' },
  'the sound, left in its container': { request: { url: 'https://sound.site.test/1', qualityId: 'audio' }, plan: { ext: 'mka', extractAudio: false }, ext: 'mka' },
  'another site, with the browser’s session and a proxy': {
    request: { url: 'https://www.site.test/reel/1', pageUrl: 'https://www.site.test/feed', headers: { 'User-Agent': 'UA 1.0', Cookie: 'no' }, qualityId: 'best', formatSelector: 'hd/b' },
    cookies: [cookie],
    settings: { proxy: 'socks5://127.0.0.1:1080' }
  },
  'another site, its probe’s addresses refused: from the page': { request: { url: 'https://www.site.test/v/2', qualityId: 'best', formatSelector: 'v1+a1/bv*+ba/b' }, info: true, steps: [refused('404: Not Found')] },
  'always MKV, subtitles next to it, also automatic ones': {
    request: { url: 'https://www.site.test/v/3', qualityId: 'h1080' },
    settings: { container: 'mkv', subtitles: { ...subs, embed: false, auto: true }, embedMetadata: false },
    ext: 'mkv'
  },
  'always MP4, nothing embedded': { request: { url: 'https://www.site.test/v/4', qualityId: 'best' }, settings: { container: 'mp4', embedChapters: false, embedThumbnail: false } },
  'a stream with a name of its own': { request: { url: 'https://cdn.site.test/master.m3u8', filename: 'Konferans: 1. gün', qualityId: 'best' }, title: 'master' },
  'a title Windows does not take': { request: { url: 'https://www.site.test/v/5', qualityId: 'best' }, title: '100% "gerçek"? a/b: <c>' },
  'a deep folder': { request: { url: YT, qualityId: 'best', formatSelector: '399+251/bv*+ba/b' }, title: 'Uzun bir yolun sonundaki video', deep: 225 },
  'resumed, as an earlier version saved it': {
    request: { url: YT, qualityId: 'best', formatSelector: '399+251/bv*+ba/b' },
    engineState: { v: 1, engine: 'ytdlp', outputDir: '<DIR>', base: 'Yarım kalan (2)', selector: '399+251/bv*+ba/b', qualityId: 'best', plan: { ext: 'mkv', merge: 'mkv' }, formatIds: ['399', '251-drc'], yt: 'dashy', createdAt: 1 }
  }
}

let root = ''
let was: Record<string, unknown> = {}
const now: Record<string, unknown> = {}
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'yk-whole-'))
  if (!write) was = JSON.parse(readFileSync(FIXTURE, 'utf8')) as Record<string, unknown>
})
afterAll(() => {
  rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  if (write) writeFileSync(write, `${JSON.stringify(now, null, 1)}\n`)
})

const quiet = { debug() {}, info() {}, warn() {}, error() {}, child: () => quiet }
let n = 0

async function download(c: Case): Promise<unknown> {
  let dir = join(root, `c${++n}`)
  if (c.deep) dir = join(dir, 'a'.repeat(Math.max(1, c.deep - dir.length - 1)))
  mkdirSync(dir, { recursive: true })
  const info = join(root, 'yk-info-probe.json')
  writeFileSync(info, '{}')
  steps = [...(c.steps ?? [])]
  calls = []
  ext = c.ext ?? 'mp4'
  const states: Array<Record<string, unknown>> = []
  const deps = {
    binaries: {
      ready: async () => ({ ytdlp: 'yt-dlp.exe', ffmpeg: 'C:\\app\\bin\\ffmpeg.exe', ffprobe: 'C:\\app\\bin\\ffprobe.exe' }),
      current: () => ({ ytdlp: 'yt-dlp.exe' }),
      track: () => () => {},
      processEnv: () => ({}),
      commonArgs: () => ({ ffmpegDir: 'C:\\app\\bin', jsRuntimeArgs: ['--js-runtimes', 'deno:C:\\app\\bin\\deno.exe'], cacheDir: 'C:\\app\\cache' })
    },
    log: quiet,
    tempDir: root,
    reserve: () => () => {},
    reserved: () => new Set<string>(),
    planFor: async () => c.plan,
    infoJson: () => (c.info ? { path: info, release: async () => {}, discard: async () => {} } : undefined)
  } as unknown as Parameters<typeof createMediaTask>[0]
  const engineState = c.engineState && JSON.parse(JSON.stringify(c.engineState).replace('"<DIR>"', JSON.stringify(dir)))
  const item = {
    id: `w${n}`,
    kind: 'media' as const,
    status: 'queued' as const,
    request: { source: 'app' as const, ...c.request } as DownloadRequest,
    title: c.title ?? 'Hayvanat bahçesinde',
    outputDir: dir,
    progress: { downloadedBytes: 0 },
    createdAt: 1,
    updatedAt: 1,
    ...(engineState ? { engineState } : {})
  }
  const ctx = { settings: { ...DEFAULT_SETTINGS, downloadDir: dir, ...c.settings }, limiter: createRateLimiter(c.limit ?? 0), cookies: c.cookies }
  const cb = { onProgress() {}, onStatus() {}, onMeta() {}, onEngineState: (s: Record<string, unknown>) => void states.push(s) }
  const result = await createMediaTask(deps, item, ctx, cb).done
  // What is this computer's: the folders, the name of the cookie file, the time. And what makes a name one for the work.
  const plain = (v: unknown): unknown =>
    JSON.parse(
      JSON.stringify(v)
        .replaceAll(JSON.stringify(dir).slice(1, -1), '<DIR>')
        .replaceAll(JSON.stringify(root).slice(1, -1), '<TEMP>')
        .replace(/yk-cookies-[\w-]+/g, 'yk-cookies')
        .replace(/"createdAt":\d+/g, '"createdAt":0')
        .replace(/\.yakala-[0-9a-f]{6}/g, '')
    )
  const { joined, work, made, chosen: _chosen, ...state } = states.at(-1) as Record<string, unknown>
  expect(joined).toMatchObject({ files: {}, parts: {} })
  expect(work).toMatch(/\.yakala-[0-9a-f]{6}$/)
  expect(made).toMatchObject({ name: basename(result.filePath) })
  return plain({ runs: calls, state, file: result.filePath })
}

it.each(Object.keys(CASES))('%s', async (name) => {
  now[name] = await download(CASES[name])
  if (!write) expect(now[name]).toEqual(was[name])
})

it('every case is in the fixture', () => {
  if (!write) expect(Object.keys(was).sort()).toEqual(Object.keys(CASES).sort())
})

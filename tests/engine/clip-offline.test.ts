/**
 * A part of a video with the real yt-dlp and ffmpeg, from a local server: only the part's bytes are fetched, the picture
 * starts with the keyframe before the asked moment and the sound with it, in sync with and without MP4 edit lists,
 * nothing is re-encoded; pause, cancel, refusals, proxies, sites that serve no pieces, a crash after the cut.
 *
 * Every case has a server, a page and folders of its own, and some of them run side by side.
 */
import { afterAll, beforeAll, describe, expect, it, vi, type TestContext } from 'vitest'
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { clipLength } from '../../src/shared/clip'
import type { ClipRange, DownloadItem, DownloadRequest, Settings } from '../../src/shared/types'
import type { DownloadTask } from '../../src/main/contracts'
import { EXTRACTOR_ARGS, type DownloadPlan } from '../../src/main/engine/ytdlp/args'
import type { PartTuning } from '../../src/main/engine/ytdlp/clip/plan'
import { createMediaTask, type MediaEngineState, type MediaTaskDeps } from '../../src/main/engine/ytdlp/download'
import { createEngineWith } from '../../src/main/engine/ytdlp/facade'
import { createInfoJsonStore, formatIdsOf, requestFingerprint } from '../../src/main/engine/ytdlp/infojson'
import type { YtFormat, YtInfo } from '../../src/main/engine/ytdlp/types'
import { countingServer, cutOf, ffprobeJson, forwardingProxy, LATE, LENGTH, makeClipMedia, youtubeJson, type ClipMedia } from './helpers/clip-media'
import { fakeHttpEngine, fakeLimiter, mediaItem, recorder, settings, testLog, type Recorder } from './helpers/engine'
import { BUNDLED_BIN, haveBinaries, ROOT, sleep, tool } from './helpers/media'

const BASE = join(ROOT, 'test-output', 'engine-clip')
const run = haveBinaries() ? describe.concurrent : describe.skip
const MP4: DownloadPlan = { ext: 'mp4', merge: 'mp4', extractAudio: false }
const MKV: DownloadPlan = { ext: 'mkv', merge: 'mkv', extractAudio: false }
/** For files of 1 MB, and for a site that refuses at once. */
const TUNING: Partial<PartTuning> = { minSaved: 0, firstLook: 4096, minChunk: 32 * 1024, retrySleep: '0' }

let media: ClipMedia
beforeAll(async () => {
  if (!haveBinaries()) return
  rmSync(BASE, { recursive: true, force: true })
  mkdirSync(BASE, { recursive: true })
  media = await makeClipMedia(join(ROOT, 'test-output', 'engine-media'))
}, 240_000)
afterAll(() => rmSync(BASE, { recursive: true, force: true, maxRetries: 3 }))

/** Changes what the page says; `n`: how often it was read before. */
type Change = (json: YtInfo, n: number) => void
interface Options {
  plan?: DownloadPlan
  /** Another page than YouTube's: the video itself, so that nothing ever asks YouTube. */
  change?: Change
  env?: NodeJS.ProcessEnv
  proxy?: string
  ffmpeg?: string
  /** The page was not read yet. */
  unread?: boolean
}
interface Start {
  task: DownloadTask
  rec: Recorder
  item: DownloadItem
}
let places = 0

/** A site, and a computer that downloads from it. */
async function place(t: Pick<TestContext, 'onTestFinished'>, o: Options = {}) {
  const root = join(BASE, `p${++places}`)
  const [dir, temp] = [join(root, 'out'), join(root, 'tmp')]
  for (const d of [dir, temp]) mkdirSync(d, { recursive: true })
  const server = await countingServer(media.dir)
  t.onTestFinished(() => server.close())
  const url = o.change ? `${server.url}/whole.mp4` : 'https://www.youtube.com/watch?v=clipclipcli'
  const proxy = o.proxy ?? ''
  let store = createInfoJsonStore(temp)
  let pages = 0
  const readPage = async (): Promise<string> => {
    const json = youtubeJson(server.url, media) as unknown as YtInfo
    o.change?.(json, pages)
    pages++
    const text = JSON.stringify(json)
    await store.put([url], { text, fingerprint: requestFingerprint({ proxy, headers: [], extractorArgs: EXTRACTOR_ARGS }), formatIds: formatIdsOf(json), withCookies: false })
    return text
  }
  const bins = { ytdlp: tool('yt-dlp') as string, ffmpeg: o.ffmpeg ?? (tool('ffmpeg') as string), ffprobe: tool('ffprobe') as string }
  const deps: MediaTaskDeps = {
    binaries: {
      ready: async () => bins,
      current: () => bins,
      track: () => () => {},
      // A dead proxy for https: whatever goes wrong here, no test ever reaches YouTube.
      processEnv: () => ({ ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', HTTPS_PROXY: 'http://127.0.0.1:9', ...o.env }),
      commonArgs: () => ({ ffmpegDir: BUNDLED_BIN, jsRuntimeArgs: [], cacheDir: join(BASE, 'cache') })
    } as unknown as MediaTaskDeps['binaries'],
    log: testLog,
    tempDir: temp,
    reserve: () => () => {},
    reserved: () => new Set(),
    planFor: async () => o.plan ?? MP4,
    infoJson: (urls, fingerprint, ids) => store.acquire(urls, fingerprint, ids),
    part: { readPage: async () => ({ text: await readPage() }), writeInfo: (text) => store.write(text), tuning: TUNING }
  }
  const start = (item: DownloadItem, s: Partial<Settings> = {}, limiter = fakeLimiter()): Start => {
    const rec = recorder()
    return { item, rec, task: createMediaTask(deps, item, { settings: settings({ embedThumbnail: false, proxy, ...s }), limiter }, rec) }
  }
  if (!o.unread) await readPage()
  return {
    ...{ dir, server, deps, start },
    pages: () => pages,
    files: () => readdirSync(dir).sort(),
    /** Info JSONs and what yt-dlp read for us. */
    tempFiles: () => readdirSync(temp).filter((f) => f.startsWith('yk-')),
    part: (formatSelector: string, clip: ClipRange, request: Partial<DownloadRequest> = {}): DownloadItem =>
      mediaItem({ url, kind: 'media', qualityId: 'best', formatSelector, duration: LENGTH, title: 'Klip', clip, ...request }, dir, { duration: clipLength(clip, LENGTH) }),
    /** The same download in a new process: what it reported is there, what it had kept in mind is not. */
    again(a: Start): Start {
      store = createInfoJsonStore(temp)
      return start({ ...a.item, engineState: JSON.parse(JSON.stringify(a.rec.engineState)) as Record<string, unknown> })
    }
  }
}

const stateOf = (s: Start): NonNullable<MediaEngineState['part']> => (s.rec.engineState as unknown as MediaEngineState).part ?? {}
const workOf = (s: Start): string => (s.rec.engineState as unknown as MediaEngineState).work as string
/** What the part comes to, as it was decided for files with an index. */
const bytesOf = (s: Start): number => (JSON.parse(stateOf(s).what as string) as Array<[string, number, [Array<[number, number]>, number]]>).flatMap(([, , [spans]]) => spans).reduce((n, [a, b]) => n + b - a + 1, 0)
const wholeSize = (): number => statSync(media.mp4).size

/** Another site than YouTube, with these formats. */
const site =
  (formats: (url: string) => Array<Record<string, unknown>>): Change =>
  (json) =>
    void Object.assign(json, { extractor_key: 'Site', formats: formats(String((json.formats as YtFormat[])[0].url).split('/yt/')[0]).map((f) => ({ http_headers: {}, ...f })) })
const hls = (path: string): Change => site((url) => [{ format_id: '0', ext: 'mp4', protocol: 'm3u8_native', vcodec: 'h264', acodec: 'aac', url: url + path }])
const plain = (path: string, more: Record<string, unknown> = {}): Change => site((url) => [{ format_id: '0', ext: 'mp4', protocol: 'https', vcodec: 'h264', acodec: 'aac', url: url + path, ...more }])

/** The picture from the keyframe at `key` and the sound from the same moment, both to the end, edit lists or not. */
async function expectPart(file: string, whole: string, key: number, end: number): Promise<void> {
  const { video, audio } = await cutOf(file, whole)
  expect(video).toMatchObject({ key: true, hidden: 0 })
  expect(video.first).toBeCloseTo(key, 1)
  expect(video.zero).toBeCloseTo(key, 1)
  expect(Math.abs(video.last - end)).toBeLessThan(0.2)
  expect(audio).toHaveLength(1)
  expect(Math.abs(audio[0].zero - video.zero)).toBeLessThan(0.024)
  expect(Math.abs(audio[0].last - end)).toBeLessThan(0.1)
  // A program that ignores MP4 edit lists: less than two packets off, not seconds.
  if (file.endsWith('.mp4')) expect(Math.abs(audio[0].zeroRaw - video.zeroRaw)).toBeLessThan(0.047)
}

run('a part of a video (offline, real yt-dlp + ffmpeg)', () => {
  it('MP4: only the part’s bytes; picture and sound start together on the keyframe, edit lists or not', async (t) => {
    const p = await place(t)
    const kept = p.tempFiles()
    const { task, rec } = p.start(p.part('137+140/b', { start: 42, end: 52 }))
    const { filePath } = await task.done
    expect(p.files()).toEqual(['Klip (0.42-0.52).mp4'])
    // keyframes every 5.3 s: 37.1 is the one before 42
    await expectPart(filePath, media.mp4, 37.1, 52)
    // The fronts of both files first; then only what the part needs.
    expect(p.server.requests.slice(0, 2).sort()).toEqual(['/yt/137.mp4?itag=137&range=0-4735', '/yt/140.m4a?itag=140&range=0-4735'])
    expect(p.server.bytes).toBeLessThan(wholeSize() * 0.45)
    expect(p.pages()).toBe(1)
    expect(p.tempFiles()).toEqual(kept)
    expect(rec.statuses).toContain('processing')
    expect(rec.progress.some((x) => (x.percent ?? 0) > 0 && (x.percent ?? 0) < 100)).toBe(true)
  })

  it.for([
    ['from the beginning', { start: 0, end: 10 }, 'Klip (0.00-0.10).mp4', 0, 10],
    ['one second', { start: 60.2, end: 61.2 }, 'Klip (1.00,2-1.01,2).mp4', 58.3, 61.2],
    ['to the end', { start: 70 }, 'Klip (1.10-1.20).mp4', 68.9, LENGTH]
  ] as Array<[string, ClipRange, string, number, number]>)('%s', async ([, clip, name, key, end], t) => {
    const p = await place(t)
    const { filePath } = await p.start(p.part('137+140/b', clip)).task.done
    expect(p.files()).toEqual([name])
    await expectPart(filePath, media.mp4, key, end)
  })

  it('MKV, a chapter picked: its name, its chapters', async (t) => {
    const p = await place(t, { plan: MKV })
    const { filePath } = await p.start(p.part('248+251/b', { start: 30, end: 60, chapter: 'Yemek: tarif' }), { embedChapters: true }).task.done
    expect(p.files()).toEqual(['Klip - Yemek - tarif.mkv'])
    await expectPart(filePath, media.mkv, 30, 60)
    const { chapters } = await ffprobeJson(filePath, ['-show_chapters'])
    expect(chapters.map((x: any) => [Number(x.start_time), Number(x.end_time), x.tags.title])).toEqual([[0, 20, 'Yemek: tarif'], [20, 30, 'Son']])
  })

  it.for([
    ['248', 'webm', 40],
    ['137', 'mp4', 37.1]
  ] as const)('the picture alone as the site has it (%s): nothing rewrites it, and its index is the whole file’s', async ([id, ext, key], t) => {
    const p = await place(t, { plan: { ext, extractAudio: false } })
    const { filePath } = await p.start(p.part(id, { start: 42, end: 52 }, { qualityId: `fmt:${id}` }), { embedMetadata: false, embedChapters: false }).task.done
    expect(p.files()).toEqual([`Klip (0.42-0.52).${ext}`])
    const { video, audio } = await cutOf(filePath, ext === 'mp4' ? media.mp4 : media.mkv)
    expect(audio).toEqual([])
    expect(video.zero).toBeCloseTo(key, 2)
    expect(Math.abs(video.last - 52)).toBeLessThan(0.2)
  })

  it.for([
    ['audio', 'opus', '251', '251.webm', 'cut by ExtractAudio'],
    ['audio-m4a', 'm4a', '140', '140.m4a', 'cut here']
  ])('sound only (%s) starts exactly there', async ([quality, ext, id, from], t) => {
    const p = await place(t, { plan: { ext, extractAudio: true } })
    const { filePath } = await p.start(p.part(`${id}/ba`, { start: 41.5, end: 52 }, { qualityId: quality })).task.done
    expect(p.files()).toEqual([`Klip (0.41,5-0.52).${ext}`])
    const [a] = (await cutOf(filePath, join(media.dir, 'yt', from))).audio
    for (const x of [a.first, a.zero]) expect(Math.abs(x - 41.5)).toBeLessThan(0.03)
    expect(Math.abs(a.last - 52)).toBeLessThan(0.05)
    expect(p.server.bytes).toBeLessThan(statSync(join(media.dir, 'yt', from)).size * 0.7)
  })

  it('subtitles next to the video begin with it', async (t) => {
    const p = await place(t)
    await p.start(p.part('137+140/b', { start: 42, end: 52 }, { subtitles: { enabled: true, langs: ['tr'], embed: false, auto: false } })).task.done
    expect(p.files()).toEqual(['Klip (0.42-0.52).mp4', 'Klip (0.42-0.52).tr.srt'])
    // the picture starts at 37.1: the line of second 37 is still shown
    expect(readFileSync(join(p.dir, 'Klip (0.42-0.52).tr.srt'), 'utf8').split('\n\n').slice(0, 2)).toEqual(['1\n00:00:00,000 --> 00:00:00,700\nsatır 37', '2\n00:00:00,900 --> 00:00:01,700\nsatır 38'])
  })

  it('sound that is over long before the part begins: the picture alone', async (t) => {
    const p = await place(t)
    const { filePath } = await p.start(p.part('137+139/b', { start: 42, end: 52 })).task.done
    const { video, audio } = await cutOf(filePath, media.mp4)
    expect(video.zero).toBeCloseTo(37.1, 2)
    expect(audio).toEqual([])
  })

  /* ---------------------------------------------------------------- stopping and going on */

  it('pause and resume: the same bytes are asked for and what is there is kept, also when the page is read again', async (t) => {
    const p = await place(t)
    p.server.speed = 60_000
    const a = p.start(p.part('137+140/b', { start: 42, end: 62 }))
    await vi.waitUntil(() => p.server.bytes > 250_000, { timeout: 20_000 })
    await a.task.pause()
    await expect(a.task.done).rejects.toMatchObject({ code: 'paused' })
    expect(stateOf(a)).toMatchObject({ how: 'pieces', what: expect.any(String) })
    expect(p.files().length).toBeGreaterThan(0)
    expect(p.files().every((f) => f.startsWith(`${workOf(a)}.`))).toBe(true)
    p.server.reset()
    const b = p.again(a)
    const { filePath } = await b.task.done
    expect(p.pages()).toBe(2)
    expect(stateOf(b).what).toBe(stateOf(a).what)
    expect(p.server.bytes).toBeLessThan(bytesOf(b) - 100_000)
    expect(p.files()).toEqual(['Klip (0.42-1.02).mp4'])
    await expectPart(filePath, media.mp4, 37.1, 62)
  })

  it('a new share of the speed limit on the way: yt-dlp is started again and goes on', async (t) => {
    const p = await place(t)
    p.deps.shareTiming = { settleMs: 100, minRunMs: 100 }
    const limiter = fakeLimiter(100_000)
    const a = p.start(p.part('137+140/b', { start: 42, end: 62 }), {}, limiter)
    await vi.waitUntil(() => p.server.bytes > 150_000, { timeout: 20_000 })
    limiter.setLimit(0)
    const { filePath } = await a.task.done
    await expectPart(filePath, media.mp4, 37.1, 62)
    expect(p.server.bytes).toBeLessThan(bytesOf(a) + 150_000)
    expect(p.pages()).toBe(1)
  })

  it('cancel leaves nothing, and takes nothing else with it', async (t) => {
    const p = await place(t)
    const mine = ['Klip (0.42-1.02) notlar.docx', 'Klip (0.42-1.02).mp4.part', 'Klip (0.42-1.02).yakala-12345.mp4', 'Klip.mp4']
    for (const f of mine) writeFileSync(join(p.dir, f), 'benim')
    p.server.speed = 40_000
    const { task } = p.start(p.part('137+140/b', { start: 42, end: 62 }))
    await vi.waitUntil(() => p.files().length > mine.length + 1, { timeout: 20_000 })
    await task.cancel()
    await expect(task.done).rejects.toMatchObject({ code: 'canceled' })
    await sleep(200)
    expect(p.files()).toEqual(mine)
  })

  it('offline on the way: the error is the network’s, what is there is kept, the next start goes on', async (t) => {
    const p = await place(t)
    p.server.speed = 400_000
    p.server.refuse = () => (p.server.bytes > 200_000 ? -1 : 0)
    const a = p.start(p.part('137+140/b', { start: 42, end: 62 }))
    await expect(a.task.done).rejects.toMatchObject({ code: 'network' })
    expect(stateOf(a).how).toBe('pieces')
    expect(p.files().length).toBeGreaterThan(0)
    p.server.reset()
    const b = p.again(a)
    const { filePath } = await b.task.done
    expect(p.server.bytes).toBeLessThan(bytesOf(b) - 50_000)
    expect(p.files()).toEqual(['Klip (0.42-1.02).mp4'])
    await expectPart(filePath, media.mp4, 37.1, 62)
  })

  it('a cut that fails (no room, say): what was downloaded stays, the next start only cuts', async (t) => {
    const p = await place(t, { ffmpeg: join(BASE, 'no-ffmpeg-here.exe') })
    const a = p.start(p.part('137+140/b', { start: 42, end: 52 }))
    await expect(a.task.done).rejects.toMatchObject({ message: 'The part could not be cut out' })
    expect(p.files()).toEqual([`${workOf(a)}.mp4`])
    p.server.reset()
    const repaired = await place(t)
    const { filePath } = await repaired.again(a).task.done
    expect([p.server.requests, repaired.server.requests]).toEqual([[], []])
    expect(p.files()).toEqual(['Klip (0.42-0.52).mp4'])
    await expectPart(filePath, media.mp4, 37.1, 52)
  })

  it('a crash after the cut: the finished file is taken, nothing is fetched', async (t) => {
    const p = await place(t)
    const a = p.start(p.part('137+140/b', { start: 42, end: 52 }))
    const first = await a.task.done
    writeFileSync(join(p.dir, `${workOf(a)}.mp4`), 'left over')
    p.server.reset()
    expect(await p.again(a).task.done).toEqual(first)
    expect(p.server.requests).toEqual([])
    expect(p.files()).toEqual(['Klip (0.42-0.52).mp4'])
  })

  /* ------------------------------------------------------------------------ other sites */

  it.for([
    ['/hls/index.m3u8', 'index (0.42-0.52).mp4', 'hls'],
    ['/dash/manifest.mpd', 'manifest (0.42-0.52).mp4', 'mp4']
  ] as const)('a link to %s, through the engine as the app uses it', async ([path, name, whole], t) => {
    const p = await place(t)
    const root = join(p.dir, '..')
    const engine = createEngineWith({ userDataDir: join(root, 'userdata'), bundledBinDir: BUNDLED_BIN, tempDir: join(root, 'tmp'), log: testLog }, { httpEngine: fakeHttpEngine(), partTuning: TUNING })
    t.onTestFinished(() => engine.dispose())
    expect((await engine.init(() => {})).state).toBe('ready')
    const r = await engine.probe({ url: p.server.url + path }, settings({ embedThumbnail: false }))
    if (r.type !== 'video') throw new Error(JSON.stringify(r))
    expect(r.info.duration).toBeCloseTo(LENGTH, 0)
    const q = r.info.qualities.find((x) => x.kind === 'video')!
    expect(q.wholeFirst).toBeUndefined()
    p.server.reset()
    const item = p.part(q.formatSelector as string, { start: 42, end: 52 }, { url: r.info.url, qualityId: q.id, duration: r.info.duration, title: r.info.title })
    const { filePath } = await engine.start(item, { settings: settings({ embedThumbnail: false }), limiter: fakeLimiter() }, recorder()).done
    expect(p.files()).toEqual([name])
    expect(p.server.bytes).toBeLessThan(wholeSize() * 0.5)
    await expectPart(filePath, media[whole], 37.1, 52)
  })

  it.for([
    ['that is sent on twice: the pieces are where it really is', '/izle/liste', undefined],
    ['of encrypted pieces (AES-128): each with its own number', '/aes/index.m3u8', undefined],
    // The piece "from 40 s" begins at 42.4 s.
    ['whose times are off: some seconds more are fetched', '/hls/rounded.m3u8', 12],
    // The piece from 42 s has no keyframe before 42.4 s.
    ['of pieces that do not begin with keyframes, all in one file: some seconds more', '/split/index.m3u8', 12]
  ] as Array<[string, string, number | undefined]>)('a playlist %s', async ([, path, margin], t) => {
    const p = await place(t, { change: hls(path) })
    p.server.moved = { '/izle/liste': '/simdi/burada?a=1', '/simdi/burada': '/hls/index.m3u8' }
    const a = p.start(p.part('0/b', { start: 42, end: 52 }))
    const { filePath } = await a.task.done
    expect(p.files()).toEqual(['Klip (0.42-0.52).mp4'])
    await expectPart(filePath, media.hls, 37.1, 52)
    expect(stateOf(a)).toMatchObject({ how: 'pieces', margin })
    if (!margin) expect(p.server.bytes).toBeLessThan(wholeSize() * 0.5)
  })

  // Raw AAC has no times in it: only with all of it ffmpeg knows which moment a piece is from.
  const raw = site((url) => [
    { format_id: 'v', ext: 'mp4', protocol: 'm3u8_native', vcodec: 'avc1.64001f', acodec: 'none', url: `${url}/raw/v.m3u8` },
    { format_id: 'a', ext: 'mp4', protocol: 'm3u8_native', vcodec: 'none', acodec: 'mp4a.40.2', url: `${url}/raw/a.m3u8` }
  ])
  it.for([
    [35, 60, 31.8],
    [65, 70, 63.6],
    [70, undefined, 68.9]
  ] as Array<[number, number | undefined, number]>)('sound in pieces of raw AAC, %s to %s: from the same moment as the picture', async ([start, end, key], t) => {
    const p = await place(t, { change: raw })
    const a = p.start(p.part('v+a/b', { start, end }))
    const { filePath } = await a.task.done
    await expectPart(filePath, media.hls, key, end ?? LENGTH)
    expect(stateOf(a)).toMatchObject({ how: 'pieces', margin: undefined })
  })

  it('only such sound, to the end: all of that', async (t) => {
    const p = await place(t, { change: raw, plan: { ext: 'm4a', extractAudio: true } })
    const { filePath } = await p.start(p.part('a/ba', { start: 40 }, { qualityId: 'audio' })).task.done
    const { audio } = await cutOf(filePath, media.mp4)
    expect(Math.abs(audio[0].first - 40)).toBeLessThan(0.05)
    expect(Math.abs(audio[0].last - LENGTH)).toBeLessThan(0.1)
  })

  it.for([MP4, MKV])('a part almost seven hours into a stream, as $ext: its own pieces are enough', async (plan, t) => {
    const late: Change = (json, n) => {
      hls('/late/all.m3u8')(json, n)
      json.duration = LATE + LENGTH
    }
    const p = await place(t, { plan, change: late })
    const a = p.start(p.part('0/b', { start: LATE + 42, end: LATE + 52 }, { duration: LATE + LENGTH }), { container: plan.ext as 'mp4' | 'mkv' })
    const { filePath } = await a.task.done
    await expectPart(filePath, media.hls, 37.1, 52)
    expect(stateOf(a)).toMatchObject({ how: 'pieces', margin: undefined })
  })

  it('another site’s files with an index: asked for with Range headers', async (t) => {
    const file = (url: string, id: string, ext: string, vcodec: string, acodec: string) => ({ format_id: id, ext, vcodec, acodec, protocol: 'https', url: `${url}/yt/${id}.${ext}` })
    const p = await place(t, { change: site((url) => [file(url, '137', 'mp4', 'avc1.64001f', 'none'), file(url, '140', 'm4a', 'none', 'mp4a.40.2')]) })
    const { filePath } = await p.start(p.part('137+140/b', { start: 42, end: 52 })).task.done
    expect(p.server.requests.slice(0, 2).sort()).toEqual(['/yt/137.mp4 bytes=0-4735', '/yt/140.m4a bytes=0-4735'])
    expect(p.server.bytes).toBeLessThan(wholeSize() * 0.45)
    await expectPart(filePath, media.mp4, 37.1, 52)
  })

  it('a site that serves one plain file: looked at once, fetched whole, cut the same way', async (t) => {
    const p = await place(t, { change: plain('/whole.mp4') })
    const a = p.start(p.part('0/b', { start: 42, end: 52 }))
    const { filePath } = await a.task.done
    expect(p.server.requests).toEqual(['/whole.mp4 bytes=0-4735', '/whole.mp4'])
    expect(stateOf(a).how).toBe('whole')
    expect(p.files()).toEqual(['Klip (0.42-0.52).mp4'])
    await expectPart(filePath, media.mp4, 37.1, 52)
    // Too large to fetch all of it without the person knowing: refused before a byte more.
    const big = await place(t, { change: plain('/whole.mp4', { filesize_approx: 2 * 1024 ** 3 }) })
    await expect(big.start(big.part('0/b', { start: 42, end: 52 })).task.done).rejects.toMatchObject({ code: 'no-parts' })
    expect(big.server.requests).toEqual(['/whole.mp4 bytes=0-4735'])
    expect(big.files()).toEqual([])
  })

  it.for(['all', 'all, unsaid'] as const)('a server that sends the whole file whatever is asked for (%s): the look is stopped', async (ranges, t) => {
    const p = await place(t, { change: plain('/whole.mp4') })
    let looked: number | undefined
    Object.assign(p.server, { ranges, speed: 400_000 })
    p.server.refuse = (_path, req) => {
      if (!req.headers.range) [looked, p.server.speed] = [p.server.bytes, 0]
      return 0
    }
    const { filePath } = await p.start(p.part('0/b', { start: 42, end: 52 })).task.done
    expect(looked).toBeLessThan(wholeSize() * 0.7)
    expect(p.server.requests).toEqual(['/whole.mp4 bytes=0-4735', '/whole.mp4'])
    await expectPart(filePath, media.mp4, 37.1, 52)
  })

  it('neither size nor length known: yt-dlp gives up when the server says more than a program may want', async (t) => {
    const unknown =
      (more: Record<string, unknown> = {}): Change =>
      (json, n) => {
        plain('/whole.mp4', more)(json, n)
        json.duration = undefined
      }
    const request = { duration: undefined, source: 'api' } as const
    const small = await place(t, { change: unknown() })
    const { filePath } = await small.start(small.part('0/b', { start: 42, end: 52 }, request)).task.done
    await expectPart(filePath, media.mp4, 37.1, 52)
    let sent = 0
    const huge = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': 301 * 1024 ** 2 })
      res.write(Buffer.alloc(64 * 1024), () => (sent += 64 * 1024))
    })
    await new Promise<void>((done) => huge.listen(0, '127.0.0.1', done))
    t.onTestFinished(() => void (huge.closeAllConnections(), huge.close()))
    const p = await place(t, { change: unknown({ url: `http://127.0.0.1:${(huge.address() as AddressInfo).port}/v.mp4` }) })
    await expect(p.start(p.part('0/b', { start: 42, end: 52 }, request)).task.done).rejects.toMatchObject({ code: 'no-parts' })
    expect(sent).toBeLessThan(200_000)
    expect(p.files()).toEqual([])
  })

  it('a container in which ffmpeg does not land on the keyframe: copied into MKV, then cut', async (t) => {
    const p = await place(t, { plan: { ext: 'ts', extractAudio: false }, change: plain('/split/all.ts', { ext: 'ts', filesize: 2_000_000 }) })
    const { filePath } = await p.start(p.part('0/b', { start: 42, end: 52 })).task.done
    expect(p.files()).toEqual(['Klip (0.42-0.52).mkv'])
    await expectPart(filePath, media.hls, 37.1, 52)
  })

  /* --------------------------------------------------------------------------- refusals */

  it('the index is refused: the page is read again, once, and it goes on', async (t) => {
    const p = await place(t)
    const kept = p.tempFiles()
    let asked = 0
    p.server.refuse = () => (asked++ === 0 ? 403 : 0)
    const { filePath } = await p.start(p.part('137+140/b', { start: 42, end: 52 })).task.done
    expect(p.pages()).toBe(2)
    expect(p.server.bytes).toBeLessThan(wholeSize() * 0.45)
    // the second page's details took the place of the first one's
    expect(p.tempFiles()).toHaveLength(kept.length)
    await expectPart(filePath, media.mp4, 37.1, 52)
  })

  it('addresses that have run out: the page is read again, once', async (t) => {
    const old: Change = (json, n) => {
      if (n === 0) for (const f of json.formats as YtFormat[]) f.url = f.url?.replace('/yt/', '/gone/yt/')
    }
    const p = await place(t, { change: old })
    p.server.refuse = (path) => (path.startsWith('/gone/') ? 403 : 0)
    const { filePath } = await p.start(p.part('137+140/b', { start: 42, end: 52 })).task.done
    expect(p.pages()).toBe(2)
    await expectPart(filePath, media.mp4, 37.1, 52)
  })

  it('pieces refused twice: the whole', async (t) => {
    const p = await place(t, { change: () => {} })
    // The front of each file is given, its middle only in one go.
    p.server.refuse = (path, req) => (path.startsWith('/yt/') && /range=(?!0-)/.test(req.url ?? '') ? 403 : 0)
    const a = p.start(p.part('137+140/b', { start: 42, end: 52 }))
    const { filePath } = await a.task.done
    expect(p.pages()).toBe(2)
    expect(stateOf(a)).toEqual({ how: 'whole', fetched: expect.anything(), cut: expect.anything() })
    expect(p.files()).toEqual(['Klip (0.42-0.52).mp4'])
    await expectPart(filePath, media.mp4, 37.1, 52)
  })

  it.for(['the environment', 'the settings'])('a proxy in %s: nothing goes past it', async (where, t) => {
    const proxy = await forwardingProxy()
    t.onTestFinished(() => proxy.close())
    const p = await place(t, { unread: true, ...(where === 'the settings' ? { proxy: proxy.url } : { env: { HTTP_PROXY: proxy.url, NO_PROXY: '' } }) })
    p.server.refuse = (_path, req) => (req.headers['x-through'] === 'proxy' ? 0 : 403)
    const { filePath } = await p.start(p.part('137+140/b', { start: 42, end: 52 })).task.done
    expect(proxy.requests).toBe(p.server.requests.length)
    expect(p.pages()).toBe(1)
    await expectPart(filePath, media.mp4, 37.1, 52)
  })
})

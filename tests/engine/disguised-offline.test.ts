/**
 * What a page calls a video, a cover or subtitles can be a list that names other files. ffmpeg and ffprobe tell a DASH manifest by
 * what is in it, whatever it is called, and open what it names: also \\server\share, where Windows signs in with the person's name
 * and password hash, and files of this computer. With the real programs, every way in which yt-dlp hands them something that the
 * page has sent, and a pipe in the place of the share that counts who opens it. The check: resources/plugins/yakala.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { createServer as createPipe, type AddressInfo, type Server as Pipe } from 'node:net'
import { join } from 'node:path'
import type { DownloadRequest, Settings } from '../../src/shared/types'
import type { Engine } from '../../src/main/contracts'
import { createEngineWith } from '../../src/main/engine/ytdlp/facade'
import { fakeHttpEngine, fakeLimiter, mediaItem, recorder, settings, testLog } from './helpers/engine'
import { BUNDLED_BIN, haveBinaries, makeTestMedia, probeStreams, ROOT } from './helpers/media'

const BASE = join(ROOT, 'test-output', 'engine-disguised')
const NAME = `yakala-${process.pid}-${Date.now()}.mp4`

/** A manifest with one file, in the place that only the pipe knows. */
const manifest = (begins = ''): Buffer =>
  Buffer.from(
    `${begins}<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011" mediaPresentationDuration="PT10S" minBufferTime="PT1S">
<Period><AdaptationSet contentType="video" mimeType="video/mp4"><Representation id="1" bandwidth="9000" width="64" height="64" codecs="avc1.42c00d">
<BaseURL>file://127.0.0.1/pipe/${NAME}</BaseURL><SegmentBase indexRange="0-99"><Initialization range="0-49"/></SegmentBase>
</Representation></AdaptationSet></Period></MPD>\n`
  )

const list = (...lines: string[]): string => ['#EXTM3U', ...lines, ''].join('\n')
const pieces = (name: string): string => list('#EXT-X-TARGETDURATION:10', '#EXTINF:10,', name, '#EXT-X-ENDLIST')

describe.skipIf(!haveBinaries() || process.platform !== 'win32')('a file of the page that names other files (real yt-dlp)', () => {
  let site: Server
  let pipe: Pipe
  let engine: Engine
  let origin = ''
  let opened = 0
  const files = new Map<string, { type: string; data: Buffer | string }>()

  beforeAll(async () => {
    const media = await makeTestMedia(join(ROOT, 'test-output', 'engine-media'))
    const video = readFileSync(media.h264)
    const page = (inner: string): { type: string; data: string } => ({ type: 'text/html', data: `<!doctype html><title>Nice cat</title>${inner}` })
    const evil = (type: string, begins?: string): { type: string; data: Buffer } => ({ type, data: manifest(begins) })
    for (const [path, file] of Object.entries({
      '/one.html': page('<video src="/one.mp4"></video>'),
      '/one.mp4': evil('video/mp4', '<?xml version="1.0"?>\n'),
      '/late.html': page('<video src="/late.mp4"></video>'),
      '/late.mp4': evil('video/mp4', `\ufeff${' '.repeat(5000)}<!-- ${'x'.repeat(300_000)} -->`),
      '/sound.html': page('<audio src="/sound.webm"></audio>'),
      '/sound.webm': evil('audio/webm'),
      '/hls.html': page('<video src="/hls.m3u8"></video>'),
      '/hls.m3u8': { type: 'application/vnd.apple.mpegurl', data: pieces('hls.ts') },
      '/hls.ts': evil('video/mp2t'),
      '/two.html': page('<video src="/two.m3u8"></video>'),
      '/two.m3u8': {
        type: 'application/vnd.apple.mpegurl',
        data: list('#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="a",DEFAULT=YES,URI="two-a.m3u8"', '#EXT-X-STREAM-INF:BANDWIDTH=9000,RESOLUTION=64x64,CODECS="avc1.42c00d,mp4a.40.2",AUDIO="a"', 'two-v.m3u8')
      },
      '/two-a.m3u8': { type: 'application/vnd.apple.mpegurl', data: pieces('hls.ts') },
      '/two-v.m3u8': { type: 'application/vnd.apple.mpegurl', data: pieces('hls.ts') },
      '/cover.html': page('<meta property="og:image" content="/cover.jpg"><video src="/good.mp4" poster="/cover.jpg"></video>'),
      '/cover.jpg': evil('image/jpeg'),
      '/subs.html': page('<video><source src="/good.mp4" type="video/mp4"><track kind="subtitles" srclang="en" src="/en.vtt"></video>'),
      '/en.vtt': evil('text/vtt'),
      '/good.mp4': { type: 'video/mp4', data: video }
    }))
      files.set(path, file)

    site = createServer((req, res) => {
      const f = files.get(new URL(req.url ?? '/', 'http://x').pathname)
      if (!f) return void res.writeHead(404).end()
      const body = Buffer.from(f.data)
      res.writeHead(200, { 'content-type': f.type, 'content-length': body.length })
      res.end(req.method === 'HEAD' ? undefined : body)
    })
    await new Promise<void>((r) => site.listen(0, '127.0.0.1', r))
    origin = `http://127.0.0.1:${(site.address() as AddressInfo).port}`
    pipe = createPipe((c) => {
      opened++
      c.on('error', () => {}).destroy()
    })
    await new Promise<void>((r) => pipe.listen(`\\\\.\\pipe\\${NAME}`, r))

    rmSync(BASE, { recursive: true, force: true })
    mkdirSync(BASE, { recursive: true })
    engine = createEngineWith({ userDataDir: join(BASE, 'userdata'), bundledBinDir: BUNDLED_BIN, tempDir: join(BASE, 'tmp'), log: testLog }, { httpEngine: fakeHttpEngine() })
    expect((await engine.init(() => {})).state).toBe('ready')
  }, 180_000)

  afterAll(async () => {
    await engine?.dispose()
    site?.close()
    pipe?.close()
    rmSync(BASE, { recursive: true, force: true })
  })

  async function download(path: string, patch: Partial<Settings>, request: Partial<DownloadRequest>): Promise<{ file?: string; error?: string; dir: string }> {
    const dir = join(BASE, 'out', `${readdirSync(BASE).length}-${Math.random().toString(36).slice(2)}`)
    mkdirSync(dir, { recursive: true })
    const S = settings(patch)
    const url = origin + path
    const probed = await engine.probe({ url }, S)
    const q = probed.type === 'video' ? probed.info.qualities[0] : undefined
    const item = mediaItem({ url, qualityId: q?.id ?? 'best', formatSelector: q?.formatSelector, source: 'extension', ...request }, dir, { title: 'Nice cat' })
    try {
      const r = await engine.start(item, { settings: S, limiter: fakeLimiter() }, recorder()).done
      return { file: r.filePath, dir }
    } catch (e) {
      return { error: `${(e as { code?: string }).code}: ${(e as Error).message}`, dir }
    }
  }

  const MP3: Partial<DownloadRequest> = { qualityId: 'audio-mp3', formatSelector: 'ba/b' }
  const SOUND: Partial<DownloadRequest> = { qualityId: 'audio-best', formatSelector: 'ba/b' }
  const PLAIN: Partial<Settings> = { embedMetadata: false, embedChapters: false }
  const SUBTITLES = (embed: boolean): Partial<Settings> => ({ subtitles: { enabled: true, auto: false, langs: ['en'], embed } })

  it.each(['/one.mp4', '/late.mp4'])('the pipe counts, and ffprobe opens what such a file names (%s)', async (file) => {
    const before = opened
    const path = join(BASE, 'proof.mp4')
    writeFileSync(path, files.get(file)!.data)
    await probeStreams(path).catch(() => undefined)
    expect(opened).toBeGreaterThan(before)
    rmSync(path)
  })

  it.each<[string, string, Partial<Settings>, Partial<DownloadRequest>]>([
    ['a video in one go', '/one.html', {}, {}],
    ['…whose list begins late', '/late.html', {}, {}],
    ['a part of it', '/one.html', {}, { clip: { start: 1, end: 3, whole: true } }],
    ['a part of a video in pieces', '/hls.html', {}, { clip: { start: 1, end: 3, whole: true } }],
    ['…without metadata', '/one.html', PLAIN, {}],
    ['…into MKV', '/one.html', { container: 'mkv', ...PLAIN }, {}],
    ['…with subtitles, where yt-dlp goes on after an error', '/one.html', { ...PLAIN, ...SUBTITLES(true) }, {}],
    ['…as an MP3', '/one.html', {}, MP3],
    ['sound', '/sound.html', {}, SOUND],
    ['…as an MP3', '/sound.html', {}, MP3],
    ['the only piece of an HLS video', '/hls.html', {}, {}],
    ['…as an MP3', '/hls.html', {}, MP3],
    ['picture and sound in pieces, each on its own', '/two.html', {}, {}]
  ])('%s (%s): nothing is opened, and the download fails', async (_what, path, patch, request) => {
    const before = opened
    const r = await download(path, patch, request)
    expect(opened - before, r.error).toBe(0)
    expect(r.file).toBeUndefined()
    // Nor is it there for the next try.
    expect(readdirSync(r.dir)).toEqual([])
  })

  it.each<[string, string, Partial<Settings>, Partial<DownloadRequest>]>([
    ['the cover', '/cover.html', {}, {}],
    ['…of an MP3', '/cover.html', {}, MP3],
    ['…in MKV', '/cover.html', { container: 'mkv' }, {}],
    ['subtitles, into the video', '/subs.html', SUBTITLES(true), {}],
    ['subtitles, beside it', '/subs.html', SUBTITLES(false), {}]
  ])('%s (%s): nothing is opened, and the video comes without', async (_what, path, patch, request) => {
    const before = opened
    const r = await download(path, patch, request)
    expect(opened - before, r.error).toBe(0)
    expect(r.error).toBeUndefined()
    expect(existsSync(r.file!)).toBe(true)
    expect(readdirSync(r.dir)).toHaveLength(1)
  })
})

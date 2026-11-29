/**
 * Offline end-to-end: synthetic H.264/AAC and VP9/Opus clips served locally as HLS / DASH /
 * plain MP4, probed and downloaded through the real engine facade with the real yt-dlp +
 * ffmpeg. ffprobe + decoded-frame hashes prove the output streams equal the source (no re-encode)
 * and that the container matches the one predicted in the quality picker.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { DownloadItem, MediaInfo, ProbeResult } from '../../src/shared/types'
import type { Engine } from '../../src/main/contracts'
import { createEngineWith } from '../../src/main/engine/ytdlp/facade'
import { fakeHttpEngine, fakeLimiter, mediaItem, recorder, settings, testLog } from './helpers/engine'
import {
  audioPacketHashes,
  BUNDLED_BIN,
  haveBinaries,
  mainAudio,
  mainVideo,
  makeTestMedia,
  probeStreams,
  ROOT,
  sleep,
  startServer,
  videoFrameHashes,
  type TestMedia,
  type TestServer
} from './helpers/media'

const BASE = join(ROOT, 'test-output', 'engine-e2e')
const run = haveBinaries() ? describe : describe.skip

run('engine e2e (offline, real yt-dlp + ffmpeg)', () => {
  let media: TestMedia
  let server: TestServer
  let engine: Engine
  const http = fakeHttpEngine()
  const S = settings({ embedThumbnail: true })
  const srcHashes: Record<string, { video: string[]; audio: string[] }> = {}

  beforeAll(async () => {
    mkdirSync(BASE, { recursive: true })
    media = await makeTestMedia(join(ROOT, 'test-output', 'engine-media'))
    server = await startServer(media.dir)
    engine = createEngineWith(
      { userDataDir: join(BASE, 'userdata'), bundledBinDir: BUNDLED_BIN, tempDir: join(BASE, 'tmp'), log: testLog },
      { httpEngine: http }
    )
    const status = await engine.init(() => {})
    expect(status.state).toBe('ready')
    for (const [k, f] of Object.entries({ h264: media.h264, vp9: media.vp9, vertical: media.vertical })) {
      srcHashes[k] = { video: await videoFrameHashes(f), audio: await audioPacketHashes(f) }
    }
  }, 180_000)

  afterAll(async () => {
    await engine?.dispose()
    await server?.close()
    // downloads + the userData copy of yt-dlp; the generated media stay cached in test-output/engine-media
    rmSync(BASE, { recursive: true, force: true })
  })

  const fresh = (name: string): string => {
    const d = join(BASE, 'out', name)
    rmSync(d, { recursive: true, force: true })
    mkdirSync(d, { recursive: true })
    return d
  }

  async function probeVideo(path: string): Promise<MediaInfo> {
    const r: ProbeResult = await engine.probe({ url: server.url + path }, S)
    if (r.type !== 'video') throw new Error(`expected video, got ${JSON.stringify(r).slice(0, 500)}`)
    return r.info
  }

  async function download(info: MediaInfo, qualityId: string, dir: string, extra: Partial<DownloadItem['request']> = {}) {
    const q = info.qualities.find((x) => x.id === qualityId)
    expect(q, `quality ${qualityId}`).toBeTruthy()
    const item = mediaItem({ url: info.url, qualityId, formatSelector: q?.formatSelector, title: info.title, ...extra }, dir, { title: info.title })
    const cb = recorder()
    const task = engine.start(item, { settings: S, limiter: fakeLimiter() }, cb)
    const res = await task.done
    return { res, cb, q: q!, item }
  }

  /**
   * Video: every decoded frame equals the original source clip. Audio: every compressed packet
   * equals the served stream (`audioRef`: the local manifest; default the source clip). ffmpeg's
   * webm DASH muxer drops the final partial Opus packet, so for that stream "source" ≠ "served".
   */
  async function expectSameStreams(
    file: string,
    src: 'h264' | 'vp9' | 'vertical',
    expect_: { vcodec: string; acodec?: string; width: number; height: number },
    audioRef?: string
  ) {
    const p = await probeStreams(file)
    const v = mainVideo(p)
    expect(v?.codec_name).toBe(expect_.vcodec)
    expect(v?.width).toBe(expect_.width)
    expect(v?.height).toBe(expect_.height)
    expect(v?.avg_frame_rate === '30/1' || v?.r_frame_rate === '30/1').toBe(true)
    const frames = await videoFrameHashes(file)
    expect(frames.length).toBe(srcHashes[src].video.length)
    expect(frames).toEqual(srcHashes[src].video)
    if (expect_.acodec) {
      const a = mainAudio(p)
      expect(a?.codec_name).toBe(expect_.acodec)
      expect(a?.sample_rate).toBe('48000')
      expect(a?.channels).toBe(2)
      const ref = audioRef ? await audioPacketHashes(audioRef) : srcHashes[src].audio
      expect(ref.length).toBeGreaterThan(200)
      expect(await audioPacketHashes(file)).toEqual(ref)
    }
    return p
  }

  it('HLS (video + separate audio rendition) → lossless MP4, container as predicted', async () => {
    const t0 = Date.now()
    const info = await probeVideo(media.hlsMaster)
    const probeMs = Date.now() - t0
    const best = info.qualities[0]
    expect(best.id).toBe('best')
    expect(best.recommended).toBe(true)
    expect(best.vcodec).toBe('h264')
    expect(best.height).toBe(720)
    expect(best.ext).toBe('mp4')
    const dir = fresh('hls')
    const t1 = Date.now()
    const { res, cb } = await download(info, 'best', dir)
    const dlMs = Date.now() - t1
    expect(res.filePath.endsWith('.mp4')).toBe(true)
    expect(existsSync(res.filePath)).toBe(true)
    await expectSameStreams(res.filePath, 'h264', { vcodec: 'h264', acodec: 'aac', width: 1280, height: 720 })
    expect(cb.statuses[0]).toBe('downloading')
    expect(cb.statuses).toContain('merging')
    expect(cb.last()?.percent).toBe(100)
    expect(cb.engineState?.base).toBeTruthy()
    // only the final file is left
    expect(readdirSync(dir)).toEqual([res.filePath.split(/[\\/]/).pop()])
    console.log(`[e2e] HLS probe ${probeMs} ms, download ${dlMs} ms, ${res.size} bytes`)
  }, 180_000)

  it('DASH H.264 + AAC → lossless MP4', async () => {
    const info = await probeVideo(media.dashH264)
    expect(info.qualities[0].ext).toBe('mp4')
    const { res } = await download(info, 'best', fresh('dash-h264'))
    expect(res.filePath.endsWith('.mp4')).toBe(true)
    await expectSameStreams(res.filePath, 'h264', { vcodec: 'h264', acodec: 'aac', width: 1280, height: 720 })
  }, 180_000)

  it('the download starts from the probe’s info JSON: the page (here the DASH manifest) is not read a second time', async () => {
    const info = await probeVideo(media.dashH264)
    const before = server.requests.length
    const { res } = await download(info, 'best', fresh('from-json'))
    const during = server.requests.slice(before)
    expect(during.filter((r) => r.endsWith('.mpd'))).toEqual([])
    expect(during.some((r) => r.endsWith('.m4s'))).toBe(true)
    await expectSameStreams(res.filePath, 'h264', { vcodec: 'h264', acodec: 'aac', width: 1280, height: 720 })
    // The same download asked another way (with cookies now): yt-dlp reads the page itself.
    const again = server.requests.length
    const item = mediaItem({ url: info.url, qualityId: 'best', formatSelector: info.qualities[0].formatSelector, title: 'other request' }, fresh('other-request'))
    const cookies = [{ name: 'yk', value: 'x', domain: '127.0.0.1', path: '/', secure: false, httpOnly: false, hostOnly: true }]
    await engine.start(item, { settings: S, limiter: fakeLimiter(), cookies }, recorder()).done
    expect(server.requests.slice(again).filter((r) => r.endsWith('.mpd')).length).toBeGreaterThan(0)
  }, 180_000)

  it('DASH VP9 + Opus → lossless MKV (predicted mkv)', async () => {
    const info = await probeVideo(media.dashVp9)
    const best = info.qualities[0]
    expect(best.vcodec).toBe('vp9')
    expect(best.acodec).toBe('opus')
    expect(best.ext).toBe('mkv')
    const { res } = await download(info, 'best', fresh('dash-vp9'))
    expect(res.filePath.endsWith('.mkv')).toBe(true)
    await expectSameStreams(res.filePath, 'vp9', { vcodec: 'vp9', acodec: 'opus', width: 1280, height: 720 }, join(media.dir, media.dashVp9))
  }, 180_000)

  it('plain MP4: facade says "file" (HTTP engine); forced through yt-dlp it is still bit-exact', async () => {
    const r = await engine.probe({ url: server.url + media.plainMp4 }, S)
    expect(r.type).toBe('file')
    const forced = await engine.probe({ url: server.url + media.plainMp4, force: 'media' }, S)
    expect(forced.type).toBe('video')
    if (forced.type !== 'video') return
    const { res, q } = await download(forced.info, 'best', fresh('plain'))
    expect(res.filePath.endsWith(`.${q.ext}`)).toBe(true)
    await expectSameStreams(res.filePath, 'h264', { vcodec: 'h264', acodec: 'aac', width: 1280, height: 720 })
  }, 180_000)

  it('quality ladder: h360 picks the 640×360 stream; vertical h360 picks 360×640 (short side)', async () => {
    const info = await probeVideo(media.dashLadder)
    expect(info.qualities.map((q) => q.id)).toEqual(expect.arrayContaining(['best', 'h360', 'audio']))
    expect(info.qualities.find((q) => q.id === 'best')?.height).toBe(720)
    const { res } = await download(info, 'h360', fresh('ladder'))
    const v = mainVideo(await probeStreams(res.filePath))
    expect([v?.width, v?.height]).toEqual([640, 360])

    const vert = await probeVideo(media.dashVertical)
    const best = vert.qualities.find((q) => q.id === 'best')
    expect([best?.width, best?.height, best?.label]).toEqual([720, 1280, '720p'])
    const h360 = vert.qualities.find((q) => q.id === 'h360')
    expect(h360?.label).toBe('360p')
    // rule selector only (no exact ids): the portrait branch must still pick 360×640
    const item = mediaItem({ url: vert.url, qualityId: 'h360', title: 'vertical rule' }, fresh('vertical'))
    const r2 = await engine.start(item, { settings: S, limiter: fakeLimiter() }, recorder()).done
    const v2 = mainVideo(await probeStreams(r2.filePath))
    expect([v2?.width, v2?.height]).toEqual([360, 640])
    // best of the vertical one is the untouched 720×1280 source
    const r3 = await download(vert, 'best', fresh('vertical-best'))
    await expectSameStreams(r3.res.filePath, 'vertical', { vcodec: 'h264', acodec: 'aac', width: 720, height: 1280 })
  }, 180_000)

  it('audio: original Opus stream extracted without re-encoding (.opus)', async () => {
    const info = await probeVideo(media.dashVp9)
    const a = info.qualities.find((q) => q.id === 'audio')
    expect(a?.ext).toBe('opus')
    expect(a?.lossless).toBe(true)
    const { res } = await download(info, 'audio', fresh('audio'))
    expect(res.filePath.endsWith('.opus')).toBe(true)
    const p = await probeStreams(res.filePath)
    expect(mainAudio(p)?.codec_name).toBe('opus')
    expect(await audioPacketHashes(res.filePath)).toEqual(await audioPacketHashes(join(media.dir, media.dashVp9)))
  }, 180_000)

  it('audio-mp3 is the only conversion (lossless=false) and yields MP3', async () => {
    const info = await probeVideo(media.dashH264)
    const mp3 = info.qualities.find((q) => q.id === 'audio-mp3')
    expect(mp3?.lossless).toBe(false)
    const { res } = await download(info, 'audio-mp3', fresh('mp3'))
    expect(res.filePath.endsWith('.mp3')).toBe(true)
    expect(mainAudio(await probeStreams(res.filePath))?.codec_name).toBe('mp3')
  }, 180_000)

  it('Turkish / emoji file names survive', async () => {
    const info = await probeVideo(media.dashH264)
    const name = 'Çalışma ğüşiöç İstanbul 🎬 %(title)s'
    const { res } = await download(info, 'best', fresh('unicode'), { filename: name })
    expect(res.filePath.split(/[\\/]/).pop()).toBe(`${name}.mp4`)
    expect(existsSync(res.filePath)).toBe(true)
  }, 180_000)

  it('pause → resume continues the same partial files and ends with an identical file', async () => {
    const info = await probeVideo(media.hlsMaster)
    const dir = fresh('pause')
    // one fragment at a time, ~1 s per 1-second segment: pause after a few fragments are complete
    const S1 = settings({ embedThumbnail: true, connections: 1 })
    server.setThrottle(300 * 1024)
    try {
      const item = mediaItem({ url: info.url, qualityId: 'best', formatSelector: info.qualities[0].formatSelector, title: 'pause test' }, dir)
      let reached: () => void = () => {}
      const progressed = new Promise<void>((r) => (reached = r))
      const cb1 = recorder((p) => {
        if ((p.percent ?? 0) > 40) reached()
      })
      const t1 = engine.start(item, { settings: S1, limiter: fakeLimiter() }, cb1)
      await Promise.race([progressed, t1.done])
      await t1.pause()
      await expect(t1.done).rejects.toMatchObject({ code: 'paused' })
      const partial = readdirSync(dir)
      expect(partial.length).toBeGreaterThan(0)
      expect(partial.some((n) => /\.part|\.ytdl|\.f[\w-]+\./.test(n))).toBe(true)
      const pausedAt = cb1.last()?.percent ?? 0
      server.setThrottle(0)
      // resume: same item with the persisted engineState
      const resumed = { ...item, engineState: cb1.engineState }
      const cb2 = recorder()
      const before = server.requests.length
      const res = await engine.start(resumed, { settings: S1, limiter: fakeLimiter() }, cb2).done
      const refetched = server.requests.slice(before).filter((r) => /\/hls\/s720p_\d+\.ts$/.test(r))
      // completed fragments are not downloaded again
      expect(refetched).not.toContain('/hls/s720p_000.ts')
      expect(refetched.length).toBeLessThan(6)
      expect(cb2.engineState?.base).toBe(cb1.engineState?.base)
      expect(res.filePath.split(/[\\/]/).pop()).toBe(`${cb1.engineState?.base}.mp4`)
      await expectSameStreams(res.filePath, 'h264', { vcodec: 'h264', acodec: 'aac', width: 1280, height: 720 })
      expect(readdirSync(dir)).toEqual([res.filePath.split(/[\\/]/).pop()])
      console.log(`[e2e] paused at ${pausedAt}%, resumed first progress ${cb2.progress[0]?.percent}%, video fragments re-requested: ${refetched.length}/6`)
    } finally {
      server.setThrottle(0)
    }
  }, 180_000)

  it('starting a finished item again (crash after yt-dlp finished) returns the same file without re-downloading', async () => {
    const info = await probeVideo(media.dashH264)
    const dir = fresh('again')
    const item = mediaItem({ url: info.url, qualityId: 'best', formatSelector: info.qualities[0].formatSelector, title: 'again' }, dir)
    const cb1 = recorder()
    const first = await engine.start(item, { settings: S, limiter: fakeLimiter() }, cb1).done
    const before = server.requests.length
    const cb2 = recorder()
    const second = await engine.start({ ...item, engineState: cb1.engineState }, { settings: S, limiter: fakeLimiter() }, cb2).done
    expect(second.filePath).toBe(first.filePath)
    expect(second.size).toBe(first.size)
    expect(server.requests.slice(before).filter((r) => r.endsWith('.m4s'))).toEqual([]) // no segment fetched again
    expect(readdirSync(dir)).toEqual([first.filePath.split(/[\\/]/).pop()])
  }, 180_000)

  it('cancel kills yt-dlp and leaves no files behind', async () => {
    const info = await probeVideo(media.dashVp9)
    const dir = fresh('cancel')
    server.setThrottle(100 * 1024)
    try {
      const item = mediaItem({ url: info.url, qualityId: 'best', formatSelector: info.qualities[0].formatSelector, title: 'cancel test' }, dir)
      let reached: () => void = () => {}
      const progressed = new Promise<void>((r) => (reached = r))
      const t = engine.start(item, { settings: S, limiter: fakeLimiter() }, recorder((p) => (p.percent ?? 0) > 5 && reached()))
      await Promise.race([progressed, t.done])
      expect(readdirSync(dir).length).toBeGreaterThan(0)
      await t.cancel()
      await expect(t.done).rejects.toMatchObject({ code: 'canceled' })
      await sleep(300)
      expect(readdirSync(dir)).toEqual([])
    } finally {
      server.setThrottle(0)
    }
  }, 180_000)

  it('discard() of a paused item removes its partials but nothing else', async () => {
    const info = await probeVideo(media.hlsMaster)
    const dir = fresh('discard')
    const keep = join(dir, 'discard test.notes.docx')
    writeFileSync(keep, 'user file')
    server.setThrottle(150 * 1024)
    try {
      const item = mediaItem({ url: info.url, qualityId: 'best', title: 'discard test' }, dir)
      let reached: () => void = () => {}
      const progressed = new Promise<void>((r) => (reached = r))
      const cb = recorder((p) => (p.percent ?? 0) > 10 && reached())
      const t = engine.start(item, { settings: S, limiter: fakeLimiter() }, cb)
      await Promise.race([progressed, t.done])
      await t.pause()
      await t.done.catch(() => {})
      expect(readdirSync(dir).length).toBeGreaterThan(1)
      await engine.discard({ ...item, status: 'paused', engineState: cb.engineState })
      expect(readdirSync(dir)).toEqual(['discard test.notes.docx'])
    } finally {
      server.setThrottle(0)
    }
  }, 180_000)

  it('speed limit is passed to yt-dlp (--limit-rate) and roughly respected', async () => {
    const info = await probeVideo(media.dashH264)
    const dir = fresh('limit')
    const limiter = fakeLimiter(400 * 1024)
    const t0 = Date.now()
    const item = mediaItem({ url: info.url, qualityId: 'best', formatSelector: info.qualities[0].formatSelector, title: 'limited' }, dir)
    const res = await engine.start(item, { settings: S, limiter }, recorder()).done
    const secs = (Date.now() - t0) / 1000
    expect(limiter.acquired).toBe(1)
    expect(limiter.released).toBe(1)
    // ~2 MB at 400 KiB/s needs several seconds (yt-dlp start-up adds ~1.5 s)
    expect(secs).toBeGreaterThan((res.size / (400 * 1024)) * 0.6)
    console.log(`[e2e] limited download: ${res.size} bytes in ${secs.toFixed(1)} s`)
  }, 180_000)

  it('a page cannot make yt-dlp write a program: a "video" declared as an Internet shortcut (.url) is skipped by yt-dlp itself', async () => {
    // yt-dlp keeps to its own list of safe extensions; Yakala's check for the local API
    // (program-guard.test.ts) is the second line behind it. This pins the first one down for the
    // bundled yt-dlp: if an update relaxed it, this test says so.
    const name = 'yk-shortcut-test.url'
    copyFileSync(join(media.dir, media.plainMp4), join(media.dir, name))
    const asVideo = createServer((req, res) => {
      const data = readFileSync(join(media.dir, name))
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': data.length })
      res.end(req.method === 'HEAD' ? undefined : data)
    })
    await new Promise<void>((done) => asVideo.listen(0, '127.0.0.1', done))
    try {
      const url = `http://127.0.0.1:${(asVideo.address() as AddressInfo).port}/${name}`
      for (const source of ['api', 'app'] as const) {
        const dir = fresh(`program-${source}`)
        const task = engine.start(mediaItem({ url, qualityId: 'best', source }, dir, { title: 'Kısayol' }), { settings: S, limiter: fakeLimiter() }, recorder())
        await expect(task.done, source).rejects.toBeTruthy()
        expect(readdirSync(dir).filter((f) => /\.url(?:\.|$)/i.test(f)), source).toEqual([])
      }
    } finally {
      await new Promise<void>((done) => void asVideo.close(() => done()))
      rmSync(join(media.dir, name), { force: true })
    }
  }, 180_000)

  it('errors: unsupported page and 404 map to clean codes', async () => {
    const page = await engine.probe({ url: server.url + '/page.html' }, S)
    expect(page.type).toBe('error')
    if (page.type === 'error') expect(page.error.code).toBe('unsupported')
    const missing = await engine.probe({ url: server.url + '/nope/missing.m3u8' }, S)
    expect(missing.type).toBe('error')
    if (missing.type === 'error') expect(missing.error.code).toBe('not-found')
    const bad = await engine.probe({ url: 'ftp://example.com/x' }, S)
    expect(bad).toMatchObject({ type: 'error', error: { code: 'invalid-url' } })
  }, 180_000)

  it('sniffed candidates: an unsupported page falls back to its HLS stream with the page title', async () => {
    const r = await engine.probe(
      {
        url: server.url + '/page.html',
        pageUrl: server.url + '/page.html',
        titleHint: 'Sayfadaki Video — Örnek',
        candidates: [
          { url: server.url + '/plain/clip.mp4', kind: 'video', size: 10 },
          { url: server.url + media.hlsMaster, kind: 'hls' }
        ]
      },
      S
    )
    expect(r.type).toBe('video')
    if (r.type !== 'video') return
    expect(r.info.title).toBe('Sayfadaki Video — Örnek')
    expect(r.info.url).toBe(server.url + media.hlsMaster)
    expect(r.info.headers?.Referer).toBe(server.url + '/page.html')
    expect(r.fromCandidates).toBe(true)
  }, 180_000)

  it('browser cookies and Referer reach yt-dlp (probe + download); the cookie file is deleted right after', async () => {
    const cookies = [{ name: 'yk', value: '%C3%87ay1', domain: '127.0.0.1', path: '/', secure: false, httpOnly: true, hostOnly: true }]
    const url = server.url + '/auth' + media.hlsMaster
    const denied = await engine.probe({ url }, S)
    expect(denied).toMatchObject({ type: 'error', error: { code: 'login-required' } })
    const ok = await engine.probe({ url, cookies }, S)
    expect(ok.type).toBe('video')
    if (ok.type !== 'video') return
    const tmp = join(BASE, 'tmp')
    const leftovers = (): string[] => readdirSync(tmp).filter((n) => n.startsWith('yk-cookies-'))
    expect(leftovers()).toEqual([])
    const dir = fresh('cookies')
    const item = mediaItem({ url: ok.info.url, qualityId: 'best', formatSelector: ok.info.qualities[0].formatSelector, title: 'cookie test' }, dir)
    const res = await engine.start(item, { settings: S, limiter: fakeLimiter(), cookies }, recorder()).done
    expect(existsSync(res.filePath)).toBe(true)
    expect(leftovers()).toEqual([])

    // Referer: pageUrl is sent as Referer for streams found on another page
    const refUrl = server.url + '/ref' + media.hlsMaster
    expect((await engine.probe({ url: refUrl }, S)).type).toBe('error')
    const withRef = await engine.probe({ url: refUrl, pageUrl: 'http://page.example/article' }, S)
    expect(withRef.type).toBe('video')
    if (withRef.type !== 'video') return
    expect(withRef.info.headers?.Referer).toBe('http://page.example/article')
    const r2 = await engine.start(
      mediaItem({ url: withRef.info.url, qualityId: 'best', headers: withRef.info.headers, title: 'ref test' }, fresh('referer')),
      { settings: S, limiter: fakeLimiter() },
      recorder()
    ).done
    expect(existsSync(r2.filePath)).toBe(true)
  }, 180_000)

  it('DRM in an HLS media playlist (FairPlay keys) is reported at probe time; AES-128 is not DRM', async () => {
    const write = (dir: string, key: string): void => {
      mkdirSync(join(media.dir, dir), { recursive: true })
      writeFileSync(
        join(media.dir, dir, 'master.m3u8'),
        '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720,CODECS="avc1.64001f,mp4a.40.2"\nv.m3u8\n'
      )
      writeFileSync(
        join(media.dir, dir, 'v.m3u8'),
        `#EXTM3U\n#EXT-X-VERSION:6\n#EXT-X-TARGETDURATION:6\n#EXT-X-PLAYLIST-TYPE:VOD\n${key}\n#EXTINF:6.0,\nseg0.m4s\n#EXT-X-ENDLIST\n`
      )
    }
    write('hls-drm', '#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://drm",KEYFORMAT="com.apple.streamingkeydelivery"')
    write('hls-aes', '#EXT-X-KEY:METHOD=AES-128,URI="key.bin"')
    expect(await engine.probe({ url: server.url + '/hls-drm/master.m3u8' }, S)).toMatchObject({ type: 'error', error: { code: 'drm' } })
    expect((await engine.probe({ url: server.url + '/hls-aes/master.m3u8' }, S)).type).toBe('video')
  }, 180_000)
})

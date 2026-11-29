/**
 * yt-dlp downloads into deep folders, end to end and offline: real yt-dlp + ffmpeg against the local
 * test server. Windows' long paths are off by default; this computer may have them on, so the yt-dlp
 * used here is a copy whose exe's manifest no longer declares long-path awareness (the element blanked
 * with spaces, same length): for it Windows applies the classic 260-character limit, as it does for
 * the real one on a default machine. (ffmpeg's manifest declares nothing, so it already behaves so.)
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { execFile } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, toNamespacedPath } from 'node:path'
import { promisify } from 'node:util'
import type { MediaInfo } from '../../src/shared/types'
import type { Engine, Logger } from '../../src/main/contracts'
import { createBinaries } from '../../src/main/engine/binaries'
import { createEngineWith } from '../../src/main/engine/ytdlp/facade'
import { fakeHttpEngine, fakeLimiter, mediaItem, recorder, settings } from './helpers/engine'
import { BUNDLED_BIN, bundledYtDlp, haveBinaries, makeTestMedia, mainAudio, mainVideo, probeStreams, ROOT, startServer, videoFrameHashes, type TestMedia, type TestServer } from './helpers/media'

const pexec = promisify(execFile)
const BASE = join(ROOT, 'test-output', 'engine-longpath')
const run = haveBinaries() ? describe : describe.skip

/** The title the app keeps when the folder leaves little room (files.ts keeps at least 40 characters). */
const TITLE = 'Çok uzun bir video başlığı – İstanbul’un'
/** Format ids as long as Vimeo's (43 characters), for the DASH clip served again under them. */
const LONG_V = 'akfire_interconnect_quic_sep-video-6f4f6a76'
const LONG_A = 'akfire_interconnect_quic_sep-audio-1b2c3d4e'

/** Keeps what the engine logs, to count the yt-dlp runs of a download. */
function recordingLog(lines: string[]): Logger {
  const add = (...args: unknown[]): void => void lines.push(args.map((a) => (a instanceof Error ? a.message : String(a))).join(' '))
  const log: Logger = { debug: () => {}, info: add, warn: add, error: add, child: () => log }
  return log
}

/** The DASH clip in `to`, its two representations renamed `video` and `audio` (the segment names stay). */
function renamedDash(from: string, to: string, video: string, audio: string): void {
  mkdirSync(to, { recursive: true })
  for (const f of readdirSync(from)) if (f !== 'manifest.mpd') copyFileSync(join(from, f), join(to, f))
  const mpd = readFileSync(join(from, 'manifest.mpd'), 'utf8')
    .replace('init-stream$RepresentationID$.m4s" media="chunk-stream$RepresentationID$', 'init-stream0.m4s" media="chunk-stream0')
    .replace('init-stream$RepresentationID$.m4s" media="chunk-stream$RepresentationID$', 'init-stream1.m4s" media="chunk-stream1')
    .replace('<Representation id="0"', `<Representation id="${video}"`)
    .replace('<Representation id="1"', `<Representation id="${audio}"`)
  if (!mpd.includes(video) || !mpd.includes(audio) || mpd.includes('$RepresentationID$')) throw new Error('unexpected DASH manifest')
  writeFileSync(join(to, 'manifest.mpd'), mpd)
}

/** A folder of exactly `len` characters under `root`, with Turkish names as real ones have. */
function longDir(root: string, len: number): string {
  let p = root
  const seg = 'Müşteri İşleri ve Çalışma Dosyaları 2026'
  while (p.length + 1 + seg.length <= len) p = `${p}\\${seg}`
  const rest = len - p.length - 1
  if (rest > 0) p = `${p}\\${'ğüşiöçı'.repeat(40).slice(0, rest)}`
  return p
}

run('yt-dlp downloads into folders deeper than MAX_PATH allows (offline, real yt-dlp)', () => {
  let media: TestMedia
  let server: TestServer
  let longIds: TestServer
  let engine: Engine
  let patched: string
  let dash: MediaInfo
  let vimeoLike: MediaInfo
  const lines: string[] = []
  const S = settings({ embedThumbnail: false })
  /** The yt-dlp runs of one download: "start <id>: …" per run. */
  const runsOf = (id: string): string[] => lines.filter((l) => l.startsWith(`start ${id}:`))

  beforeAll(async () => {
    rmSync(BASE, { recursive: true, force: true })
    // A resources folder of its own: the bundled one-folder yt-dlp with that element blanked in its
    // exe (its libraries, _internal, linked), and ffmpeg / deno from the real resources as "system" ones.
    const src = dirname(bundledYtDlp() as string)
    const res = join(BASE, 'res')
    mkdirSync(join(res, 'yt-dlp'), { recursive: true })
    const exe = readFileSync(join(src, 'yt-dlp.exe'))
    const from = exe.indexOf('<longPathAware ')
    const to = exe.indexOf('</longPathAware>', from) + '</longPathAware>'.length
    if (from < 0 || to - from > 200) throw new Error('the bundled yt-dlp declares no longPathAware element')
    exe.fill(0x20, from, to)
    patched = join(res, 'yt-dlp', 'yt-dlp.exe')
    writeFileSync(patched, exe)
    if (existsSync(join(src, '_internal'))) symlinkSync(join(src, '_internal'), join(res, 'yt-dlp', '_internal'), 'junction')
    media = await makeTestMedia(join(ROOT, 'test-output', 'engine-media'))
    server = await startServer(media.dir)
    renamedDash(join(media.dir, 'dash-h264'), join(BASE, 'media', 'dash-long'), LONG_V, LONG_A)
    longIds = await startServer(join(BASE, 'media'))
    const log = recordingLog(lines)
    const binaries = createBinaries({ userDataDir: join(BASE, 'userdata'), bundledBinDir: res, tempDir: join(BASE, 'tmp'), log, allowDownload: false, systemPath: BUNDLED_BIN })
    engine = createEngineWith({ userDataDir: join(BASE, 'userdata'), bundledBinDir: res, tempDir: join(BASE, 'tmp'), log }, { httpEngine: fakeHttpEngine(), binaries })
    const status = await engine.init(() => {})
    expect(status.state).toBe('ready')
    expect(status.components.find((c) => c.name === 'yt-dlp')?.path).toBe(patched)
    const r = await engine.probe({ url: server.url + media.dashH264 }, S)
    if (r.type !== 'video') throw new Error(`expected video, got ${JSON.stringify(r).slice(0, 300)}`)
    dash = r.info
    const v = await engine.probe({ url: longIds.url + '/dash-long/manifest.mpd' }, S)
    if (v.type !== 'video') throw new Error(`expected video, got ${JSON.stringify(v).slice(0, 300)}`)
    vimeoLike = v.info
  }, 180_000)

  afterAll(async () => {
    await engine?.dispose()
    await server?.close()
    await longIds?.close()
    rmSync(BASE, { recursive: true, force: true })
  })

  it('the yt-dlp used here really has the classic limit: given the plain path it fails', async () => {
    const dir = longDir(join(BASE, 'control'), 230)
    mkdirSync(dir, { recursive: true })
    const out = await pexec(patched, ['--ignore-config', '--no-update', '--no-cache-dir', '--no-playlist', '-o', `${dir}\\${TITLE}.%(ext)s`, '--', server.url + media.plainMp4], { windowsHide: true }).then(
      () => 'exit 0',
      (e: { stderr?: string }) => String(e.stderr ?? e)
    )
    expect(out).toMatch(/No such file or directory|WinError 3/)
    expect(readdirSync(dir)).toEqual([])
  }, 120_000)

  it('a merge (DASH video + audio through ffmpeg): the file lands, bit-exact, and the item gets its plain path', async () => {
    const dir = longDir(join(BASE, 'merge'), 230)
    mkdirSync(dir, { recursive: true })
    const rec = recorder()
    const item = mediaItem({ url: dash.url, qualityId: 'best', formatSelector: dash.qualities[0].formatSelector }, dir, { title: TITLE })
    const res = await engine.start(item, { settings: S, limiter: fakeLimiter() }, rec).done
    expect(res.filePath).toBe(join(dir, `${TITLE}.mp4`))
    expect(res.filePath.length).toBeGreaterThan(260)
    expect(rec.meta.map((m) => m.filePath).filter(Boolean)).toEqual([res.filePath])
    expect(readdirSync(dir)).toEqual([`${TITLE}.mp4`])
    const file = toNamespacedPath(res.filePath)
    const p = await probeStreams(file)
    expect([mainVideo(p)?.codec_name, mainAudio(p)?.codec_name]).toEqual(['h264', 'aac'])
    expect(await videoFrameHashes(file)).toEqual(await videoFrameHashes(media.h264))
  }, 180_000)

  it('a single file, in a folder that is itself longer than 260 characters', async () => {
    const dir = longDir(join(BASE, 'single'), 270)
    mkdirSync(dir, { recursive: true })
    const item = mediaItem({ url: server.url + media.plainMp4, qualityId: 'best' }, dir, { title: TITLE })
    const res = await engine.start(item, { settings: S, limiter: fakeLimiter() }, recorder()).done
    expect(res.filePath).toBe(join(dir, `${TITLE}.mp4`))
    expect(readdirSync(dir)).toEqual([`${TITLE}.mp4`])
    expect(await videoFrameHashes(toNamespacedPath(res.filePath))).toEqual(await videoFrameHashes(media.h264))
  }, 180_000)

  it('pause and resume in a deep folder continue the same partial files', async () => {
    const dir = longDir(join(BASE, 'resume'), 230)
    mkdirSync(dir, { recursive: true })
    server.setThrottle(200 * 1024)
    try {
      const rec = recorder()
      const item = mediaItem({ url: dash.url, qualityId: 'best', formatSelector: dash.qualities[0].formatSelector }, dir, { title: TITLE })
      const first = engine.start(item, { settings: S, limiter: fakeLimiter() }, rec)
      const t0 = Date.now()
      while ((rec.last()?.downloadedBytes ?? 0) < 300 * 1024) {
        if (Date.now() - t0 > 60_000) throw new Error('timed out: downloading')
        await new Promise((r) => setTimeout(r, 50))
      }
      await first.pause()
      await expect(first.done).rejects.toMatchObject({ code: 'paused' })
      expect(readdirSync(dir).length).toBeGreaterThan(0)
      server.setThrottle(0)
      const res = await engine.start({ ...item, engineState: rec.engineState }, { settings: S, limiter: fakeLimiter() }, recorder()).done
      expect(res.filePath).toBe(join(dir, `${TITLE}.mp4`))
      expect(readdirSync(dir)).toEqual([`${TITLE}.mp4`])
      expect(await videoFrameHashes(toNamespacedPath(res.filePath))).toEqual(await videoFrameHashes(media.h264))
    } finally {
      server.setThrottle(0)
    }
  }, 180_000)

  it('format ids as long as Vimeo’s: a folder the plain path looked fine for (178 characters) still works, in one run', async () => {
    const selector = vimeoLike.qualities[0].formatSelector ?? ''
    expect(selector.startsWith(`${LONG_V}+${LONG_A}/`)).toBe(true)
    const dir = longDir(join(BASE, 'ids'), 178)
    mkdirSync(dir, { recursive: true })
    // yt-dlp's first part, "<title>.f<id>.mp4.part", is longer than Windows allows for a plain path.
    expect(`${dir}\\${TITLE}.f${LONG_V}.mp4.part`.length).toBeGreaterThanOrEqual(260)
    const item = mediaItem({ url: vimeoLike.url, qualityId: 'best', formatSelector: selector }, dir, { title: TITLE })
    const res = await engine.start(item, { settings: S, limiter: fakeLimiter() }, recorder()).done
    expect(res.filePath).toBe(join(dir, `${TITLE}.mp4`))
    expect(runsOf(item.id)).toHaveLength(1)
    expect(readdirSync(dir)).toEqual([`${TITLE}.mp4`])
    expect(await videoFrameHashes(toNamespacedPath(res.filePath))).toEqual(await videoFrameHashes(media.h264))
  }, 180_000)

  it('ids longer than the selector said (the site renamed its formats since the probe): one more run in the extended form, and the file lands', async () => {
    // Probed as "0+1"; the site now serves the same streams under long ids, which the fallback picks.
    const dir = longDir(join(BASE, 'renamed'), 170)
    mkdirSync(dir, { recursive: true })
    expect(`${dir}\\${TITLE}.f${LONG_V}.mp4.part`.length).toBeGreaterThanOrEqual(260)
    const rec = recorder()
    const item = mediaItem({ url: vimeoLike.url, qualityId: 'best', formatSelector: '0+1/bv*+ba/b' }, dir, { title: TITLE })
    const res = await engine.start(item, { settings: S, limiter: fakeLimiter() }, rec).done
    expect(res.filePath).toBe(join(dir, `${TITLE}.mp4`))
    expect(runsOf(item.id)).toHaveLength(2)
    expect(lines.filter((l) => l.startsWith(`again ${item.id}:`))).toHaveLength(1)
    // One download as the manager sees it, and the real ids are kept for a resume.
    expect(rec.statuses.every((s) => s === 'downloading' || s === 'merging' || s === 'processing')).toBe(true)
    expect(rec.engineState?.formatIds).toEqual([LONG_V, LONG_A])
    expect(readdirSync(dir)).toEqual([`${TITLE}.mp4`])
    expect(await videoFrameHashes(toNamespacedPath(res.filePath))).toEqual(await videoFrameHashes(media.h264))
  }, 180_000)
})

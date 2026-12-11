/**
 * Live checks against real sites — only with YAKALA_LIVE=1 (needs the internet).
 * Uses the production wiring (createEngine from src/main/engine with the real HTTP engine).
 * Downloads go to test-output/engine-live/ and are deleted afterwards.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { clipLength } from '../../src/shared/clip'
import type { ClipRange, MediaInfo, ProbeResult } from '../../src/shared/types'
import type { Engine } from '../../src/main/contracts'
import { createEngine } from '../../src/main/engine'
import { createBinaries } from '../../src/main/engine/binaries'
import { findOnPath } from '../../src/main/engine/binaries/locate'
import { buildCommonArgs } from '../../src/main/engine/ytdlp/args'
import { run } from '../../src/main/engine/ytdlp/run'
import { fakeLimiter, mediaItem, recorder, settings, testLog } from './helpers/engine'
import { BUNDLED_BIN, bundledYtDlp, haveBinaries, mainAudio, mainVideo, probeStreams, ROOT } from './helpers/media'

const LIVE = process.env.YAKALA_LIVE === '1' && haveBinaries()
const d = LIVE ? describe : describe.skip
const BASE = join(ROOT, 'test-output', 'engine-live')
const ELECTRON = join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
const S = settings()
const report: Record<string, unknown> = {}
if (LIVE)
  afterAll(() => {
    // keep only the report; binaries copies and downloads are large
    for (const d of ['userdata', 'tmp', 'js', 'update-user', 'install-user', 'out']) rmSync(join(BASE, d), { recursive: true, force: true })
    writeFileSync(join(BASE, 'report.json'), JSON.stringify(report, null, 2))
  })

d('live: YouTube and other sites', () => {
  let engine: Engine

  beforeAll(async () => {
    mkdirSync(BASE, { recursive: true })
    engine = createEngine({
      userDataDir: join(BASE, 'userdata'),
      bundledBinDir: BUNDLED_BIN,
      tempDir: join(BASE, 'tmp'),
      log: testLog,
      nodeRuntime: { path: ELECTRON, env: { ELECTRON_RUN_AS_NODE: '1' } }
    })
    const st = await engine.init(() => {})
    expect(st.state).toBe('ready')
  }, 300_000)

  afterAll(async () => {
    await engine?.dispose()
    rmSync(join(BASE, 'out'), { recursive: true, force: true })
  })

  const out = (name: string): string => {
    const dir = join(BASE, 'out', name)
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    return dir
  }

  async function probe(url: string, extra: { noPlaylist?: boolean } = {}): Promise<{ r: ProbeResult; ms: number }> {
    const t0 = Date.now()
    const r = await engine.probe({ url, ...extra }, S)
    return { r, ms: Date.now() - t0 }
  }

  async function download(info: MediaInfo, qualityId: string, dir: string, clip?: ClipRange) {
    const q = info.qualities.find((x) => x.id === qualityId)!
    expect(q, qualityId).toBeTruthy()
    const t0 = Date.now()
    const cb = recorder()
    const item = mediaItem({ url: info.url, qualityId, formatSelector: q.formatSelector, title: info.title }, dir, { title: info.title })
    if (clip) {
      Object.assign(item.request, { clip, duration: info.duration })
      item.duration = clipLength(clip, info.duration)
    }
    const res = await engine.start(item, { settings: S, limiter: fakeLimiter() }, cb).done
    const secs = (Date.now() - t0) / 1000
    return { res, q, secs, cb, mbps: res.size / 1024 / 1024 / secs }
  }

  /** The downloaded file has exactly the resolution / codecs the picker promised. */
  async function expectMatches(file: string, q: { width?: number; height?: number; vcodec?: string; acodec?: string; ext: string; fps?: number }) {
    expect(file.endsWith(`.${q.ext}`)).toBe(true)
    const p = await probeStreams(file)
    const v = mainVideo(p)
    const a = mainAudio(p)
    const vmap: Record<string, string> = { h264: 'h264', h265: 'hevc', av1: 'av1', vp9: 'vp9' }
    const amap: Record<string, string> = { aac: 'aac', opus: 'opus', mp3: 'mp3', vorbis: 'vorbis' }
    if (q.vcodec) expect(v?.codec_name).toBe(vmap[q.vcodec] ?? q.vcodec)
    if (q.width) expect(v?.width).toBe(q.width)
    if (q.height) expect(v?.height).toBe(q.height)
    if (q.fps) {
      const [n, dd] = (v?.avg_frame_rate ?? '0/1').split('/').map(Number)
      expect(Math.round(n / dd)).toBe(Math.round(q.fps))
    }
    if (q.acodec) expect(a?.codec_name).toBe(amap[q.acodec] ?? q.acodec)
    return { v, a }
  }

  it('YouTube "Me at the zoo": probe + best download equals the chosen formats', async () => {
    const { r, ms } = await probe('https://www.youtube.com/watch?v=jNQXAC9IVRw')
    expect(r.type).toBe('video')
    if (r.type !== 'video') return
    const best = r.info.qualities[0]
    const dl = await download(r.info, 'best', out('zoo'))
    await expectMatches(dl.res.filePath, best)
    report.zoo = { probeMs: ms, best: [best.label, best.detail, best.ext, best.formatSelector], bytes: dl.res.size, secs: dl.secs }
  }, 180_000)

  it('YouTube 4K HDR (45 s): rows up to 4K60 HDR; compat 1080p60 H.264/AAC download is exact', async () => {
    const { r, ms } = await probe('https://www.youtube.com/watch?v=WO2b03Zdu4Q')
    expect(r.type).toBe('video')
    if (r.type !== 'video') return
    const best = r.info.qualities[0]
    expect(best.height).toBe(2160)
    expect(best.hdr).toBe(true)
    expect(r.info.qualities.some((q) => q.id === 'h1080')).toBe(true)
    const dl = await download(r.info, 'compat-best', out('hdr'))
    await expectMatches(dl.res.filePath, dl.q)
    report.hdr = { probeMs: ms, rows: r.info.qualities.map((q) => `${q.id}:${q.label}:${q.ext}`), compat: { bytes: dl.res.size, secs: dl.secs, mbPerSec: dl.mbps.toFixed(1) } }
  }, 300_000)

  it('YouTube Short: vertical labels, h720 download is 720×1280', async () => {
    const { r, ms } = await probe('https://www.youtube.com/shorts/wXLv8UL0mpA')
    expect(r.type).toBe('video')
    if (r.type !== 'video') return
    expect(r.info.qualities[0]).toMatchObject({ label: '1080p', width: 1080, height: 1920 })
    const dl = await download(r.info, 'h720', out('short'))
    await expectMatches(dl.res.filePath, dl.q)
    report.short = { probeMs: ms, h720: { label: dl.q.label, detail: dl.q.detail, ext: dl.q.ext, bytes: dl.res.size } }
  }, 180_000)

  it('YouTube: 1:20 to 1:50 of a video of 4:23 (CHARGE by Blender Studio, CC BY): only the pieces of that part', async () => {
    const { r } = await probe('https://www.youtube.com/watch?v=UXqq0ZvbOnk')
    expect(r.type).toBe('video')
    if (r.type !== 'video') return
    // Small, but large enough that pieces are worth it.
    const row = r.info.qualities.filter((x) => x.kind === 'video' && (x.filesize ?? 0) > 20 * 1024 * 1024).pop()
    const dl = await download(r.info, row?.id ?? 'a row of more than 20 MB', out('part'), { start: 80, end: 110 })
    // The index of each file came through yt-dlp: without it the whole would have been fetched.
    expect(dl.cb.engineState).toMatchObject({ part: { how: 'pieces' } })
    expect(dl.res.filePath).toContain(' (1.20-1.50).')
    await expectMatches(dl.res.filePath, dl.q)
    const seconds = Number((await probeStreams(dl.res.filePath)).format.duration)
    // From the keyframe before 1:20 on.
    expect(seconds).toBeGreaterThan(29.9)
    expect(seconds).toBeLessThan(40)
    report.part = { row: `${dl.q.detail} ${dl.q.ext}`, whole: dl.q.filesize, bytes: dl.res.size, seconds, secs: dl.secs }
  }, 180_000)

  it('YouTube: paused on the way, a film has the same pictures and the same sound as one that was not', async () => {
    const { r } = await probe('https://www.youtube.com/watch?v=UXqq0ZvbOnk')
    expect(r.type).toBe('video')
    if (r.type !== 'video') return
    // Several ranges of 10 MiB, and not all of the 4K one.
    const row = r.info.qualities.filter((x) => x.kind === 'video' && (x.filesize ?? Infinity) < 100 * 1024 * 1024).sort((a, b) => (b.filesize ?? 0) - (a.filesize ?? 0))[0]
    const whole = await download(r.info, row.id, out('whole'))
    const dir = out('paused')
    let engineState: Record<string, unknown> | undefined
    let file: string | undefined
    for (const after of [4000, 4500, 5000, undefined]) {
      const item = mediaItem({ url: r.info.url, qualityId: row.id, formatSelector: row.formatSelector, title: 'film' }, dir, { title: 'film', ...(engineState ? { engineState } : {}) })
      const cb = recorder()
      const task = engine.start(item, { settings: S, limiter: fakeLimiter() }, cb)
      const timer = after === undefined ? undefined : setTimeout(() => void task.pause(), after)
      const res = await task.done.catch((e: { code?: string }) => {
        if (e.code !== 'paused') throw e
      })
      clearTimeout(timer)
      engineState = JSON.parse(JSON.stringify(cb.engineState)) as Record<string, unknown>
      if ((file = res?.filePath)) break
    }
    // Not the bytes of the file: an MKV has a number of its own.
    const frames = (path: string): string =>
      execFileSync(join(BUNDLED_BIN, 'ffmpeg.exe'), ['-v', 'error', '-i', path, '-map', '0:v:0', '-map', '0:a:0', '-c', 'copy', '-f', 'framemd5', '-'], { encoding: 'utf8', maxBuffer: 1 << 28 })
    expect(frames(file!) === frames(whole.res.filePath)).toBe(true)
    expect(readdirSync(dir)).toHaveLength(1)
    report.paused = { row: `${whole.q.detail} ${whole.q.ext}`, bytes: whole.res.size, secs: whole.secs }
  }, 180_000)

  it('YouTube playlist and watch?v=…&list=…', async () => {
    const pl = await probe('https://www.youtube.com/playlist?list=UUpVm7bg6pXKo1Pr6k5kxG9A')
    expect(pl.r.type).toBe('playlist')
    const both = await probe('https://www.youtube.com/watch?v=jNQXAC9IVRw&list=UUpVm7bg6pXKo1Pr6k5kxG9A')
    expect(both.r.type).toBe('playlist')
    if (both.r.type === 'playlist') {
      expect(both.r.video?.id).toBe('jNQXAC9IVRw')
      expect(both.r.playlist.entries.length).toBeGreaterThan(5)
    }
    const single = await probe('https://www.youtube.com/watch?v=jNQXAC9IVRw&list=UUpVm7bg6pXKo1Pr6k5kxG9A', { noPlaylist: true })
    expect(single.r.type).toBe('video')
    const channel = await probe('https://www.youtube.com/@NatGeo')
    expect(channel.r.type).toBe('playlist')
    if (channel.r.type === 'playlist') {
      expect(channel.r.playlist.entries.length).toBeGreaterThan(20)
      expect(channel.r.playlist.entries.every((e) => !e.unavailable || /private|deleted/i.test(e.title))).toBe(true)
    }
    report.channel = { ms: channel.ms, entries: channel.r.type === 'playlist' ? channel.r.playlist.entries.length : 0 }
    report.playlist = {
      entries: pl.r.type === 'playlist' ? pl.r.playlist.entries.length : 0,
      count: pl.r.type === 'playlist' ? pl.r.playlist.count : 0,
      probeMs: pl.ms,
      watchListMs: both.ms
    }
  }, 300_000)

  it('DRM services are reported as DRM', async () => {
    const { r } = await probe('https://www.netflix.com/title/80057281')
    expect(r).toMatchObject({ type: 'error', error: { code: 'drm' } })
  }, 120_000)

  it.each([
    ['dailymotion', 'https://www.dailymotion.com/video/x5kesuj', 'h240'],
    ['soundcloud', 'https://soundcloud.com/ethmusic/lostin-powers-she-so-heavy', 'audio'],
    ['9gag', 'https://9gag.com/gag/ae5Ag7B', 'best'],
    // 76979871 (Vimeo's own sample) is FairPlay-encrypted since 2026-11 (→ 'drm'); Big Buck Bunny is not
    ['vimeo-embed', 'https://player.vimeo.com/video/1084537', 'h240'],
    ['streamable', 'https://streamable.com/dnd1', ''],
    ['ted', 'https://www.ted.com/talks/dan_dennett_on_our_consciousness', ''],
    ['twitch-clip', 'https://clips.twitch.tv/FaintLightGullWholeWheat', ''],
    ['vimeo', 'https://vimeo.com/76979871', ''],
    ['reddit', 'https://www.reddit.com/r/videos/comments/6rrwyj/that_small_heart_attack/', ''],
    ['tiktok', 'https://www.tiktok.com/@leenabhushan/video/6748451240264420610', ''],
    // yt-dlp's own Instagram test reel (yt_dlp/extractor/instagram.py, posted by @instagram)
    ['instagram', 'https://www.instagram.com/reel/Chunk8-jurw/', ''],
    ['facebook', 'https://www.facebook.com/video.php?v=637842556329505', ''],
    ['x', 'https://x.com/starwars/status/665052190608723968', '']
  ])('%s', async (name, url, quality) => {
    const { r, ms } = await probe(url)
    const entry: Record<string, unknown> = { probeMs: ms, type: r.type }
    if (r.type === 'video') {
      entry.best = `${r.info.qualities[0]?.label} ${r.info.qualities[0]?.detail ?? ''} ${r.info.qualities[0]?.ext}`
      entry.rows = r.info.qualities.map((q) => q.id)
      if (quality) {
        const dl = await download(r.info, quality, out(name))
        await expectMatches(dl.res.filePath, dl.q)
        entry.download = { quality, bytes: dl.res.size, secs: dl.secs, file: dl.res.filePath.split(/[\\/]/).pop() }
      }
    } else if (r.type === 'error') {
      entry.error = `${r.error.code}: ${r.error.message}`
      // a site may refuse us, but the error must be a clean, mapped one
      expect(r.error.code).not.toBe('unknown')
    }
    report[name] = entry
    console.log(`[live] ${name}: ${JSON.stringify(entry)}`)
  }, 300_000)
})

d('live: JS runtime comparison on a modern YouTube video', () => {
  const VIDEO = 'https://www.youtube.com/watch?v=WO2b03Zdu4Q'

  async function probeWith(label: string, opts: Parameters<typeof createBinaries>[0]) {
    const b = createBinaries(opts)
    await b.init()
    const bins = await b.ready()
    const common = b.commonArgs()
    const t0 = Date.now()
    const lines: string[] = []
    const h = run({
      exe: bins.ytdlp!,
      args: [...buildCommonArgs(common), '-v', '-J', '--no-playlist', '--', VIDEO],
      env: b.processEnv(),
      collectStdout: true,
      stderrLines: 400,
      onStderrLine: (l) => lines.push(l),
      timeoutMs: 120_000
    })
    const r = await h.done
    const json = JSON.parse(r.stdout || '{}') as { formats?: Array<{ height?: number; vcodec?: string }> }
    const formats = json.formats ?? []
    const res = {
      runtime: b.current().js ? `${b.current().js?.kind} ${b.current().js?.version} (${b.current().js?.source})` : 'none',
      ms: Date.now() - t0,
      formats: formats.length,
      maxHeight: Math.max(0, ...formats.map((f) => f.height ?? 0)),
      formats1080plus: formats.filter((f) => (f.height ?? 0) >= 1080 && f.vcodec !== 'none').length,
      solver: lines.filter((l) => /\[jsc(:\w+)?\]|JS runtimes|No supported JavaScript runtime/.test(l)).slice(0, 4)
    }
    report[`js-${label}`] = res
    console.log(`[live] JS ${label}: ${JSON.stringify(res)}`)
    return res
  }

  it('deno (bundled) vs Electron-as-Node vs none', async () => {
    const sysFfmpeg = findOnPath('ffmpeg.exe')
    const noDeno = join(BASE, 'js', 'bundled-nodeno')
    rmSync(noDeno, { recursive: true, force: true })
    mkdirSync(noDeno, { recursive: true })
    symlinkSync(dirname(bundledYtDlp() as string), join(noDeno, 'yt-dlp'), 'junction') // the one-folder build, without deno next to it
    const common = { log: testLog, allowDownload: false }
    const deno = await probeWith('deno', { ...common, userDataDir: join(BASE, 'js', 'u1'), bundledBinDir: BUNDLED_BIN, tempDir: join(BASE, 'js', 't1') })
    expect(deno.runtime).toMatch(/^deno/)
    expect(deno.maxHeight).toBe(2160)
    if (sysFfmpeg) {
      const node = await probeWith('electron-node', {
        ...common,
        userDataDir: join(BASE, 'js', 'u2'),
        bundledBinDir: noDeno,
        tempDir: join(BASE, 'js', 't2'),
        systemPath: dirname(sysFfmpeg),
        nodeRuntime: { path: ELECTRON, env: { ELECTRON_RUN_AS_NODE: '1' } }
      })
      expect(node.runtime).toMatch(/^node .*electron/)
      expect(node.maxHeight).toBe(2160)
      await probeWith('none', { ...common, userDataDir: join(BASE, 'js', 'u3'), bundledBinDir: noDeno, tempDir: join(BASE, 'js', 't3'), systemPath: dirname(sysFfmpeg) })
    }
  }, 600_000)
})

d('live: yt-dlp self-update', () => {
  it('update(stable): up to date, lastUpdateCheck stored, never throws', async () => {
    const user = join(BASE, 'update-user')
    rmSync(user, { recursive: true, force: true })
    const b = createBinaries({ userDataDir: user, bundledBinDir: BUNDLED_BIN, tempDir: join(user, 'tmp'), log: testLog, allowDownload: false })
    await b.init()
    const before = b.getStatus().components.find((c) => c.name === 'yt-dlp')?.version
    const t0 = Date.now()
    const st = await b.update(settings({ engineChannel: 'stable' }))
    const ms = Date.now() - t0
    expect(st.error).toBeUndefined()
    expect(st.lastUpdateCheck).toBeGreaterThan(t0 - 1)
    const after = st.components.find((c) => c.name === 'yt-dlp')?.version
    expect(after).toBeTruthy()
    report.update = { before, after, ms, path: st.components.find((c) => c.name === 'yt-dlp')?.path }

    // switching to nightly installs that one-folder build next to the profile and uses it
    const n = await b.update(settings({ engineChannel: 'nightly' }))
    expect(n.error).toBeUndefined()
    const nightly = n.components.find((c) => c.name === 'yt-dlp')
    expect(nightly?.source).toBe('downloaded')
    expect((nightly?.version ?? '').localeCompare(before ?? '')).toBeGreaterThanOrEqual(0)
    report.updateNightly = { version: nightly?.version }
  }, 300_000)

  it('on-demand install: nothing bundled, nothing on PATH → yt-dlp, ffmpeg and deno are downloaded and verified', async () => {
    const user = join(BASE, 'install-user')
    rmSync(user, { recursive: true, force: true })
    const events: string[] = []
    const t0 = Date.now()
    const b = createBinaries({ userDataDir: user, bundledBinDir: null, tempDir: join(user, 'tmp'), log: testLog, systemPath: '' })
    const st = await b.init((s) => {
      if (s.state === 'installing' && s.progress) events.push(`${s.progress.component}:${s.progress.percent ?? '-'}`)
    })
    const secs = (Date.now() - t0) / 1000
    expect(st.state).toBe('ready')
    for (const name of ['yt-dlp', 'ffmpeg', 'ffprobe', 'deno'] as const) {
      expect(st.components.find((c) => c.name === name)).toMatchObject({ ok: true, source: 'downloaded' })
    }
    expect(events.some((e) => e.startsWith('ffmpeg:') && /\d/.test(e))).toBe(true)
    expect(b.current().js?.kind).toBe('deno')
    report.install = { secs, progressEvents: events.length, versions: st.components.map((c) => `${c.name} ${c.version}`) }
    rmSync(user, { recursive: true, force: true })
  }, 600_000)
})

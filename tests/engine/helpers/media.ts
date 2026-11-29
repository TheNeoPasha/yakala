/**
 * Test media for the offline end-to-end tests: synthetic clips (testsrc2 + sine) turned into
 * local HLS / DASH streams, a static HTTP server with Range support and throttling, and ffprobe /
 * ffmpeg helpers that prove "no re-encode" (decoded frame hashes + audio packet hashes).
 */
import { execFile, spawnSync } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { AddressInfo } from 'node:net'
import { cachedAsync } from '../../helpers/cache'

const pexec = promisify(execFile)

export const ROOT = resolve(__dirname, '../../..')
export const BUNDLED_BIN = join(ROOT, 'resources', 'bin')

function onPath(name: string): string | undefined {
  const pathVar = Object.entries(process.env).find(([k]) => k.toLowerCase() === 'path')?.[1] ?? ''
  for (const d of pathVar.split(';')) {
    const p = join(d.trim().replace(/^"|"$/g, ''), name)
    if (d.trim() && existsSync(p)) return p
  }
  return undefined
}

/** The bundled yt-dlp: the one-folder build resources/bin/yt-dlp/yt-dlp.exe (or the one-file exe of older resources). */
export function bundledYtDlp(): string | undefined {
  for (const p of [join(BUNDLED_BIN, 'yt-dlp', 'yt-dlp.exe'), join(BUNDLED_BIN, 'yt-dlp.exe')]) if (existsSync(p)) return p
  return undefined
}

export function tool(name: 'ffmpeg' | 'ffprobe' | 'yt-dlp' | 'deno'): string | undefined {
  const bundled = name === 'yt-dlp' ? bundledYtDlp() : join(BUNDLED_BIN, `${name}.exe`)
  if (bundled && existsSync(bundled)) return bundled
  return onPath(`${name}.exe`)
}

export function haveBinaries(): boolean {
  return !!tool('ffmpeg') && !!tool('ffprobe') && !!bundledYtDlp()
}

export async function ff(args: string[], cwd?: string): Promise<string> {
  const exe = tool('ffmpeg')
  if (!exe) throw new Error('ffmpeg not found')
  const { stdout } = await pexec(exe, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { cwd, windowsHide: true, maxBuffer: 64 * 1024 * 1024 })
  return stdout
}

/**
 * Throws unless ffprobe reads `file` as it was made: exactly these streams (a video one as
 * "codec WxH ×frames", where a file cut off early has fewer frames; an audio one by its codec) and,
 * when given, this duration (±0.25 s). The check of freshly made test media (../../helpers/cache).
 * Without an ffprobe it passes, and the caller's own checks (ffmpeg's exit code, a size) remain.
 */
export function checkMedia(file: string, want: { streams: readonly string[]; duration?: number }): void {
  const exe = tool('ffprobe')
  if (!exe) return
  const args = ['-v', 'error', '-count_packets', '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height,nb_read_packets', '-of', 'json', file]
  const r = spawnSync(exe, args, { windowsHide: true, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  if (r.status !== 0) throw new Error(`ffprobe cannot read ${file}: ${r.stderr || r.error?.message}`)
  const out = JSON.parse(r.stdout) as {
    streams?: Array<{ codec_type?: string; codec_name?: string; width?: number; height?: number; nb_read_packets?: string }>
    format?: { duration?: string }
  }
  const label = (s: NonNullable<typeof out.streams>[number]): string =>
    s.codec_type === 'video' ? `${s.codec_name} ${s.width}x${s.height} ×${s.nb_read_packets}` : s.codec_type === 'audio' ? `${s.codec_name}` : `${s.codec_type} ${s.codec_name}`
  const got = (out.streams ?? []).map(label).sort().join(', ')
  const expected = [...want.streams].sort().join(', ')
  const problems: string[] = []
  if (got !== expected) problems.push(`streams ${got || 'none'} instead of ${expected}`)
  if (want.duration !== undefined && !(Math.abs(Number(out.format?.duration) - want.duration) <= 0.25)) {
    problems.push(`${out.format?.duration ?? 'no'} s instead of ${want.duration} s`)
  }
  if (problems.length) throw new Error(`${file} is not as made: ${problems.join('; ')}`)
}

/* ------------------------------------------------------------------------------------ */
/* Media generation (cached in test-output/engine-media)                                  */
/* ------------------------------------------------------------------------------------ */

export interface TestMedia {
  dir: string
  h264: string // 1280x720@30 H.264 + AAC, 6 s
  vp9: string // 1280x720@30 VP9 + Opus, 6 s
  h264Small: string // 640x360@30 H.264 (video only), 6 s
  vertical: string // 720x1280 H.264 + AAC, 6 s
  verticalSmall: string // 360x640 H.264 (video only)
  hlsMaster: string // relative URL paths
  dashH264: string
  dashVp9: string
  dashLadder: string
  dashVertical: string
  plainMp4: string
}

/**
 * A new version when the media change. v5: the set is made in a folder of its own, checked, then
 * renamed into place with a stamp next to it (media-v5.ok); v4 had a ready.json written last.
 */
const VERSION = 'v5'

function mediaIn(dir: string): TestMedia {
  return {
    dir,
    h264: join(dir, 'src', 'h264.mp4'),
    vp9: join(dir, 'src', 'vp9.webm'),
    h264Small: join(dir, 'src', 'h264-360.mp4'),
    vertical: join(dir, 'src', 'vertical.mp4'),
    verticalSmall: join(dir, 'src', 'vertical-360.mp4'),
    hlsMaster: '/hls/master.m3u8',
    dashH264: '/dash-h264/manifest.mpd',
    dashVp9: '/dash-vp9/manifest.mpd',
    dashLadder: '/dash-ladder/manifest.mpd',
    dashVertical: '/dash-vertical/manifest.mpd',
    plainMp4: '/plain/clip.mp4'
  }
}

/**
 * The media set in `base`/media-<VERSION>, made once and shared by the test files (and runs) that
 * use it. Test files run in parallel: the set is made under a temporary name, checked with ffprobe,
 * and only then renamed into place with a ready stamp (../../helpers/cache), so nobody ever serves
 * a half-made set, and a set without a matching stamp is made again.
 */
export async function makeTestMedia(base: string): Promise<TestMedia> {
  return mediaIn(await cachedAsync(join(base, `media-${VERSION}`), { recipe: `engine media ${VERSION}`, dir: true, make: generateMedia }))
}

async function generateMedia(dir: string): Promise<void> {
  const media = mediaIn(dir)
  for (const d of ['src', 'hls', 'dash-h264', 'dash-vp9', 'dash-ladder', 'dash-vertical', 'plain']) mkdirSync(join(dir, d), { recursive: true })

  const lavfi = (size: string): string[] => [
    '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=30`,
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-t', '6', '-shortest'
  ]
  const x264 = ['-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-g', '30', '-keyint_min', '30', '-sc_threshold', '0']
  await ff([...lavfi('1280x720'), ...x264, '-b:v', '2500k', '-c:a', 'aac', '-b:a', '128k', '-ac', '2', media.h264])
  await ff([...lavfi('1280x720'), '-c:v', 'libvpx-vp9', '-b:v', '1500k', '-g', '30', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus', '-b:a', '128k', '-ac', '2', media.vp9])
  await ff(['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-t', '6', ...x264, '-b:v', '600k', '-an', media.h264Small])
  await ff([...lavfi('720x1280'), ...x264, '-b:v', '2000k', '-c:a', 'aac', '-b:a', '128k', '-ac', '2', media.vertical])
  await ff(['-f', 'lavfi', '-i', 'testsrc2=size=360x640:rate=30', '-t', '6', ...x264, '-b:v', '500k', '-an', media.verticalSmall])

  // HLS: video-only variant + separate audio rendition (like most real sites), 1 s segments.
  await ff([
    '-i', media.h264, '-map', '0:v', '-map', '0:a', '-c', 'copy',
    '-f', 'hls', '-hls_time', '1', '-hls_playlist_type', 'vod',
    '-hls_segment_filename', join(dir, 'hls', 's%v_%03d.ts'),
    '-master_pl_name', 'master.m3u8',
    '-var_stream_map', 'v:0,agroup:aud,name:720p a:0,agroup:aud,name:audio,default:yes',
    join(dir, 'hls', 'stream_%v.m3u8')
  ])
  // The DASH muxer writes segments relative to the *working directory*: run it inside the output folder.
  const dash = async (inputs: string[], maps: string[], out: string, extra: string[] = []): Promise<void> => {
    const ins = inputs.flatMap((i) => ['-i', i])
    await ff([...ins, ...maps, '-c', 'copy', '-f', 'dash', '-seg_duration', '1', '-use_template', '1', '-use_timeline', '1', ...extra, basename(out)], dirname(out))
  }
  await dash([media.h264], ['-map', '0:v', '-map', '0:a'], join(dir, 'dash-h264', 'manifest.mpd'))
  await dash([media.vp9], ['-map', '0:v', '-map', '0:a'], join(dir, 'dash-vp9', 'manifest.mpd'))
  await dash([media.h264, media.h264Small], ['-map', '0:v', '-map', '1:v', '-map', '0:a'], join(dir, 'dash-ladder', 'manifest.mpd'), ['-adaptation_sets', 'id=0,streams=v id=1,streams=a'])
  await dash([media.vertical, media.verticalSmall], ['-map', '0:v', '-map', '1:v', '-map', '0:a'], join(dir, 'dash-vertical', 'manifest.mpd'), ['-adaptation_sets', 'id=0,streams=v id=1,streams=a'])
  // ffmpeg's DASH muxer leaves codecs="" for some streams; real manifests always carry them.
  for (const d of ['dash-h264', 'dash-ladder', 'dash-vertical']) {
    const p = join(dir, d, 'manifest.mpd')
    writeFileSync(p, readFileSync(p, 'utf8').replace(/mimeType="video\/mp4" codecs=""/g, 'mimeType="video/mp4" codecs="avc1.64001f"'))
  }
  writeFileSync(join(dir, 'plain', 'clip.mp4'), readFileSync(media.h264))
  // Complete to the last frame: every source clip, and every stream as the server will serve it.
  const h264 = ['h264 1280x720 ×180', 'aac']
  const vp9 = ['vp9 1280x720 ×180', 'opus']
  const expected: Array<[string, string[]]> = [
    [media.h264, h264],
    [media.vp9, vp9],
    [media.h264Small, ['h264 640x360 ×180']],
    [media.vertical, ['h264 720x1280 ×180', 'aac']],
    [media.verticalSmall, ['h264 360x640 ×180']],
    [join(dir, media.hlsMaster), h264],
    [join(dir, media.dashH264), h264],
    [join(dir, media.dashVp9), vp9],
    [join(dir, media.dashLadder), ['h264 1280x720 ×180', 'h264 640x360 ×180', 'aac']],
    [join(dir, media.dashVertical), ['h264 720x1280 ×180', 'h264 360x640 ×180', 'aac']],
    [join(dir, media.plainMp4), h264]
  ]
  for (const [file, streams] of expected) checkMedia(file, { streams, duration: 6 })
}

/* ------------------------------------------------------------------------------------ */
/* Static server                                                                          */
/* ------------------------------------------------------------------------------------ */

const MIME: Record<string, string> = {
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.mpd': 'application/dash+xml',
  '.ts': 'video/mp2t',
  '.m4s': 'video/iso.segment',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.html': 'text/html; charset=utf-8'
}

export interface TestServer {
  url: string
  /** bytes per second per response; 0 = unlimited */
  setThrottle(bps: number): void
  requests: string[]
  /** Body bytes read from disk and handed to responses so far (all paths). */
  readonly bytesSent: number
  close(): Promise<void>
}

export async function startServer(root: string): Promise<TestServer> {
  let throttle = 0
  let bytesSent = 0
  const requests: string[] = []
  const server: Server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x')
    requests.push(u.pathname)
    if (u.pathname === '/page.html') {
      res.writeHead(200, { 'content-type': MIME['.html'] })
      res.end('<!doctype html><html><head><title>Nothing here</title></head><body><p>No video.</p></body></html>')
      return
    }
    // /auth/… needs the session cookie "yk=Çay1" (URL-encoded), /ref/… needs a Referer from page.example
    let rel = decodeURIComponent(u.pathname)
    if (rel.startsWith('/auth/')) {
      if (!/(^|;\s*)yk=%C3%87ay1(;|$)/.test(req.headers.cookie ?? '')) {
        res.writeHead(403, { 'content-type': 'text/plain' })
        res.end('forbidden')
        return
      }
      rel = rel.slice(5)
    } else if (rel.startsWith('/ref/')) {
      if (!(req.headers.referer ?? '').startsWith('http://page.example/')) {
        res.writeHead(403, { 'content-type': 'text/plain' })
        res.end('forbidden')
        return
      }
      rel = rel.slice(4)
    }
    const p = join(root, rel)
    let size: number
    try {
      const st = statSync(p)
      if (!st.isFile()) throw new Error('dir')
      size = st.size
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' })
      res.end('not found')
      return
    }
    const type = MIME[extname(p)] ?? 'application/octet-stream'
    let start = 0
    let end = size - 1
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '')
    if (range) {
      if (range[1]) start = Number(range[1])
      if (range[2]) end = Math.min(size - 1, Number(range[2]))
      if (!range[1] && range[2]) {
        start = Math.max(0, size - Number(range[2]))
        end = size - 1
      }
      if (start > end || start >= size) {
        res.writeHead(416, { 'content-range': `bytes */${size}` })
        res.end()
        return
      }
      res.writeHead(206, { 'content-type': type, 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${size}`, 'accept-ranges': 'bytes' })
    } else {
      res.writeHead(200, { 'content-type': type, 'content-length': size, 'accept-ranges': 'bytes' })
    }
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    const stream = createReadStream(p, { start, end, highWaterMark: 16 * 1024 })
    stream.on('data', (chunk) => (bytesSent += chunk.length))
    if (!throttle) {
      stream.pipe(res)
      return
    }
    // Throttled: pause between chunks.
    const bps = throttle
    stream.on('data', (chunk) => {
      stream.pause()
      res.write(chunk, () => setTimeout(() => stream.resume(), Math.ceil((chunk.length / bps) * 1000)))
    })
    stream.on('end', () => res.end())
    stream.on('error', () => res.destroy())
    res.on('close', () => stream.destroy())
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  const port = (server.address() as AddressInfo).port
  return {
    url: `http://127.0.0.1:${port}`,
    setThrottle: (bps) => {
      throttle = bps
    },
    requests,
    get bytesSent() {
      return bytesSent
    },
    close: () =>
      new Promise((r) => {
        server.closeAllConnections?.()
        server.close(() => r())
      })
  }
}

/* ------------------------------------------------------------------------------------ */
/* Probing / hashing                                                                      */
/* ------------------------------------------------------------------------------------ */

export interface StreamInfo {
  index: number
  codec_type: 'video' | 'audio' | 'subtitle' | 'data' | 'attachment'
  codec_name: string
  profile?: string
  width?: number
  height?: number
  pix_fmt?: string
  r_frame_rate?: string
  avg_frame_rate?: string
  sample_rate?: string
  channels?: number
  disposition?: { attached_pic?: number }
}

export async function probeStreams(file: string): Promise<{ streams: StreamInfo[]; format: { format_name: string; duration?: string } }> {
  const exe = tool('ffprobe')
  if (!exe) throw new Error('ffprobe not found')
  const { stdout } = await pexec(exe, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file], { windowsHide: true, maxBuffer: 32 * 1024 * 1024 })
  return JSON.parse(stdout) as { streams: StreamInfo[]; format: { format_name: string; duration?: string } }
}

export function mainVideo(s: { streams: StreamInfo[] }): StreamInfo | undefined {
  return s.streams.find((x) => x.codec_type === 'video' && !x.disposition?.attached_pic)
}

export function mainAudio(s: { streams: StreamInfo[] }): StreamInfo | undefined {
  return s.streams.find((x) => x.codec_type === 'audio')
}

/** framemd5 line: "stream, dts, pts, duration, size, md5[, S=n, size, md5 …]" → the packet md5 (side data ignored). */
function packetHash(line: string): string {
  return line.split(',')[5]?.trim() ?? ''
}

/** MD5 of every *decoded* frame of the first real video stream — identical only if not re-encoded. */
export async function videoFrameHashes(file: string): Promise<string[]> {
  const s = await probeStreams(file)
  const v = mainVideo(s)
  if (!v) return []
  const out = await ff(['-i', file, '-map', `0:${v.index}`, '-f', 'framemd5', '-'])
  return out
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith('#'))
    .map(packetHash)
}

/** MD5 of every compressed audio packet (stream copy keeps them byte-identical). */
export async function audioPacketHashes(file: string): Promise<string[]> {
  const s = await probeStreams(file)
  const a = mainAudio(s)
  if (!a) return []
  const out = await ff(['-i', file, '-map', `0:${a.index}`, '-c', 'copy', '-f', 'framemd5', '-'])
  return out
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith('#'))
    .map(packetHash)
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

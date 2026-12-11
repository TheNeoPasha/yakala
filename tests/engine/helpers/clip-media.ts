/**
 * Media for the tests of "a part of the video", small, and with no keyframe and no sound packet like another: 80 s
 * served as YouTube does (one indexed file per format, bytes asked for in the address), as HLS in four ways and as DASH,
 * by a server that counts what it sends; and 20 s in the codecs and containers a cut has to get right. And the
 * comparison that proves a cut: packets by their hash, where they come from and when they are shown, with MP4 edit
 * lists read and ignored (some editing programs ignore them).
 */
import { execFile } from 'node:child_process'
import { createReadStream, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, request, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, join } from 'node:path'
import { promisify } from 'node:util'
import { cachedAsync } from '../../helpers/cache'
import { checkMedia, ff, tool } from './media'

const exec = promisify(execFile)

export const LENGTH = 80
/** In `late` the same 80 s come so late in a stream of which only the first piece is there besides. */
export const LATE = 24_000

export interface ClipMedia {
  dir: string
  /** What a download of everything gives: the reference of each comparison. */
  mp4: string
  mkv: string
  /** The HLS stream as a whole: its packets carry the H.264 headers again, so they are not the MP4's. */
  hls: string
}

const SIZE = 'testsrc2=size=320x180:rate=30'
const noise = (rate: number, seconds: number, seed = 0): string[] => ['-f', 'lavfi', '-i', `aevalsrc=0.1*(random(${seed})-0.5):s=${rate}:d=${seconds}`]
const x264 = (distance: number): string[] => ['-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-g', String(distance), '-keyint_min', String(distance), '-sc_threshold', '0', '-bf', '2', '-b:v', '120k']

export async function makeClipMedia(base: string): Promise<ClipMedia> {
  const dir = await cachedAsync(join(base, 'clip-v3'), { recipe: 'engine clip media v3: whole files, yt, hls, raw, late, dash, subs', dir: true, make: generate })
  return { dir, mp4: join(dir, 'whole.mp4'), mkv: join(dir, 'whole.mkv'), hls: join(dir, 'whole-hls.mp4') }
}

async function generate(dir: string): Promise<void> {
  for (const d of ['src', 'yt', 'hls', 'split', 'aes', 'raw', 'late', 'dash', 'subs']) mkdirSync(join(dir, d), { recursive: true })
  const f = (...p: string[]): string => join(dir, ...p)
  const picture = ['-f', 'lavfi', '-i', `${SIZE}:duration=${LENGTH}`]
  // Keyframes off the round seconds (every 5.3 s), B-frames: as hard to cut as a real one.
  await ff([...picture, ...x264(159), f('src', 'avc.mp4')])
  await ff([...noise(44100, LENGTH), '-ac', '2', '-c:a', 'aac', '-b:a', '64k', f('src', 'aac.m4a')])
  await ff([...picture, '-c:v', 'libvpx-vp9', '-b:v', '150k', '-g', '150', '-deadline', 'realtime', '-cpu-used', '8', '-row-mt', '1', f('src', 'vp9.webm')])
  await ff([...noise(48000, LENGTH), '-ac', '2', '-c:a', 'libopus', '-b:a', '64k', f('src', 'opus.webm')])

  const indexed = '+empty_moov+default_base_moof+global_sidx'
  await ff(['-i', f('src', 'avc.mp4'), '-c', 'copy', '-movflags', `+frag_keyframe${indexed}`, f('yt', '137.mp4')])
  await ff(['-i', f('src', 'aac.m4a'), '-c', 'copy', '-movflags', indexed, '-frag_duration', '10000000', '-f', 'mp4', f('yt', '140.m4a')])
  // Sound that is over long before the picture is.
  await ff(['-i', f('src', 'aac.m4a'), '-t', '30', '-c', 'copy', '-movflags', indexed, '-frag_duration', '10000000', '-f', 'mp4', f('yt', '139.m4a')])
  for (const [from, to] of [['vp9.webm', '248.webm'], ['opus.webm', '251.webm']]) await ff(['-i', f('src', from), '-c', 'copy', '-dash', '1', '-cues_to_front', '1', f('yt', to)])
  await ff(['-i', f('yt', '137.mp4'), '-i', f('yt', '140.m4a'), '-map', '0:v', '-map', '1:a', '-c', 'copy', '-movflags', '+faststart', f('whole.mp4')])
  await ff(['-i', f('yt', '248.webm'), '-i', f('yt', '251.webm'), '-map', '0:v', '-map', '1:a', '-c', 'copy', f('whole.mkv')])

  const hls = async (to: string, name: string, ...how: string[]): Promise<void> =>
    void (await ff(['-i', f('whole.mp4'), '-c', 'copy', '-f', 'hls', '-hls_playlist_type', 'vod', ...how, '-hls_segment_filename', f(to, name), f(to, 'index.m3u8')]))
  await hls('hls', 's%03d.ts', '-hls_time', '5')
  // The same pieces, with whole seconds for their lengths, as old players wanted them: 0.3 s off with each.
  writeFileSync(f('hls', 'rounded.m3u8'), readFileSync(f('hls', 'index.m3u8'), 'utf8').replace(/#EXTINF:5\.\d+/g, '#EXTINF:5'))
  // One file, cut every 2 s wherever the keyframes are.
  await hls('split', 'all.ts', '-hls_time', '2', '-hls_flags', 'single_file+split_by_time')
  writeFileSync(f('aes', 'key.bin'), Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex'))
  writeFileSync(f('src', 'key.txt'), `key.bin\n${f('aes', 'key.bin')}\n`)
  await hls('aes', 's%03d.ts', '-hls_time', '5', '-hls_key_info_file', f('src', 'key.txt'))
  // The picture on its own, and the sound as raw AAC, which has no times in it.
  await ff(['-i', f('whole.mp4'), '-map', '0:v', '-c', 'copy', '-f', 'hls', '-hls_playlist_type', 'vod', '-hls_time', '6', '-hls_segment_filename', f('raw', 'v%02d.ts'), f('raw', 'v.m3u8')])
  await ff(['-i', f('whole.mp4'), '-map', '0:a', '-c', 'copy', '-f', 'segment', '-segment_format', 'adts', '-segment_time', '6', '-segment_list', f('raw', 'a.m3u8'), '-segment_list_type', 'm3u8', f('raw', 'a%02d.aac')])
  await hls('late', 's%03d.ts', '-hls_time', '5', '-output_ts_offset', String(LATE))
  const pieces = (of: string): string[] => readFileSync(f(of, 'index.m3u8'), 'utf8').match(/#EXTINF:\S+\s+\S+\.ts/g) as string[]
  const first = pieces('hls')[0]
  const away = [LATE - 10 * (LATE / 10 - 1) - parseFloat(first.slice(8)), ...Array<number>(LATE / 10 - 1).fill(10)].map((s, n) => `#EXTINF:${s},\naway${n}.ts`)
  writeFileSync(f('late', 'all.m3u8'), ['#EXTM3U', '#EXT-X-TARGETDURATION:10', '#EXT-X-PLAYLIST-TYPE:VOD', first.replace('s000.ts', '../hls/s000.ts'), ...away, ...pieces('late'), '#EXT-X-ENDLIST', ''].join('\n'))
  await ff(['-i', f('hls', 'index.m3u8'), '-c', 'copy', '-movflags', '+faststart', f('whole-hls.mp4')])
  // The DASH muxer writes segments relative to the working directory.
  await ff(['-i', f('whole.mp4'), '-map', '0:v', '-map', '0:a', '-c', 'copy', '-f', 'dash', '-seg_duration', '5', '-use_template', '1', '-use_timeline', '1', 'manifest.mpd'], f('dash'))
  const mpd = f('dash', 'manifest.mpd')
  writeFileSync(mpd, readFileSync(mpd, 'utf8').replace(/mimeType="video\/mp4" codecs=""/g, 'mimeType="video/mp4" codecs="avc1.64001f"'))
  const stamp = (s: number): string => `00:${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
  writeFileSync(f('subs', 'tr.vtt'), `WEBVTT\n\n${Array.from({ length: LENGTH }, (_x, i) => `${stamp(i)}.000 --> ${stamp(i)}.800\nsatır ${i}`).join('\n\n')}\n`)
  rmSync(f('src'), { recursive: true })
  for (const [name, video, audio] of [['whole.mp4', 'h264', 'aac'], ['whole.mkv', 'vp9', 'opus'], ['whole-hls.mp4', 'h264', 'aac']]) {
    checkMedia(f(name), { streams: [`${video} 320x180 ×${LENGTH * 30}`, audio], duration: LENGTH })
    await checkDifferent(f(name))
  }
}

/** Each in 20 s, keyframes every 3 s. */
export const SAMPLES = [
  ...['h264.mp4', 'h264.mkv', 'hevc.mp4', 'hevc.mkv', 'hdr.mp4', 'vp9.webm', 'av1.mkv', 'vfr.mp4', 'slides.mp4', 'late.mkv', 'short.mp4', 'two.mkv', 'subs.mkv', 'subs.mp4', 'cover.mkv', 'headless.mkv'],
  ...['a.m4a', 'a.opus', 'a.mp3', 'a.flac']
] as const

export const SAMPLE_LENGTH = 20

export async function makeSamples(base: string): Promise<(name: (typeof SAMPLES)[number]) => string> {
  const dir = await cachedAsync(join(base, 'clip-samples-v1'), { recipe: 'engine clip samples v1', dir: true, make: generateSamples })
  return (name) => join(dir, name)
}

async function generateSamples(dir: string): Promise<void> {
  mkdirSync(dir, { recursive: true })
  const f = (name: string): string => join(dir, name)
  const T = SAMPLE_LENGTH
  const picture = ['-f', 'lavfi', '-i', `${SIZE}:duration=${T}`]
  const sound = noise(48000, T)
  const aac = ['-c:a', 'aac', '-b:a', '48k']
  const opus = ['-c:a', 'libopus', '-b:a', '48k']
  const copy = (from: string, to: string, ...more: string[]): Promise<string> => ff(['-i', f(from), ...more, f(to)])
  await ff([...picture, ...sound, ...x264(90), ...aac, f('h264.mp4')])
  await copy('h264.mp4', 'h264.mkv', '-c', 'copy')
  // Pictures that follow a keyframe and are shown before it (open groups), as most HEVC files have them.
  const x265 = (more = ''): string[] => ['-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', `log-level=error:keyint=90:min-keyint=90:bframes=3:open-gop=1${more}`, '-tag:v', 'hvc1', '-b:v', '120k']
  await ff([...picture, ...sound, ...x265(), ...aac, f('hevc.mp4')])
  await copy('hevc.mp4', 'hevc.mkv', '-c', 'copy')
  const light = ':colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc:master-display=G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,50):max-cll=1000,400'
  await ff([...picture, ...sound, '-pix_fmt', 'yuv420p10le', ...x265(light), ...aac, f('hdr.mp4')])
  // Pictures that are only decoded for others ("alt-ref").
  await ff([...picture, ...sound, '-c:v', 'libvpx-vp9', '-b:v', '150k', '-g', '90', '-deadline', 'realtime', '-cpu-used', '8', '-auto-alt-ref', '1', '-lag-in-frames', '16', ...opus, f('vp9.webm')])
  // The light values are in the container too, not only in the stream.
  await ff(['-i', f('hdr.mp4'), ...sound, '-map', '0:v', '-map', '1:a', '-c:v', 'libsvtav1', '-preset', '12', '-g', '90', '-b:v', '150k', ...opus, f('av1.mkv')])
  // A phone's film: the time between two pictures changes all the time.
  await ff(['-f', 'lavfi', '-i', `${SIZE}:duration=${T},select='not(mod(n\\,7))+not(mod(n\\,5))'`, ...sound, ...x264(30), '-fps_mode', 'vfr', ...aac, f('vfr.mp4')])
  // A picture every 5 s.
  await ff(['-f', 'lavfi', '-i', `${SIZE}:duration=${T},select='not(mod(n\\,150))'`, ...sound, ...x264(1), '-bf', '0', '-fps_mode', 'vfr', ...aac, f('slides.mp4')])
  await ff([...picture, '-itsoffset', '8', ...noise(48000, T - 8), ...x264(90), ...aac, f('late.mkv')])
  await ff([...picture, ...noise(48000, 7), ...x264(90), ...aac, f('short.mp4')])
  await ff([...picture, ...sound, ...noise(48000, T, 1), '-map', '0:v', '-map', '1:a', '-map', '2:a', ...x264(90), '-c:a:0', 'aac', '-c:a:1', 'libopus', '-b:a', '48k', '-metadata:s:a:0', 'language=tur', '-metadata:s:a:1', 'language=eng', f('two.mkv')])
  const p = (n: number): string => `00:00:${String(Math.floor(n)).padStart(2, '0')},${(n % 1) * 10}00`
  writeFileSync(f('lines.srt'), Array.from({ length: 6 }, (_x, i) => `${i + 1}\n${p(i * 3 + 0.5)} --> ${p(i * 3 + 2)}\nsatır ${i}\n`).join('\n'))
  for (const [from, to, codec] of [['h264.mkv', 'subs.mkv', 'srt'], ['h264.mp4', 'subs.mp4', 'mov_text']]) await ff(['-i', f(from), '-i', f('lines.srt'), '-map', '0', '-map', '1', '-c', 'copy', '-c:s', codec, f(to)])
  await ff(['-f', 'lavfi', '-i', 'testsrc2=size=160x90', '-frames:v', '1', '-update', '1', f('cover.jpg')])
  await copy('h264.mkv', 'cover.mkv', '-c', 'copy', '-attach', f('cover.jpg'), '-metadata:s:t', 'mimetype=image/jpeg', '-metadata:s:t', 'filename=cover.jpg')
  // The first 20 pictures are missing, the first keyframe among them.
  await copy('h264.mp4', 'headless.mkv', '-c', 'copy', '-bsf:v', 'noise=drop=lt(n\\,20)')
  await ff([...sound, ...opus, f('a.opus')])
  const cover = ['-i', f('cover.jpg'), '-map', '0', '-map', '1', '-c:v', 'copy', '-disposition:v', 'attached_pic', '-metadata', 'title=Ses']
  await ff([...sound, ...cover, ...aac, f('a.m4a')])
  await ff([...sound, ...cover, '-c:a', 'libmp3lame', '-b:a', '64k', '-id3v2_version', '3', f('a.mp3')])
  await ff([...noise(16000, T), ...cover, '-c:a', 'flac', '-sample_fmt', 's16', f('a.flac')])
  for (const extra of ['lines.srt', 'cover.jpg']) rmSync(f(extra))
  for (const name of SAMPLES) if (!/^(?:a|cover)\./.test(name)) await checkDifferent(f(name))
}

/** yt-dlp's -J output for a YouTube video whose formats this server serves. */
export function youtubeJson(url: string, media: ClipMedia): Record<string, unknown> {
  const format = (id: string, ext: string, container: string, vcodec: string, acodec: string): Record<string, unknown> => {
    const filesize = statSync(join(media.dir, 'yt', `${id}.${ext}`)).size
    const at = `${url}/yt/${id}.${ext}?itag=${id}`
    return {
      format_id: id,
      ext,
      container,
      vcodec,
      acodec,
      ...(vcodec === 'none' ? {} : { width: 320, height: 180, fps: 30 }),
      url: at,
      filesize,
      tbr: Math.round((filesize * 8) / LENGTH / 1000),
      protocol: 'http_dash_segments',
      fragments: [{ url: `${at}&range=0-${filesize - 1}` }],
      http_headers: { 'User-Agent': 'test' }
    }
  }
  return {
    _type: 'video',
    id: 'clipclipcli',
    title: 'Klip',
    extractor: 'youtube',
    extractor_key: 'Youtube',
    webpage_url: 'https://www.youtube.com/watch?v=clipclipcli',
    duration: LENGTH,
    ext: 'mp4',
    chapters: [
      { start_time: 0, end_time: 30, title: 'Giriş' },
      { start_time: 30, end_time: 50, title: 'Yemek: tarif' },
      { start_time: 50, end_time: LENGTH, title: 'Son' }
    ],
    subtitles: { tr: [{ ext: 'vtt', url: `${url}/subs/tr.vtt` }] },
    formats: [
      format('139', 'm4a', 'm4a_dash', 'none', 'mp4a.40.2'),
      format('140', 'm4a', 'm4a_dash', 'none', 'mp4a.40.2'),
      format('251', 'webm', 'webm_dash', 'none', 'opus'),
      format('248', 'webm', 'webm_dash', 'vp9', 'none'),
      format('137', 'mp4', 'mp4_dash', 'avc1.64001f', 'none')
    ]
  }
}

const MIME: Record<string, string> = { '.m3u8': 'application/vnd.apple.mpegurl', '.mpd': 'application/dash+xml', '.ts': 'video/mp2t', '.m4s': 'video/iso.segment', '.mp4': 'video/mp4', '.m4a': 'audio/mp4', '.webm': 'video/webm', '.vtt': 'text/vtt' }

export interface CountingServer {
  url: string
  bytes: number
  requests: string[]
  /** Bytes per second and response; 0 = as fast as it goes. */
  speed: number
  /** A status instead of the file, e.g. 403; 0 = the file; -1: the connection is cut. */
  refuse(path: string, req: IncomingMessage): number
  /** Paths that are sent on to another one. */
  moved: Record<string, string>
  /** What it does when only a part of a file is asked for: send all of it, with or without saying how much that is. */
  ranges: 'yes' | 'all' | 'all, unsaid'
  reset(): void
  close(): Promise<void>
}

/** Range headers, and `range=a-b` in the address as googlevideo takes it. */
export async function countingServer(root: string): Promise<CountingServer> {
  const fresh = () => ({ bytes: 0, requests: [] as string[], speed: 0, refuse: () => 0, moved: {}, ranges: 'yes' as const })
  const s: CountingServer = { url: '', ...fresh(), reset: () => Object.assign(s, fresh()), close: async () => {} }
  const server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x')
    s.requests.push(`${u.pathname}${u.search}${req.headers.range ? ` ${req.headers.range}` : ''}`)
    const no = s.refuse(u.pathname, req)
    if (s.moved[u.pathname]) return void res.writeHead(302, { location: s.moved[u.pathname] }).end()
    const path = join(root, decodeURIComponent(u.pathname))
    let size = -1
    try {
      size = statSync(path).size
    } catch {
      /* 404 below */
    }
    if (no < 0) return void req.socket.destroy()
    if (no || size < 0) return void res.writeHead(no || 404).end()
    const inAddress = /^(\d+)-(\d+)$/.exec(u.searchParams.get('range') ?? '')
    const inHeader = s.ranges === 'yes' ? /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '') : null
    const [start, end] = inAddress ? [+inAddress[1], Math.min(size - 1, +inAddress[2])] : inHeader ? [+inHeader[1], Math.min(size - 1, inHeader[2] ? +inHeader[2] : size - 1)] : [0, size - 1]
    if (start > end) return void res.writeHead(416, { 'content-range': `bytes */${size}` }).end()
    res.writeHead(inHeader && !inAddress ? 206 : 200, {
      'content-type': MIME[extname(path)] ?? 'application/octet-stream',
      ...(s.ranges === 'all, unsaid' ? {} : { 'content-length': end - start + 1 }),
      ...(inHeader && !inAddress ? { 'content-range': `bytes ${start}-${end}/${size}` } : {})
    })
    const file = createReadStream(path, { start, end, highWaterMark: 16 * 1024 })
    file.on('data', (c) => {
      s.bytes += c.length
      if (!s.speed) return void (res.write(c) || (file.pause(), res.once('drain', () => file.resume())))
      file.pause()
      res.write(c, () => setTimeout(() => file.resume(), (c.length / s.speed) * 1000))
    })
    file.on('end', () => res.end())
    file.on('error', () => res.destroy())
    res.on('close', () => file.destroy())
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  s.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  s.close = () =>
    new Promise((done) => {
      server.closeAllConnections()
      server.close(() => done())
    })
  return s
}

/** An HTTP proxy; what goes through it carries `x-through: proxy`. */
export async function forwardingProxy(): Promise<{ url: string; requests: number; close(): Promise<void> }> {
  const p = { url: '', requests: 0, close: async () => {} }
  const server = createServer((req, res) => {
    p.requests++
    const out = request(req.url as string, { method: req.method, headers: { ...req.headers, 'x-through': 'proxy' } }, (r) => {
      res.writeHead(r.statusCode as number, r.headers)
      r.pipe(res)
    })
    out.on('error', () => res.destroy())
    res.on('close', () => out.destroy())
    req.pipe(out)
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  p.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  p.close = () =>
    new Promise((done) => {
      server.closeAllConnections()
      server.close(() => done())
    })
  return p
}

/* ------------------------------------------------------------------ what is in a file */

export async function ffprobeJson(file: string, args: string[]): Promise<Record<string, any>> {
  const { stdout } = await exec(tool('ffprobe') as string, ['-v', 'error', ...args, '-of', 'json', file], { windowsHide: true, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  return JSON.parse(stdout) as Record<string, any>
}

interface Packet {
  pts: number
  hash: string
  key: boolean
  hidden: boolean
}
interface Stream {
  kind: string
  codec: string
  packets: Packet[]
}

const references = new Map<string, Promise<Stream[]>>()

/** Picture and sound with their packets; a cover is neither. */
function streamsOf(file: string, ignoreEditLists: boolean): Promise<Stream[]> {
  const raw = ignoreEditLists && /\.(?:mp4|m4a)$/.test(file)
  const read = async (): Promise<Stream[]> => {
    const p = await ffprobeJson(file, [...(raw ? ['-ignore_editlist', '1'] : []), '-show_packets', '-show_data_hash', 'MD5', '-show_entries', 'packet=stream_index,pts_time,flags,data_hash:stream=index,codec_type,codec_name:stream_disposition=attached_pic'])
    const streams = (p.streams as Array<{ index: number; codec_type: string; codec_name: string; disposition?: { attached_pic?: number } }>).filter((s) => /^(?:video|audio)$/.test(s.codec_type) && !s.disposition?.attached_pic)
    return streams.map((s) => ({
      kind: s.codec_type,
      codec: s.codec_name,
      packets: (p.packets as Array<{ stream_index: number; pts_time?: string; flags?: string; data_hash: string }>)
        .filter((x) => x.stream_index === s.index)
        .map((x) => ({ pts: Number(x.pts_time), hash: x.data_hash, key: !!x.flags?.includes('K'), hidden: !!x.flags?.includes('D') }))
    }))
  }
  // The files that were made for the tests are read once.
  if (!/[\\/]clip-(?:samples-)?v\d/.test(file)) return read()
  const key = `${file}|${raw}`
  if (!references.has(key)) references.set(key, read())
  return references.get(key) as Promise<Stream[]>
}

/** Otherwise a packet would not say where it comes from. */
async function checkDifferent(file: string): Promise<void> {
  for (const s of await streamsOf(file, false)) {
    const keys = s.packets.filter((p) => p.key)
    if (new Set(keys.map((p) => p.hash)).size < keys.length) throw new Error(`${file}: ${s.kind} packets that are there twice`)
  }
}

export interface Track {
  codec: string
  /** Where its first and last packet come from in the whole video. */
  first: number
  last: number
  /** The moment of the whole video that is at 0 here; and in a program that ignores MP4 edit lists. */
  zero: number
  zeroRaw: number
  /** How much the time between two of its packets differs from the whole's, at most. */
  drift: number
  /** It begins with a keyframe. */
  key: boolean
  /** Packets that are decoded and not shown. */
  hidden: number
}

/** Throws when a stream is not an uninterrupted run of the whole video's packets: re-encoded, a hole, something twice. */
export async function cutOf(file: string, whole: string): Promise<{ video: Track; audio: Track[] }> {
  const compare = (made: Stream, from: Stream): Omit<Track, 'zeroRaw'> | undefined => {
    if (!made.packets.length) return undefined
    let [at, run] = [0, 0]
    from.packets.forEach((_p, n) => {
      let same = 0
      while (same < made.packets.length && from.packets[n + same]?.hash === made.packets[same].hash) same++
      if (same > run) [at, run] = [n, same]
    })
    if (run < made.packets.length) throw new Error(`${file}: the ${made.kind} packet at ${made.packets[run].pts} is not the one that comes there in the video`)
    const times = made.packets.map((_p, i) => from.packets[at + i].pts)
    const off = made.packets.map((p, i) => times[i] - p.pts).sort((a, b) => a - b)
    return { codec: made.codec, first: Math.min(...times), last: Math.max(...times), zero: off[off.length >> 1], drift: off[off.length - 1] - off[0], key: made.packets[0].key, hidden: made.packets.filter((p) => p.hidden).length }
  }
  const [made, from, madeRaw, fromRaw] = await Promise.all([streamsOf(file, false), streamsOf(whole, false), streamsOf(file, true), streamsOf(whole, true)])
  const tracks = (kind: string): Track[] => {
    const of = (list: Stream[]): Stream[] => list.filter((s) => s.kind === kind)
    return of(made).flatMap((s, n) => {
      // Two sounds: the one with the same packets.
      const source = of(from).findIndex((x) => x.codec === s.codec && x.packets.some((p) => p.hash === s.packets[0]?.hash))
      const a = compare(s, of(from)[Math.max(0, source)])
      const b = compare(of(madeRaw)[n], of(fromRaw)[Math.max(0, source)])
      return a && b ? [{ ...a, zeroRaw: b.zero }] : []
    })
  }
  return { video: tracks('video')[0], audio: tracks('audio') }
}

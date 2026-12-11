/**
 * For the tests that stop, kill and change things while a video is fetched, put together and finished (hands-*.test.ts):
 * a site on this computer, videos whose packets are all different, so that what is in a finished file can be told second by
 * second, and one checker for every case.
 *
 * YAKALA_ENGINE names another tree to be tried (a checkout of 1.0.5, say), YAKALA_SEED a seed that was printed.
 */
import { execFile, execFileSync } from 'node:child_process'
import { createCipheriv, createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { DownloadItem, DownloadRequest, Settings } from '../../../src/shared/types'
import type { AppEngine, EngineDeps } from '../../../src/main/engine/ytdlp/facade'
import type { DownloadTask, TaskResult } from '../../../src/main/contracts'
import { fakeHttpEngine, fakeLimiter, mediaItem, recorder, settings, testLog } from './engine'
import { BUNDLED_BIN, ff, ROOT, tool } from './media'

const pexec = promisify(execFile)

/** Seconds, and pieces of one second. */
export const PIECES = 60
export const ALL = Array.from({ length: PIECES }, (_, i) => i + 1)
export const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
export const copy = <T>(x: T): T => (x === undefined ? x : (JSON.parse(JSON.stringify(x)) as T))

/* ------------------------------------------------------------------------------------ */
/* Chance that can be repeated                                                            */
/* ------------------------------------------------------------------------------------ */

export const SEED = Number(process.env.YAKALA_SEED) || (Date.now() ^ (process.pid << 8)) >>> 0
export class Chance {
  private s: number
  constructor(readonly seed: number) {
    this.s = seed >>> 0
  }
  /** 0 … 1 */
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0
    let t = this.s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  up(to: number): number {
    return Math.floor(this.next() * to)
  }
  one<T>(list: readonly T[]): T {
    return list[this.up(list.length)]
  }
  yes(share: number): boolean {
    return this.next() < share
  }
}

/* ------------------------------------------------------------------------------------ */
/* The engine (of this tree, or of another)                                               */
/* ------------------------------------------------------------------------------------ */

export type EngineModule = { createEngineWith(opts: unknown, deps?: unknown): AppEngine }
export const ENGINE_TREE = process.env.YAKALA_ENGINE ? resolve(process.env.YAKALA_ENGINE) : join(ROOT, 'src')
export const engineOf = (tree = ENGINE_TREE): Promise<EngineModule> => import(/* @vite-ignore */ join(tree, 'main', 'engine', 'ytdlp', 'facade.ts').replaceAll('\\', '/')) as Promise<EngineModule>

/* ------------------------------------------------------------------------------------ */
/* Media                                                                                  */
/* ------------------------------------------------------------------------------------ */

export interface Media {
  dir: string
  /** MPEG-TS pieces with picture and sound, in two qualities. */
  ts: Buffer[]
  low: Buffer[]
  /** `ts`, encrypted (AES-128). */
  secret: Buffer[]
  lists: Record<string, string>
  /** "<representation>-<number>", of the DASH with picture and sound apart. */
  dash: Record<string, Buffer>
  whole: Buffer
  /** The picture and the sound of `whole`, each in a file of its own that comes in one go. */
  apart: { 'picture.mp4': Buffer; 'sound.m4a': Buffer }
  cover: Buffer
}

const KEY = Buffer.from('0123456789abcdef', 'latin1')
const IV = Buffer.alloc(16, 7)
/** Subtitles in five pieces: a line for every two seconds. */
const clock = (s: number): string => `00:${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}.000`
const cue = (s: number): string => `${clock(s)} --> ${clock(s + 1)}\nsaniye ${s}\n`
export const CUES = [0, 1, 2, 3, 4].map((k) => `WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:0,LOCAL:00:00:00.000\n\n${[0, 1, 2, 3, 4, 5].map((i) => cue(k * 12 + i * 2)).join('\n')}`)

/** Noise: every picture differs from every other one, and costs some bytes. */
const noise = (size: string, seed: number): string => `nullsrc=size=${size}:rate=10,geq=lum='random(${seed})*255':cb=128:cr=128`
const SOUND = 'anoisesrc=color=pink:sample_rate=48000:amplitude=0.4:seed='
const coded = (crf: number): string[] => ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', String(crf), '-g', '10', '-keyint_min', '10', '-sc_threshold', '0', '-bf', '0', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-ac', '2']

export async function makeMedia(dir: string): Promise<Media> {
  mkdirSync(dir, { recursive: true })
  const length = ['-t', String(PIECES)]
  const hls = (name: string): string[] => ['-f', 'hls', '-hls_time', '1', '-hls_playlist_type', 'vod', '-hls_segment_filename', join(dir, `${name}%d.ts`), join(dir, `${name}.m3u8`)]
  const high = ['-f', 'lavfi', '-i', noise('320x180', 1), '-f', 'lavfi', '-i', `${SOUND}1`, ...length]
  await Promise.all([
    ff([...high, ...coded(34), ...hls('x')]),
    ff(['-f', 'lavfi', '-i', noise('192x108', 2), '-f', 'lavfi', '-i', `${SOUND}2`, ...length, ...coded(34), ...hls('low')])
  ])
  const apart = ['-init_seg_name', '$RepresentationID$-0.m4s', '-media_seg_name', '$RepresentationID$-$Number$.m4s', '-adaptation_sets', 'id=0,streams=v id=1,streams=a']
  // Where its pieces are said to be, picture and sound apart (HLS).
  await ff(['-i', join(dir, 'x.m3u8'), '-map', '0:v', '-c', 'copy', ...hls('v')])
  await ff(['-i', join(dir, 'x.m3u8'), '-map', '0:a', '-c', 'copy', ...hls('a')])
  await ff(['-i', join(dir, 'x.m3u8'), '-c', 'copy', '-bsf:a', 'aac_adtstoasc', '-movflags', '+faststart', join(dir, 'whole.mp4')])
  await ff(['-i', join(dir, 'whole.mp4'), '-map', '0:v', '-map', '0:a', '-c', 'copy', '-f', 'dash', '-seg_duration', '1', '-use_timeline', '0', ...apart, 'av.mpd'], dir)
  await ff(['-i', join(dir, 'whole.mp4'), '-map', '0:v', '-c', 'copy', join(dir, 'picture.mp4')])
  await ff(['-i', join(dir, 'whole.mp4'), '-map', '0:a', '-c', 'copy', join(dir, 'sound.m4a')])
  await ff(['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=1', '-frames:v', '1', join(dir, 'cover.jpg')])
  const read = (name: string): Buffer => readFileSync(join(dir, name))
  const many = (name: string): Buffer[] => ALL.map((n) => read(`${name}${n - 1}.ts`))
  const lists = Object.fromEntries(['x', 'low', 'v', 'a'].map((n) => [`${n}.m3u8`, read(`${n}.m3u8`).toString('utf8')]))
  lists['av.mpd'] = read('av.mpd').toString('utf8')
  lists['master.m3u8'] =
    '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="x",DEFAULT=YES,URI="a.m3u8"\n' +
    '#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=320x180,CODECS="avc1.42c00b,mp4a.40.2",AUDIO="a"\nv.m3u8\n'
  lists['two.m3u8'] =
    '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=320x180,CODECS="avc1.42c00b,mp4a.40.2"\nx.m3u8\n' +
    '#EXT-X-STREAM-INF:BANDWIDTH=300000,RESOLUTION=192x108,CODECS="avc1.42c00b,mp4a.40.2"\nlow.m3u8\n'
  lists['e.m3u8'] = lists['x.m3u8'].replace('#EXTINF', `#EXT-X-KEY:METHOD=AES-128,URI="key.bin",IV=0x${IV.toString('hex')}\n#EXTINF`).replace(/^x(\d+\.ts)/gm, 'e$1')
  lists['s.m3u8'] = `#EXTM3U\n#EXT-X-TARGETDURATION:12\n#EXT-X-PLAYLIST-TYPE:VOD\n${CUES.map((_, i) => `#EXTINF:12,\ns${i}.vtt`).join('\n')}\n#EXT-X-ENDLIST\n`
  lists['subs.m3u8'] = lists['master.m3u8']
    .replace('#EXT-X-STREAM-INF', '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",LANGUAGE="tr",NAME="x",URI="s.m3u8"\n#EXT-X-STREAM-INF')
    .replace('AUDIO="a"\n', 'AUDIO="a",SUBTITLES="s"\n')
  const one = (id: number, kind: string, codecs: string, file: string): string => `<AdaptationSet mimeType="${kind}/mp4"><Representation id="${id}" codecs="${codecs}" bandwidth="100000"><BaseURL>${file}</BaseURL></Representation></AdaptationSet>`
  lists['apart.mpd'] = `<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT${PIECES}S"><Period>${one(0, 'video', 'avc1.42c00b', 'picture.mp4')}${one(1, 'audio', 'mp4a.40.2', 'sound.m4a')}</Period></MPD>`
  const secret = (data: Buffer): Buffer => {
    const c = createCipheriv('aes-128-cbc', KEY, IV)
    return Buffer.concat([c.update(data), c.final()])
  }
  const dash = Object.fromEntries(readdirSync(dir).flatMap((n) => (/^\d+-\d+\.m4s$/.test(n) ? [[n.slice(0, -4), read(n)]] : []))) as Record<string, Buffer>
  return { dir, ts: many('x'), low: many('low'), secret: many('x').map(secret), lists, dash, whole: read('whole.mp4'), apart: { 'picture.mp4': read('picture.mp4'), 'sound.m4a': read('sound.m4a') }, cover: read('cover.jpg') }
}

/* ------------------------------------------------------------------------------------ */
/* The site                                                                               */
/* ------------------------------------------------------------------------------------ */

export type No = number | 'empty' | 'gone' | 'page'
export interface Rules {
  /** How long a piece takes; `file` as it is asked for. */
  ms(file: string, piece: number): number
  wrong(file: string, piece: number): No | undefined
  /** Another text for a list. */
  list?(name: string, text: string): string
  /** How long the second half of a piece takes after the first one (5 ms). */
  half?(file: string, piece: number): number
  /** Bytes a second for files that come in one go. */
  speed?: number
  /** Asked at every step of 64 KiB of such a file: the connection breaks now. */
  breaks?(): boolean
}
export interface Video {
  id: string
  dir: string
  item: DownloadItem
  rules: Rules
  /** The pieces that were asked for, and the bytes of files in one go that were sent. */
  asked: string[]
  sent: number
  /** How long a file that openLab's `extra` gives takes to begin (ms). */
  slow?(file: string): number
}

export interface Lab {
  root: string
  base: string
  media: Media
  engine: AppEngine
  video(o?: { list?: string; title?: string; request?: Partial<DownloadRequest>; dir?: string; chance?: Chance; rules?: Partial<Rules> }): Video
  close(): Promise<void>
}

export const ENGINE_DEPS: EngineDeps = { retrySleep: '0.1', joinedEveryMs: 100, lookStallMs: 5000, shareTiming: { settleMs: 50, minRunMs: 100 } }

/** More than the site has by itself: `extra` gives an answer for a path. */
export async function openLab(name: string, o: { tree?: string; bin?: (base: string) => string; deps?: Partial<EngineDeps>; extra?: (file: string, v: Video) => { type: string; data: Buffer } | undefined } = {}): Promise<Lab> {
  // Two runs of the same file do not meet.
  const base = join(ROOT, 'test-output', `${name}-${process.pid}`)
  rmSync(base, { recursive: true, force: true, maxRetries: 5 })
  const media = await makeMedia(join(base, 'src'))
  const videos = new Map<string, Video>()
  const sockets = new Set<Socket>()
  const server: Server = createServer((q, r) => {
    const path = new URL(q.url as string, 'http://x').pathname.split('/')
    const v = videos.get(path[1])
    const file = path[2] ?? ''
    const answer = (type: string, data: Buffer | string): void => void r.writeHead(200, { 'content-type': type, 'content-length': Buffer.byteLength(data) }).end(data)
    /** What comes instead of a piece or a file. */
    const refuse = (no: No): void => {
      if (no === 'gone') return void q.socket.destroy()
      if (no === 'empty') return answer('video/mp2t', '')
      if (no === 'page') return answer('text/html; charset=utf-8', '<!doctype html><html><body>Too many requests</body></html>')
      r.writeHead(no).end('no')
    }
    if (!v) return void r.writeHead(404).end()
    const extra = o.extra?.(file, v)
    const list = media.lists[file]
    if (list) {
      const no = v.rules.wrong(file, 0)
      if (no) return void (typeof no === 'number' ? r.writeHead(no).end() : q.socket.destroy())
      return answer(file.endsWith('.mpd') ? 'application/dash+xml' : 'application/vnd.apple.mpegurl', v.rules.list?.(file, list) ?? list)
    }
    if (file === 'key.bin') return answer('application/octet-stream', KEY)
    if (file === 'cover.jpg') return answer('image/jpeg', extra?.data ?? media.cover)
    const page = /^page-(.+)\.html$/.exec(file)
    if (page) return answer('text/html; charset=utf-8', pageOf(`http://${q.headers.host}/${v.id}`, page[1], v.item.title))
    const ts = /^(x|low|v|a|e|s)(\d+)\.(?:ts|vtt)$/.exec(file)
    const m4s = /^(\d+)-(\d+)\.m4s$/.exec(file)
    if (!ts && !m4s) {
      const its = file === 'whole.mp4' ? media.whole : media.apart[file as keyof Media['apart']]
      const data = extra ?? (its && { type: 'video/mp4', data: its })
      if (!data) return void r.writeHead(404).end()
      // YouTube's pieces: a range of the file, by its number.
      const asks = new URL(q.url as string, 'http://x').searchParams
      const span = /^(\d+)-(\d+)$/.exec(asks.get('range') ?? '')
      const n = span ? Number(asks.get('n')) : 0
      if (span) v.asked.push(`${file} ${n}`)
      const no = v.rules.wrong(file, n)
      if (no) return refuse(no)
      if (span) return void wait(v.rules.ms(file, n)).then(() => inOneGo({ type: data.type, data: data.data.subarray(Number(span[1]), Number(span[2]) + 1) }, v, q.headers.range, r))
      return void wait(v.slow?.(file) ?? 0).then(() => inOneGo(data, v, q.headers.range, r))
    }
    const piece = Number(ts ? ts[2] : (m4s as RegExpExecArray)[2]) + 1
    const kind = ts ? ts[1] : `d${(m4s as RegExpExecArray)[1]}`
    const data = m4s ? media.dash[`${m4s[1]}-${m4s[2]}`] : kind === 'x' ? media.ts[piece - 1] : kind === 'low' ? media.low[piece - 1] : kind === 'e' ? media.secret[piece - 1] : kind === 's' ? Buffer.from(CUES[piece - 1] ?? '') : readOnce(join(media.dir, file))
    if (!data) return void r.writeHead(404).end()
    v.asked.push(`${kind} ${piece}`)
    const no = v.rules.wrong(file, piece)
    if (no) return refuse(no)
    setTimeout(() => {
      // As every server of files does it, a piece that was begun goes on, and there is nothing after its last byte.
      const from = Number(/^bytes=(\d+)-$/.exec(q.headers.range ?? '')?.[1] ?? -1)
      if (from >= data.length) return void r.writeHead(416, { 'content-range': `bytes */${data.length}` }).end()
      const rest = data.subarray(Math.max(0, from))
      r.writeHead(from < 0 ? 200 : 206, { 'content-type': 'video/mp2t', 'content-length': rest.length, ...(from < 0 ? {} : { 'content-range': `bytes ${from}-${data.length - 1}/${data.length}` }) })
      // In two steps: a piece can be there by half.
      r.write(rest.subarray(0, rest.length >> 1))
      setTimeout(() => r.end(rest.subarray(rest.length >> 1)), v.rules.half?.(file, piece) ?? 5)
    }, v.rules.ms(file, piece))
  })
  const inOneGo = async (f: { type: string; data: Buffer }, v: Video, range: string | undefined, r: import('node:http').ServerResponse): Promise<void> => {
    const m = /^bytes=(\d+)-(\d*)$/.exec(range ?? '')
    const from = m ? Number(m[1]) : 0
    const to = m?.[2] ? Math.min(Number(m[2]), f.data.length - 1) : f.data.length - 1
    if (from > to) return void r.writeHead(416, { 'content-range': `bytes */${f.data.length}` }).end()
    r.writeHead(m ? 206 : 200, { 'content-type': f.type, 'accept-ranges': 'bytes', 'content-length': to - from + 1, ...(m ? { 'content-range': `bytes ${from}-${to}/${f.data.length}` } : {}) })
    const step = 64 * 1024
    for (let at = from; at <= to && !r.destroyed; at += step) {
      if (v.rules.breaks?.()) return void r.destroy()
      const part = f.data.subarray(at, Math.min(at + step, to + 1))
      v.sent += part.length
      if (!r.write(part)) await new Promise<void>((go) => {
        const on = (): void => (r.off('drain', on), r.off('close', on), go())
        r.on('drain', on)
        r.on('close', on)
      })
      if (v.rules.speed) await wait((part.length / v.rules.speed) * 1000)
    }
    r.end()
  }
  server.on('connection', (s) => {
    sockets.add(s)
    s.on('close', () => sockets.delete(s))
    s.on('error', () => {})
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const engine = (await engineOf(o.tree)).createEngineWith(
    { userDataDir: join(base, 'userdata'), bundledBinDir: o.bin?.(base) ?? BUNDLED_BIN, tempDir: join(base, 'tmp'), log: testLog },
    { httpEngine: fakeHttpEngine(), ...ENGINE_DEPS, ...o.deps }
  )
  const status = await engine.init(() => {})
  if (status.state !== 'ready') throw new Error(`the engine is ${status.state}`)
  let n = 0
  return {
    ...{ root, base, media, engine },
    video(w = {}) {
      const id = `v${++n}`
      const dir = w.dir ?? join(base, 'out', id)
      mkdirSync(dir, { recursive: true })
      const chance = w.chance
      const title = w.title ?? 'parca'
      const v: Video = {
        ...{ id, dir, asked: [], sent: 0 },
        item: mediaItem({ url: `${root}/${id}/${w.list ?? 'x.m3u8'}`, qualityId: 'best', formatSelector: 'bv*+ba/b', title, ...w.request }, dir, { title }),
        rules: { ms: () => 40 + (chance ? chance.next() : Math.random()) * 80, wrong: () => undefined, ...w.rules }
      }
      videos.set(id, v)
      return v
    },
    async close() {
      await engine.dispose()
      for (const s of sockets) s.destroy()
      server.close()
      rmSync(base, { recursive: true, force: true, maxRetries: 5 })
    }
  }
}

const kept = new Map<string, Buffer>()
function readOnce(path: string): Buffer | undefined {
  if (!kept.has(path) && existsSync(path)) kept.set(path, readFileSync(path))
  return kept.get(path)
}

/** A page as most sites have them: the video's title, cover and chapters, and where its list is. */
function pageOf(at: string, file: string, title: string): string {
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'VideoObject',
    name: title,
    description: 'x',
    thumbnailUrl: `${at}/cover.jpg`,
    uploadDate: '2026-01-02',
    duration: `PT${PIECES}S`,
    contentUrl: `${at}/${file}`,
    hasPart: [0, 1, 2].map((i) => ({ '@type': 'Clip', name: `Bölüm ${i + 1}`, startOffset: i * 20, endOffset: (i + 1) * 20 }))
  }
  return `<!doctype html><html><head><title>${title}</title><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body></body></html>`
}

/* ------------------------------------------------------------------------------------ */
/* What is in a file                                                                      */
/* ------------------------------------------------------------------------------------ */

/** The packets of a stream: a checksum of each. */
async function packets(file: string, stream: 'v' | 'a'): Promise<string[]> {
  const args = ['-hide_banner', '-v', 'error', '-i', `file:${file}`, '-map', `0:${stream}:0?`, '-c', 'copy', '-f', 'framemd5', '-']
  const { stdout } = await pexec(tool('ffmpeg') as string, args, { windowsHide: true, maxBuffer: 1 << 28 })
  return stdout.split(/\r?\n/).filter((l) => l && !l.startsWith('#')).map((l) => (l.split(',').pop() as string).trim())
}

/** Which of `right`'s packets a file has, in order, as numbers from 1; 0: one that is not in it at all. */
export interface Content {
  video: number[]
  sound: number[]
}
const rights = new Map<string, Promise<{ video: string[]; sound: string[] }>>()
export function packetsOf(file: string): Promise<{ video: string[]; sound: string[] }> {
  const s = statSync(file)
  const key = `${file} ${s.size} ${s.mtimeMs}`
  const get = rights.get(key) ?? Promise.all([packets(file, 'v'), packets(file, 'a')]).then(([video, sound]) => ({ video, sound }))
  rights.set(key, get)
  return get
}

/** What is not right in `file`, in words; undefined when it has the same packets as `right`, in the same order. */
export async function difference(file: string, right: string, o: { sound?: 'only' } = {}): Promise<string | undefined> {
  const [is, should] = await Promise.all([packetsOf(file).catch((e: Error) => e), packetsOf(right)])
  if (is instanceof Error) return `cannot be read: ${is.message.slice(0, 300)}`
  const say: string[] = []
  for (const kind of ['video', 'sound'] as const) {
    if (o.sound === 'only' && kind === 'video') continue
    if (is[kind].length === should[kind].length && is[kind].every((sum, i) => sum === should[kind][i])) continue
    const at = new Map(should[kind].map((sum, i) => [sum, i]))
    const now = is[kind].map((sum) => at.get(sum) ?? -1)
    const have = new Set(now)
    const missing = should[kind].map((_, i) => i).filter((i) => !have.has(i))
    const strange = now.filter((x) => x < 0).length
    const twice = now.filter((x) => x >= 0).length - new Set(now.filter((x) => x >= 0)).size
    const order = now.filter((x) => x >= 0).some((x, i, all) => i > 0 && x < all[i - 1])
    say.push(`${kind}: ${now.length} packets instead of ${should[kind].length}, ${missing.length} missing${missing.length ? ` (${ranges(missing)})` : ''}, ${twice} twice, ${strange} that are not from it${order ? ', not in order' : ''}`)
  }
  return say.length ? say.join('; ') : undefined
}

function ranges(list: readonly number[]): string {
  const out: Array<[number, number]> = []
  for (const x of list) {
    const last = out[out.length - 1]
    if (last && x === last[1] + 1) last[1] = x
    else out.push([x, x])
  }
  return out.slice(0, 6).map(([a, b]) => (a === b ? String(a) : `${a}-${b}`)).join(', ') + (out.length > 6 ? ' …' : '')
}

export function probe(file: string): { duration: number; streams: string[]; chapters: number; title?: string } {
  const out = execFileSync(tool('ffprobe') as string, ['-v', 'error', '-show_entries', 'format=duration:format_tags=title:stream=codec_type,codec_name', '-show_chapters', '-of', 'json', file], { encoding: 'utf8', windowsHide: true })
  const j = JSON.parse(out) as { format?: { duration?: string; tags?: { title?: string } }; streams?: Array<{ codec_type?: string; codec_name?: string }>; chapters?: unknown[] }
  return { duration: Number(j.format?.duration), streams: (j.streams ?? []).map((s) => `${s.codec_type} ${s.codec_name}`), chapters: j.chapters?.length ?? 0, title: j.format?.tags?.title }
}

/** The numbers in the lines of subtitles, in the file (none: it has no subtitles) or beside it. */
export function cuesOf(file: string): number[] {
  const beside = /\.(?:srt|vtt)$/.test(file)
  if (!beside && !probe(file).streams.some((s) => s.startsWith('subtitle'))) return []
  const text = beside ? readFileSync(file, 'utf8') : execFileSync(tool('ffmpeg') as string, ['-v', 'error', '-i', file, '-map', '0:s:0', '-f', 'srt', '-'], { encoding: 'utf8', windowsHide: true })
  return [...text.matchAll(/saniye (\d+)/g)].map((m) => Number(m[1]))
}

export const sumOf = (file: string): string => createHash('md5').update(readFileSync(file)).digest('hex')

/** Files of the person's own: they stay as they are. */
export function decoy(dir: string, name: string, content: string | Buffer = `mein ${name}`): { path: string; intact(): boolean } {
  const path = join(dir, name)
  writeFileSync(path, content)
  const sum = sumOf(path)
  return { path, intact: () => existsSync(path) && sumOf(path) === sum }
}

/* ------------------------------------------------------------------------------------ */
/* Starts                                                                                 */
/* ------------------------------------------------------------------------------------ */

export interface Running {
  task: DownloadTask
  v: Video
  /** Every state that was handed out, the first one is what it began with; the index of the one that is saved for certain. */
  states: Array<Record<string, unknown> | undefined>
  written: number
  statuses: string[]
  over: boolean
  /** Resolves with the first progress, or the end. */
  begun: Promise<void>
}

export function begin(lab: Lab, v: Video, o: { settings?: Partial<Settings>; limiter?: ReturnType<typeof fakeLimiter>; engine?: AppEngine } = {}): Running {
  let go = (): void => {}
  const begun = new Promise<void>((r) => (go = r))
  const cb = recorder(() => go())
  const run: Running = { v, states: [copy(v.item.engineState)], written: 0, statuses: cb.statuses, over: false, begun, task: undefined as unknown as DownloadTask }
  cb.onEngineState = (s) => void run.states.push(copy(s))
  ;(cb as { saveNow?: () => Promise<void> }).saveNow = async () => void (run.written = run.states.length - 1)
  run.task = (o.engine ?? lab.engine).start(v.item, { settings: settings({ connections: 8, ...o.settings }), limiter: o.limiter ?? fakeLimiter(0) }, cb)
  run.task.done.then(go, go).finally(() => (run.over = true))
  run.task.done.catch(() => {})
  return run
}

export interface Ended {
  result?: TaskResult
  /** Code and words of an error; 'paused' is none. */
  error?: { code: string; message: string; detail?: string }
  ms: number
}

/** Waits for the end. `state`: which of the states is the one that is found next time ('last', or a number). */
export async function end(run: Running, state: number | 'last' = 'last', limitMs = 120_000): Promise<Ended> {
  const t0 = Date.now()
  const over = run.task.done.then(
    (result): Ended => ({ result, ms: Date.now() - t0 }),
    (e: { code?: string; message?: string; detail?: string }): Ended => ({ ms: Date.now() - t0, ...(e.code === 'paused' ? {} : { error: { code: e.code ?? '?', message: e.message ?? String(e), detail: e.detail } }) })
  )
  const late = wait(limitMs).then((): Ended => ({ ms: limitMs, error: { code: 'HANGS', message: `not over after ${limitMs} ms` } }))
  const r = await Promise.race([over, late])
  if (r.error?.code === 'HANGS') await run.task.cancel().catch(() => {})
  run.v.item.engineState = copy(run.states[state === 'last' ? run.states.length - 1 : state])
  return r
}

/** What is wrong with a video of which the site gave everything, in words; undefined: nothing. */
export async function fault(r: Ended, right: string): Promise<string | undefined> {
  if (!r.result) return `NOT FINISHED: ${r.error?.code}: ${r.error?.message}`
  const is = await difference(r.result.filePath, right)
  const missing = r.result.missingPieces
  return missing ? `${is ?? 'the same video'}, and ${missing} pieces are said to be missing` : is
}

/** Stops it as soon as `when` is true (asked every few ms), or `limitMs` are over. False: it was over before. */
export async function until(run: Running, when: () => boolean, limitMs = 60_000): Promise<boolean> {
  const t0 = Date.now()
  while (!run.over && Date.now() - t0 < limitMs) {
    if (when()) return true
    await wait(3)
  }
  return false
}

/** From now on the site gives nothing but what is on its way: the video is not done before a pause, however busy the computer is. */
export function silence(v: Video): void {
  v.rules.ms = () => 60_000
  v.rules.speed = 1000
}

/**
 * One of the states that can be on the disk when Yakala is gone: not older than what was saved for certain, and not the one that
 * only a pause saves at its end. To be asked when the run is over: until then the engine goes on, saves, and deletes pieces.
 */
export function anyState(run: Running, chance: Chance): number {
  const open = (i: number): boolean => !!(run.states[i] as { joined?: { open?: true } } | undefined)?.joined?.open
  let to = run.states.length - 1
  if (to > run.written && !open(to) && open(to - 1)) to--
  return run.written + chance.up(to - run.written + 1)
}

/** The processes of this lab's yt-dlp, by a word in their command line. */
export async function processes(name: 'yt-dlp.exe' | 'ffmpeg.exe', word: string): Promise<number[]> {
  const ps = `Get-CimInstance Win32_Process -Filter "Name='${name}'" | Where-Object { $_.CommandLine -like '*${word}*' } | ForEach-Object { $_.ProcessId }`
  const { stdout } = await pexec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, encoding: 'utf8' })
  return stdout.split(/\s+/).map(Number).filter(Boolean)
}

export const sizeIn = (dir: string, name: string): number | undefined => statSync(join(dir, name), { throwIfNoEntry: false })?.size

/** What a file of "parca" is called until that is finished: "parca.f0.mp4.part" is "parca.yakala-3f9c2a.f0.mp4.part". */
export const called = (run: Running, name: string): string => name.replace(/^parca/, (run.states.at(-1) as { work?: string } | undefined)?.work ?? 'parca')

/** How much there is of "parca.<ext>" by now: until it is finished it has a name of its own. */
export const madeIn = (dir: string, ext: string): number => Math.max(0, ...readdirSync(dir).map((n) => (/^parca(?:\.yakala-[\da-f]{6})?\.\w+$/.test(n) && n.endsWith(`.${ext}`) ? (sizeIn(dir, n) ?? 0) : 0)))

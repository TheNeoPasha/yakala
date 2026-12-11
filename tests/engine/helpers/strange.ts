/**
 * Sites as they are, on this computer: a video of which no two packets are alike, in the pieces that HLS and DASH have; a
 * server that does with every request what a test tells it; and what is in a finished file, packet by packet.
 *
 * Every second of the video is one piece, so a piece is told by its second (from 1).
 */
import { execFile } from 'node:child_process'
import { createCipheriv } from 'node:crypto'
import { appendFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { gzipSync } from 'node:zlib'
import type { DownloadItem, DownloadRequest, Settings } from '../../../src/shared/types'
import { EngineError, type Engine, type Logger, type TaskResult } from '../../../src/main/contracts'
import { createEngineWith, type EngineDeps } from '../../../src/main/engine/ytdlp/facade'
import { cachedAsync } from '../../helpers/cache'
import { fakeHttpEngine, fakeLimiter, mediaItem, recorder, settings, testLog, type Recorder } from './engine'
import { BUNDLED_BIN, ff, ROOT, tool } from './media'

const exec = promisify(execFile)

export const PIECES = 60
export const FPS = 10
export const BASE = join(ROOT, 'test-output', 'strange')

/* ------------------------------------------------------------------------------------ */
/* Chance that can be repeated                                                            */
/* ------------------------------------------------------------------------------------ */

export type Rng = () => number
export function rng(seed: number): Rng {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
/** YAKALA_SEED=n repeats the run that printed it. */
export const SEED = Number(process.env.YAKALA_SEED) || Math.floor(Math.random() * 1e9)
export const TIMES = Number(process.env.YAKALA_TIMES) || 4
export const AT_ONCE = Number(process.env.YAKALA_AT_ONCE) || 4

export async function many(times: number, each: (i: number) => Promise<unknown>, atOnce = AT_ONCE): Promise<void> {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(times, atOnce) }, async () => { while (next < times) await each(next++) }))
}

export const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, i) => from + i)
export const ALL = range(1, PIECES)
export const without = (missing: readonly number[]): number[] => ALL.filter((n) => !missing.includes(n))
export const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/* ------------------------------------------------------------------------------------ */
/* The video                                                                              */
/* ------------------------------------------------------------------------------------ */

/** A row of pieces of one stream. `init`: the header that fMP4 has. */
export interface Track {
  id: string
  ext: 'ts' | 'm4s'
  init?: Buffer
  pieces: Buffer[]
}
/** Picture ("v"), sound ("a") and both in one ("m"); `t` as MPEG-TS, `f` as fMP4, `d` as ffmpeg's DASH has them. "tqm", "fqm": the same video in another quality. */
export type TrackId = 'tv' | 'ta' | 'tm' | 'fv' | 'fa' | 'fm' | 'dv' | 'da' | 'tqm' | 'fqm'
export type Media = Record<TrackId, Track>

const VERSION = 'v4'
export async function makeMedia(): Promise<Media> {
  mkdirSync(BASE, { recursive: true })
  const dir = await cachedAsync(join(BASE, `media-${VERSION}`), { recipe: `strange media ${VERSION}`, dir: true, make: generate })
  const read = (name: string): Buffer => readFileSync(join(dir, name))
  const track = (id: string, ext: 'ts' | 'm4s', init?: string): Track => ({ id, ext, ...(init ? { init: read(init) } : {}), pieces: Array.from({ length: PIECES }, (_, i) => read(`${id}${i}.${ext}`)) })
  return {
    tv: track('tv', 'ts'),
    ta: track('ta', 'ts'),
    tm: track('tm', 'ts'),
    fv: track('fv', 'm4s', 'fv-init.mp4'),
    fa: track('fa', 'm4s', 'fa-init.mp4'),
    fm: track('fm', 'm4s', 'fm-init.mp4'),
    dv: track('dv', 'm4s', 'dv-init.mp4'),
    da: track('da', 'm4s', 'da-init.mp4'),
    tqm: track('tqm', 'ts'),
    fqm: track('fqm', 'm4s', 'fqm-init.mp4')
  }
}

async function generate(dir: string): Promise<void> {
  mkdirSync(dir, { recursive: true })
  const f = (name: string): string => join(dir, name)
  const noise = ['-f', 'lavfi', '-i', `nullsrc=size=320x180:rate=${FPS},geq=lum='random(1)*255':cb=128:cr=128`, '-f', 'lavfi', '-i', `aevalsrc=0.1*(random(0)-0.5):s=48000:d=${PIECES}`]
  const coded = ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '42', '-g', String(FPS), '-keyint_min', String(FPS), '-sc_threshold', '0', '-bf', '0', '-c:a', 'aac', '-b:a', '64k']
  await ff([...noise, '-t', String(PIECES), ...coded, f('master.mp4')])
  await ff(['-i', f('master.mp4'), '-vf', 'scale=160:90', ...coded, '-b:a', '32k', f('other.mp4')])
  const maps: Record<string, string[]> = { v: ['-map', '0:v'], a: ['-map', '0:a'], m: ['-map', '0:v', '-map', '0:a'], qm: ['-map', '0:v', '-map', '0:a'] }
  for (const [k, map] of Object.entries(maps)) {
    const how = ['-i', f(k === 'qm' ? 'other.mp4' : 'master.mp4'), ...map, '-c', 'copy', '-f', 'hls', '-hls_time', '1', '-hls_playlist_type', 'vod']
    await ff([...how, '-hls_segment_filename', f(`t${k}%d.ts`), f(`t${k}.m3u8`)])
    await ff([...how, '-hls_segment_type', 'fmp4', '-hls_fmp4_init_filename', `f${k}-init.mp4`, '-hls_segment_filename', f(`f${k}%d.m4s`), f(`f${k}.m3u8`)], dir)
  }
  for (const k of ['v', 'a']) {
    await ff(['-i', f('master.mp4'), ...maps[k], '-c', 'copy', '-f', 'dash', '-seg_duration', '1', '-use_timeline', '0', '-init_seg_name', `d${k}-init.mp4`, '-media_seg_name', `d${k}n$Number$.m4s`, `d${k}.mpd`], dir)
    // From 0, as the others.
    for (const i of range(1, PIECES)) writeFileSync(f(`d${k}${i - 1}.m4s`), readFileSync(f(`d${k}n${i}.m4s`)))
  }
}

/** The same with so many of its pieces in one. */
export const longer = (t: Track, by: number, name: string): Track => ({
  ...t,
  id: `${name}${t.id.slice(-1)}`,
  pieces: Array.from({ length: Math.ceil(t.pieces.length / by) }, (_, i) => Buffer.concat(t.pieces.slice(i * by, (i + 1) * by)))
})

/** MPEG-TS with other times: so many seconds earlier. */
export function earlier(ts: Buffer, seconds: number): Buffer {
  const b = Buffer.from(ts)
  const by = BigInt(Math.round(seconds * 90000))
  const turn = 1n << 33n
  for (let at = 0; at + 188 <= b.length; at += 188) {
    const has = (b[at + 3] >> 4) & 3
    let payload = at + 4
    if (has & 2) {
      const length = b[at + 4]
      if (length >= 7 && b[at + 5] & 0x10) {
        const hi = b.readUIntBE(at + 6, 6)
        const base = BigInt(hi) >> 15n
        const rest = BigInt(hi) & 0x7fffn
        b.writeUIntBE(Number((((base - by + turn) % turn) << 15n) | rest), at + 6, 6)
      }
      payload += 1 + length
    }
    if (!(has & 1) || !(b[at + 1] & 0x40) || payload + 14 > at + 188) continue
    if (b[payload] !== 0 || b[payload + 1] !== 0 || b[payload + 2] !== 1) continue
    const flags = b[payload + 7] >> 6
    for (let i = 0; i < (flags === 3 ? 2 : flags === 2 ? 1 : 0); i++) {
      const x = payload + 9 + i * 5
      const was = (BigInt((b[x] >> 1) & 7) << 30n) | (BigInt(((b[x + 1] << 8) | b[x + 2]) >> 1) << 15n) | BigInt(((b[x + 3] << 8) | b[x + 4]) >> 1)
      const t = (was - by + turn) % turn
      b[x] = (b[x] & 0xf1) | (Number(t >> 30n) << 1)
      b.writeUInt16BE((Number((t >> 15n) & 0x7fffn) << 1) | 1, x + 1)
      b.writeUInt16BE((Number(t & 0x7fffn) << 1) | 1, x + 3)
    }
  }
  return b
}

/* ------------------------------------------------------------------------------------ */
/* Playlists                                                                              */
/* ------------------------------------------------------------------------------------ */

export interface ListPiece {
  name: string
  seconds?: number
  /** Lines before it (a key, a discontinuity …). */
  before?: string[]
  /** "length@offset" or "length". */
  range?: string
}
export function m3u8(pieces: readonly ListPiece[], o: { map?: string; head?: string[]; end?: boolean; seconds?: number } = {}): string {
  return [
    '#EXTM3U',
    '#EXT-X-VERSION:7',
    `#EXT-X-TARGETDURATION:${Math.ceil(o.seconds ?? 1)}`,
    '#EXT-X-MEDIA-SEQUENCE:0',
    ...(o.end === false ? [] : ['#EXT-X-PLAYLIST-TYPE:VOD']),
    ...(o.head ?? []),
    ...(o.map ? [o.map] : []),
    ...pieces.flatMap((p) => [...(p.before ?? []), `#EXTINF:${p.seconds ?? o.seconds ?? 1},`, ...(p.range ? [`#EXT-X-BYTERANGE:${p.range}`] : []), p.name]),
    ...(o.end === false ? [] : ['#EXT-X-ENDLIST']),
    ''
  ].join('\n')
}

/** Names of a track's pieces as the server has them ("tv0.ts" …), the list for them, and the files. */
export function plain(t: Track, o: Parameters<typeof m3u8>[1] & { query?: string } = {}): { list: string; files: Record<string, Buffer> } {
  const q = o.query ?? ''
  const files: Record<string, Buffer> = Object.fromEntries(t.pieces.map((b, i) => [`${t.id}${i}.${t.ext}`, b]))
  if (t.init) files[`${t.id}-init.mp4`] = t.init
  return { list: m3u8(t.pieces.map((_, i) => ({ name: `${t.id}${i}.${t.ext}${q}` })), { ...(t.init ? { map: `#EXT-X-MAP:URI="${t.id}-init.mp4${q}"` } : {}), ...o }), files }
}

/** All of a track in one file, its pieces as ranges of it. `offsets`: "@offset" with every piece, or only with the first. */
export function oneFile(t: Track, offsets: 'all' | 'first'): { list: string; files: Record<string, Buffer>; starts: Record<string, Map<number, number>> } {
  const name = `${t.id}-all.${t.ext === 'ts' ? 'ts' : 'mp4'}`
  let at = t.init?.length ?? 0
  const starts = new Map<number, number>()
  const pieces = t.pieces.map((b, i): ListPiece => {
    const range = offsets === 'all' || i === 0 ? `${b.length}@${at}` : `${b.length}`
    starts.set(at, i + 1)
    at += b.length
    return { name, range }
  })
  return { starts: { [name]: starts }, list: m3u8(pieces, t.init ? { map: `#EXT-X-MAP:URI="${name}",BYTERANGE="${t.init.length}@0"` } : {}), files: { [name]: Buffer.concat([...(t.init ? [t.init] : []), ...t.pieces]) } }
}

const ivOf = (seq: number): Buffer => {
  const b = Buffer.alloc(16)
  b.writeUInt32BE(seq, 12)
  return b
}
/** AES-128 for every piece. `iv`: written into the list, or left to the piece's number. `every`: a new key after so many. */
export function encrypted(t: Track, o: { iv: boolean; every?: number; first?: number; initToo?: boolean }): { list: string; files: Record<string, Buffer>; keys: string[] } {
  const files: Record<string, Buffer> = {}
  const keys: string[] = []
  const every = o.every ?? t.pieces.length
  const code = (b: Buffer, key: Buffer, iv: Buffer): Buffer => {
    const c = createCipheriv('aes-128-cbc', key, iv)
    return Buffer.concat([c.update(b), c.final()])
  }
  const keyOf = (k: number): Buffer => Buffer.from(String(k).padStart(16, 'k'), 'latin1')
  const line = (k: number, iv?: Buffer): string => `#EXT-X-KEY:METHOD=AES-128,URI="key${k}.bin"${iv ? `,IV=0x${iv.toString('hex')}` : ''}`
  const pieces = t.pieces.map((b, i): ListPiece => {
    const k = Math.floor(i / every)
    const name = `${t.id}${i}.${t.ext}`
    if (i < (o.first ?? 0)) {
      files[name] = b
      return { name }
    }
    files[`key${k}.bin`] = keyOf(k)
    if (!keys.includes(`key${k}.bin`)) keys.push(`key${k}.bin`)
    const iv = ivOf(o.iv ? 1000 + i : i)
    files[name] = code(b, keyOf(k), iv)
    return { name, before: o.iv ? [line(k, iv)] : i % every === 0 || i === (o.first ?? 0) ? [line(k)] : [] }
  })
  if (t.init) files[`${t.id}-init.mp4`] = t.init
  return { list: m3u8(pieces, t.init ? { map: `#EXT-X-MAP:URI="${t.id}-init.mp4"` } : {}), files, keys }
}

export const master = (v: string, a?: string, more = ''): string =>
  `#EXTM3U\n${a ? `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="x",DEFAULT=YES,URI="${a}"\n` : ''}${more}#EXT-X-STREAM-INF:BANDWIDTH=500000,RESOLUTION=320x180,CODECS="avc1.42c00b,mp4a.40.2"${a ? ',AUDIO="a"' : ''}${more.includes('SUBTITLES') ? ',SUBTITLES="s"' : ''}\n${v}\n`

/** A DASH manifest for picture and sound. `of`: what a Representation has inside, by its id ("dv", "da"). */
export function mpd(of: (id: string) => string, o: { seconds?: number; periods?: string[] } = {}): string {
  const set = (id: string, mime: string, codecs: string, more: string): string =>
    `<AdaptationSet contentType="${mime.split('/')[0]}" segmentAlignment="true"><Representation id="${id}" mimeType="${mime}" codecs="${codecs}" bandwidth="${id.endsWith('v') ? 400000 : 64000}" ${more}>${of(id)}</Representation></AdaptationSet>`
  const sets = `${set('dv', 'video/mp4', 'avc1.42c00b', 'width="320" height="180" frameRate="10"')}${set('da', 'audio/mp4', 'mp4a.40.2', 'audioSamplingRate="48000"')}`
  const periods = o.periods ?? [`<Period id="0" start="PT0S">${sets}</Period>`]
  return `<?xml version="1.0" encoding="utf-8"?>\n<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT${o.seconds ?? PIECES}S" minBufferTime="PT2S" profiles="urn:mpeg:dash:profile:isoff-live:2011">${periods.join('')}</MPD>\n`
}

/* ------------------------------------------------------------------------------------ */
/* The server                                                                             */
/* ------------------------------------------------------------------------------------ */

export interface Ask {
  /** "tv11.ts" */
  name: string
  /** "tv", and its second from 1; undefined for lists, headers, keys. */
  track?: string
  piece?: number
  /** Which time this name is asked for, from 1. */
  nth: number
  /** Milliseconds since the video was made. */
  at: number
  query: URLSearchParams
  range?: string
  /** So many requests for pieces of this video are on their way with this one. */
  atOnce: number
  /** The connection's number. */
  connection: number
  /** What was done with it. */
  did?: string
}
/** What the server does instead of giving it. */
export type Act =
  | undefined
  | number
  /** 200 with nothing in it; the connection is cut; no answer at all. */
  | 'empty'
  | 'gone'
  | 'never'
  | {
      /** 200 with this instead. */
      body?: Buffer | string
      type?: string
      status?: number
      headers?: Record<string, string>
      /** It says its full length, and ends after so many bytes (or that share of it). */
      short?: number
      /** It does not say its length, and ends after so many bytes (or that share of it) as if that were all. */
      unsaid?: number
      /** So many bytes more than it said. */
      more?: number
      gzip?: boolean
      to?: string
      /** Bytes a second. */
      slow?: number
      /** 206 though nobody asked for a part. */
      partial?: boolean
      /** A range is ignored. */
      noRanges?: boolean
    }

export interface Site {
  files: Record<string, Buffer | string | ((a: Ask) => Buffer | string)>
  /** Files that have all pieces of a track: where each begins. */
  starts?: Record<string, Map<number, number>>
  act?(a: Ask): Act
  /** How long a piece takes. */
  ms?(a: Ask): number
}

const HTML = '<!doctype html><html><head><title>Please wait</title></head><body><h1>Please wait</h1><p>Too many visitors. Try again in a moment.</p></body></html>\n'
export const page = (): Act => ({ body: HTML, type: 'text/html; charset=utf-8' })

export interface Video extends Site {
  id: string
  dir: string
  asked: Ask[]
  /** Everything that happened to it, in order. */
  story: string[]
  born: number
  item: DownloadItem
  url: string
}

export class StrangeServer {
  private server!: Server
  private readonly sockets = new Set<Socket>()
  readonly videos = new Map<string, Video>()
  root = ''
  tell(v: Video, line: string): void {
    v.story.push(`${String(Date.now() - v.born).padStart(6)} ${line}`)
  }
  /** The engine's log, by the videos that it speaks of. */
  readonly log: Logger = (() => {
    const make = (scope: string): Logger => {
      const write = (level: string) => (...args: unknown[]): void => {
        const line = `${level} ${scope}: ${args.map((x) => (x instanceof Error ? `${x.name}: ${x.message}` : typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}`
        for (const v of this.videos.values()) if (new RegExp(`\\b${v.id}\\b`).test(line)) this.tell(v, line)
        if (process.env.YAKALA_TEST_LOG) console.log(line)
      }
      return { debug: write('debug'), info: write('info'), warn: write('warn'), error: write('error'), child: (x) => make(scope ? `${scope}:${x}` : x) }
    }
    return make('')
  })()
  private connections = 0

  async open(): Promise<void> {
    this.server = createServer((q, r) => this.answer(q, r))
    this.server.keepAliveTimeout = 5000
    this.server.on('connection', (s) => {
      ;(s as Socket & { n?: number }).n = ++this.connections
      this.sockets.add(s)
      s.on('close', () => this.sockets.delete(s))
      s.on('error', () => {})
    })
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r))
    this.root = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`
  }
  close(): void {
    for (const s of this.sockets) s.destroy()
    this.server?.close()
  }

  private readonly going = new Map<string, number>()
  private answer(q: IncomingMessage, r: ServerResponse): void {
    const u = new URL(q.url!, 'http://x')
    const [, id, ...rest] = u.pathname.split('/')
    const name = decodeURIComponent(rest.join('/'))
    const v = this.videos.get(id)
    if (!v) return void r.writeHead(404).end()
    const of = /^([a-z]+?)(\d+)\.(?:ts|m4s|vtt|aac)$/.exec(name)
    const inOne = v.starts?.[name]?.get(Number(/^bytes=(\d+)-/.exec(q.headers.range ?? '')?.[1] ?? NaN))
    const a: Ask = {
      name,
      ...(of ? { track: of[1], piece: Number(of[2]) + 1 } : inOne ? { track: name.slice(0, name.indexOf('-')), piece: inOne } : {}),
      nth: v.asked.filter((x) => x.name === name && (!inOne || x.piece === inOne)).length + 1,
      at: Date.now() - v.born,
      query: u.searchParams,
      ...(q.headers.range ? { range: q.headers.range } : {}),
      atOnce: (this.going.get(id) ?? 0) + 1,
      connection: (q.socket as Socket & { n?: number }).n ?? 0
    }
    v.asked.push(a)
    const isPiece = of !== null || /-all\./.test(name)
    if (isPiece) {
      this.going.set(id, a.atOnce)
      r.once('close', () => this.going.set(id, (this.going.get(id) ?? 1) - 1))
    }
    const act = v.act?.(a)
    a.did = act === undefined ? 'given' : typeof act === 'object' ? Object.keys(act).join('+') : String(act)
    this.tell(v, `  request ${a.name}${a.query.size ? `?${a.query}` : ''}${a.range ? ` ${a.range}` : ''} (${a.nth}., ${a.atOnce} at once, connection ${a.connection}): ${a.did}`)
    const asked = Date.now()
    r.once('close', () => {
      if (!r.writableFinished) this.tell(v, `  request ${a.name} (${a.nth}.) was cut after ${Date.now() - asked} ms`)
    })
    if (act === 'gone') return void q.socket.destroy()
    if (act === 'never') return
    if (act === 'empty') return void r.writeHead(200, { 'content-type': 'video/mp2t', 'content-length': 0 }).end()
    if (typeof act === 'number') return void r.writeHead(act, { 'content-type': 'text/plain' }).end('no')
    if (act?.to) return void r.writeHead(302, { location: act.to }).end()
    const raw = act?.body ?? v.files[name]
    if (raw === undefined) {
      a.did = '404 (not there)'
      return void r.writeHead(404, { 'content-type': 'text/plain' }).end('not found')
    }
    const given = typeof raw === 'function' ? raw(a) : raw
    const all = typeof given === 'string' ? Buffer.from(given) : given
    const type = act?.type ?? (name.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : name.endsWith('.mpd') ? 'application/dash+xml' : 'application/octet-stream')
    const go = (): void => void this.send(q, r, all, type, act, isPiece, () => {
      a.did = '416'
      this.tell(v, `  request ${a.name} (${a.nth}.): 416, it is not longer than that`)
    })
    const ms = isPiece ? (v.ms?.(a) ?? 15) : 0
    if (ms > 0) setTimeout(go, ms)
    else go()
  }

  private send(q: IncomingMessage, r: ServerResponse, all: Buffer, type: string, act: Exclude<Act, number | string | undefined> | undefined, isPiece: boolean, is416: () => void): void {
    let data = all
    let status = act?.status ?? 200
    const headers: Record<string, string | number> = { 'content-type': type, ...act?.headers }
    const m = isPiece && !act?.noRanges && act?.body === undefined ? /^bytes=(\d+)-(\d*)$/.exec(q.headers.range ?? '') : null
    if (m) {
      const from = Number(m[1])
      const to = m[2] ? Math.min(Number(m[2]), all.length - 1) : all.length - 1
      if (from > to) {
        is416()
        return void r.writeHead(416, { 'content-range': `bytes */${all.length}` }).end()
      }
      data = all.subarray(from, to + 1)
      status = 206
      headers['content-range'] = `bytes ${from}-${to}/${all.length}`
    } else if (act?.partial) {
      status = 206
      headers['content-range'] = `bytes 0-${all.length - 1}/${all.length}`
    }
    const share = (n: number): number => Math.min(data.length, Math.floor(n < 1 ? data.length * n : n))
    if (act?.gzip) {
      data = gzipSync(data)
      headers['content-encoding'] = 'gzip'
    }
    if (act?.unsaid !== undefined) {
      r.shouldKeepAlive = false
      r.useChunkedEncodingByDefault = false
      r.writeHead(status, { ...headers, connection: 'close' })
      return void r.end(act.unsaid >= 1 && act.unsaid < 2 ? data : data.subarray(0, share(act.unsaid)))
    }
    if (act?.more) {
      const extra = Buffer.alloc(act.more, 0x55)
      const head = Object.entries({ ...headers, 'content-length': data.length, connection: 'close' }).map(([k, x]) => `${k}: ${x}\r\n`).join('')
      q.socket.write(Buffer.concat([Buffer.from(`HTTP/1.1 ${status} OK\r\n${head}\r\n`, 'latin1'), data, extra]), () => q.socket.end())
      return
    }
    r.writeHead(status, { ...headers, 'content-length': data.length })
    if (act?.short !== undefined) {
      r.write(data.subarray(0, share(act.short)), () => setTimeout(() => q.socket.destroy(), 5))
      return
    }
    if (act?.slow) {
      let at = 0
      const step = Math.max(1, Math.ceil(act.slow / 20))
      const t = setInterval(() => {
        if (r.destroyed) return clearInterval(t)
        r.write(data.subarray(at, at + step))
        at += step
        if (at >= data.length) {
          clearInterval(t)
          r.end()
        }
      }, 50)
      return
    }
    if (!isPiece) return void r.end(data)
    // In two steps: a piece can be there by half.
    r.write(data.subarray(0, data.length >> 1))
    setTimeout(() => r.end(data.subarray(data.length >> 1)), 4)
  }
}

/* ------------------------------------------------------------------------------------ */
/* Kinds of videos                                                                        */
/* ------------------------------------------------------------------------------------ */

export interface Kind {
  site: Site
  list: string
  tracks: Track[]
}
type Made = { files: Record<string, Buffer>; starts?: Record<string, Map<number, number>> }
const merged = (...parts: Made[]): { files: Site['files']; starts: NonNullable<Site['starts']> } => ({
  files: Object.assign({}, ...parts.map((p) => p.files)) as Site['files'],
  starts: Object.assign({}, ...parts.map((p) => p.starts ?? {})) as NonNullable<Site['starts']>
})
export const one = (t: Track, made: Made & { list: string }): Kind => {
  const site = merged(made)
  return { site: { ...site, files: { ...site.files, 'v.m3u8': made.list } }, list: 'v.m3u8', tracks: [t] }
}
export const two = (v: Track, a: Track, how: (t: Track) => Made & { list: string }): Kind => {
  const [mv, ma] = [how(v), how(a)]
  const site = merged(mv, ma)
  return { site: { ...site, files: { ...site.files, 'v.m3u8': mv.list, 'a.m3u8': ma.list, 'm.m3u8': master('v.m3u8', 'a.m3u8') } }, list: 'm.m3u8', tracks: [v, a] }
}
/** SegmentTemplate with numbers and a duration; with a timeline; a list of addresses. */
export const template = (id: string): string => `<SegmentTemplate timescale="1000" duration="1000" startNumber="0" initialization="${id}-init.mp4" media="${id}$Number$.m4s"/>`
export const timeline = (id: string): string =>
  `<SegmentTemplate timescale="1000" startNumber="0" initialization="${id}-init.mp4" media="${id}$Number$.m4s"><SegmentTimeline><S t="0" d="1000" r="${PIECES - 1}"/></SegmentTimeline></SegmentTemplate>`
export const segments = (id: string): string =>
  `<SegmentList timescale="1000" duration="1000"><Initialization sourceURL="${id}-init.mp4"/>${ALL.map((n) => `<SegmentURL media="${id}${n - 1}.m4s"/>`).join('')}</SegmentList>`
export const dash = (m: Media, of: (id: string) => string, o: Parameters<typeof mpd>[1] = {}): Kind => {
  const site = merged(plain(m.dv), plain(m.da))
  return { site: { ...site, files: { ...site.files, 'x.mpd': mpd(of, o) } }, list: 'x.mpd', tracks: [m.dv, m.da] }
}
export const KINDS = {
  ts: (m: Media) => one(m.tm, plain(m.tm)),
  fmp4: (m: Media) => one(m.fm, plain(m.fm)),
  'ts apart': (m: Media) => two(m.tv, m.ta, plain),
  'fmp4 apart': (m: Media) => two(m.fv, m.fa, plain),
  ranges: (m: Media) => one(m.tm, oneFile(m.tm, 'all')),
  'ranges, first': (m: Media) => one(m.tm, oneFile(m.tm, 'first')),
  'fmp4 ranges': (m: Media) => one(m.fm, oneFile(m.fm, 'all')),
  'fmp4 ranges, first': (m: Media) => one(m.fm, oneFile(m.fm, 'first')),
  'fmp4 ranges apart': (m: Media) => two(m.fv, m.fa, (t) => oneFile(t, 'all')),
  'aes iv': (m: Media) => one(m.tm, encrypted(m.tm, { iv: true })),
  aes: (m: Media) => one(m.tm, encrypted(m.tm, { iv: false })),
  'aes, new keys': (m: Media) => one(m.tm, encrypted(m.tm, { iv: false, every: 7 })),
  'aes apart': (m: Media) => two(m.tv, m.ta, (t) => encrypted(t, { iv: false })),
  'aes fmp4': (m: Media) => one(m.fm, encrypted(m.fm, { iv: false })),
  'aes fmp4 apart': (m: Media) => two(m.fv, m.fa, (t) => encrypted(t, { iv: false })),
  'clear, then aes': (m: Media) => one(m.tm, encrypted(m.tm, { iv: true, first: 10 })),
  'dash template': (m: Media) => dash(m, template),
  'dash timeline': (m: Media) => dash(m, timeline),
  'dash list': (m: Media) => dash(m, segments)
} satisfies Record<string, (m: Media) => Kind>
export type KindName = keyof typeof KINDS

/** The pieces (seconds) that a site does not have: of every track, or by the track ("v", "a", "m"). */
export type Lacking = readonly number[] | Record<string, readonly number[]>
export const lacking = (l: Lacking, track: string): readonly number[] => (Array.isArray(l) ? (l as readonly number[]) : ((l as Record<string, readonly number[]>)[track.slice(-1)] ?? []))

/* ------------------------------------------------------------------------------------ */
/* What is in a finished file                                                             */
/* ------------------------------------------------------------------------------------ */

export interface Packet {
  t: number
  size: number
  hash: string
  key: boolean
}
export interface Packets {
  v: Packet[]
  a: Packet[]
}
export async function packetsOf(file: string): Promise<Packets> {
  const of = async (stream: string): Promise<Packet[]> => {
    const { stdout } = await exec(tool('ffprobe')!, ['-v', 'error', '-select_streams', stream, '-show_entries', 'packet=pts_time,dts_time,size,flags,data_hash', '-show_data_hash', 'crc32', '-of', 'json', file], { windowsHide: true, maxBuffer: 256 * 1024 * 1024, encoding: 'utf8' })
    const j = JSON.parse(stdout) as { packets?: Array<{ pts_time?: string; dts_time?: string; size: string; flags?: string; data_hash?: string }> }
    return (j.packets ?? []).map((p) => ({ t: Number(p.pts_time ?? p.dts_time), size: Number(p.size), hash: p.data_hash ?? '', key: (p.flags ?? '').includes('K') }))
  }
  const [v, a] = await Promise.all([of('v:0'), of('a:0')])
  return { v, a }
}

const made = new Map<string, Promise<Packets>>()
/** What ffmpeg makes of these pieces, one after another and copied: the packets a right file has. */
export function packetsFrom(tracks: ReadonlyArray<{ t: Track; pieces: readonly number[] }>): Promise<Packets> {
  const key = tracks.map(({ t, pieces }) => `${t.id} ${t.pieces.map((b) => b.length).join(' ')}:${pieces.join(' ')}`).join('|')
  let p = made.get(key)
  if (!p) made.set(key, (p = make(tracks)))
  return p
}
let scratch = 0
async function make(tracks: ReadonlyArray<{ t: Track; pieces: readonly number[] }>): Promise<Packets> {
  const dir = join(BASE, 'made')
  mkdirSync(dir, { recursive: true })
  const n = ++scratch
  const inputs = tracks.map(({ t, pieces }, i) => {
    const file = join(dir, `${process.pid}-${n}-${i}.${t.ext === 'ts' ? 'ts' : 'mp4'}`)
    writeFileSync(file, Buffer.concat([...(t.init ? [t.init] : []), ...pieces.map((x) => t.pieces[x - 1])]))
    return file
  })
  const out = join(dir, `${process.pid}-${n}.mp4`)
  const ts = tracks.some(({ t }) => t.ext === 'ts')
  const gap = ts && tracks.length > 1 ? ['-dts_delta_threshold', '1000000'] : []
  try {
    await ff([...gap, ...inputs.flatMap((i) => ['-i', i]), ...(tracks.length > 1 ? ['-map', '0:v:0', '-map', '1:a:0'] : ['-map', '0']), '-c', 'copy', ...(ts ? ['-bsf:a', 'aac_adtstoasc'] : []), '-f', 'mp4', out])
    return await packetsOf(out)
  } finally {
    for (const f of [...inputs, out]) rmSync(f, { force: true })
  }
}

const list = (ns: readonly number[]): string => {
  const u = [...new Set(ns)].sort((x, y) => x - y)
  const runs: string[] = []
  for (let i = 0; i < u.length; i++) {
    const from = u[i]
    while (u[i + 1] === u[i] + 1) i++
    runs.push(from === u[i] ? String(from) : `${from}-${u[i]}`)
  }
  return runs.join(',')
}

/**
 * What is wrong with a file, in words; nothing when it has exactly the packets of `right`, in their order, and what
 * belongs together in `whole` still does (sound and picture).
 */
export function faults(got: Packets, right: Packets, whole: Packets): string[] {
  const out: string[] = []
  const zero = Math.min(whole.v[0]?.t ?? 0, whole.a[0]?.t ?? 0)
  const shift: Record<'v' | 'a', Array<{ at: number; by: number }>> = { v: [], a: [] }
  for (const k of ['v', 'a'] as const) {
    const name = k === 'v' ? 'picture' : 'sound'
    const at = new Map(whole[k].map((p) => [p.hash, p.t - zero]))
    const second = (p: Packet): number => Math.floor((at.get(p.hash) ?? NaN) + 0.011) + 1
    const have = new Map<string, number>()
    for (const p of got[k]) have.set(p.hash, (have.get(p.hash) ?? 0) + 1)
    const want = new Set(right[k].map((p) => p.hash))
    const lacks = right[k].filter((p) => !have.has(p.hash))
    const twice = got[k].filter((p) => (have.get(p.hash) ?? 0) > 1 && want.has(p.hash))
    const other = got[k].filter((p) => !want.has(p.hash) && at.has(p.hash))
    const strange = got[k].filter((p) => !at.has(p.hash))
    if (lacks.length) out.push(`${name}: ${lacks.length} of ${right[k].length} packets lacking (seconds ${list(lacks.map(second))})`)
    if (twice.length) out.push(`${name}: ${twice.length} packets twice (seconds ${list(twice.map(second))})`)
    if (other.length) out.push(`${name}: ${other.length} packets that should not be there (seconds ${list(other.map(second))})`)
    if (strange.length) out.push(`${name}: ${strange.length} packets that the video does not have (at ${list(strange.map((p) => Math.floor(p.t) + 1))})`)
    if (!lacks.length && !twice.length && !other.length && !strange.length && got[k].some((p, i) => p.hash !== right[k][i].hash)) out.push(`${name}: in another order`)
    for (const p of got[k]) {
      const t = at.get(p.hash)
      if (t !== undefined) shift[k].push({ at: t, by: p.t - t })
    }
  }
  // What was at the same time must be at the same time.
  if (shift.v.length && shift.a.length) {
    const a = [...shift.a].sort((x, y) => x.at - y.at)
    let worst = { at: 0, by: 0 }
    let j = 0
    for (const v of [...shift.v].sort((x, y) => x.at - y.at)) {
      while (j + 1 < a.length && Math.abs(a[j + 1].at - v.at) <= Math.abs(a[j].at - v.at)) j++
      if (Math.abs(a[j].at - v.at) > 0.05) continue
      const by = a[j].by - v.by
      if (Math.abs(by) > Math.abs(worst.by)) worst = { at: v.at, by }
    }
    if (Math.abs(worst.by) > 0.08) out.push(`sound and picture ${worst.by.toFixed(3)} s apart (at ${worst.at.toFixed(1)} s)`)
  }
  for (const k of ['v', 'a'] as const) {
    const by = shift[k].map((s) => s.by)
    const most = Math.max(0, ...by) - Math.min(0, ...by)
    if (most > 0.1) out.push(`(${k === 'v' ? 'picture' : 'sound'}: up to ${most.toFixed(2)} s away from where it was)`)
  }
  return out
}
/** Remarks in brackets are none. */
export const real = (f: readonly string[]): string[] => f.filter((x) => !x.startsWith('('))

/* ------------------------------------------------------------------------------------ */
/* Downloads                                                                              */
/* ------------------------------------------------------------------------------------ */

export const FAST: Partial<EngineDeps> = { retrySleep: '0.1', joinedEveryMs: 100, lookStallMs: 5000, shareTiming: { settleMs: 50, minRunMs: 100 } }

/** YAKALA_OLD=<src of another version>: its engine instead, to see what is new. */
async function creator(): Promise<typeof createEngineWith> {
  const old = process.env.YAKALA_OLD
  if (!old) return createEngineWith
  const path = `${old}/main/engine/ytdlp/facade.ts`
  return ((await import(/* @vite-ignore */ path)) as { createEngineWith: typeof createEngineWith }).createEngineWith
}
export async function engineWith(deps: Partial<EngineDeps> = FAST, name = 'fast', log: Logger = testLog): Promise<Engine> {
  const engine = (await creator())({ userDataDir: join(BASE, `userdata-${name}-${process.pid}`), bundledBinDir: BUNDLED_BIN, tempDir: join(BASE, `tmp-${name}-${process.pid}`), log }, { httpEngine: fakeHttpEngine(), ...deps })
  const s = await engine.init(() => {})
  if (s.state !== 'ready') throw new Error(JSON.stringify(s))
  return engine
}
export function cleanUp(): void {
  for (const name of readdirSync(BASE)) if (name.endsWith(`-${process.pid}`)) rmSync(join(BASE, name), { recursive: true, force: true, maxRetries: 5 })
}

export const SETTINGS = (more: Partial<Settings> = {}): Settings => settings({ embedThumbnail: false, embedMetadata: false, embedChapters: false, connections: 8, ...more })

const copy = <T>(x: T): T => (x === undefined ? x : (JSON.parse(JSON.stringify(x)) as T))

export class Downloads {
  private n = 0
  constructor(
    readonly engine: Engine,
    readonly server: StrangeServer,
    readonly name: string
  ) {}

  video(site: Site, list: string, more: Partial<DownloadRequest> = {}): Video {
    const id = `${this.name}${++this.n}`
    const dir = join(BASE, `out-${process.pid}`, id)
    mkdirSync(dir, { recursive: true })
    const url = `${this.server.root}/${id}/${list}`
    const v: Video = { ...site, id, dir, asked: [], story: [], born: Date.now(), url, item: mediaItem({ url, qualityId: 'best', formatSelector: 'bv*+ba/b', title: id, ...more }, dir, { title: id, id }) }
    this.server.videos.set(id, v)
    return v
  }

  /** One start, as the queue makes it. `pauseAt`: ms after the first progress; undefined: to its end. Undefined: paused. */
  async start(v: Video, o: { settings?: Settings; pauseAt?: number; limit?: ReturnType<typeof fakeLimiter>; during?(cb: Recorder): void } = {}): Promise<TaskResult | undefined> {
    let begun = (): void => {}
    const first = new Promise<void>((r) => (begun = r))
    const cb: Recorder = recorder(() => begun())
    const onLog = cb.onLog
    cb.onLog = (line) => {
      this.server.tell(v, `    yt-dlp: ${line}`)
      onLog?.(line)
    }
    o.during?.(cb)
    this.server.tell(v, `start${o.pauseAt === undefined ? '' : `, paused ${o.pauseAt} ms after the first progress`}`)
    const task = this.engine.start(v.item, { settings: o.settings ?? SETTINGS(), limiter: o.limit ?? fakeLimiter(0) }, cb)
    task.done.then(begun, begun)
    const keep = (): void => {
      if (cb.engineState) v.item.engineState = copy(cb.engineState)
      const { joined, refused } = (v.item.engineState ?? {}) as Record<string, unknown>
      this.server.tell(v, `over; state ${JSON.stringify({ joined, refused })}`)
    }
    try {
      if (o.pauseAt === undefined) return await task.done
      await first
      await wait(o.pauseAt)
      await task.pause()
      return await task.done
    } catch (e) {
      if (EngineError.is(e) && e.code === 'paused') return undefined
      throw e
    } finally {
      keep()
    }
  }

  /**
   * As a person and the queue do it: paused at these moments, and begun again after an error, `tries` times.
   */
  async through(v: Video, o: { pauses?: number[]; tries?: number; settings?: Settings; limit?: () => ReturnType<typeof fakeLimiter>; between?(n: number): void | Promise<void> } = {}): Promise<{ r?: TaskResult; errors: string[]; starts: number; ms: number }> {
    const errors: string[] = []
    const t0 = Date.now()
    const pauses = [...(o.pauses ?? [])]
    let starts = 0
    for (;;) {
      starts++
      const pauseAt = pauses.shift()
      try {
        const r = await this.start(v, { settings: o.settings, pauseAt, limit: o.limit?.() })
        if (r) return { r, errors, starts, ms: Date.now() - t0 }
      } catch (e) {
        if (!EngineError.is(e)) throw e
        errors.push(`${e.code}: ${e.message}`)
        if (errors.length > (o.tries ?? 0)) return { errors, starts, ms: Date.now() - t0 }
      }
      await o.between?.(starts)
    }
  }
}

/** Into a file, to be read when something was wrong. */
export function tellStory(v: Video, why: string): void {
  const dir = join(BASE, 'stories')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${v.id}-${process.pid}.txt`), [why, ...v.story, ''].join('\n'))
}

export interface Outcome {
  finished: boolean
  /** What is wrong with it. */
  faults: string[]
  /** One line with everything. */
  text: string
}
/** Compares what a download has made with what it must be: everything but the pieces that the site does not have. */
export async function outcome(v: Video, kind: Kind, got: Awaited<ReturnType<Downloads['through']>>, lacks: Lacking = []): Promise<Outcome> {
  const head = `${v.id}: ${got.starts} starts, ${got.ms} ms, ${v.asked.length} requests${got.errors.length ? `, errors [${got.errors.map((e) => e.slice(0, 150)).join(' | ')}]` : ''}`
  if (!got.r) {
    tellStory(v, 'not finished')
    return { finished: false, faults: ['not finished'], text: `${head}: NOT FINISHED` }
  }
  const right = await packetsFrom(kind.tracks.map((t) => ({ t, pieces: range(1, t.pieces.length).filter((n) => !lacking(lacks, t.id).includes(n)) })))
  const whole = await packetsFrom(kind.tracks.map((t) => ({ t, pieces: range(1, t.pieces.length) })))
  const all = faults(await packetsOf(got.r.filePath), right, whole)
  const must = kind.tracks.reduce((sum, t) => sum + lacking(lacks, t.id).length, 0)
  const says = got.r.missingPieces ?? 0
  if (says !== must) all.unshift(`says that ${says} are missing, ${must} are`)
  const left = readdirSync(v.dir).filter((n) => join(v.dir, n) !== got.r?.filePath)
  if (left.length) all.push(`left in the folder: ${left.join(', ')}`)
  const bad = real(all)
  if (bad.length) tellStory(v, bad.join('; '))
  return { finished: true, faults: bad, text: `${head}, missing ${says}: ${bad.length ? `WRONG ${all.join('; ')}` : ['right', ...all].join(' ')}` }
}

/* ------------------------------------------------------------------------------------ */
/* Notes                                                                                  */
/* ------------------------------------------------------------------------------------ */

/** One line for each video, also in a file: a run that is ended in the middle is not lost. */
export function note(line: string): void {
  mkdirSync(BASE, { recursive: true })
  appendFileSync(join(BASE, 'notes.txt'), `${line}\n`)
  console.log(line)
}

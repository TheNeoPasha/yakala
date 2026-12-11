/**
 * Which pieces of the chosen formats a part of the video needs, and the info JSON that names only those.
 *
 * yt-dlp's own --download-sections hands the URLs to ffmpeg: no progress, no speed limit, no resume, no
 * SOCKS proxy, and picture and sound that start at different moments. Instead its native fragment downloader
 * gets an info JSON whose formats have only: the header, the FIRST piece and the pieces of the part. The first
 * piece keeps the timeline: ffmpeg shifts every file to its own start, so with it the part stays where it is
 * in the video, and everything yt-dlp does afterwards (merging, subtitles, chapters, metadata) is right
 * without knowing about the part. The cut (cut.ts) then works on that file as on a whole one.
 */
import { FORMAT_ID_RE } from '../selectors'
import type { YtFormat, YtInfo } from '../types'
import { covering, readIndex, type FileIndex, type Piece } from './pieces'
import { parseMediaPlaylist, shortPlaylist, type MediaPlaylist } from './playlist'

const MIB = 1024 * 1024
const MAX_INDEX = 4 * MIB

/** Sizes and waits; the tests make them small. */
export interface PartTuning {
  /** Fetching the part alone must save at least this much: below it, the whole video is the simpler way. */
  minSaved: number
  /** So much of a file's front is read for its index, and 8 bytes more for each second of the video. */
  firstLook: number
  /** Bytes per request, at least. */
  minChunk: number
  /** yt-dlp's wait before it asks for a refused piece again (--retry-sleep). */
  retrySleep: string
}

/** A header and index is about 1 KiB for a few minutes; an index has 12 bytes (MP4) to 20 (WebM) for each piece of about 5 s. */
export const PART_TUNING: PartTuning = { minSaved: 8 * MIB, firstLook: 64 * 1024, minChunk: 2 * MIB, retrySleep: 'exp=1:4' }

/** How a format can be fetched in pieces. */
export type PieceKind = 'bytes' | 'fragments' | 'segments'

/**
 * What is known without a look at the site: undefined means "perhaps not", and the dialog then says that the
 * whole is downloaded first. (Other sites' single files are still looked at when the part is planned.)
 */
export function pieceKind(f: YtFormat, youtube: boolean): PieceKind | undefined {
  if (f.protocol === 'm3u8_native') return f.format_index === undefined || f.format_index === null ? 'segments' : undefined
  if (f.protocol === 'http_dash_segments' && oneHeader(f)) return 'fragments'
  // YouTube's files ("mp4_dash", "m4a_dash", "webm_dash"), whether yt-dlp lists them whole or as 10 MiB ranges.
  if (youtube && f.filesize && /_dash$/.test(f.container ?? '') && /^(?:https?|http_dash_segments)$/.test(f.protocol ?? '')) return 'bytes'
  return undefined
}

/** DASH fragments with their durations, after one header: a second one (another period) belongs to pieces of its own. */
function oneHeader(f: YtFormat): boolean {
  if (!Array.isArray(f.fragments)) return false
  const timed = f.fragments.map((x) => typeof x?.duration === 'number' && x.duration > 0)
  const first = timed.indexOf(true)
  return first >= 0 && timed.length - first >= 2 && timed.slice(first).every(Boolean)
}

/** The video's length; a bare DASH manifest has none in yt-dlp's JSON, but its fragments say theirs. */
export function lengthOf(json: YtInfo): number | undefined {
  if (typeof json.duration === 'number' && json.duration > 0) return json.duration
  let longest = 0
  for (const f of Array.isArray(json.formats) ? json.formats : []) {
    if (!f || f.protocol !== 'http_dash_segments' || !Array.isArray(f.fragments)) continue
    longest = Math.max(longest, f.fragments.reduce((n, x) => n + (typeof x?.duration === 'number' ? x.duration : 0), 0))
  }
  return longest > 0 ? Math.round(longest * 1000) / 1000 : undefined
}

/** One file over plain HTTP: its first bytes say whether it has an index (Facebook's and others' DASH files do). */
const maybeIndexed = (f: YtFormat): boolean => /^https?$/.test(f.protocol ?? '') && /^(?:mp4|m4a|webm)$/.test(f.ext ?? '')

/** What a file put together from pieces does not have. */
export interface Holes {
  /** Nothing is there between the end of the first piece and the beginning of the part's (video time). */
  gap?: [from: number, to: number]
  /** What goes on after the fetched pieces. */
  more: Array<'video' | 'audio'>
}

export interface PartPlan {
  /** For --load-info-json. */
  info: YtInfo
  ids: string[]
  /** Which bytes that is, as text: partial files of the same ones can be continued. */
  what: string
  holes: Holes
  /** HLS: ffmpeg must be told to keep the gap (MPEG-TS timestamps). */
  hls: boolean
  bytes?: number
}

/** `asked`: the whole is hardly more than what was asked for. */
export type PlanResult = { part: PartPlan } | { whole: string; asked?: true }

/** One small read (fetch.ts): a playlist, or the front of a file. */
export interface Ask {
  url: string
  headers?: Record<string, string> | null
  /** YouTube: unix seconds from which it hands the file out. */
  availableAt?: number | null
  /** The address or the headers ask for so many bytes; a server that sends more sends whole files. */
  bytes?: number
}

/** Undefined: more came than was asked for. `url`: where it came from, after redirects. */
export type Answer = { body: Buffer; url: string } | undefined

export interface PlanInput {
  json: YtInfo
  ids: readonly string[]
  clip: { start: number; end?: number }
  /** Seconds more on both sides: the pieces did not have the part. */
  margin?: number
  /** The part is being fetched in pieces already: it stays that way, whatever it saves. */
  going?: boolean
  tuning: PartTuning
  /** All answers at once: every call starts yt-dlp. Its errors pass through. */
  read(asks: readonly Ask[]): Promise<Answer[]>
}

/** A format that does not say what it holds (a bare media playlist) has a picture, and sound. */
const isVideo = (f: YtFormat): boolean => f.vcodec !== 'none'
const isAudio = (f: YtFormat): boolean => f.acodec !== 'none'

/** The formats with these ids; undefined when one of them is not listed. */
export function formatsOf(json: YtInfo, ids: readonly string[]): YtFormat[] | undefined {
  const all = Array.isArray(json.formats) ? json.formats : []
  const out = ids.map((id) => all.find((f) => f?.format_id === id))
  return out.length && out.every((f) => !!f) ? (out as YtFormat[]) : undefined
}

export function wholeBytes(formats: readonly YtFormat[], duration: number | undefined): number | undefined {
  let sum = 0
  for (const f of formats) {
    const n = f.filesize || f.filesize_approx || (f.tbr && duration ? f.tbr * duration * 125 : undefined) || (!isVideo(f) && duration ? 128 * duration * 125 : undefined)
    if (!n) return undefined
    sum += n
  }
  return Math.round(sum)
}

function estimate(f: YtFormat, seconds: number, duration: number): number | undefined {
  const all = wholeBytes([f], duration)
  return all === undefined ? undefined : Math.round((all * Math.min(seconds, duration)) / duration)
}

/** Never throws for what a site serves; an error of `read` passes through. */
export async function planPart(i: PlanInput): Promise<PlanResult> {
  const { json, clip, tuning } = i
  const youtube = json.extractor_key === 'Youtube'
  const formats = formatsOf(json, i.ids)
  if (!formats) return { whole: 'a chosen format is not listed' }
  if (!i.ids.every((id) => FORMAT_ID_RE.test(id))) return { whole: 'a format id that a selector cannot name' }
  const duration = lengthOf(json)
  if (!duration) return { whole: 'its length is not known' }
  const kinds = formats.map((f) => pieceKind(f, youtube) ?? (!youtube && maybeIndexed(f) ? 'bytes' : undefined))
  if (kinds.includes(undefined)) return { whole: 'the site serves it only as a whole' }
  const toEnd = clip.end === undefined || clip.end >= duration
  const total = wholeBytes(formats, duration)
  const rest = 1 - ((toEnd ? duration : (clip.end as number)) - clip.start) / duration
  if (!i.going && total !== undefined && total * rest < tuning.minSaved) return { whole: 'the whole is hardly more than the part', asked: true }

  const rows = await rowsOf(formats, kinds as PieceKind[], duration, youtube, i)
  if (typeof rows === 'string') return { whole: rows }

  const margin = i.margin ?? 0
  let from = Math.max(0, clip.start - margin)
  const to = toEnd ? Infinity : (clip.end as number) + margin
  // The picture first: the sound has to begin where the picture's first piece does.
  const order = formats.map((_f, n) => n).sort((a, b) => Number(isVideo(formats[b])) - Number(isVideo(formats[a])))
  const out: YtFormat[] = []
  const what: unknown[] = []
  const holes: Holes = { more: [] }
  let bytes: number | undefined = 0
  for (const n of order) {
    const { pieces, untimed, of, only } = rows[n]
    const last = pieces.length - 1
    // Sound that is over before the part begins: any piece of it will do.
    const c: Range | undefined = untimed ? [0, last] : (covering(pieces, from, to) ?? (n !== order[0] && from >= pieces[last].time ? [last, last] : undefined))
    if (!c) return { whole: 'no piece covers the part' }
    if (n === order[0]) {
      from = pieces[c[0]].time
      if (c[0] > 1) holes.gap = [pieces[0].time + pieces[0].duration, from]
    }
    if (c[1] < last) holes.more.push(...(isVideo(formats[n]) ? (['video'] as const) : []), ...(isAudio(formats[n]) ? (['audio'] as const) : []))
    const made = only(c)
    out[n] = { ...formats[n], filesize: null, filesize_approx: null, ...made.format }
    what[n] = [i.ids[n], of, made.what]
    bytes = bytes === undefined || made.bytes === undefined ? undefined : bytes + made.bytes
  }
  const info: YtInfo = { ...json, formats: out }
  // What -J chose for itself; with them yt-dlp would not choose from `formats`.
  for (const k of ['requested_formats', 'requested_downloads', 'requested_entries']) delete (info as Record<string, unknown>)[k]
  return { part: { info, ids: [...i.ids], what: JSON.stringify(what), holes, hls: kinds.includes('segments'), bytes } }
}

/* ------------------------------------------------------------------------------------ */
/* A format as a row of pieces                                                            */
/* ------------------------------------------------------------------------------------ */

type Range = [first: number, last: number]

interface Row {
  pieces: readonly Piece[]
  /** With a gap before it a piece would be played too early: all of them are fetched. */
  untimed?: boolean
  /** Recognises the same stream after a new look at the page: its size, or its number of pieces. */
  of: number
  /** What makes the format have only its first piece and those of the range. */
  only(c: Range): { format: Partial<YtFormat>; what: unknown; bytes?: number }
}

/** Reads what it takes, all of it at once; a text says why a format is no row of pieces. */
async function rowsOf(formats: readonly YtFormat[], kinds: readonly PieceKind[], duration: number, youtube: boolean, { read, tuning }: PlanInput): Promise<Row[] | string> {
  const look = Math.min(MAX_INDEX, Math.round(tuning.firstLook + 8 * duration))
  const asks = new Map<YtFormat, Ask>()
  formats.forEach((f, n) => {
    if (kinds[n] === 'bytes') asks.set(f, front(f, look, youtube))
    if (kinds[n] === 'segments') asks.set(f, { url: String(f.url), headers: f.http_headers, availableAt: f.available_at })
  })
  const got = asks.size ? await read([...asks.values()]) : []
  const answers = new Map([...asks.keys()].map((f, n) => [f, got[n]]))
  const rows: Row[] = []
  for (const [n, f] of formats.entries()) {
    const answer = answers.get(f)
    if (kinds[n] === 'fragments') rows.push(fragmentRow(f, duration))
    else if (kinds[n] === 'bytes') {
      const index = await indexOf(f, answer, look, youtube, read)
      if (typeof index === 'string') return index
      rows.push(byteRow(f, index, youtube, tuning.minChunk))
    } else {
      const p = answer ? parseMediaPlaylist(answer.body.toString('utf8'), answer.url) : 'other'
      if (typeof p === 'string') return p === 'discontinuity' ? 'its timestamps start anew on the way' : p === 'live' ? 'it is still running' : 'its playlist cannot be shortened'
      rows.push(segmentRow(f, p, duration))
    }
  }
  return rows
}

const withRange = (url: string, a: number, b: number): string => `${url}${url.includes('?') ? '&' : '?'}range=${a}-${b}`

/** YouTube takes the range in the address, everybody else in a header. */
function front(f: YtFormat, bytes: number, youtube: boolean): Ask {
  const url = String(f.url)
  const how = youtube ? { url: withRange(url, 0, bytes - 1), headers: f.http_headers } : { url, headers: { ...f.http_headers, Range: `bytes=0-${bytes - 1}` } }
  return { ...how, availableAt: f.available_at, bytes }
}

async function indexOf(f: YtFormat, answer: Answer, look: number, youtube: boolean, read: PlanInput['read']): Promise<FileIndex | string> {
  for (let bytes = look; ; [answer] = await read([front(f, bytes, youtube)])) {
    if (!answer) return 'its server sends only whole files'
    const index = readIndex(answer.body, String(f.ext ?? ''), f.filesize || undefined)
    if (!index) return 'it has no index'
    if (!('need' in index)) return index
    const all = answer.body.length < bytes
    bytes = Math.max(index.need, bytes * 2)
    if (all || bytes > MAX_INDEX) return 'its index is not at the front'
  }
}

/** A file with an index: the header and runs of bytes. */
function byteRow(f: YtFormat, { headEnd, pieces }: FileIndex, youtube: boolean, minChunk: number): Row {
  const url = String(f.url)
  return {
    pieces,
    of: pieces[pieces.length - 1].end + 1,
    only([a, b]) {
      const spans: Array<[number, number]> = [[0, headEnd]]
      for (const [x, y] of [[pieces[0].start, pieces[0].end], [pieces[a].start, pieces[b].end]]) {
        const l = spans[spans.length - 1]
        if (x <= l[1] + 1) l[1] = Math.max(l[1], y)
        else spans.push([x, y])
      }
      const bytes = spans.reduce((n, [x, y]) => n + y - x + 1, 0)
      const chunk = Math.min(10 * MIB, Math.max(minChunk, Math.ceil(bytes / 16)))
      const parts: Array<[number, number]> = []
      for (const [x, y] of spans) for (let s = x; s <= y; s += chunk) parts.push([s, Math.min(y, s + chunk - 1)])
      const format: Partial<YtFormat> = youtube
        ? { protocol: 'http_dash_segments', fragments: parts.map(([x, y]) => ({ url: withRange(url, x, y) })) }
        : // yt-dlp's DASH downloader has no byte ranges; its HLS downloader sends them as Range headers and joins the answers.
          { protocol: 'm3u8_native', hls_media_playlist_data: byteRangePlaylist(url, parts) }
      return { format: { ...format, filesize: bytes }, what: [spans, chunk], bytes }
    }
  }
}

const byteRangePlaylist = (url: string, parts: ReadonlyArray<[number, number]>): string =>
  ['#EXTM3U', '#EXT-X-VERSION:4', '#EXT-X-TARGETDURATION:1', '#EXT-X-PLAYLIST-TYPE:VOD', '#EXT-X-MEDIA-SEQUENCE:0', ...parts.flatMap(([a, b]) => ['#EXTINF:1,', `#EXT-X-BYTERANGE:${b - a + 1}@${a}`, url]), '#EXT-X-ENDLIST', ''].join('\n')

const secondsOf = (pieces: readonly Piece[], [a, b]: Range): number => pieces.reduce((n, p, i) => (i === 0 || (i >= a && i <= b) ? n + p.duration : n), 0)

/** DASH fragments: what has no duration is the header (oneHeader). */
function fragmentRow(f: YtFormat, duration: number): Row {
  const list = f.fragments as Array<{ duration?: number | null }>
  const heads = list.findIndex((x) => !!x?.duration)
  const pieces: Piece[] = []
  let time = 0
  for (const x of list.slice(heads)) {
    pieces.push({ time, duration: x.duration as number })
    time += x.duration as number
  }
  return {
    pieces,
    of: pieces.length,
    only([a, b]) {
      const bytes = estimate(f, secondsOf(pieces, [a, b]), duration)
      const fragments = list.filter((_x, n) => n <= heads || (n - heads >= a && n - heads <= b)) as YtFormat['fragments']
      return { format: { fragments, filesize_approx: bytes ?? null }, what: [a, b], bytes }
    }
  }
}

/**
 * MPEG-TS and fragmented MP4 say when a piece is played. Raw sound (AAC, MP3, AC-3) does not, and what nobody knows may be
 * that: sound on its own is small enough to be fetched whole. A picture is never raw.
 */
function isUntimed(f: YtFormat, p: MediaPlaylist): boolean {
  if (p.map) return false
  const path = new URL(p.segments[0].url).pathname
  return isVideo(f) ? /\.(?:aac|mp3|e?ac-?3|ec3)$/i.test(path) : !/\.(?:ts|m2ts|mts)$/i.test(path)
}

function segmentRow(f: YtFormat, p: MediaPlaylist, duration: number): Row {
  return {
    pieces: p.segments,
    untimed: isUntimed(f, p),
    of: p.segments.length,
    only(c) {
      const bytes = estimate(f, secondsOf(p.segments, c), duration)
      return { format: { hls_media_playlist_data: shortPlaylist(p, c), filesize_approx: bytes ?? null }, what: c, bytes }
    }
  }
}

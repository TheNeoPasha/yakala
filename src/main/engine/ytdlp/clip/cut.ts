/**
 * Cutting the part out of the downloaded file without re-encoding, and checking what came out.
 *
 * A copied picture can only start with a keyframe, so the part starts with the one at or before the asked
 * moment, and the SOUND STARTS THERE TOO. Both then begin at 0, nothing is hidden behind an MP4 edit list,
 * and a program that ignores edit lists shows the same as one that reads them. (Measured with the packets'
 * hashes: yt-dlp's own section has the picture 1.2…4.5 s off the sound when edit lists are ignored; this one
 * differs from the full download by less than two AAC frames, 46 ms.)
 *
 * How ffmpeg is asked, and why:
 *  - the same file twice: one input for the picture, one for the rest, each with its own seek;
 *  - the picture is sought INSIDE the keyframe's group, not at the keyframe: a seek to the keyframe itself lands
 *    on the one before (ffmpeg seeks three frames earlier when there are B-frames, and rounding does the rest);
 *    -itsoffset puts the keyframe back to 0;
 *  - the rest is sought at the keyframe's time, and -copypriorss 0 drops what begins before it;
 *  - the chapters are written anew (FFMETADATA): ffmpeg would keep one that ends where the part begins, 0 s long.
 *
 * FFmpeg is not always the build this was measured with. So every result is compared with the file it was cut from:
 * each stream has to begin and end with the same packets, as far from the picture's keyframe as there. A cut that
 * went wrong is an error with the numbers, never a file.
 */
import { rm, stat, writeFile } from 'node:fs/promises'
import { extendedPath } from '../args'
import { run } from '../run'
import type { Holes } from './plan'

/** A moment this close to a keyframe is that keyframe (timestamps are rounded to ms in Matroska). */
const NEAR = 0.002
/** So far from its place a stream of the cut may begin and end; or by one packet, where those are longer. */
const OFF = 0.1
/** So much is looked at from the beginning and before the end of a stretch; more of a stream that is not seen there. */
const LOOKS = [3, 120, Infinity]
/** The look at a beginning starts earlier: a seek in an Ogg file lands on the next page, and those are up to 5 s long. */
const BACK = 6
/** A file's streams and chapters; packets are read line by line. */
const MAX_PRINTED = 16 * 1024 * 1024

export interface CutTools {
  ffmpeg: string
  ffprobe: string
  signal?: AbortSignal
}

export interface CutInput extends CutTools {
  input: string
  /** Where the part is written. Only a finished and checked one stays there. */
  temp: string
  start: number
  end?: number
  /** Fetched in pieces: what the file does not have. */
  holes?: Holes
  /** A raw file put together from pieces that no ffmpeg step has rewritten: its WebM index points elsewhere. */
  raw?: boolean
}

/** `missing`: the pieces do not have all of the part, more of them are needed. */
export type CutResult = { key: number; size: number } | { missing: string }

interface Stream {
  index: number
  codec_type?: string
  codec_name?: string
  disposition?: { attached_pic?: number }
}
interface Probe {
  format?: { start_time?: string; duration?: string }
  streams?: Stream[]
  chapters?: Array<{ start_time?: string; end_time?: string; tags?: { title?: string } }>
}
/** Seconds from the beginning of the file's own time. */
interface Packet {
  stream: number
  pts: number
  dts: number
  length: number
  key: boolean
  /** Decoded and not shown (an MP4 edit list says so). */
  hidden: boolean
}

const t = (s: number): string => String(Math.round(s * 1e6) / 1e6)

export class CutError extends Error {
  constructor(
    message: string,
    readonly lines: string[] = []
  ) {
    super(message)
    this.name = 'CutError'
  }
}

async function exec(exe: string, args: string[], signal?: AbortSignal, out?: 'collect' | ((line: string) => void)): Promise<string> {
  const collect = out === 'collect'
  const r = await run({ exe, args, signal, collectStdout: collect, maxStdoutBytes: collect ? MAX_PRINTED : undefined, onStdoutLine: collect ? undefined : out, stderrLines: 40 }).done
  if (r.aborted) throw new CutError('stopped')
  if (r.code !== 0) throw new CutError(`${/ffprobe/i.test(exe) ? 'ffprobe' : 'ffmpeg'} ${r.tooMuch ? 'printed too much' : `exited with code ${r.code}`}`, r.stderrTail)
  return r.stdout
}

const probe = async (tools: CutTools, file: string, entries: string): Promise<Probe> =>
  JSON.parse(await exec(tools.ffprobe, ['-v', 'error', '-show_entries', entries, '-of', 'json', file], tools.signal, 'collect')) as Probe

/** The packets in these stretches ("from%to" in the file's time; of one stream), in file order. */
async function packets(tools: CutTools, file: string, zero: number, spans: string[], stream: number | undefined, each: (p: Packet) => void): Promise<void> {
  const only = stream === undefined ? [] : ['-select_streams', String(stream)]
  await exec(tools.ffprobe, ['-v', 'error', ...only, '-show_entries', 'packet=stream_index,pts_time,dts_time,duration_time,flags', '-read_intervals', spans.join(','), '-of', 'csv=p=0', file], tools.signal, (line) => {
    const [index, pts, dts, length, flags = ''] = line.split(',')
    const [p, d] = [Number(pts), Number(dts)]
    const at = (Number.isFinite(p) ? p : d) - zero
    if (Number.isFinite(at)) each({ stream: Number(index), pts: at, dts: Number.isFinite(d) ? d - zero : at, length: Number(length) || 0, key: flags.includes('K'), hidden: flags.includes('D') })
  })
}

const FFMPEG = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y']

/** The last keyframe at or before `at` and the first one after it (times from the file's own start). */
async function keysAround(tools: CutTools, file: string, video: number, zero: number, at: number): Promise<{ key?: number; next?: number }> {
  const from = t(Math.max(0, at + zero - 0.001))
  let key: number | undefined
  let next: number | undefined
  for (const span of [12, 40, 300]) {
    await packets(tools, file, zero, [`${from}%+${span}`], video, (p) => {
      if (!p.key) return
      if (p.pts <= at + NEAR) key = Math.max(key ?? p.pts, p.pts)
      else next = Math.min(next ?? p.pts, p.pts)
    })
    if (next !== undefined) break
  }
  return { key, next }
}

/** A moment inside the keyframe's group: a seek to it lands on the keyframe. */
const insideOf = (key: number, next: number | undefined): number => key + Math.min(0.5, (next === undefined ? 1 : next - key) / 2)

/* ------------------------------------------------------------------------------------ */
/* The command                                                                            */
/* ------------------------------------------------------------------------------------ */

export interface CutPlan {
  args: string[]
  /** Where the part really starts: the keyframe, or the asked moment when there is no picture. */
  key: number
}

/** The ffmpeg command. Pure. */
export function cutArgs(o: {
  input: string
  temp: string
  start: number
  end?: number
  video?: number
  key?: number
  next?: number
  streams: readonly Stream[]
  /** The part's chapters, see chapterFile(). */
  chapters?: string
  /** The cover picture, taken out of an MKV (there it has to be attached again). */
  cover?: { file: string; type: string; name: string }
}): CutPlan {
  const mp4 = /\.(?:mp4|m4a|m4v|mov)$/i.test(o.temp)
  const tail = ['-map_metadata', '0', '-map_chapters', o.chapters ? '2' : '-1']
  const end = (from: number): string[] => (o.end === undefined ? [] : ['-t', t(o.end - from)])
  const copy = ['-c', 'copy', '-copypriorss:a', '0', '-copypriorss:s', '0']
  const fast = mp4 ? ['-movflags', '+faststart'] : []
  if (o.video === undefined || o.key === undefined) {
    const at = t(o.start)
    const pic = o.streams.find((s) => s.disposition?.attached_pic)
    const cover = pic && (mp4 || /\.(?:mp3|flac)$/i.test(o.temp)) ? ['-map', `1:${pic.index}`, '-disposition:v:0', 'attached_pic'] : []
    const tags = /\.mp3$/i.test(o.temp) ? ['-id3v2_version', '3'] : []
    // Copied FLAC frames keep their numbers and the file the length of the whole; written anew it is as lossless.
    const codec = /\.flac$/i.test(o.temp) ? ['-c', 'copy', '-c:a', 'flac'] : ['-c', 'copy', '-copypriorss:a', '0']
    return { key: o.start, args: [...FFMPEG, '-ss', at, '-i', o.input, '-i', o.input, '-map', '0:a', ...cover, '-map_metadata', '0', '-map_chapters', '-1', ...end(o.start), ...codec, ...tags, ...fast, o.temp] }
  }
  const key = Math.max(0, o.key)
  const inside = insideOf(key, o.next)
  const attach = o.cover ? ['-attach', o.cover.file, '-metadata:s:t', `mimetype=${o.cover.type}`, '-metadata:s:t', `filename=${o.cover.name}`] : []
  return {
    key,
    args: [
      ...FFMPEG,
      '-itsoffset', t(inside - key), '-ss', t(inside), '-i', o.input,
      '-ss', t(key), '-i', o.input,
      ...(o.chapters ? ['-f', 'ffmetadata', '-i', o.chapters] : []),
      '-map', `0:${o.video}`, '-map', '1:a?', '-map', '1:s?', ...tail,
      ...end(key), ...copy, ...attach, ...fast, o.temp
    ]
  }
}

const escapeMeta = (s: string): string => s.replace(/[=;#\\\n]/g, (c) => `\\${c}`)

/**
 * The chapters that reach into [from, to), moved so that `from` is 0, as ffmpeg reads them. Undefined when at most
 * one is left: it covers the whole part and says nothing.
 */
export function chapterFile(chapters: ReadonlyArray<{ start: number; end: number; title?: string }>, from: number, to: number | undefined): string | undefined {
  const ms = (s: number): number => Math.round(s * 1000)
  const kept = chapters
    .map((c) => ({ title: c.title, start: Math.max(0, c.start - from), end: Math.min(c.end, to ?? Infinity) - from }))
    .filter((c) => c.end - c.start >= 0.5)
  if (kept.length < 2) return undefined
  // The end of the chapter before, too short to be kept, belongs to the first one.
  if (kept[0].start < 0.5) kept[0].start = 0
  return [';FFMETADATA1', ...kept.flatMap((c) => ['[CHAPTER]', 'TIMEBASE=1/1000', `START=${ms(c.start)}`, `END=${ms(c.end)}`, ...(c.title ? [`title=${escapeMeta(c.title)}`] : [])]), ''].join('\n')
}

/* ------------------------------------------------------------------------------------ */
/* The check                                                                              */
/* ------------------------------------------------------------------------------------ */

/** A stream as it begins and ends in a stretch of a file. Seconds in the file's own time. */
export interface Edge {
  kind: 'video' | 'audio' | 'subtitle'
  codec: string
  /** Its first and last packet; undefined when it has none there. */
  first?: number
  last?: number
  /** Where the last packet ends. */
  end?: number
  /** Length of a packet. */
  packet: number
  /** The first one in file order: what a player decodes first. */
  head?: { at: number; key: boolean; hidden: boolean }
}

const KINDS = ['video', 'audio', 'subtitle'] as const

/**
 * Both ends of [from, to) in a file that is `length` long (0: not known; `from` open: whatever comes first). Short looks,
 * however long the stretch is; longer ones for a stream that is not seen at both ends: sound that begins later, a picture
 * that changes every ten seconds.
 */
async function edgesOf(tools: CutTools, file: string, streams: readonly Stream[], o: { zero: number; from?: number; to?: number; length: number }): Promise<Edge[]> {
  const at = (s: number): string => t(Math.max(0, s + o.zero))
  const from = o.from ?? 0
  const till = Math.max(from, Math.min(o.to ?? Infinity, o.length))
  const begin = from > BACK ? at(from - BACK) : ''
  // Packets of one moment can be a second and more apart in a file (fragmented MP4): some seconds past the end. And
  // always an end: ffprobe takes an interval without one for anything.
  const finish = at((o.to ?? o.length + 100_000) + 5)
  const edges = new Map<number, Edge>()
  for (const s of streams) {
    const kind = KINDS.find((k) => k === s.codec_type)
    if (kind && !s.disposition?.attached_pic) edges.set(s.index, { kind, codec: s.codec_name ?? '', packet: 0 })
  }
  let open = [...edges.keys()]
  for (const look of LOOKS) {
    const tail = till - look
    const all = tail <= from + look
    const spans = all ? [`${begin}%${finish}`] : [`${begin}%${at(from + look)}`, `${at(tail)}%${finish}`]
    const seen = new Map<number, { early?: boolean; late?: boolean }>()
    for (const only of look === LOOKS[0] ? [undefined] : open) {
      await packets(tools, file, o.zero, spans, only, (p) => {
        const e = edges.get(p.stream)
        // Copied up to `to` is what is decoded before it: a picture shown later may come along (B-frames).
        if (!e || (o.from !== undefined && p.pts < o.from - NEAR) || (o.to !== undefined && p.dts >= o.to - NEAR)) return
        e.head ??= { at: p.pts, key: p.key, hidden: p.hidden }
        e.packet ||= p.length
        if (p.hidden) return
        e.first = Math.min(e.first ?? p.pts, p.pts)
        if (p.pts >= (e.last ?? p.pts)) Object.assign(e, { last: p.pts, end: p.pts + p.length })
        const s = seen.get(p.stream) ?? {}
        seen.set(p.stream, { early: s.early || p.pts < from + look, late: s.late || p.pts >= tail })
      })
    }
    open = open.filter((n) => edges.get(n)?.kind !== 'subtitle' && !(seen.get(n)?.early && seen.get(n)?.late))
    if (all || !open.length) break
  }
  return [...edges.values()]
}

const sec = (n: number | undefined): string => (n === undefined ? 'nothing' : `${Math.round(n * 1000) / 1000} s`)
const WORDS = { video: 'picture', audio: 'sound', subtitle: 'subtitles' }

/** What the pieces that were fetched do not have of [from, to); undefined when it is all there. */
export function lacking(source: readonly Edge[], holes: Holes, from: number, to: number | undefined): string | undefined {
  for (const e of source) {
    if (e.kind === 'subtitle') continue
    const more = holes.more.includes(e.kind)
    if (e.kind === 'audio' && holes.gap && (e.first === undefined ? more : e.first - from > Math.max(OFF, e.packet * 1.1))) return `the sound begins at ${sec(e.first)} instead of ${sec(from)}`
    if (more && to !== undefined && !((e.end ?? 0) >= to - 0.25)) return `the ${WORDS[e.kind]} ends at ${sec(e.end)} instead of ${sec(to)}`
  }
  return undefined
}

/**
 * What is wrong with a cut, in numbers; nothing when every stream that is in the part begins and ends with the packets
 * it has in the source, seen from the picture's keyframe (`key` there). "Each stream within 0.1 s of the picture" would
 * refuse sound that begins later, or is over, in the video itself.
 */
export function faults(source: readonly Edge[], made: readonly Edge[], key: number): string[] {
  const out: string[] = []
  let zero = 0
  const picture = source.find((e) => e.kind === 'video')
  if (picture) {
    const p = made.find((e) => e.kind === 'video')
    if (!p?.head) return ['the picture is missing']
    if (!p.head.key || p.head.hidden) out.push(`the picture begins with ${p.head.key ? 'a hidden keyframe' : 'no keyframe'}`)
    const frame = Math.min(OFF, p.packet || 0.04)
    // Where pictures come after the keyframe and are shown before it (HEVC), the first of those is at 0.
    if (!(Math.abs(p.first ?? NaN) <= frame / 2 + NEAR)) out.push(`the picture begins at ${sec(p.first)} instead of 0`)
    zero = p.head.at
    const [wanted, got] = [(picture.last ?? NaN) - key, (p.last ?? NaN) - zero]
    // A few pictures more or less: what is decoded before the end is not what is shown before it.
    if (!(Math.abs(got - wanted) <= Math.max(0.5, 9 * frame))) out.push(`the last picture is at ${sec(got)} instead of ${sec(wanted)}`)
  }
  const free = made.filter((e) => e.kind !== 'video')
  for (const s of source) {
    if (s.kind === 'video' || s.first === undefined || s.last === undefined) continue
    const near = Math.max(OFF, s.packet * 1.1)
    const want = [s.first - key, s.last - key]
    const same = (e: Edge): boolean => e.kind === s.kind && e.codec === s.codec && e.first !== undefined
    const ends = (e: Edge): number[] => [(e.first ?? NaN) - zero, (e.last ?? NaN) - zero]
    const at = free.findIndex((e) => same(e) && (s.kind === 'subtitle' || ends(e).every((x, n) => Math.abs(x - want[n]) <= near)))
    if (at >= 0) free.splice(at, 1)
    else out.push(`${WORDS[s.kind]} (${s.codec}): ${free.filter(same).map((e) => ends(e).map(sec).join(' to ')).join(', ') || 'missing'} instead of ${want.map(sec).join(' to ')}`)
  }
  return out
}

/* ------------------------------------------------------------------------------------ */

/** Windows' 260 characters, with room for the names made here: ffmpeg passes them only like this. */
const named = (path: string): string => (path.length > 235 ? extendedPath(path) : path)

/** Cuts [start, end) out of `input` into `temp` and checks it. Throws a CutError for anything but a right one. */
export async function cutClip(i: CutInput): Promise<CutResult> {
  const temp = named(i.temp)
  const ext = /\.[^.\\/]+$/.exec(temp)?.[0] ?? ''
  const scratch: string[] = []
  /** "<name>.temp.mp4" → "<name>.temp<tail>" */
  const side = (tail: string): string => {
    const p = temp.slice(0, temp.length - ext.length) + tail
    scratch.push(p)
    return p
  }
  let input = named(i.input)
  let done = false
  try {
    if (i.raw) {
      // Read once from the front (that needs no index) and written with an index of its own.
      const tidy = side(`.temp${ext}`)
      await exec(i.ffmpeg, [...FFMPEG, '-i', input, '-map', '0', '-dn', '-c', 'copy', tidy], i.signal)
      input = tidy
    }
    const p = await probe(i, input, 'format=start_time,duration:stream=index,codec_type,codec_name:stream_disposition=attached_pic:chapter=start_time,end_time:chapter_tags=title')
    const streams = p.streams ?? []
    const zero = Number(p.format?.start_time) || 0
    const picture = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic)
    let { key, next } = picture ? await keysAround(i, input, picture.index, zero, i.start) : {}
    const gap = i.holes?.gap
    // In the middle: the times of a playlist drift, but the part's first piece is never as far off as the gap is long.
    if (picture && gap && (key === undefined || key < (gap[0] + gap[1]) / 2)) return { missing: 'the part’s first piece does not begin with a keyframe' }
    if (picture && key === undefined) {
      // Nothing before a file's first keyframe can be shown: the part begins there.
      if (next === undefined) throw new CutError('the picture has no keyframe')
      ;({ key, next } = await keysAround(i, input, picture.index, zero, next))
    }
    const from = key ?? i.start
    const source = await edgesOf(i, input, streams.filter((s) => s === picture || s.codec_type !== 'video'), { zero, from, to: i.end, length: Number(p.format?.duration) || 0 })
    const missing = i.holes && lacking(source, i.holes, from, i.end)
    if (missing) return { missing }
    if (!source.some((e) => e.first !== undefined)) throw new CutError('nothing is there at that moment')

    const meta = picture && chapterFile((p.chapters ?? []).map((c) => ({ start: Number(c.start_time) - zero, end: Number(c.end_time) - zero, title: c.tags?.title })), from, i.end)
    const chapters = meta ? side('.info') : undefined
    if (meta && chapters) await writeFile(chapters, meta, 'utf8')
    const pic = streams.find((s) => s.disposition?.attached_pic)
    let cover: Parameters<typeof cutArgs>[0]['cover']
    if (pic && picture && /^\.mkv$/i.test(ext)) {
      const type = pic.codec_name === 'png' || pic.codec_name === 'webp' ? pic.codec_name : 'jpg'
      cover = { file: side(`.${type}`), type: `image/${type === 'jpg' ? 'jpeg' : type}`, name: `cover.${type}` }
      await exec(i.ffmpeg, [...FFMPEG, '-i', input, '-map', `0:${pic.index}`, '-c', 'copy', '-f', 'image2', '-update', '1', cover.file], i.signal)
    }
    const c = cutArgs({ input, temp, start: i.start, end: i.end, video: picture?.index, key, next, streams, chapters, cover })
    await exec(i.ffmpeg, c.args, i.signal)

    const wrong = faults(source, await madeEdges(i, temp, source.reduce((n, e) => Math.max(n, (e.last ?? 0) - from), 0)), from)
    if (wrong.length) throw new CutError('the cut is not what it should be', wrong)
    const size = (await stat(temp)).size
    done = true
    return { key: c.key, size }
  } finally {
    for (const f of done ? scratch : [...scratch, temp]) await rm(f, { force: true }).catch(() => {})
  }
}

/** The streams of a finished file; `length`: as long as it should be, or what its header says. */
export async function madeEdges(tools: CutTools, file: string, length?: number): Promise<Edge[]> {
  const p = await probe(tools, file, 'format=duration:stream=index,codec_type,codec_name:stream_disposition=attached_pic')
  return edgesOf(tools, file, p.streams ?? [], { zero: 0, length: length ?? (Number(p.format?.duration) || 0) })
}

/**
 * The same for sound that yt-dlp's ExtractAudio cut while it rewrote it (args.ts). The file it came from is gone: what
 * is known is that the part begins at 0 and how long it may be.
 */
export async function checkSound(i: CutTools & { file: string; start: number; end?: number; holes?: Holes }): Promise<CutResult> {
  const file = named(i.file)
  const s = (await madeEdges(i, file)).find((e) => e.kind === 'audio')
  const length = i.end === undefined ? undefined : i.end - i.start
  const near = Math.max(OFF, (s?.packet ?? 0) * 1.1)
  const numbers = `the sound is at ${sec(s?.first)} to ${sec(s?.end)} instead of 0 to ${length === undefined ? 'its end' : sec(length)}`
  const begins = Math.abs(s?.first ?? NaN) <= near
  // Sound that is over before the part ends is as short in the video, unless there are more pieces of it.
  if ((i.holes?.gap && !begins) || (i.holes?.more.includes('audio') && length !== undefined && !((s?.end ?? 0) >= length - 0.25))) return { missing: numbers }
  if (!begins || (length !== undefined && !((s?.end ?? NaN) <= length + near + 0.1))) throw new CutError('the cut is not what it should be', [numbers])
  return { key: i.start, size: (await stat(file)).size }
}

/* ------------------------------------------------------------------------------------ */
/* Subtitles next to the video                                                            */
/* ------------------------------------------------------------------------------------ */

/** "00:01:02,345" / "01:02.345" → seconds. */
const cueTime = (s: string): number => s.trim().replace(',', '.').split(':').reduce((n, x) => n * 60 + Number(x), 0)

/**
 * The cues of an .srt or .vtt file that fall into [from, to), moved so that `from` is 0; a cue that is already
 * on the screen at `from` starts with the video. .srt cues are numbered anew.
 */
export function shiftCues(text: string, from: number, to: number | undefined, kind: 'srt' | 'vtt'): string {
  const stamp = (s: number): string => {
    const ms = Math.max(0, Math.round(s * 1000))
    const p = (n: number, w = 2): string => String(n).padStart(w, '0')
    return `${p(Math.floor(ms / 3_600_000))}:${p(Math.floor(ms / 60_000) % 60)}:${p(Math.floor(ms / 1000) % 60)}${kind === 'srt' ? ',' : '.'}${p(ms % 1000, 3)}`
  }
  const out: string[] = []
  let n = 0
  for (const block of text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/)) {
    const lines = block.split('\n')
    const at = lines.findIndex((l) => l.includes('-->'))
    if (at < 0) {
      if (kind === 'vtt' && block.trim()) out.push(block.trim())
      continue
    }
    const m = /^\s*([\d:.,]+)\s*-->\s*([\d:.,]+)(.*)$/.exec(lines[at])
    if (!m) continue
    const a = cueTime(m[1]) - from
    const b = cueTime(m[2]) - from
    if (!(b > 0.05) || (to !== undefined && a >= to - from)) continue
    const time = `${stamp(a)} --> ${stamp(to === undefined ? b : Math.min(b, to - from))}${m[3]}`
    out.push([...(kind === 'srt' ? [String(++n)] : lines.slice(0, at)), time, ...lines.slice(at + 1)].join('\n').trimEnd())
  }
  return out.length ? `${out.join('\n\n')}\n` : ''
}

/**
 * The pieces a media file or stream is made of, and which of them a part of the video needs. Pure.
 *
 * YouTube serves each format as one file with its index at the very front: a `sidx` box in MP4 (after
 * `ftyp` and `moov`), the Cues in WebM (before the first Cluster). Each entry is a piece that starts with
 * a keyframe, with its bytes and its time. (Measured: 715…1325 bytes of header and index for a 4:23
 * video, pieces of 3…7 s, sound in pieces of 10 s.)
 *
 * A server wrote what is read here: whatever does not add up counts as "no index", it never throws.
 */

/** Times are seconds from the stream's first piece: every tool shifts a file to its own start. */
export interface Piece {
  time: number
  duration: number
}

export interface BytePiece extends Piece {
  /** First and last byte. */
  start: number
  end: number
}

export interface FileIndex {
  /** Last byte of what comes before the media (the index itself is left out of an MP4: its offsets would be wrong). */
  headEnd: number
  pieces: BytePiece[]
}

/** `need`: so many bytes from the start of the file are needed to tell. Undefined: no index there. */
export type IndexResult = FileIndex | { need: number } | undefined

/** `fileSize`: when the page says it. */
export function readIndex(buf: Buffer, ext: string, fileSize = Infinity): IndexResult {
  const found = ext === 'webm' ? readCues(buf, fileSize) : readSidx(buf)
  if (!found) return undefined
  if ('need' in found) return Number.isSafeInteger(found.need) ? found : undefined
  let after = found.headEnd
  for (const p of found.pieces) {
    if (!Number.isSafeInteger(p.start) || !Number.isSafeInteger(p.end) || p.start <= after || p.end < p.start || p.end >= fileSize || !(p.time >= 0) || !(p.duration >= 0)) return undefined
    after = p.end
  }
  return found
}

/** First and last piece that overlap [from, to). Undefined when none does. */
export function covering(pieces: readonly Piece[], from: number, to: number): [first: number, last: number] | undefined {
  let first = -1
  let last = -1
  pieces.forEach((p, i) => {
    if (p.time + p.duration > from && p.time < to) {
      if (first < 0) first = i
      last = i
    }
  })
  return first < 0 ? undefined : [first, last]
}

/* ------------------------------------------------------------------------------------ */
/* MP4: ISO/IEC 14496-12 sidx                                                             */
/* ------------------------------------------------------------------------------------ */

function readSidx(buf: Buffer): IndexResult {
  let p = 0
  let headEnd: number | undefined
  while (p + 8 <= buf.length) {
    let size = buf.readUInt32BE(p)
    const type = buf.toString('latin1', p + 4, p + 8)
    let head = 8
    if (size === 1) {
      if (p + 16 > buf.length) return { need: p + 16 }
      size = Number(buf.readBigUInt64BE(p + 8))
      head = 16
    }
    // The media came first (a plain MP4, or no index), or something that is no MP4.
    if (size < head || type === 'moof' || type === 'mdat') return undefined
    // A file made of pieces has a moov of 1 KiB; one with the tables of a whole video in it has no index of pieces.
    if (type === 'moov' && size > 64 * 1024) return undefined
    if (type === 'moov') headEnd = p + size - 1
    if (type === 'sidx') {
      if (headEnd === undefined) return undefined
      if (p + size > buf.length) return { need: p + size }
      return sidxPieces(buf.subarray(p + head, p + size), p + size, headEnd)
    }
    p += size
  }
  return { need: Math.max(buf.length + 1, p + 8) }
}

/** `b`: the box without its header. `after`: the first byte after the box (offsets count from there). */
function sidxPieces(b: Buffer, after: number, headEnd: number): FileIndex | undefined {
  const wide = b.length > 0 && b[0] !== 0
  // version and flags, reference, timescale; earliest time and offset of the first piece (wide: 8 bytes each); count; 12 bytes each
  const table = wide ? 32 : 24
  if (b.length < table) return undefined
  const timescale = b.readUInt32BE(8)
  const count = b.readUInt16BE(table - 2)
  if (!timescale || !count || b.length < table + count * 12) return undefined
  const pieces: BytePiece[] = []
  let at = after + (wide ? Number(b.readBigUInt64BE(20)) : b.readUInt32BE(16))
  let t = 0
  for (let q = table; q < table + count * 12; q += 12) {
    const size = b.readUInt32BE(q)
    if (size >= 0x80000000) return undefined // it points at another index, not at media
    const duration = b.readUInt32BE(q + 4) / timescale
    pieces.push({ start: at, end: at + size - 1, time: t, duration })
    at += size
    t += duration
  }
  return { headEnd, pieces }
}

/* ------------------------------------------------------------------------------------ */
/* WebM: EBML, RFC 8794 / RFC 9559                                                        */
/* ------------------------------------------------------------------------------------ */

const EBML = 0x1a45dfa3
const SEGMENT = 0x18538067
const INFO = 0x1549a966
const TIMESTAMP_SCALE = 0x2ad7b1
const CUES = 0x1c53bb6b
const CUE_POINT = 0xbb
const CUE_TIME = 0xb3
const CUE_TRACK_POSITIONS = 0xb7
const CUE_CLUSTER_POSITION = 0xf1
const CLUSTER = 0x1f43b675

interface El {
  id: number
  at: number
  data: number
  /** Undefined: unknown size (a live file). */
  size?: number
}

function vint(b: Buffer, p: number, keepMarker: boolean): { value: number; length: number; unknown: boolean } | undefined {
  if (p >= b.length) return undefined
  const first = b[p]
  let length = 1
  while (length <= 8 && !(first & (0x80 >> (length - 1)))) length++
  if (length > 8 || p + length > b.length) return undefined
  let value = keepMarker ? first : first & (0xff >> length)
  let unknown = !keepMarker && value === 0xff >> length
  for (let i = 1; i < length; i++) {
    value = value * 256 + b[p + i]
    if (b[p + i] !== 0xff) unknown = false
  }
  return { value, length, unknown }
}

function element(b: Buffer, p: number): El | undefined {
  const id = vint(b, p, true)
  const size = id && vint(b, p + id.length, false)
  return id && size ? { id: id.value, at: p, data: p + id.length + size.length, size: size.unknown ? undefined : size.value } : undefined
}

function* children(b: Buffer, from: number, to: number): Generator<El & { size: number }> {
  for (let p = from; p < to; ) {
    const e = element(b, p)
    if (!e || e.size === undefined || e.data + e.size > to) return
    yield { ...e, size: e.size }
    p = e.data + e.size
  }
}

/** An EBML integer has at most 8 bytes; NaN for anything longer. */
const uint = (b: Buffer, e: { data: number; size: number }): number => (e.size > 8 ? NaN : b.subarray(e.data, e.data + e.size).reduce((n, x) => n * 256 + x, 0))

function readCues(b: Buffer, fileSize: number): IndexResult {
  const head = element(b, 0)
  if (!head) return b.length < 64 ? { need: 64 } : undefined
  if (head.id !== EBML || head.size === undefined) return undefined
  const seg = element(b, head.data + head.size)
  if (!seg) return { need: head.data + head.size + 16 }
  if (seg.id !== SEGMENT) return undefined
  const end = seg.size === undefined ? fileSize : Math.min(fileSize, seg.data + seg.size)
  let scale = 1_000_000
  let cues: Array<{ time: number; start: number }> | undefined
  let p = seg.data
  for (;;) {
    const e = element(b, p)
    if (!e) return { need: Math.max(b.length + 1, p + 16) }
    if (e.id === CLUSTER) break
    if (e.size === undefined) return undefined
    const next = e.data + e.size
    if (next > b.length) return { need: next + 16 }
    if (e.id === INFO) for (const c of children(b, e.data, next)) if (c.id === TIMESTAMP_SCALE) scale = uint(b, c)
    if (e.id === CUES) {
      cues = []
      for (const point of children(b, e.data, next)) {
        if (point.id !== CUE_POINT) continue
        let time: number | undefined
        let at: number | undefined
        for (const c of children(b, point.data, point.data + point.size)) {
          if (c.id === CUE_TIME) time = uint(b, c)
          if (c.id === CUE_TRACK_POSITIONS) for (const x of children(b, c.data, c.data + c.size)) if (x.id === CUE_CLUSTER_POSITION) at = uint(b, x)
        }
        if (time !== undefined && at !== undefined) cues.push({ time: (time * scale) / 1e9, start: seg.data + at })
      }
    }
    p = next
  }
  if (!cues?.length) return undefined
  // One entry per Cluster, in file order.
  cues.sort((x, y) => x.start - y.start || x.time - y.time)
  const starts = cues.filter((c, i) => i === 0 || c.start !== cues[i - 1].start)
  if (starts[0].start !== p) return undefined
  const t0 = starts[0].time
  return {
    headEnd: p - 1,
    pieces: starts.map((c, i) => ({
      start: c.start,
      end: (starts[i + 1]?.start ?? end) - 1,
      time: c.time - t0,
      duration: (starts[i + 1]?.time ?? Infinity) - c.time
    }))
  }
}

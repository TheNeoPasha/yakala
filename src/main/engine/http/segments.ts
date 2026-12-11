/**
 * Segment bookkeeping for multi-connection downloads (pure, unit-tested).
 *
 * A segment is the inclusive byte range [start, end]. `pos` is the next byte a connection
 * will fetch (advanced *before* the write is issued, so a split can never overlap bytes in
 * flight); `written` is the next byte not yet confirmed on disk (what resume state stores).
 */

export interface Segment {
  start: number
  end: number
  pos: number
  written: number
  /** Worker id currently downloading it; undefined = free for anyone. */
  owner?: number
  /** After a resume that the server cannot vouch for: this many bytes before `pos` are fetched again and compared. */
  verify?: number
  /** An idle connection has asked the server for its upper half (see proposeSplit). */
  splitting?: boolean
  /** Its owner waits for the server's answer: nobody brings it yet (see joinNext). */
  asked?: boolean
}

/** A take-over that has been asked for but not carried out yet. */
export interface Split {
  victim: Segment
  /** First byte asked for. */
  at: number
  /** The victim's end when it was asked. */
  end: number
}

export const KiB = 1024
export const MiB = 1024 * 1024

/** Splits [0, size) into `n` near-equal segments. */
export function splitEqual(size: number, n: number): Segment[] {
  const count = Math.max(1, Math.min(n, size))
  const base = Math.floor(size / count)
  const out: Segment[] = []
  let start = 0
  for (let i = 0; i < count; i++) {
    const end = i === count - 1 ? size - 1 : start + base - 1
    out.push({ start, end, pos: start, written: start })
    start = end + 1
  }
  return out
}

/**
 * Divides the largest pieces until there are `n`, none below `minPiece`: for a download that goes on with fewer of
 * them than it may have connections. Nobody has asked for them yet, so nothing is at stake (see joinNext).
 */
export function divide(segments: Segment[], n: number, minPiece: number, align = 4 * KiB): void {
  while (segments.length < n) {
    const v = segments.reduce((a, b) => (remaining(b) > remaining(a) ? b : a))
    if (remaining(v) < 2 * minPiece) return
    const at = middle(v, minPiece, align)
    segments.push({ start: at, end: v.end, pos: at, written: at })
    v.end = at - 1
  }
}

/** Number of connections to open for a file of `size` bytes. */
export function connectionCount(size: number, maxConnections: number, opts: { threshold: number; unit: number }): number {
  if (size < opts.threshold) return 1
  return Math.max(1, Math.min(maxConnections, Math.ceil(size / opts.unit)))
}

export function remaining(s: Segment): number {
  return Math.max(0, s.end - s.pos + 1)
}

export function isComplete(s: Segment): boolean {
  return s.written > s.end
}

/** Work nobody does right now, for an idle connection (assigns the owner). */
export function takeFree(segments: readonly Segment[], worker: number): Segment | undefined {
  for (const s of segments) {
    if (s.owner === undefined && s.pos <= s.end) {
      s.owner = worker
      return s
    }
  }
  return undefined
}

/**
 * Dynamic segmentation keeps every connection busy to the end: an idle one takes over the upper half of
 * the largest segment someone else is downloading, if that remainder is at least `2 × minPiece`. This
 * only says where; the victim goes on undisturbed until the server has answered for that half
 * (commitSplit). A link that gives no further request (it has expired, it works once) thus loses nothing.
 */
export function proposeSplit(segments: readonly Segment[], worker: number, minPiece: number, align = 4 * KiB): Split | undefined {
  let victim: Segment | undefined
  let best = 0
  for (const s of segments) {
    if (s.owner === undefined || s.owner === worker || s.splitting) continue
    const r = remaining(s)
    if (r > best) {
      best = r
      victim = s
    }
  }
  if (!victim || best < 2 * minPiece) return undefined
  return { victim, at: middle(victim, minPiece, align), end: victim.end }
}

function middle(s: Segment, minPiece: number, align: number): number {
  const at = s.pos + Math.floor(remaining(s) / 2)
  const aligned = Math.ceil(at / align) * align
  // Alignment is a nicety; never at the cost of leaving either side below minPiece.
  return aligned - s.pos >= minPiece && s.end - aligned + 1 >= minPiece ? aligned : at
}

/**
 * Carries a split out: shrinks the victim and adds the new segment. The victim went on meanwhile: when it
 * is past the middle by now the rest is halved again, as long as at most `maxSkip` bytes of the answer
 * have to be thrown away for it. Undefined: not worth it any more.
 */
export function commitSplit(segments: Segment[], split: Split, worker: number, minPiece: number, maxSkip: number, align = 4 * KiB): Segment | undefined {
  const v = split.victim
  if (v.end !== split.end) return undefined
  let at = split.at
  if (v.pos > at) {
    if (remaining(v) < 2 * minPiece) return undefined
    at = middle(v, minPiece, align)
    if (at - split.at > maxSkip) return undefined
  }
  const taken: Segment = { start: at, end: v.end, pos: at, written: at, owner: worker }
  v.end = at - 1
  segments.push(taken)
  return taken
}

/**
 * The segment right behind `seg`, when nobody brings it and nothing of it is there: joined to `seg`, so
 * that the running answer (which reaches to byte `cover`) is simply read on. This is how a link that
 * serves a single request is downloaded over that one: its stream is never given up for a piece that
 * somebody has only asked for.
 */
export function joinNext(segments: Segment[], seg: Segment, cover: number): boolean {
  const i = segments.findIndex((s) => s.start === seg.end + 1)
  if (i < 0) return false
  const n = segments[i]
  if ((n.owner !== undefined && !n.asked) || n.pos !== n.start || n.written !== n.start || cover < n.end) return false
  seg.end = n.end
  segments.splice(i, 1)
  // Whoever still waits for an answer for it, or for its half, finds nothing left of it.
  n.end = n.start - 1
  return true
}

/** Marks what a resume has to compare: up to `bytes` of the finished stretch right before each resume point. */
export function markForCheck(segments: readonly Segment[], bytes: number): void {
  let floor = 0
  for (const s of segments) {
    const back = Math.min(bytes, s.pos - floor)
    if (back > 0) s.verify = back
    floor = s.end + 1
  }
}

/** Bytes confirmed on disk across all segments of a file of `size` bytes. */
export function confirmedBytes(segments: readonly Segment[], size: number): number {
  let missing = 0
  for (const s of segments) missing += Math.max(0, s.end - s.written + 1)
  return Math.max(0, size - missing)
}

/** Unfinished parts as persisted resume state. */
export function pendingRanges(segments: readonly Segment[]): { start: number; end: number; pos: number }[] {
  return segments
    .filter((s) => s.written <= s.end)
    .map((s) => ({ start: s.start, end: s.end, pos: s.written }))
    .sort((a, b) => a.start - b.start)
}

/**
 * Validates persisted ranges against the file size; returns fresh segments or undefined
 * when anything is inconsistent (overlaps, out of bounds …).
 */
export function restoreSegments(ranges: unknown, size: number): Segment[] | undefined {
  if (!Array.isArray(ranges)) return undefined
  const out: Segment[] = []
  for (const r of ranges) {
    if (typeof r !== 'object' || r === null) return undefined
    const { start, end, pos } = r as Record<string, unknown>
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || !Number.isSafeInteger(pos)) return undefined
    const s = start as number
    const e = end as number
    const p = pos as number
    if (s < 0 || e >= size || s > e || p < s || p > e + 1) return undefined
    if (p <= e) out.push({ start: s, end: e, pos: p, written: p })
  }
  out.sort((a, b) => a.start - b.start)
  for (let i = 1; i < out.length; i++) if (out[i].start <= out[i - 1].end) return undefined
  return out
}

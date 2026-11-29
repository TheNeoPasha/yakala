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

/**
 * Work for an idle connection: first any free unfinished segment; otherwise take over the
 * upper half of the largest segment someone else is downloading, if that remainder is at
 * least `2 × minPiece` (dynamic segmentation: it keeps every connection busy to the end).
 * Mutates `segments` (assigns owner, shrinks the victim, appends the new segment).
 */
export function takeWork(segments: Segment[], worker: number, minPiece: number, align = 4 * KiB): Segment | undefined {
  for (const s of segments) {
    if (s.owner === undefined && s.pos <= s.end) {
      s.owner = worker
      return s
    }
  }
  let victim: Segment | undefined
  let best = 0
  for (const s of segments) {
    if (s.owner === undefined || s.owner === worker) continue
    const r = remaining(s)
    if (r > best) {
      best = r
      victim = s
    }
  }
  if (!victim || best < 2 * minPiece) return undefined
  let at = victim.pos + Math.floor(best / 2)
  const aligned = Math.ceil(at / align) * align
  // Alignment is a nicety; never at the cost of leaving either side below minPiece.
  if (aligned - victim.pos >= minPiece && victim.end - aligned + 1 >= minPiece) at = aligned
  const stolen: Segment = { start: at, end: victim.end, pos: at, written: at, owner: worker }
  victim.end = at - 1
  segments.push(stolen)
  return stolen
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

/** What the two time fields of "Bir kısmını indir" say. Pure, so it is unit-tested without React. */
import { CLIP_MIN_SECONDS, coerceClip, formatClipTime, parseClipTime } from '../../../../shared/clip'
import type { Chapter, ClipRange } from '../../../../shared/types'

export interface ClipState {
  open: boolean
  /** As written in the fields. */
  start: string
  end: string
}

/** A usable part, nothing (the whole video), or why not. */
export interface ClipReading {
  range?: ClipRange
  error?: 'time' | 'order' | 'late'
  /** Which field the error belongs to. */
  field?: 'start' | 'end'
}

/** Closed, and all of the video once it is opened. */
export const closedClip = (duration: number | undefined): ClipState => ({ open: false, start: '0:00', end: duration ? formatClipTime(Math.floor(duration)) : '' })

export function readClip(s: ClipState, duration: number, chapters: readonly Chapter[] = []): ClipReading {
  if (!s.open) return {}
  const start = parseClipTime(s.start)
  const end = parseClipTime(s.end)
  if (start === undefined) return { error: 'time', field: 'start' }
  if (end === undefined) return { error: 'time', field: 'end' }
  if (start >= duration - CLIP_MIN_SECONDS + 0.001) return { error: 'late', field: 'start' }
  // The length is shown in whole seconds ("12:34" for 754.3 s): that much past the end is the end.
  if (end > Math.ceil(duration)) return { error: 'late', field: 'end' }
  if (!coerceClip({ start, end })) return { error: 'order', field: 'end' }
  // Up to the last second shown is up to the end.
  const toEnd = end >= Math.floor(duration)
  if (start === 0 && toEnd) return {}
  const chapter = chapters.find((c) => Math.abs(c.start - start) < 0.5 && Math.abs(Math.min(c.end, duration) - end) < 1)
  return { range: { start, ...(toEnd ? {} : { end }), ...(chapter ? { chapter: chapter.title } : {}) } }
}

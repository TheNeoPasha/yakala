/**
 * A part of a video ("Bir kısmını indir"): times, labels, file names, size estimates. Pure: shared by the
 * main process, the window and the tests. No Node or DOM imports.
 */
import type { ClipRange } from './types'

/** Shorter parts are not offered: a video part starts on a keyframe anyway. */
export const CLIP_MIN_SECONDS = 1
/** Sanity cap for any time (10 days). */
const MAX_SECONDS = 864_000

const ms = (s: number): number => Math.round(s * 1000) / 1000

/**
 * What a person writes into a time field → seconds. "80" is seconds, "1:20" and "1:02:03" are clock times. Without
 * a colon a dot and a comma separate like one ("1.20", "1,20", "1,5" is 1:05): Turkish clocks and our file names
 * have the dot, the number pad of a Turkish keyboard the comma. A fraction of a second needs a colon before it:
 * "1:20,5" or "1:20.5". Undefined for anything else; minutes and seconds after a larger unit must be below 60.
 */
export function parseClipTime(text: string): number | undefined {
  const typed = text.trim()
  const time = typed.includes(':') ? typed.replace(/,(?=\d+$)/, '.') : typed.replace(/[.,]/g, ':')
  const m = /^(?:(?:(\d{1,3}):)?(\d{1,4}):)?(\d{1,6})(?:\.(\d{1,3}))?$/.exec(time)
  if (!m) return undefined
  const [h, min, s] = [m[1], m[2], m[3]].map((x) => (x === undefined ? undefined : Number(x)))
  if (min !== undefined && ((s as number) > 59 || m[3].length > 2)) return undefined
  if (h !== undefined && ((min as number) > 59 || m[2].length > 2)) return undefined
  const total = (h ?? 0) * 3600 + (min ?? 0) * 60 + (s as number) + (m[4] ? Number(`0.${m[4]}`) : 0)
  return total <= MAX_SECONDS ? ms(total) : undefined
}

/** 80 → "1:20", 3723 → "1:02:03", 80.5 → "1:20,5". `sep` '.' for file names ("1.20"). */
export function formatClipTime(seconds: number, sep: ':' | '.' = ':'): string {
  const t = Math.max(0, ms(seconds))
  const whole = Math.floor(t)
  const h = Math.floor(whole / 3600)
  const m = Math.floor((whole % 3600) / 60)
  const s = whole % 60
  const pad = (x: number): string => String(x).padStart(2, '0')
  const frac = Math.round((t - whole) * 1000)
  const tail = frac ? `,${String(frac).padStart(3, '0').replace(/0+$/, '')}` : ''
  return (h > 0 ? `${h}${sep}${pad(m)}${sep}${pad(s)}` : `${m}${sep}${pad(s)}`) + tail
}

/** The end in seconds: as asked, never past the end of the video; undefined when neither is known. */
export function clipEnd(c: ClipRange, duration?: number): number | undefined {
  if (c.end === undefined) return duration
  return duration === undefined ? c.end : Math.min(c.end, duration)
}

export function clipLength(c: ClipRange, duration?: number): number | undefined {
  const end = clipEnd(c, duration)
  return end === undefined ? undefined : Math.max(0, ms(end - c.start))
}

/** Start and end as text. The end of the video is shown in whole seconds, as its length is everywhere. */
export function clipTimes(c: ClipRange, duration?: number, sep: ':' | '.' = ':'): [start: string, end: string | undefined] {
  const end = clipEnd(c, duration)
  return [formatClipTime(c.start, sep), end === undefined ? undefined : formatClipTime(end === duration ? Math.floor(end) : end, sep)]
}

/** "1:20–1:50" for the list and the dialog; "1:20–" when the end is not known. */
export function clipLabel(c: ClipRange, duration?: number): string {
  const [start, end] = clipTimes(c, duration)
  return `${start}–${end ?? ''}`
}

/** Rough share of the bytes a part comes to: video starts up to one keyframe distance early (2.5 s on average). */
export function clipBytes(bytes: number | undefined, duration: number | undefined, c: ClipRange | undefined, video: boolean): number | undefined {
  if (!bytes || !c) return bytes
  const len = clipLength(c, duration)
  if (!duration || len === undefined) return undefined
  return Math.min(bytes, Math.round((bytes * Math.min(duration, len + (video ? Math.min(2.5, c.start) : 0))) / duration))
}

/** A chapter's title as it is shown and becomes a file name: one line, nothing that turns text around, no half of an emoji at its end. */
export const chapterTitle = (v: unknown): string =>
  typeof v === 'string'
    ? v
        .replace(/[\u202A-\u202E\u2066-\u2069]/g, '')
        .replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ')
        .trim()
        .slice(0, 200)
        .replace(/[\uD800-\uDBFF]$/, '')
        .trimEnd()
    : ''

/** Validated copy of what a caller sent; undefined when it is not a usable range. */
export function coerceClip(v: unknown): ClipRange | undefined {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return undefined
  const o = v as Record<string, unknown>
  const num = (x: unknown): number | undefined => (typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= MAX_SECONDS ? ms(x) : undefined)
  const start = num(o.start)
  const end = o.end === undefined || o.end === null ? undefined : num(o.end)
  if (start === undefined || ((o.end ?? undefined) !== undefined && end === undefined)) return undefined
  if (end !== undefined && ms(end - start) < CLIP_MIN_SECONDS) return undefined
  const c: ClipRange = { start }
  if (end !== undefined) c.end = end
  const chapter = chapterTitle(o.chapter)
  if (chapter) c.chapter = chapter
  if (o.whole === true) c.whole = true
  return c
}

/** Same part or not: the chapter it was picked from and what the person was told do not matter. */
export const clipKey = (c: ClipRange | undefined): string => (c ? `${ms(c.start)}-${c.end === undefined ? '' : ms(c.end)}` : '')

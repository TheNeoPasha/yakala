/**
 * The last piece of a DASH video does not come: is there one?
 *
 * Many manifests do not name the pieces. yt-dlp divides the length of the video by that of a piece and rounds up, as players do. The
 * sound mostly goes on for some milliseconds after the picture: a video of 60.02 s in pieces of a second has a 61st piece then, and
 * no site has that. What is told then, is said by the finished file: does it go on to the end that the site names?
 */
import type { Edge } from './clip/cut'

/** So much (s) may be lacking at the end: the length that a site names is often rounded to seconds, and nobody would miss more. */
const NEAR = 0.55

/** The length that a DASH manifest names (s). */
export function manifestLength(text: string): number | undefined {
  const m = /\bmediaPresentationDuration\s*=\s*["']\s*P(?:0+Y)?(?:0+M)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?\s*["']/.exec(text)
  const [days = 0, hours = 0, minutes = 0, seconds = 0] = (m ?? []).slice(1).map((x) => Number(x ?? 0))
  return ((days * 24 + hours) * 60 + minutes) * 60 + seconds || undefined
}

/** Do picture and sound both go on to the end? */
export function goesToEnd(streams: readonly Edge[], length: number): boolean {
  const its = streams.filter((s) => s.kind !== 'subtitle')
  return its.length > 0 && its.every((s) => (s.end ?? 0) >= length - NEAR)
}

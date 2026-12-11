/**
 * Which formats the files in the folder are of.
 *
 * A site can offer others at the next start: without the person's session, which is not kept when Yakala ends, many only give
 * a lower quality; a new video gets its highest one an hour later. Of several formats each has its id in its file's name. A
 * video's only format has not, and yt-dlp goes on in whatever file is there: one quality up to the pause, another one after it,
 * and nothing says so. The same when a list has another number of pieces by then (an advertisement before the video): yt-dlp
 * knows them by their numbers.
 *
 * So the next start asks for the same formats first, and what yt-dlp chooses then is compared with what the files are of. When
 * they are of something else, they go, and the video begins again as the site offers it now.
 */
import { FORMAT_ID_RE, withExactIds } from './selectors'
import type { FormatInfo, ProgressInfo } from './progress'

export interface Chosen {
  id: string
  /** It is one of several: its file has the id in its name. */
  apart?: true
  hls?: true
  /** Ending, width, height, codecs, bytes, as far as the site says it. */
  is: Array<string | number | null>
  /** It comes in so many pieces; or in one go, with so many bytes. */
  pieces?: number
  bytes?: number
}

const simple = (x: unknown): string | number | null => (typeof x === 'string' ? x.slice(0, 100) : typeof x === 'number' && Number.isFinite(x) ? x : null)
const count = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) > 0

/** What yt-dlp says before it downloads: the format, or `parts` when there are several. */
export function chosenOf(info: FormatInfo | undefined, parts: readonly FormatInfo[]): Chosen[] {
  return (parts.length ? parts : info ? [info] : []).map((f) => ({
    id: String(f.format_id ?? ''),
    ...(parts.length ? { apart: true } : {}),
    ...(f.protocol?.startsWith('m3u8') ? { hls: true } : {}),
    is: [f.ext, f.width, f.height, f.vcodec, f.acodec, f.filesize].map(simple)
  }))
}

/** With what is known of its length while it comes. (At the end yt-dlp says how long the file is, whatever came to be in it.) */
export function withLength(c: Chosen, p: ProgressInfo): Chosen {
  if (count(p.fragment_count)) return { ...c, pieces: p.fragment_count }
  return p.status === 'downloading' && !p.fragment_index && count(p.total_bytes) ? { ...c, bytes: p.total_bytes } : c
}

/**
 * A file that comes in one go is finished, yt-dlp says: is only its rest in it? When the server says that it has nothing after what is
 * there (HTTP 416), yt-dlp asks once more, for all of it as it thinks, but the range is in that request as well (http.py). If the server
 * gives the rest by then, an empty file gets that. (One that packs the file says how long it is packed: hardly more than it has.)
 */
export const onlyItsRest = (c: Chosen, p: ProgressInfo): boolean =>
  p.status === 'finished' && !count(p.fragment_count) && count(c.bytes) && count(p.downloaded_bytes) && p.downloaded_bytes < 0.999 * c.bytes

/** As far as both are known. */
export function sameFormat(a: Chosen, b: Chosen): boolean {
  const same = (x: unknown, y: unknown): boolean => x === y || x === null || x === undefined || y === null || y === undefined
  return a.id === b.id && a.apart === b.apart && a.is.every((x, i) => same(x, b.is[i])) && same(a.pieces, b.pieces) && same(a.bytes, b.bytes)
}

/** Can the files that are of `was` go on with `now`? */
export const goesOnWith = (was: readonly Chosen[], now: readonly Chosen[]): boolean => was.every((c) => now.some((n) => sameFormat(c, n)))

/** `now`, with what is known of them from before: in how many pieces they come is only heard while they do. */
export const withKnown = (was: readonly Chosen[], now: readonly Chosen[]): Chosen[] =>
  now.map((n) => {
    const w = was.find((c) => sameFormat(c, n))
    return w ? { ...w, ...n, is: n.is.map((x, i) => x ?? w.is[i] ?? null) } : n
  })

/** `selector`, but these formats first. */
export const sameAgain = (chosen: readonly Chosen[] | undefined, selector: string): string =>
  chosen?.every(({ id }) => FORMAT_ID_RE.test(id)) ? withExactIds(chosen.map(({ id }) => id), selector) : selector

/** `ids`: all that 1.0.5 has kept. */
export function parseChosen(raw: unknown, ids: readonly string[] | undefined): Chosen[] | undefined {
  if (!Array.isArray(raw)) return ids?.length === 1 ? [{ id: ids[0], is: [] }] : undefined
  const all = raw.slice(0, 20).flatMap((x: Partial<Chosen> | null): Chosen[] =>
    typeof x?.id === 'string' && x.id && Array.isArray(x.is)
      ? [{ id: x.id, ...(x.apart === true ? { apart: true } : {}), ...(x.hls === true ? { hls: true } : {}), is: x.is.slice(0, 6).map(simple), ...(count(x.pieces) ? { pieces: x.pieces } : {}), ...(count(x.bytes) ? { bytes: x.bytes } : {}) }]
      : []
  )
  return all.length ? all : undefined
}

/**
 * A piece of a video (HLS, DASH) that its site does not give.
 *
 * Left to itself yt-dlp goes on without such a piece and says the video is done: a jump that nobody is told of, and
 * three seconds of a video of a minute when the site refused all the others (both measured). So every run stops at it
 * (--abort-on-unavailable-fragments), and what the site said decides:
 *
 *   "too many requests", "sign in"          an error like any other; the next try goes on at this piece
 *   no, for this piece (other 4xx), or empty,
 *   or a page with "200 OK" (joined.ts)       a look, at once
 *   an error of its own (5xx)               a look after the third time; until then the queue or the person tries again
 *   no answer                               a look after the fourth
 *
 * A look is one more run, with new addresses from the page: one connection asks for this piece and then for those after
 * it, until one comes (when they are there already the next one is asked for once more). Then the site does not have this piece,
 * nor those after it that it refused in the same way. They are left out, the download goes on after them, and the row says how
 * many are missing. When none comes the site refuses the video, or us: an error, and nothing is left out. At the very end there
 * is none after them: a few may be missing there when the site gives the beginning of the video once more. The first one is never
 * left out: without its beginning nothing plays, or the sound is in another place than the picture.
 *
 * Before anything is left out the first of them is asked for once more. A site that refuses us for a minute may give them
 * again in the middle of a look.
 */
import { errorLines, mapYtDlpError, type MappedError } from './errors'
import type { Gap } from './joined'

/** The piece at which the last runs ended, and how many in a row. */
export interface Refused {
  piece: number
  times: number
}

/** Kept in engineState, by the file that waits for the piece: picture and sound may be two. */
export type RefusedPieces = Record<string, Refused>

export function parseRefused(raw: unknown): RefusedPieces | undefined {
  const whole = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) > 0
  const out = Object.entries(raw && typeof raw === 'object' ? (raw as Record<string, Partial<Refused> | null>) : {}).flatMap(([name, r]): Array<[string, Refused]> =>
    r && whole(r.piece) && whole(r.times) ? [[name, { piece: r.piece, times: r.times }]] : []
  )
  return out.length ? Object.fromEntries(out) : undefined
}

/** What a site did instead of giving a piece: the HTTP status, or one of these. */
export type Answer = number | 'empty' | 'page' | 'none'

/** These are about us, or about now: not about the piece. */
const NOT_THE_PIECE = new Set<Answer>([401, 407, 408, 425, 429, 451, 511])

/** What the site did when this run ended because of a piece; undefined for every other end (the page, the disk …). */
export function answerOf(stderr: readonly string[]): Answer | undefined {
  const text = errorLines(stderr).join('\n')
  const said = [...text.matchAll(/Got error: HTTP Error (\d{3})/gi)].map((m) => Number(m[1]))
  // Several connections: "too many requests" to one of them counts for all.
  if (said.length) return said.find((s) => NOT_THE_PIECE.has(s)) ?? said[said.length - 1]
  if (/Did not get any data blocks/i.test(text)) return 'empty'
  return /Got error: .*Giving up after|fragment \d+ not found/i.test(text) ? 'none' : undefined
}

/**
 * What is told when the site gives some pieces of a video, and this was its answer instead of the others: yt-dlp's words for it
 * (`mapped`) are about the video ("not found") or about the person ("sign in"), and it is neither.
 */
export function whyNotAll(a: Answer, mapped: MappedError): MappedError {
  if (NOT_THE_PIECE.has(a)) {
    const why = mapYtDlpError([`ERROR: HTTP Error ${a}`])
    return why.code === 'unknown' ? mapped : why
  }
  const what = a === 'empty' ? 'an empty answer' : a === 'page' ? 'a web page instead' : `HTTP ${a}`
  return !saysNo(a) ? mapped : { code: 'pieces-refused', message: `The site does not give all pieces of the video (${what})` }
}

export function countRefusal(before: RefusedPieces | undefined, gap: Gap): RefusedPieces {
  const r = before?.[gap.name]
  return { ...before, [gap.name]: { piece: gap.piece, times: r?.piece === gap.piece ? r.times + 1 : 1 } }
}

/** So many runs have to end like that before it can be the piece: it is not there, the server has a fault, nobody answers. */
const runsFor = (a: Answer): number => (a === 'none' ? 4 : typeof a === 'number' && a >= 500 ? 3 : 1)

/** It says something about the piece, or about what there is of it. */
export const saysNo = (a: Answer): boolean => runsFor(a) === 1

/** `times` runs in a row have ended at this piece: is it time to find out whether it is the piece? */
export const worthALook = (gap: Gap, times: number, a: Answer): boolean => !gap.first && !NOT_THE_PIECE.has(a) && times >= runsFor(a)

/** After `first` this one needs no runs of its own: it is the same, or says more clearly that there is no such piece. */
export function alike(first: Answer, a: Answer | undefined): boolean {
  return a !== undefined && !NOT_THE_PIECE.has(a) && (saysNo(a) || runsFor(a) === runsFor(first))
}

/** A look ends when nothing has come for so long: by then it has asked for about 20 pieces, or the site does not answer. */
export const LOOK_STALL_MS = 30_000

/** A site that does not have more pieces than this does not have the video. */
export const mostMissing = (total = 0): number => Math.max(10, Math.floor(total / 4))

/** So many may be missing without one that comes after them. */
export const fewMissing = (total: number): number => Math.min(Math.max(3, Math.floor(total / 20)), Math.floor(total / 4))

/** What a look hears: what the site said to each piece that it asked for in vain. From yt-dlp's own words (--no-quiet). */
export class Heard extends Map<number, Answer> {
  /** How many pieces there are (without a few that yt-dlp does not count). */
  total?: number
  private said: Answer = 'empty'

  line(text: string): void {
    const total = /Total fragments: (\d+)/.exec(text)
    if (total) this.total = Number(total[1])
    const error = /Got error: (?:HTTP Error (\d{3}))?/.exec(text)
    if (error) this.said = error[1] ? Number(error[1]) : 'none'
    const skipped = /Skipping fragment (\d+)/.exec(text)
    if (!skipped) return
    this.set(Number(skipped[1]), this.said)
    this.said = 'empty'
  }
}

/** What a look has brought. */
export interface Found {
  gap: Gap
  /** So many runs in a row had ended at gap.piece before the look. */
  times: number
  /** What the site had said then: to gap.piece, or to another one that was asked for at the same time. */
  answer: Answer
  heard: ReadonlyMap<number, Answer>
  /** How many pieces there are, when that is known. */
  total?: number
  /** All of them were asked for. */
  atEnd: boolean
  /** Maybe only the length of the video says how many there are (DASH): the last one may be none (ending.ts). */
  counted: boolean
}

/** The last piece from gap.piece on that the site does not have. Undefined: it may be us. */
export function lastMissing({ gap, times, answer, heard, total, atEnd, counted }: Found): number | undefined {
  const last = Math.max(total ?? 0, gap.piece, ...gap.after.slice(-1))
  const proven = gap.brought || (atEnd && !!total && last - gap.piece + 1 - gap.after.length <= Math.max(fewMissing(total), Number(counted)))
  const first = heard.get(gap.piece) ?? answer
  if (!proven || !worthALook(gap, times, first)) return undefined
  // One that was refused for another reason, or only now, is asked for again.
  let to = gap.piece
  while (to + 1 < (gap.after[0] ?? last + 1) && alike(first, heard.get(to + 1))) to++
  return to
}

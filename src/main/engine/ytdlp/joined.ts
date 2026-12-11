/**
 * A video that comes in pieces (HLS, DASH, YouTube's ranges): which of them are in its file.
 *
 * yt-dlp writes finished pieces ("<file>.part-Frag12") one after another into "<file>.part" and notes the last one beside
 * it ("<file>.ytdl"). With several connections that note cannot be believed. Measured with yt-dlp 2026.11.23: of 60 videos
 * that were paused at a random moment and went on later 9 were broken, and nothing said so.
 *
 *   the note names a later piece than the file has       the pieces between are missing in the video
 *   yt-dlp was ended between writing and noting          a piece is in the video twice
 *   it was ended while it wrote the note                 everything that was there is in the video twice
 *   a piece was refused while one before it was written  that one is lost, and the note has it
 *
 * So yt-dlp leaves the pieces in the folder (--keep-fragments), and Yakala deletes those that are in the file. Which ones
 * these are follows from the sizes: the first n pieces are the file's first x bytes. Only that is believed. It is kept in
 * engineState once it is on the disk, and only then the pieces go. Before yt-dlp goes on, the file is cut back to it and
 * the note is written anew: the pieces after it are still there, so hardly anything is fetched twice, however the last run
 * ended.
 *
 * One more thing it may do when a piece does not come at all: write an earlier one in its place, and finish the file. The
 * sizes show that too, so a file is believed to be whole only when they add up to it. A look (missing.ts) writes pieces to
 * the file that do not follow what is in it. Both are cut off again, where the file stops being the same as the pieces.
 * By the time it is ended it may have put the formats together. A video that it has made in a run in which a piece did not come
 * goes before the next one: yt-dlp would take it for finished, also when the download was paused just then.
 *
 * A video in fMP4 begins with a header, which is its first piece. In HLS yt-dlp asks for that at every start, and writes it into
 * the file once more when it goes on there (hls.py). That does no harm, but it counts. So the first piece stays in the folder
 * until the file is finished, whatever it is: yt-dlp would look for it in vain if it went in that very moment.
 *
 * In HLS all pieces can be in one file on the server, and only the first says where it begins: each of the others follows the one
 * before. yt-dlp does not count those that are in the file already (hls.py): when it goes on it asks for the beginning once more,
 * and nothing says so. So the first piece after such a start is always fetched anew, until one was not the beginning. If it is, the
 * video comes again, all of its pieces stay until it is finished, and yt-dlp begins with the first one at every start.
 *
 * A site may say "200 OK" and send a page ("please wait", "sign in") where a piece should be. yt-dlp takes it for the piece, and
 * ffmpeg reads fMP4 only up to there: the rest of the video was missing, and nothing said so. So the beginning of every small piece
 * is read before it counts. A text goes, yt-dlp is ended, and it is a piece that did not come (missing.ts).
 *
 * The same can come instead of a file that has no pieces. That was the video then, or ffmpeg could not read it, at any start. So
 * when yt-dlp is done a small file that begins like a page goes as well.
 *
 * After a power cut a file can have its full size and zeros where the end never arrived. Then only that is believed which
 * had been flushed, or was not touched for a minute. That goes for this download's other files too.
 *
 * A finished file is not touched while yt-dlp runs, not even to ask for its size more than once: ffmpeg's result replaces
 * it, and Windows refuses that while anybody has it open.
 */
import { open, readFile, rm, truncate, writeFile, type FileHandle } from 'node:fs/promises'
import { uptime } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { crc32 } from 'node:zlib'
import type { Logger } from '../../contracts'
import { Checkpointer } from '../http/checkpoint'
import { sizeOf, statOf, stubborn } from './files'
import { move } from './finish'

/** The first `n` pieces are the file's first `bytes` bytes (and the header of fMP4 for each time that it went on). */
export interface Joined {
  n: number
  bytes: number
  /** They are in it as they came (not decrypted): their sizes add up to the byte. */
  plain?: true
  /** The checksum of how the file begins. While it still does nothing has rewritten it, whatever its name is by now. */
  head?: number
  /** So many of the `n` are not in it: the site does not have them (missing.ts). */
  out?: number
  /** One of those is the last piece of a DASH video, and maybe there is none (ending.ts). */
  noLast?: true
  /** yt-dlp can go on in it (see above). Until that is known: the first piece after the start that did, which will tell. */
  resumes?: true | number
  /** The file has all of its pieces, and its own name. `from`: what of it had been flushed by then. */
  whole?: true
  from?: Joined
}

/** Kept in engineState. */
export interface JoinedState {
  /** Those that come in pieces, by the file's name without ".part". */
  files: Record<string, Joined>
  /** The ".part" files of those that come in one go: so many bytes of them had been flushed. */
  parts: Record<string, number>
  /** When that was so (ms), and for how long Windows had been running then (s). */
  at: number
  up: number
  /** yt-dlp was running: there was more than this says. Without it everything that was there had been flushed. */
  open?: true
  /** A look writes to this file: with its own name it is not whole either. */
  look?: string
  /** A piece did not come while yt-dlp was running: a video that it has made in that run is not right. */
  failed?: true
}

const count = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0

function parseOne(j: Partial<Joined> | null | undefined): Joined | undefined {
  if (!j || !count(j.n) || !count(j.bytes) || (!j.n && j.bytes)) return undefined
  const out: Joined = { n: j.n, bytes: j.bytes }
  if (j.plain === true) out.plain = true
  if (count(j.head)) out.head = j.head
  if (count(j.out) && j.out > 0 && j.out < j.n) {
    out.out = j.out
    if (j.noLast === true) out.noLast = true
  }
  if (j.resumes === true || (count(j.resumes) && j.resumes > 1)) out.resumes = j.resumes
  if (j.whole !== true) return out
  const from = parseOne(j.from)
  return { ...out, whole: true, ...(from && !from.whole && from.bytes <= out.bytes ? { from } : {}) }
}

export function parseJoined(raw: unknown): JoinedState | undefined {
  const s = raw as Partial<JoinedState> | null | undefined
  if (!s || typeof s !== 'object' || !s.files || typeof s.files !== 'object' || !count(s.at) || !count(s.up)) return undefined
  const files: JoinedState['files'] = {}
  for (const [name, raw] of Object.entries(s.files)) {
    const j = parseOne(raw)
    if (j) files[name] = j
  }
  const parts = Object.fromEntries(Object.entries(s.parts ?? {}).filter(([, bytes]) => count(bytes)))
  return { files, parts, at: s.at, up: s.up, ...(s.open === true ? { open: true } : {}), ...(typeof s.look === 'string' ? { look: s.look } : {}), ...(s.failed === true ? { failed: true } : {}) }
}

const unfinished = ({ whole: _, from: __, ...j }: Joined): Joined => j

/** An encrypted piece is up to this much longer than what of it is in the file (AES-128 fills up whole blocks). */
const PADDING = 16

/**
 * What is in a file of `size` bytes, when that was `from` before and `pieces` (number → size) came next, after a header of so
 * many bytes. Undefined when the sizes do not say: yt-dlp is just writing, or puts something of its own into the file.
 */
export function joined(size: number, from: Joined, pieces: ReadonlyMap<number, number>, header = 0): Joined | undefined {
  const same = size === from.bytes ? [from.n] : []
  const shorter: number[] = []
  let most = from.bytes
  for (let n = from.n + (header ? 0 : 1), i = 1; ; n++, i++) {
    const bytes = n === from.n ? header : pieces.get(n)
    if (bytes === undefined) break
    most += bytes
    if (most - PADDING * i > size) break
    if (most === size) same.push(n)
    else if (most > size && !from.plain) shorter.push(n)
  }
  const found = same.length ? same : shorter
  if (found.length !== 1) return undefined
  return { ...from, n: found[0], bytes: size, ...(same.length && found[0] > from.n ? { plain: true } : {}) }
}

/** Windows went down while yt-dlp was running. */
export function wentDown(s: JoinedState, now = Date.now(), up = uptime()): boolean {
  return !!s.open && Math.abs(now - up * 1000 - (s.at - s.up * 1000)) > 5000
}

/** After so long what was written is on the disk by itself. */
const WRITTEN_MS = 60_000
/** A state is this old at most while yt-dlp runs: what was written before is known by it. */
const SAY_AGAIN_MS = 30_000

/** After so many pages instead of pieces a look is over: the site gives us nothing else. */
const MOST_PAGES = 10

/** Subtitles in pieces: yt-dlp rewrites them while it joins them. They are there in a moment: fetched from the beginning. */
const SUBTITLES = /\.(?:vtt|srt|ass|ssa|ttml|dfxp|srv\d|json3|lrc|sbv)$/i
export const isSubtitles = (name: string): boolean => SUBTITLES.test(name)
const PIECE = /^(.+)\.part-Frag(\d+)(\.part)?$/i
const PART = /^(.+)\.part$/i
const NOTE = /^(.+)\.ytdl$/i

interface InFolder {
  path: string
  /** The finished file is there. */
  whole: boolean
  /** "<file>.part" is there. */
  part: boolean
  /** "<file>.ytdl" is there. */
  note: boolean
  /** The finished pieces, by number. */
  pieces: Map<number, string>
  /** Those that have only begun. */
  begun: Map<number, string>
}

/** This download's files, by what they belong to. `known`: names of files that may be there without anything else. */
function sort(paths: readonly string[], known: readonly string[]): Map<string, InFolder> {
  const out = new Map<string, InFolder>()
  const names = new Set(paths.map((p) => basename(p)))
  const of = (path: string, name: string): InFolder => {
    const f = out.get(name) ?? { path: join(dirname(path), name), whole: names.has(name), part: false, note: false, pieces: new Map(), begun: new Map() }
    out.set(name, f)
    return f
  }
  for (const path of paths) {
    const name = basename(path)
    const piece = PIECE.exec(name)
    const note = NOTE.exec(name)
    const part = PART.exec(name)
    if (piece) of(path, piece[1])[piece[3] ? 'begun' : 'pieces'].set(Number(piece[2]), path)
    else if (note) of(path, note[1]).note = true
    else if (part) of(path, part[1]).part = true
    else if (known.includes(name)) of(path, name)
  }
  return out
}

/** For what may as well stay a little longer; `destroy` is for what must not be used any more. */
const remove = (path: string): Promise<void> => rm(path, { force: true }).catch(() => {})
const destroy = (path: string): Promise<void> => stubborn(() => rm(path, { force: true }))

/**
 * When yt-dlp was ended between the last byte of a file and its name, or another program had it open then, everything is there but
 * the name. yt-dlp asks for what comes after it, and the server says that there is no such thing (HTTP 416): that would be taken for
 * a piece that the site does not have, and a file in one go would never be finished. So there is always a byte that is still to come.
 */
const oneLess = async (path: string): Promise<void> => {
  const size = await sizeOf(path)
  if (size) await truncate(path, size - 1)
}

/** To be read. Undefined: it is not there; when it cannot be opened nobody knows what is in it, and that is an error. */
const opened = (path: string): Promise<FileHandle | undefined> =>
  stubborn(() => open(path, 'r')).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return undefined
    throw e
  })

/** The sizes of the pieces after `from`, as far as they can be in a file of `size` bytes. */
async function sizesAfter(from: Joined, f: InFolder, size: number): Promise<Map<number, number>> {
  const sizes = new Map<number, number>()
  for (let n = from.n + 1, sum = from.bytes; sum - PADDING * sizes.size <= size; n++) {
    const path = f.pieces.get(n)
    const s = path && (await sizeOf(path))
    if (s === undefined || s === '') break
    sizes.set(n, s)
    sum += s
  }
  return sizes
}

/** The first piece that an unfinished file waits for. */
export interface Gap {
  name: string
  piece: number
  /** All before it are in the file. */
  next: boolean
  /** Those after it that are there, in order; the last run brought one of them. */
  after: number[]
  brought: boolean
  /** Nothing of the video comes before it: without its beginning nothing plays, or the sound is in another place than the picture. */
  first?: true
}

/** A run that finds out whether the site gives a piece after `piece` (missing.ts). */
export interface Look {
  name: string
  piece: number
  /** Those after it are asked for as well. */
  after: boolean
  /** It ends when the folder has not changed for so long. */
  stallMs: number
  /** What there is of that piece goes first. */
  anew: boolean
}

export interface JoinedOptions {
  /** The paths of this download's own files; throws when nobody can say which ones are there. */
  files(): Promise<string[]>
  /** One of several formats that are put together at the end: nothing but yt-dlp's downloader writes to it. */
  isFormat(name: string): boolean
  /** The video as a whole: what the formats become, or what is made of the one. */
  isVideo(name: string): boolean
  /** Its pieces are listed as HLS does it. */
  isHls(name: string): boolean
  /** yt-dlp begins with the first piece at every start (see above). */
  fromFirst(): boolean
  /** Ends yt-dlp: it is about to use a file that is not right, or a look has an answer. */
  stop(): void
  /** As it was saved. Undefined: the files are older than this (1.0.5), their notes are all there is. */
  state?: JoinedState
  /** What is on the disk for certain by now, to be saved. */
  save(state: JoinedState): void
  /** Resolves once that is saved. */
  saved(): Promise<unknown>
  log: Logger
  /** How often the folder is looked at while yt-dlp runs. */
  everyMs?: number
}

/**
 * What a file is that has its own name:
 *  'done'    nothing has to be done to it any more
 *  'joined'  it has all of its pieces, but maybe not yt-dlp's last step yet (MPEG-TS into MP4 …), and that is only made for a
 *            file that yt-dlp has finished itself in the same run
 *  'not'     it does not have all of its pieces, or nobody knows
 */
type Finished = 'done' | 'joined' | 'not'

export class JoinedPieces {
  /** As it was saved last. */
  private state: JoinedState | undefined
  /** As of now. */
  private files: Record<string, Joined>
  private parts: Record<string, number> = {}
  /** As of the last look at the folder, believed at the next one: by then it is written to the end. */
  private readonly seen = new Map<string, Joined>()
  /** Finished files that are not whole. */
  private readonly wrong = new Set<string>()
  /** The pieces that waited before this run, and so many bytes the files had. */
  private readonly waited = new Map<string, ReadonlySet<number>>()
  private readonly had = new Map<string, number>()
  /** So many pieces were in the files then, and those of them that could not be deleted. */
  private readonly began = new Map<string, number>()
  private readonly stay = new Set<string>()
  /** One of them cannot be gone on with (see `resumes`). */
  private wrongOne = false
  /** The files that the last flush() reached, and why one of those that are there could not be opened. */
  private readonly flushed = new Set<string>()
  private unreached: unknown
  private looking: Promise<void> | undefined
  private timer: ReturnType<typeof setInterval> | undefined
  /** A piece did not come in this run. */
  private failed = false
  /** The pieces whose beginning has been read in this run, and those that were a page. */
  private readonly read = new Set<string>()
  private readonly wasPage = new Map<string, number[]>()
  /** This run is a look: how its file stood when the folder was looked at last, and for how long it has (ms). */
  private look: (Look & { began?: true; stood: string; for: number; at: number }) | undefined

  constructor(private readonly o: JoinedOptions) {
    this.state = o.state
    this.files = { ...o.state?.files }
  }

  private async found(): Promise<Map<string, InFolder>> {
    return sort(await this.o.files(), Object.keys(this.files))
  }

  private at(name: string): Joined {
    return this.files[name] ?? { n: 0, bytes: 0 }
  }

  private inPieces(name: string, f: InFolder): boolean {
    return f.note || f.pieces.size > 0 || f.begun.size > 0 || !!this.files[name]
  }

  private save(files: JoinedState['files'], parts: JoinedState['parts'], running = true): void {
    this.state = { files, parts, at: Date.now(), up: Math.floor(uptime()), ...(running ? { open: true } : {}), ...(this.look ? { look: this.look.name } : {}), ...(this.failed ? { failed: true } : {}) }
    this.o.save(this.state)
  }

  /** Before a run: yt-dlp finds what is in the folder fitting together, and goes on where its file really ends. */
  async settle(look?: Look): Promise<void> {
    this.seen.clear()
    this.wrong.clear()
    this.waited.clear()
    this.had.clear()
    this.began.clear()
    this.stay.clear()
    this.wrongOne = false
    this.failed = false
    this.read.clear()
    this.wasPage.clear()
    this.look = look && { ...look, stood: '', for: 0, at: 0 }
    if (this.state && wentDown(this.state)) await this.doubt(this.state)
    if (this.state?.failed) for (const path of await this.o.files()) if (this.o.isVideo(basename(path)) && !(await this.knows(path))) await destroy(path)
    const paths = await this.o.files()
    const found = sort(paths, Object.keys(this.files))
    // The formats are gone once they have been put together, maybe not all of their pieces. How many they lack is still to be said then.
    const together = paths.some((path) => this.o.isVideo(basename(path)))
    const isGone = (name: string, f = found.get(name)): boolean => !f?.whole && !f?.part && together && !isSubtitles(name)
    for (const [name, j] of Object.entries(this.files)) if (isGone(name) ? !j.out : !found.has(name)) delete this.files[name]
    const old: string[] = []
    for (const [name, f] of found) {
      if (!this.inPieces(name, f)) continue
      const part = `${f.path}.part`
      const note = `${f.path}.ytdl`
      if (isGone(name)) {
        old.push(...f.pieces.values(), ...f.begun.values(), note)
        continue
      }
      this.had.set(name, this.at(name).bytes)
      if (!isSubtitles(name)) await this.noPages(name, f)
      const is = f.whole ? await this.judge(name, f) : undefined
      if (isSubtitles(name) || is === 'done') {
        old.push(...f.pieces.values(), ...f.begun.values(), note)
        if (!f.whole) await destroy(part)
        continue
      }
      if (is === 'joined') await this.back(name, f, unfinished(this.at(name)), true)
      else if (is) await this.notWhole(name, f)
      const size = (await sizeOf(part)) ?? 0
      let j = this.state ? unfinished(this.at(name)) : await noted(f, size)
      if (!j.bytes || size < j.bytes || (this.o.fromFirst() && is !== 'joined')) j = { n: 0, bytes: 0 }
      if (j.n && j.resumes !== true && is !== 'joined' && this.o.isHls(name)) {
        j = { ...j, resumes: j.n + 1 }
        await this.fetchAnew(f, j.n + 1)
      }
      if (j.bytes) {
        if (size !== j.bytes) await stubborn(() => truncate(part, j.bytes))
        await stubborn(() => writeFile(note, JSON.stringify({ downloader: { current_fragment: { index: j.n }, extra_state: {} } })))
      } else {
        await destroy(part)
        await destroy(note)
      }
      if (size !== j.bytes) this.o.log.info(`${name}: ${j.n} pieces, ${j.bytes} bytes; the ${size - j.bytes} bytes after them are written again`)
      this.files[name] = await withHead(part, j)
      this.had.set(name, j.bytes)
      this.began.set(name, j.n)
      // What has come before does not show that the site gives us something now: the next one is asked for once more.
      if (look?.after && look.name === name) await this.fetchAnew(f, Math.min(...[...f.pieces.keys()].filter((n) => n > look.piece)))
      this.waited.set(name, new Set([...f.pieces.keys()].filter((n) => n > j.n)))
      for (const [n, path] of f.begun) {
        if (n <= j.n) old.push(path)
        else if (look?.anew && look.name === name && look.piece === n) await destroy(path)
        else await oneLess(path).catch(() => {})
      }
      for (const [n, path] of f.pieces) if (n > 1 && n <= j.n) old.push(path)
    }
    for (const path of this.oneGo(found)) await stubborn(() => oneLess(path))
    this.parts = await this.inOneGo()
    // Some network drives cannot do that.
    await this.flush().catch((e: unknown) => this.o.log.debug('could not flush the partial files', e))
    if (this.unreached) throw this.unreached
    this.save({ ...this.files }, this.parts)
    // What the list says is over: that everything is on the disk (after a pause), or how much of a file that begins anew now.
    await this.o.saved()
    for (const path of old) {
      await remove(path)
      if (PIECE.test(path) && (await sizeOf(path)) !== undefined) this.stay.add(path)
    }
  }

  /** Windows went down while yt-dlp was writing: what may be zeros goes, and files that grew end where they were flushed. */
  private async doubt(s: JoinedState): Promise<void> {
    const since = s.at - WRITTEN_MS
    this.o.log.info('Windows went down during the last run: only what was on the disk for certain is used')
    for (const [name, f] of await this.found()) {
      if (!this.inPieces(name, f)) continue
      if (f.whole && (await this.young(f.path, since))) {
        const is = await this.judge(name, f)
        const j = this.at(name)
        await this.back(name, f, (j.whole ? j.from : j) ?? { n: 0, bytes: 0 }, is === 'joined' || (await this.asJoined(name, f)))
      }
      for (const path of [...f.pieces.values(), ...f.begun.values()]) if (await this.young(path, since)) await destroy(path)
    }
    const found = await this.found()
    for (const path of await this.o.files()) {
      const name = basename(path)
      const of = PART.exec(name)?.[1]
      if (PIECE.test(name) || NOTE.test(name) || !(await this.young(path, since))) continue
      if (of === undefined) await destroy(path)
      else if (!this.inPieces(of, found.get(of) as InFolder)) {
        const bytes = Math.min(s.parts[name] ?? 0, (await sizeOf(path)) ?? 0)
        await (bytes ? stubborn(() => truncate(path, bytes)) : destroy(path))
      }
    }
  }

  /**
   * Has the file been touched since then? What yt-dlp makes of others gets their age: the time it was written says nothing,
   * the time of the last change does, which nobody sets. Drives without that time (exFAT) leave it open.
   */
  private async young(path: string, since: number): Promise<boolean> {
    const s = await statOf(path)
    if (!s) return false
    const name = basename(path)
    if (s.ctimeMs < s.birthtimeMs && !PART.test(name) && !PIECE.test(name) && !this.o.isFormat(name)) return true
    return Math.max(s.mtimeMs, s.ctimeMs) > since
  }

  /**
   * While yt-dlp runs: keeps up with what is in the files, and deletes those pieces. The result ends that, before anything
   * else here is called; with `last` the state as of now is saved.
   */
  follow(): (last: boolean) => Promise<void> {
    const everyMs = this.o.everyMs ?? 1000
    let ended = false
    this.every(this.look ? 100 : everyMs)
    const checkpoints = new Checkpointer<Pick<JoinedState, 'files' | 'parts'>>({
      take: () => {
        const { files, parts, at } = this.state as JoinedState
        const now = { files: { ...this.files }, parts: this.parts }
        const isNew = JSON.stringify(now) !== JSON.stringify({ files, parts })
        return ended || isNew || Date.now() - at > SAY_AGAIN_MS ? now : undefined
      },
      flush: () => this.flush(ended),
      emit: ({ files, parts }, canFlush) => {
        const said = this.state as JoinedState
        for (const name of Object.keys({ ...files, ...said.files })) {
          // That it is whole was said while this was on its way. Or it has only got its name by then: nothing has flushed it.
          const still = said.files[name]?.whole || (files[name] && canFlush && !this.flushed.has(`${name}.part`) && !this.flushed.has(name))
          if (still) put(files, name, said.files[name])
        }
        for (const name of Object.keys(parts)) if (canFlush && !this.flushed.has(name)) put(parts, name, said.parts[name])
        this.save(files, parts, !ended || !!this.unreached)
      },
      // yt-dlp writes to the same disk, and says what is wrong with it.
      fail: () => {},
      log: this.o.log,
      minMs: 2 * everyMs,
      maxMs: 30_000,
      busyShare: 0.1
    })
    checkpoints.start()
    return async (last) => {
      clearInterval(this.timer)
      this.timer = undefined
      await this.looking
      if (!last) return checkpoints.stop()
      // The drive may be gone, and that is not for here to say.
      await this.asItIs().catch((e: unknown) => this.o.log.warn('could not look at the pieces after the run', e))
      ended = true
      await checkpoints.finish(2000)
    }
  }

  /** yt-dlp is gone: what fits together now is right. */
  private async asItIs(): Promise<void> {
    for (const path of await this.wholePages()) {
      const name = basename(path)
      this.o.log.info(`${name}: a page came instead of it`)
      this.wasPage.set(name, [1])
      this.pieceFailed()
      await destroy(path)
    }
    for (const [name, f] of await this.found()) {
      if (!this.inPieces(name, f) || isSubtitles(name)) continue
      await this.pagesCame(name, f)
      if (!(await this.resumesRight(name, f))) continue
      const part = `${f.path}.part`
      if (f.part) this.files[name] = await withHead(part, (await this.measure(name, f)) ?? this.at(name))
      else if (f.whole) await this.judge(name, f)
    }
    this.parts = await this.inOneGo()
  }

  /** Can yt-dlp not go on in this list? Then it has to begin anew, and fromFirst() from now on. */
  get hasToBegin(): boolean {
    return this.wrongOne
  }

  /** A page came instead of these pieces, by the file that they belong to. */
  get pages(): ReadonlyMap<string, readonly number[]> {
    return this.wasPage
  }

  /** What has come as a piece and is a text goes, before it is in the file for anybody. */
  private async noPages(name: string, f: InFolder): Promise<number[]> {
    const out: number[] = []
    for (const [n, path] of f.pieces) {
      if (n <= this.at(name).n || this.read.has(path)) continue
      if (await isPage(path)) {
        // Maybe the file has no other pieces, and its name by now: without them it would look like one that came in one go.
        this.files[name] ??= { n: 0, bytes: 0 }
        await destroy(path)
        f.pieces.delete(n)
        out.push(n)
      } else this.read.add(path)
    }
    return out
  }

  /** Files that come in one go and are a page: they have their names, and nothing else tells them from the video. */
  private async wholePages(): Promise<string[]> {
    const found = await this.found()
    const out: string[] = []
    for (const path of await this.o.files()) {
      const name = basename(path)
      const isOne = (this.o.isFormat(name) || this.o.isVideo(name)) && !found.has(name) && !PIECE.test(name) && !PART.test(name) && !NOTE.test(name)
      if (isOne && (await isPage(path, MARKUP))) out.push(path)
    }
    return out
  }

  /** What there is of this piece goes: yt-dlp asks for it once more, and what comes then is read like the others. */
  private async fetchAnew(f: InFolder, piece: number): Promise<void> {
    for (const of of [f.pieces, f.begun]) {
      const path = of.get(piece)
      if (!path) continue
      await destroy(path)
      of.delete(piece)
      this.read.delete(path)
    }
  }

  /** noPages() while yt-dlp runs: it must not go on with one of them. Only a look asks for the others after it, for one that is none. */
  private async pagesCame(name: string, f: InFolder): Promise<void> {
    const these = await this.noPages(name, f)
    if (!these.length) return
    this.o.log.info(`${name}: a page came instead of piece ${these.join(', ')}`)
    this.wasPage.set(name, [...(this.wasPage.get(name) ?? []), ...these])
    this.pieceFailed()
    if (!this.look?.after) this.o.stop()
  }

  /** Has a piece not come in the last run? */
  get hasFailed(): boolean {
    return this.failed
  }

  /** Is this a file that yt-dlp writes pieces to? */
  async knows(path: string): Promise<boolean> {
    const name = basename(path)
    return !!this.files[name] || !!(await this.found()).get(name)?.pieces.size
  }

  /** yt-dlp says that a piece does not come: the file it makes now may be wrong, and is not left to it. */
  pieceFailed(): void {
    if (this.failed) return
    this.failed = true
    // At once: when there is something to be seen of it, Yakala may be gone.
    this.save(this.state?.files ?? {}, this.state?.parts ?? {})
    void this.o.saved()
    if (this.timer) this.every(100)
  }

  /** yt-dlp says that a file is done: it is looked at before anything else is made of it. */
  fileDone(): void {
    if (this.timer) this.watch()
  }

  /** yt-dlp begins to ask for pieces. */
  begins(): void {
    if (this.look) this.look.began = true
  }

  /** So many pieces are left out, in all files or in one. */
  leftOut(name?: string): number {
    return Object.entries(this.files).reduce((sum, [n, j]) => sum + (name === undefined || n === name ? (j.out ?? 0) : 0), 0)
  }

  private every(everyMs: number): void {
    clearInterval(this.timer)
    this.timer = setInterval(() => void (this.looking || this.watch()), everyMs)
    this.timer.unref?.()
  }

  private watch(): void {
    const now: Promise<void> = (this.looking ?? Promise.resolve())
      .then(() => this.keepUp())
      .catch((e: unknown) => this.o.log.debug('could not look at the pieces', e))
      .finally(() => {
        if (this.looking === now) this.looking = undefined
      })
    this.looking = now
  }

  /** joined() for a file in the folder, of which this says the size. */
  private async measure(name: string, f: InFolder, size?: number): Promise<Joined | undefined> {
    const part = `${f.path}.part`
    if (this.o.fromFirst() || !(await this.resumesRight(name, f))) return undefined
    const is = size ?? (await sizeOf(part)) ?? 0
    const from = unfinished(this.at(name))
    const sizes = await sizesAfter(from, f, is)
    const header = await this.header(name, f, part)
    const now = joined(is, from, sizes, header)
    if (now || !from.plain || (await hasAsItCame(part, from.bytes + header, f.pieces.get(from.n + 1)))) return now
    // The header and the first pieces of some videos are clear, and the others encrypted.
    const { plain: _, ...before } = from
    return joined(is, before, sizes, header)
  }

  /** What was in the file before this run comes once more: yt-dlp has not taken the note, which a later one may read differently. */
  private async againFromFirst(name: string, f: InFolder): Promise<boolean> {
    const n = this.began.get(name) ?? 0
    for (const [piece, path] of f.pieces) {
      // Where Windows only marks a file as deleted while others have it open, its name is still there, and nothing else of it.
      if (piece < 2 || piece > n || this.stay.has(path) || !(await sizeOf(path))) continue
      this.beginAnew(`${name}: yt-dlp has begun with the first piece, though ${n} were in the file`)
      return true
    }
    return false
  }

  private beginAnew(why: string): void {
    if (!this.wrongOne) this.o.log.info(why)
    this.wrongOne = true
    this.o.stop()
  }

  /** Has yt-dlp asked for the right pieces after a start that went on (see `resumes`)? Also while nobody knows. */
  private async resumesRight(name: string, f: InFolder): Promise<boolean> {
    if (await this.againFromFirst(name, f)) return false
    const { resumes } = this.at(name)
    const piece = typeof resumes === 'number' ? f.pieces.get(resumes) : undefined
    if (!piece) return true
    // A lot of it: pieces that all have a header of their own begin alike.
    const begins = await read(f.pieces.get(1) ?? `${f.path}.part`, 0, 1 << 20)
    const is = await read(piece, 0, begins.length)
    if (is.length && begins.subarray(0, is.length).equals(is)) {
      this.beginAnew(`${name}: yt-dlp cannot go on in its list, it has got the beginning once more`)
      return false
    }
    this.files[name] = { ...this.at(name), resumes: true }
    return true
  }

  /** So long is the header of fMP4 that yt-dlp has written once more, where the file ended before this run. */
  private async header(name: string, f: InFolder, path: string): Promise<number> {
    const { n, bytes } = this.at(name)
    const first = n && this.had.get(name) === bytes ? f.pieces.get(1) : undefined
    const size = first && (await sizeOf(first))
    return size && (await beginsAnew(path, bytes, size - PADDING)) ? size : 0
  }

  private async judge(name: string, f: InFolder): Promise<Finished> {
    if (this.state?.look === name) return 'not'
    const j = this.files[name]
    // What 1.0.5 left has to be believed, and a file that came in one go has no pieces.
    if (!this.state || (!j && !f.pieces.size)) return 'done'
    const size = await sizeOf(f.path)
    if (j?.whole) return size !== j.bytes || this.o.isFormat(name) ? 'done' : 'joined'
    const now = size === undefined ? undefined : await this.measureWhole(name, f, size)
    if (!now || now.n < Math.max(0, ...f.pieces.keys())) return 'not'
    const from = this.state.files[name]
    this.files[name] = { ...now, whole: true, ...(from ? { from: unfinished(from) } : {}) }
    return this.o.isFormat(name) ? 'done' : 'joined'
  }

  /** measure() for a finished file, which is not opened: all of the pieces must be in it, with the header once more or without. */
  private async measureWhole(name: string, f: InFolder, size: number): Promise<Joined | undefined> {
    if (!(await this.resumesRight(name, f))) return undefined
    const from = unfinished(this.at(name))
    const sizes = await sizesAfter(from, f, size)
    const first = from.n ? f.pieces.get(1) : undefined
    return joined(size, from, sizes) ?? (first ? joined(size, from, sizes, await sizeOf(first)) : undefined)
  }

  /** Nothing has written to this file but yt-dlp's downloader, though it has its own name. */
  private async asJoined(name: string, f: InFolder): Promise<boolean> {
    if (this.state?.look === name || this.o.isFormat(name)) return true
    const { head } = this.at(name)
    return head !== undefined && head === (await headOf(f.path))
  }

  /** A finished file becomes an unfinished one again: up to `to`, or nothing when its beginning is not `asJoined`. */
  private async back(name: string, f: InFolder, to: Joined, asJoined: boolean): Promise<void> {
    const stays = asJoined && to.bytes > 0
    this.o.log.info(`${name}: finished, but not for certain with everything that belongs to it; ${stays ? `back to the first ${to.n} pieces` : 'again from the beginning'}`)
    await (stays ? move(f.path, `${f.path}.part`) : destroy(f.path))
    this.files[name] = stays ? to : { n: 0, bytes: 0 }
    f.whole = false
    f.part = stays
  }

  /** back() for a file that does not have all of its pieces. */
  private async notWhole(name: string, f: InFolder): Promise<void> {
    const right = await this.resumesRight(name, f)
    const was = unfinished(this.at(name))
    const to = right ? await goesOn(f.path, was, f.pieces, await this.header(name, f, f.path)) : was
    await this.back(name, f, to, to.n > was.n || (await this.asJoined(name, f)))
  }

  /** The ".part" files of what comes in one go. */
  private oneGo(found: ReadonlyMap<string, InFolder>): string[] {
    return [...found].flatMap(([name, f]) => (f.part && !this.inPieces(name, f) ? [`${f.path}.part`] : []))
  }

  /** How long they are. */
  private async inOneGo(found?: ReadonlyMap<string, InFolder>): Promise<Record<string, number>> {
    const out: Record<string, number> = {}
    for (const path of this.oneGo(found ?? (await this.found()))) {
      const size = await sizeOf(path)
      if (size) out[basename(path)] = size
    }
    return out
  }

  /** The files that are being written to; with `all` everything else as well. */
  private async flush(all = false): Promise<void> {
    this.flushed.clear()
    this.unreached = undefined
    for (const path of await this.o.files()) {
      const name = basename(path)
      if (!all && (!PART.test(name) || PIECE.test(name))) continue
      const fh = await stubborn(() => open(path, 'r+')).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== 'ENOENT') this.unreached = e
        return undefined
      })
      if (!fh) continue
      try {
        await fh.datasync()
      } finally {
        await fh.close()
      }
      this.flushed.add(name)
    }
  }

  private async keepUp(): Promise<void> {
    // The sizes first: what is in a file by then is among the pieces that are listed after it.
    const sizes = new Map<string, number | undefined>()
    for (const [name, f] of await this.found()) if (f.part) sizes.set(name, await sizeOf(`${f.path}.part`))
    const found = await this.found()
    this.parts = await this.inOneGo(found)
    for (const [name, f] of found) {
      if (!this.inPieces(name, f) || isSubtitles(name)) continue
      await this.pagesCame(name, f)
      if (f.whole && !f.part) {
        await this.finished(name, f)
        continue
      }
      const part = `${f.path}.part`
      const last = this.seen.get(name)
      if (last && last.n > this.at(name).n) this.files[name] = await withHead(part, last)
      const size = sizes.get(name)
      const now = size === undefined || !f.part ? undefined : await this.measure(name, f, size)
      // Without their sizes adding up to the byte: only while nothing is being written.
      if (now && (now.plain || (await still(part, size as number)))) this.seen.set(name, now)
      const saved = this.state?.files[name]?.n ?? 0
      for (const [n, path] of f.pieces) if (n > 1 && n <= saved) await remove(path)
      if (this.look?.name === name && (await this.answered(this.look, f, size))) this.o.stop()
    }
  }

  /** A file has got its name while yt-dlp runs. */
  private async finished(name: string, f: InFolder): Promise<void> {
    if (this.look?.name === name) return
    if (!this.files[name]?.whole && !this.wrong.has(name) && (await this.judge(name, f)) === 'not') this.wrong.add(name)
    if (this.wrong.has(name)) {
      if (this.failed) this.o.stop()
      return
    }
    const j = this.files[name]
    if (!j) return
    // A crash must not find the pieces gone, and a state that does not know that the file has them all.
    if (!this.state?.files[name]?.whole) {
      this.save({ ...this.state?.files, [name]: j }, this.state?.parts ?? {})
      await this.o.saved()
    }
    for (const path of f.pieces.values()) await remove(path)
  }

  /** A look is over: a piece after the one that does not come has come, or nothing happens any more. */
  private async answered(look: NonNullable<JoinedPieces['look']>, f: InFolder, size: number | undefined): Promise<boolean> {
    if ([...f.pieces.keys()].some((n) => n > look.piece && !this.waited.get(look.name)?.has(n))) return true
    if ((this.wasPage.get(look.name)?.length ?? 0) > MOST_PAGES) return true
    const stands = JSON.stringify([size, [...f.pieces.keys()], await Promise.all([...f.begun.values()].map(sizeOf))])
    const now = Date.now()
    // (A computer that slept in between did not wait.)
    look.for = stands === look.stood && look.began ? look.for + Math.min(now - look.at, 1000) : 0
    look.stood = stands
    look.at = now
    return look.for > look.stallMs
  }

  /** Has the site given any piece of the video, or of this file? (After gaps().) */
  async gaveSome(its?: string): Promise<boolean> {
    return [...(await this.found())].some(([name, f]) => (its === undefined ? !isSubtitles(name) : name === its) && (f.pieces.size > 0 || this.at(name).n > 0))
  }

  /** After a run that ended by itself: where the unfinished files stand. */
  async gaps(): Promise<Gap[]> {
    const out: Gap[] = []
    for (const [name, f] of await this.found()) {
      if (isSubtitles(name) || !(f.note || f.pieces.size || this.files[name])) continue
      if (f.whole && (await this.judge(name, f)) !== 'not') continue
      if (f.whole) await this.notWhole(name, f)
      const part = `${f.path}.part`
      this.files[name] = (await this.measure(name, f)) ?? (await goesOn(part, this.at(name), f.pieces, await this.header(name, f, part)))
      const { n, bytes } = this.at(name)
      let piece = n + 1
      while (f.pieces.has(piece)) piece++
      const after = [...f.pieces.keys()].filter((p) => p > piece).sort((a, b) => a - b)
      const isFirst = piece === 1 || (piece === 2 && isHeader(await read(bytes ? part : f.pieces.get(1), 0, 1 << 20)))
      out.push({ name, piece, next: bytes > 0 && piece === n + 1, after, brought: after.some((p) => !this.waited.get(name)?.has(p)), ...(isFirst ? { first: true } : {}) })
    }
    return out
  }

  /** The file goes on after piece `to`: the ones from the gap on are nowhere to be had (missing.ts). `noLast`: see there. */
  leaveOut(gap: Gap, to: number, noLast = false): void {
    const j = this.at(gap.name)
    if (!gap.next || gap.piece !== j.n + 1 || to < gap.piece) throw new Error(`piece ${gap.piece} of ${gap.name} does not follow ${j.n}`)
    this.files[gap.name] = { ...j, n: to, out: (j.out ?? 0) + to - j.n, ...(noLast ? { noLast } : {}) }
  }

  /** Is one of those that are left out the last piece of a DASH video? */
  get lacksLast(): boolean {
    return Object.values(this.files).some((j) => j.noLast)
  }

  /** The finished video goes on to its end: there is no such piece, and nobody is told that it is missing. */
  lastIsNone(): void {
    for (const [name, { noLast, out = 1, ...j }] of Object.entries(this.files)) if (noLast) this.files[name] = { ...j, ...(out > 1 ? { out: out - 1 } : {}) }
    this.save({ ...this.files }, this.parts, false)
  }

  /** yt-dlp goes on in another way (YouTubeTransport), or from nothing. */
  forget(): void {
    this.files = {}
    this.parts = {}
    this.save({}, {})
  }
}

function put<T>(into: Record<string, T>, name: string, value: T | undefined): void {
  if (value === undefined) delete into[name]
  else into[name] = value
}

/** So much of a file is compared. */
const SAMPLE = 4096

/** No page is larger. */
const MOST_OF_A_PAGE = 1 << 20
/** The beginning of a text in UTF-8, maybe in the middle of a letter. No kind of video begins like that, and encrypted ones do not either. */
const TEXT = /^(?:[\t\n\r -~]|[\xc2-\xdf][\x80-\xbf]|[\xe0-\xef][\x80-\xbf]{2}|[\xf0-\xf4][\x80-\xbf]{3})+(?:[\xc2-\xf4][\x80-\xbf]{0,2})?$/

/** The beginning of a page, or of what sites answer to programs. */
const MARKUP = /^(?:\xef\xbb\xbf)?\s*(?:<[!?a-z]|[{[])/i

async function isPage(path: string, like = TEXT): Promise<boolean> {
  const size = await sizeOf(path)
  return !!size && size <= MOST_OF_A_PAGE && like.test((await read(path, 0, 32)).toString('latin1'))
}

/** As many bytes of a file as there are; none when it is not there. */
async function read(path: string | undefined, at: number, length = SAMPLE): Promise<Buffer> {
  const b = Buffer.alloc(Math.max(0, length))
  const fh = path === undefined ? undefined : await opened(path)
  try {
    return b.subarray(0, (await fh?.read(b, 0, b.length, at))?.bytesRead ?? 0)
  } finally {
    await fh?.close()
  }
}

async function headOf(path: string): Promise<number | undefined> {
  const b = await read(path, 0)
  return b.length === SAMPLE ? crc32(b) : undefined
}

/** As soon as there is a beginning to remember. */
async function withHead(path: string, j: Joined): Promise<Joined> {
  if (j.head !== undefined || j.bytes < SAMPLE) return j
  const head = await headOf(path)
  return head === undefined ? j : { ...j, head }
}

/** Is there nothing of the video yet, only the header that comes in a piece of its own (fMP4; WebM: no cluster)? */
const isHeader = (b: Buffer): boolean =>
  b.toString('latin1', 4, 8) === 'ftyp' ? !/moof|mdat/.test(b.toString('latin1')) : b.toString('hex', 0, 4) === '1a45dfa3' && !b.includes('1f43b675', 0, 'hex')

/** Does a file begin with the header of fMP4, which is longer than `length`, and go on with it at `at`? */
async function beginsAnew(path: string, at: number, length: number): Promise<boolean> {
  const header = await read(path, 0, Math.min(SAMPLE, length))
  return header.toString('latin1', 4, 8) === 'ftyp' && header.equals(await read(path, at, header.length))
}

/** Does a file go on at `at` with a piece as it came, as far as it goes? (Also when nobody knows: one of them is not there yet.) */
async function hasAsItCame(path: string, at: number, piece: string | undefined): Promise<boolean> {
  const is = await read(path, at)
  const came = await read(piece, 0, is.length)
  return is.subarray(0, came.length).equals(came)
}

/** The size of `piece`, when the file has it at this place: it begins and ends like it. */
async function has(path: string, at: number, piece: string | undefined): Promise<number | undefined> {
  const size = piece === undefined ? undefined : await sizeOf(piece)
  if (!size) return undefined
  const length = Math.min(SAMPLE, size)
  for (const from of [0, size - length]) if (!(await read(piece, from, length)).equals(await read(path, at + from, length))) return undefined
  return size
}

/**
 * How far a file goes on after `from`, and a header of so many bytes, with the pieces that are there. What yt-dlp wrote in the
 * place of one that did not come is not the same as any that could be next. (Encrypted pieces never are: then it is `from`.)
 */
async function goesOn(path: string, from: Joined, pieces: ReadonlyMap<number, string>, header: number): Promise<Joined> {
  let to = from
  let at = from.bytes + header
  for (let size: number | undefined; (size = await has(path, at, pieces.get(to.n + 1))); ) {
    at += size
    to = { ...to, n: to.n + 1, bytes: at, plain: true }
  }
  return to
}

/** YouTube's pieces, all but the last one. */
const RANGE = 10 << 20

/**
 * What is in a file that Yakala 1.0.5 left. It deleted a piece as soon as it was in there and noted. With several connections
 * the note names the last piece in the file, or how many had come, whether they were in the file or not. So it can be relied on
 * when none waits, and when those that wait and those that have begun leave only one possibility. Nothing, when nobody knows
 * (or the note cannot be read): the video begins anew, with the pieces that wait.
 */
async function noted(f: InFolder, size: number): Promise<Joined> {
  const next = Math.min(...f.pieces.keys())
  const path = f.pieces.get(next)
  // It was ended before it had noted the last one, or deleted it.
  const at = size - ((path && (await sizeOf(path))) || Infinity)
  if ((next > 1 ? at >= 0 : at === 0) && (await has(`${f.path}.part`, at, path))) return { n: next, bytes: size }
  const index = await readFile(`${f.path}.ytdl`, 'utf8')
    .then((text) => (JSON.parse(text) as { downloader?: { current_fragment?: { index?: unknown } } }).downloader?.current_fragment?.index)
    .catch(() => undefined)
  if (!count(index) || !size) return { n: 0, bytes: 0 }
  const most = Math.min(index, next - 1, Math.min(...f.begun.keys()) - 1)
  const ranges = size / RANGE
  if (Number.isInteger(ranges) && ranges <= most) return { n: ranges, bytes: size }
  return most > 0 && index - f.pieces.size >= most ? { n: most, bytes: size } : { n: 0, bytes: 0 }
}

async function still(path: string, size: number): Promise<boolean> {
  await new Promise((r) => setTimeout(r, 30))
  return (await sizeOf(path)) === size
}

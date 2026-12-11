/**
 * The DownloadTask for media (yt-dlp + ffmpeg).
 *
 *  start   → frozen names + selector in engineState (resume continues the same .part files)
 *  pause   → kill the process tree; partial files stay; done rejects EngineError('paused')
 *  cancel  → kill the process tree; delete only this download's files; done rejects 'canceled'
 *  failure → stderr mapped to an ErrorCode; the cookie file is always deleted
 */
import { access, mkdir, rm, stat } from 'node:fs/promises'
import { constants as fsConstants } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { youtubeConnections } from '../../../shared/constants'
import type { DownloadItem, SubtitleOptions } from '../../../shared/types'
import { EngineError, type DownloadTask, type Logger, type StartContext, type TaskCallbacks, type TaskResult } from '../../contracts'
import type { Binaries } from '../binaries'
import { isMediaFile, ONLY_MEDIA } from '../filetypes'
import { sessionAtRisk } from '../session'
import { within } from '../http/checkpoint'
import { markFromInternet } from '../http/motw'
import { buildCommonArgs, buildDownloadArgs, EXTRACTOR_ARGS, isExtendedPath, plainPath, resolveFormat, selectorIds, type DownloadArgsInput, type DownloadPlan } from './args'
import { chosenOf, goesOnWith, onlyItsRest, parseChosen, sameAgain, withKnown, withLength, type Chosen } from './chosen'
import { madeEdges } from './clip/cut'
import { createReader } from './clip/fetch'
import { clipFileName } from './clip/name'
import { createPart, parseMade, parsePartState, type PartDeps, type PartState } from './clip/part'
import { writeCookieFile, type CookieFile } from './cookies'
import { goesToEnd, manifestLength } from './ending'
import { errorDetail, errorLines, LOCAL_FAILURES, mapPartError, mapYtDlpError, redactUrls } from './errors'
import { baseBudget, decideBase, deleteOwnedFiles, folderKey, isWorkName, listOwnedFiles, newWorkName, ownFilesIn, removeFiles, removeOnceDone, sameName, stubborn, toDisk, unavailableDrive, unfinishedOf105 } from './files'
import { giveName, inTurn, move, type Made } from './finish'
import { sanitizeHeaders, withReferer } from './headers'
import { requestFingerprint, type InfoJsonLease } from './infojson'
import { isSubtitles, JoinedPieces, parseJoined, type Gap, type JoinedState, type Look } from './joined'
import { alike, answerOf, countRefusal, Heard, lastMissing, LOOK_STALL_MS, mostMissing, parseRefused, saysNo, whyNotAll, worthALook, type Answer, type RefusedPieces } from './missing'
import { GONE, itemOf } from './playlist'
import { parseLine, ProgressTracker, type FormatInfo, type TrackerStatus } from './progress'
import { run, type RunHandle, type RunResult, TOO_MANY_PARTS, YTDLP_MEMORY } from './run'
import { downloadUrlFor, isYouTubeUrl } from './sites'

/**
 * How a YouTube download fetches its formats:
 *  - 'dashy': 10 MiB range fragments, -N of them at once (youtubeConnections), from the probe's info JSON;
 *  - 'plain': each format whole over one connection, the page extracted again (the first fallback);
 *  - 'ipv4':  'plain' over IPv4 only (the second; YouTube refuses some IPv6 ranges).
 * Each fallback is taken once, on HTTP 403 / 429 or fragments that could not be fetched, and kept in
 * engineState: a resumed download goes on as it went, because fragments appended to a .part file a
 * plain download wrote would corrupt it. After "too many requests" to the person's own session it is
 * only kept there: their next try goes that way.
 */
export type YouTubeTransport = 'dashy' | 'plain' | 'ipv4'

export interface MediaEngineState {
  v: 1
  engine: 'ytdlp'
  outputDir: string
  /** What the finished file is to be called (without its ending). */
  base: string
  /** What the files are called until then (files.ts). Absent in a state of 1.0.5: there it was `base`, see adopt(). */
  work?: string
  /** Not all the files that 1.0.5 left have that name yet. */
  adopting?: true
  selector: string
  qualityId?: string
  plan?: DownloadPlan
  /** Format ids yt-dlp actually downloads (before_dl print): where there are several, its files have them in their names. */
  formatIds?: string[]
  /** What the files are of (chosen.ts). */
  chosen?: Chosen[]
  /** The files are of another format, or yt-dlp cannot go on in them: they go before anything else happens. */
  others?: true
  /** yt-dlp cannot go on in its list, and begins with the first piece at every start (joined.ts). */
  fromFirst?: true
  /** The ending of what it downloads, before an MP3 or an MKV is made of that. */
  ext?: string
  /** It is writing the cover picture into the finished file: what ends that leaves a broken one. */
  covering?: true
  /** The video is finished, and about to get its name (a part: PartState.cut). */
  made?: Made
  /** YouTube only. A state without it was written before dashy: it goes on 'plain'. */
  yt?: YouTubeTransport
  /** Only a part of the video is wanted (request.clip): how far that is. */
  part?: PartState
  /** Which pieces are in the partial files (joined.ts). Absent in a state of 1.0.5. */
  joined?: JoinedState
  /** The pieces at which the last runs ended (missing.ts; not for YouTube). */
  refused?: RefusedPieces
  createdAt: number
}

/** The next way to try after `t` failed (see YouTubeTransport). */
export function nextTransport(t: YouTubeTransport): YouTubeTransport | undefined {
  return t === 'dashy' ? 'plain' : t === 'plain' ? 'ipv4' : undefined
}

/**
 * Why a YouTube run that got as far as downloading failed, when fewer connections or IPv4 may fix it:
 * HTTP 403 / 429, or fragments that could not be fetched. Undefined for anything else (disk full …).
 * Only the ERROR lines count: a warning (a subtitle refused with 429) is not why the run failed.
 */
export function transportFailure(lines: readonly string[]): string | undefined {
  const text = errorLines(lines).join('\n')
  if (/HTTP Error 403|403: Forbidden/i.test(text)) return 'HTTP 403'
  if (/HTTP Error 429|429: Too Many Requests/i.test(text)) return 'HTTP 429'
  if (/fragment \d+ not found|Giving up after \d+ fragment retries|unable to download (?:video data|fragment)|Did not get any data blocks|got 0 bytes|The downloaded file is empty/i.test(text)) return 'fragments'
  return undefined
}

export function parseMediaState(raw: unknown): MediaEngineState | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const s = raw as Partial<MediaEngineState>
  if (s.v !== 1 || s.engine !== 'ytdlp' || typeof s.outputDir !== 'string' || typeof s.base !== 'string' || !s.base || typeof s.selector !== 'string') {
    return undefined
  }
  const rawPlan = s.plan && typeof s.plan === 'object' ? s.plan : undefined
  const plan: DownloadPlan | undefined = rawPlan
    ? {
        ext: typeof rawPlan.ext === 'string' ? rawPlan.ext : undefined,
        extractAudio: typeof rawPlan.extractAudio === 'boolean' ? rawPlan.extractAudio : undefined,
        merge: rawPlan.merge === 'mp4' || rawPlan.merge === 'mkv' ? rawPlan.merge : undefined
      }
    : undefined
  const work = typeof s.work === 'string' && isWorkName(s.work) && basename(s.work) === s.work ? s.work : undefined
  const made = work && parseMade(s.made, work)
  const formatIds = Array.isArray(s.formatIds) ? s.formatIds.filter((x): x is string => typeof x === 'string').slice(0, 20) : undefined
  const chosen = parseChosen(s.chosen, formatIds)
  return {
    v: 1,
    engine: 'ytdlp',
    outputDir: s.outputDir,
    base: s.base,
    ...(work ? { work, ...(s.adopting === true ? { adopting: true } : {}) } : {}),
    selector: s.selector,
    qualityId: typeof s.qualityId === 'string' ? s.qualityId : undefined,
    plan,
    formatIds,
    ...(chosen ? { chosen } : {}),
    ...(s.others === true ? { others: true } : {}),
    ...(s.fromFirst === true ? { fromFirst: true } : {}),
    yt: s.yt === 'dashy' || s.yt === 'plain' || s.yt === 'ipv4' ? s.yt : undefined,
    ...(typeof s.ext === 'string' ? { ext: s.ext } : {}),
    ...(s.covering === true ? { covering: true } : {}),
    ...(made ? { made } : {}),
    ...(work && s.part ? { part: parsePartState(s.part, work) } : {}),
    ...(s.joined ? { joined: parseJoined(s.joined) } : {}),
    ...(s.refused ? { refused: parseRefused(s.refused) } : {}),
    createdAt: typeof s.createdAt === 'number' ? s.createdAt : Date.now()
  }
}

/**
 * The files that 1.0.5 left of this download, under the video's name. Another one of the list can have the same: every Reel
 * of an account is called alike, and one that was refused, or paused in its first second, had no file yet when the next one
 * looked for a free name. `mixed`: the other one has been at work in them.
 */
async function leftBy105(item: DownloadItem, state: MediaEngineState, rows: readonly DownloadItem[]): Promise<{ own: string[]; mixed: boolean }> {
  if (state.work && !state.adopting) return { own: [], mixed: false }
  const others = rows.filter((o) => o.id !== item.id)
  const alike = others.filter((o) => {
    const s = state.work ? undefined : parseMediaState(o.engineState)
    return s && !s.work && sameName(s.base, state.base) && folderKey(s.outputDir) === folderKey(state.outputDir)
  })
  // What is there was begun by the one that came last.
  if (alike.some((o) => (parseMediaState(o.engineState) as MediaEngineState).createdAt > state.createdAt)) return { own: [], mixed: false }
  const theirs = new Set(others.flatMap((o) => (o.filePath ? [folderKey(`${o.filePath}.part`)] : [])))
  const files = await unfinishedOf105(state.outputDir, state.base, state.formatIds?.length ? new Set(state.formatIds) : undefined)
  return { own: files.filter((p) => !theirs.has(folderKey(p))), mixed: alike.some((o) => o.progress.downloadedBytes > 0) }
}

/** Deletes what a download that is not finished has in its folder. */
export async function deleteFilesOf(item: DownloadItem, state: MediaEngineState, rows: readonly DownloadItem[]): Promise<string[]> {
  const old = await removeFiles(state.outputDir, (await leftBy105(item, state, rows)).own)
  return state.work ? [...old, ...(await deleteOwnedFiles(state.outputDir, state.work))] : old
}

export interface MediaTaskDeps {
  binaries: Binaries
  log: Logger
  tempDir: string
  /** Facts from the probe (container, merge format, -x) for this item's quality, when known. */
  planFor?(item: DownloadItem, ctx: StartContext, signal: AbortSignal): Promise<DownloadPlan | undefined>
  /** The probe's info JSON for one of `urls`, when it was asked for the same way (requestFingerprint) and has `formatIds`; held by one run. */
  infoJson?(urls: ReadonlyArray<string | undefined>, fingerprint: string, formatIds: readonly string[]): InfoJsonLease | undefined
  /** For a part of a video (request.clip). */
  part?: PartDeps
  /** In-process reservation of output bases, so two parallel downloads never share one. */
  reserve(dir: string, base: string): () => void
  reserved(dir: string): ReadonlySet<string>
  /** When a running yt-dlp is restarted for a new share of the speed limit (tests shorten it). */
  shareTiming?: ShareTiming
  /** yt-dlp's wait before it asks for a piece again (tests shorten it). */
  retrySleep?: string
  /** How often the folder is looked at for pieces that are in the file by now (tests). */
  joinedEveryMs?: number
  /** For how long nothing comes before a look is given up (tests). */
  lookStallMs?: number
}

/** So many looks in one start: each of them leaves something out, or finds that it comes now. */
const MOST_LOOKS = 60

/** So often a download begins anew in one start because what is there cannot be gone on with. */
const MOST_ANEW = 5

/** yt-dlp's words when a piece does not come, whatever the reason. */
const PIECE_FAILED = /Giving up after \d+|Did not get any data blocks|fragment \d+ not found|unable to (?:open|write)/i
/** The same before the video has begun: then it is one of the subtitles'. (The last one: it came and is none, but a page.) */
const SUBTITLE_PIECE_FAILED = /\[download\] Got error: .*Giving up after \d+|Did not get any data blocks|fragment \d+ not found|\bParse error at position \d+/i
/** Another program has a file open that yt-dlp does not need any more (its note): nothing is wrong with the video. */
const LEAVES_BEHIND = /unable to remove file/i
/** The same of subtitles that are in the video by now, or that it has made an .srt of. */
const CANNOT_DELETE = /unable to delete file (.+)/i

const MEDIA_EXT = /^\.(mp4|m4v|mkv|webm|mov|flv|3gp|ts|avi|ogv|m4a|mka|opus|ogg|oga|mp3|aac|flac|wav|weba|wma|aiff|alac)$/i
/** Into these yt-dlp writes a cover where they lie; of the others it makes a copy. */
const COVER_IN_PLACE = /\.(?:m4a|mp4|m4v|mov|opus|ogg|flac)$/i
const THUMB_EMBED_FAILED = /Postprocessing: .*thumbnail embedding|EmbedThumbnail.*(?:error|failed)|Supported filetypes for thumbnail embedding/i

/** `covering`: that was what yt-dlp was at. Of a cover that is no picture, but a page or nothing, it only says that ffmpeg has failed. */
function coverFailed(stderr: readonly string[], covering = false): boolean {
  if (stderr.some((l) => THUMB_EMBED_FAILED.test(l))) return true
  return covering && stderr.some((l) => /\bERROR: Postprocessing:/.test(l)) && !LOCAL_FAILURES.has(mapYtDlpError(stderr).code)
}

async function permissionError(e: unknown, dir: string): Promise<EngineError> {
  if (EngineError.is(e)) return e
  const code = (e as NodeJS.ErrnoException)?.code
  if (code === 'ENOSPC') return new EngineError('disk-full', 'Not enough disk space', dir)
  // An unplugged USB disk or a lost network drive is no permission problem: say which drive is gone.
  const drive = await unavailableDrive(dir)
  if (drive) return new EngineError('permission', `The drive ${drive} is not available`, `${dir}: ${code ?? String(e)}`)
  return new EngineError('permission', 'Cannot write to the download folder', `${dir}: ${code ?? String(e)}`)
}

/** Windows' limit for a folder (MAX_PATH less room for an 8.3 name); a file's is 260. */
const MAX_DIR_PATH = 248

/**
 * yt-dlp's last error is Windows refusing a path for its length: "[Errno 2] No such file or
 * directory: '<path>'", "[WinError 3] <localised words>: '<path>'" or "[WinError 206] …", naming
 * a plain (not extended-length) path of 248 characters or more. The path is Python's repr of it:
 * quoted, every backslash doubled.
 */
export function pathTooLong(lines: readonly string[]): boolean {
  const last = [...lines].reverse().find((l) => /\bERROR:/.test(l))
  const m = last ? /\[(?:Errno 2|WinError (?:3|206))\][^'"]*(['"])(.*)\1/.exec(last) : null
  if (!m) return false
  const path = m[2].replace(/\\\\/g, '\\').replace(/\\(['"])/g, '$1')
  return path.length >= MAX_DIR_PATH && /^(?:[A-Za-z]:\\|\\\\)/.test(path) && !isExtendedPath(path)
}

/* ------------------------------------------------------------------------------------ */
/* Following the speed limit                                                              */
/* ------------------------------------------------------------------------------------ */

/** How often a running yt-dlp asks the limiter for its share (cheap: no I/O). */
export const SHARE_POLL_MS = 500

export interface ShareTiming {
  /** A new share must hold this long before yt-dlp is restarted for it (a burst of changes → one restart). */
  settleMs: number
  /**
   * A run is never restarted sooner than this after its bytes began to flow: every restart costs
   * the start-up again (for YouTube the whole extraction), so each run moves the download on first.
   */
  minRunMs: number
}

export const SHARE_TIMING: ShareTiming = { settleMs: 1500, minRunMs: 5000 }

/** Smaller changes are not worth a restart (the start-up costs more than the difference). */
const SHARE_TOLERANCE = 0.05

/** Does a process running with `running` B/s (0 = unlimited) need a restart for `next`? */
export function shareChanged(running: number, next: number): boolean {
  if (running <= 0 || next <= 0) return running > 0 !== next > 0
  return Math.abs(next - running) / running >= SHARE_TOLERANCE
}

/**
 * yt-dlp only takes a speed limit on its command line (--limit-rate), so a running download
 * follows a new limit, or a new number of downloads sharing it, by being restarted: it continues
 * from its .part and fragment files, as after pause and resume. One follower per run decides
 * when. Pure: the caller passes the time.
 */
export class ShareFollower {
  private since: number | undefined

  constructor(
    /** The share this run was started with (0 = unlimited). */
    readonly running: number,
    /** When this run's bytes began to flow. */
    private readonly flowingSince: number,
    private readonly timing: ShareTiming = SHARE_TIMING
  ) {}

  /** Feeds the share the limiter gives now; true → restart the run with it. */
  update(next: number, now: number): boolean {
    if (!shareChanged(this.running, next)) {
      this.since = undefined
      return false
    }
    this.since ??= now
    return now - this.since >= this.timing.settleMs && now - this.flowingSince >= this.timing.minRunMs
  }
}

/** The finished media file: yt-dlp's after_move path, else the largest "<base>.<media ext>" we own. */
async function findFinalFile(dir: string, base: string, reported?: string): Promise<string | undefined> {
  if (reported) {
    try {
      const s = await stat(reported)
      if (s.isFile() && s.size > 0) return reported
    } catch {
      /* fall through */
    }
  }
  let best: { p: string; size: number } | undefined
  for (const p of await listOwnedFiles(dir, base)) {
    const name = p.slice(dir.length + 1)
    const rest = name.slice(base.length)
    if (rest.split('.').length !== 2 || !MEDIA_EXT.test(extname(name))) continue // "<base>.<ext>" only
    try {
      const s = await stat(p)
      if (s.isFile() && (!best || s.size > best.size)) best = { p, size: s.size }
    } catch {
      /* gone */
    }
  }
  return best?.p
}

/** The pieces and the notes of a run that another way of fetching follows (YouTubeTransport). */
async function removePieces(dir: string, base: string): Promise<void> {
  for (const p of await listOwnedFiles(dir, base)) {
    if (/\.ytdl$|\.part-Frag\d+(?:\.part)?$/i.test(p)) await rm(p, { force: true }).catch(() => {})
  }
}

async function deleteThumbnails(dir: string, base: string): Promise<void> {
  for (const ext of ['webp', 'png', 'jpg', 'jpeg']) await rm(join(dir, `${base}.${ext}`), { force: true }).catch(() => {})
}

export function createMediaTask(deps: MediaTaskDeps, item: DownloadItem, ctx: StartContext, cb: TaskCallbacks): DownloadTask {
  const log = deps.log
  let stopReason: 'pause' | 'cancel' | null = null
  let handle: RunHandle | null = null
  let settled = false
  let state: MediaEngineState | undefined = parseMediaState(item.engineState)
  /** No state yet: the item's first start (a retry or a resume has one). */
  const firstStart = !state
  const planAbort = new AbortController()
  const clip = item.request.clip
  const rows = (): readonly DownloadItem[] => ctx.others?.() ?? []
  const saved = (): Promise<unknown> => within(cb.saveNow?.() ?? Promise.resolve(), 5000)
  const clean = async (): Promise<void> => {
    if (state) await deleteFilesOf(item, state, rows())
  }
  /** What 1.0.5 left gets a name of its own. */
  const adopt = (st: MediaEngineState): Promise<void> =>
    inTurn(st.outputDir, async () => {
      const { own, mixed } = await leftBy105(item, st, rows())
      if (!st.work) {
        log.info(`${item.id}: ${own.length} files of "${st.base}" are from an older version${mixed ? ', and another download has written into them' : ''}`)
        if (mixed) await removeFiles(st.outputDir, own.splice(0))
        st.work = newWorkName(st.base, baseBudget(st.outputDir))
        st.adopting = true
        cb.onEngineState({ ...st })
        await saved()
      }
      for (const p of own) await move(p, join(st.outputDir, `${st.work}${basename(p).slice(st.base.length)}`))
      st.adopting = undefined
    })

  const execute = async (): Promise<TaskResult> => {
    // Taken first, before anything is awaited: downloads the manager starts together count each
    // other before any of them reads its share of the speed limit.
    const lease = ctx.limiter.acquire()
    let unreserve: () => void = () => {}
    let cookieFile: CookieFile | undefined
    let untrack: (() => void) | undefined
    let info: InfoJsonLease | undefined
    try {
      const bins = await deps.binaries.ready({ forDownload: true })
      if (stopReason) throw stopError()
      if (!bins.ytdlp) throw new EngineError('engine-missing', 'yt-dlp is not available')

      const outputDir = state?.outputDir ?? item.outputDir
      try {
        await mkdir(outputDir, { recursive: true })
        await access(outputDir, fsConstants.W_OK)
        if (state && (!state.work || state.adopting)) await adopt(state)
      } catch (e) {
        throw await permissionError(e, outputDir)
      }
      if (stopReason) throw stopError()

      /* ---- names: decided once, reserved at once, then frozen in engineState ---- */
      const youtube = isYouTubeUrl(item.request.url)
      if (!state) {
        const named = clip && !item.request.filename ? clipFileName(item.title || 'video', clip, item.request.duration, baseBudget(outputDir)) : item.request.filename
        const base = decideBase(outputDir, named, item.title || 'video', deps.reserved(outputDir))
        unreserve = deps.reserve(outputDir, base)
        const fmt = resolveFormat(item.request.qualityId, item.request.formatSelector, ctx.settings.container)
        const plan = await deps.planFor?.(item, ctx, planAbort.signal).catch((e: unknown) => {
          // The page was asked for this very download: its complaint about the session is the answer.
          if (EngineError.is(e) && sessionAtRisk(e.code, ctx.cookies)) throw e
          return undefined
        })
        if (stopReason) throw stopError()
        state = {
          v: 1,
          engine: 'ytdlp',
          outputDir,
          base,
          selector: fmt.selector,
          qualityId: item.request.qualityId,
          plan,
          yt: youtube ? 'dashy' : undefined,
          createdAt: Date.now()
        }
      } else {
        unreserve = deps.reserve(outputDir, state.base)
      }
      const st = state
      const begins = !st.work
      const work = (st.work ??= newWorkName(st.base, baseBudget(outputDir)))
      // Begun before dashy existed: it goes on with whole formats (see YouTubeTransport).
      if (youtube && !st.yt) st.yt = 'plain'
      cb.onEngineState({ ...st })
      // Files of which the list does not know the name would stay for good.
      if (begins) await saved()

      untrack = deps.binaries.track()
      // One tracker for every run: after a restart the parts it knows (sizes, finished ones) stay.
      const tracker = new ProgressTracker()
      let liveDetected = false
      // The local API (the AI connection) saves only media (filetypes.ts). yt-dlp keeps to its own
      // list of safe extensions, but that list has room for more than media (.asx, .url …): another
      // kind is refused as soon as yt-dlp says what it is about to write, and again on the finished file.
      const refuses = (name: string): boolean => item.request.source === 'api' && !isMediaFile(name)
      let refused = false
      let lastStatus: TrackerStatus = 'downloading'
      /** When the current run's bytes began to flow (undefined while yt-dlp still starts or extracts). */
      let flowingAt: number | undefined
      /** The current run got past extraction (yt-dlp printed the chosen format). */
      let sawFormat = false
      /** Set after a run failed on a name too long for a plain path: the next runs use the extended form. */
      let extendedPaths = false
      if (ctx.cookies?.length) cookieFile = await writeCookieFile(ctx.cookies, deps.tempDir)
      const headers = withReferer(sanitizeHeaders(item.request.headers), item.request.pageUrl, item.request.url)
      // The probe's info JSON when this download asks the way the probe did: no second extraction.
      // Only on the item's first start (a retry or a resume reads the page), looked up by the link
      // itself (never the page a sniffed stream came from), taken by each run of this start (a restart
      // for the speed limit) until a run from it fails. The whole formats of a fallback read the page.
      const fingerprint = requestFingerprint({ proxy: ctx.settings.proxy, headers, cookies: ctx.cookies, extractorArgs: EXTRACTOR_ARGS })
      let fromPage = !firstStart
      const takeInfo = (): InfoJsonLease | undefined =>
        fromPage || st.yt === 'plain' || st.yt === 'ipv4' ? undefined : deps.infoJson?.([item.request.url], fingerprint, selectorIds(st.selector))
      const container = ctx.settings.container
      const isAudio = resolveFormat(st.qualityId, st.selector, container).audio !== false
      // In a deep folder yt-dlp got (and reports) the extended-length form; the item keeps the plain one.
      const reportedPath = (): string | undefined => (tracker.finalPath ? plainPath(tracker.finalPath) : undefined)

      const ytdlp = (): string => deps.binaries.current?.().ytdlp ?? (bins.ytdlp as string)
      const clear = async (): Promise<void> => void (await deleteOwnedFiles(st.outputDir, work))
      const ownFiles = (): Promise<string[]> => listOwnedFiles(st.outputDir, work)
      const isFormat = (name: string): boolean => (st.formatIds ?? []).some((id) => name.startsWith(`${work}.f${id}.`))
      const isVideo = (name: string): boolean => name === `${work}${extname(name)}` && MEDIA_EXT.test(extname(name))
      /** Subtitles in this language? The settings have "pt-br", the site "pt-BR": for yt-dlp that is the same. */
      const isIn = (lang: string, name: string): boolean => lang === 'all' || name.toLowerCase().startsWith(`${work}.${lang}.`.toLowerCase())
      const isHls = (name: string): boolean => {
        const its = st.chosen?.find((c) => !c.apart || name.startsWith(`${work}.f${c.id}.`))
        // 1.0.5 did not note it.
        return its?.is.length ? !!its.hls : !st.yt
      }
      const save = (): void => cb.onEngineState({ ...st })
      const files = new JoinedPieces({
        files: () => ownFilesIn(st.outputDir, work),
        state: st.joined,
        save: (joined) => {
          st.joined = joined
          save()
        },
        saved,
        ...{ isFormat, isVideo, isHls },
        fromFirst: () => !!st.fromFirst,
        stop: () => void handle?.kill(),
        log,
        everyMs: deps.joinedEveryMs
      })
      /** Files that yt-dlp has no use for any more and could not delete: they do not get the video's name, and clear() deletes them. */
      const useless = new Set<string>()
      const part =
        clip &&
        createPart({
          ...{ deps, item, ctx, st, cb, work, tracker, fingerprint, clear, useless },
          common: { proxy: ctx.settings.proxy, cookieFile: cookieFile?.path, headers },
          tools: { ytdlp, ffmpeg: bins.ffmpeg, ffprobe: bins.ffprobe },
          signal: planAbort.signal,
          check: () => {
            if (stopReason) throw stopError()
          },
          startOver: () => startOver()
        })
      /** Nothing of what is there may stay: yt-dlp would go on in it. */
      const startOver = async (): Promise<void> => {
        await inFolder(async () => {
          for (const p of await ownFilesIn(st.outputDir, work)) await stubborn(() => rm(p, { force: true }))
        })
        st.refused = st.chosen = st.others = undefined
        files.forget()
        tracker.restart()
        lastStatus = 'downloading'
      }
      /**
       * What a finished video has no use for: pieces and notes, subtitles that never got their name, and the formats it was put
       * together from (yt-dlp deletes those itself, unless it was ended at that very moment).
       */
      const tidyUp = async (made: string): Promise<void> => {
        for (const p of await ownFiles()) {
          const name = basename(p)
          if (name !== basename(made) && (isFormat(name) || /\.ytdl$|\.part(?:-Frag\d+(?:\.part)?)?$/i.test(name))) await rm(p, { force: true }).catch(() => {})
        }
      }
      const result = async (filePath: string): Promise<TaskResult> => {
        await inFolder(() => toDisk(filePath))
        const { size } = await stat(filePath)
        const missingPieces = files.leftOut()
        // As a browser would: a document or playlist that yt-dlp was handed as a "video" carries the Mark of the Web (media
        // files are left as they are; see needsMark).
        await markFromInternet(filePath, itemOf(item.request.url).page, item.request.pageUrl)
        cb.onMeta({ filePath, ext: extname(filePath).slice(1).toLowerCase() })
        return { filePath, size, ...(missingPieces ? { missingPieces } : {}) }
      }
      const inFolder = async <T>(act: () => Promise<T>): Promise<T> => {
        try {
          return await act()
        } catch (e) {
          throw await permissionError(e, st.outputDir)
        }
      }
      /** yt-dlp is done with a DASH video, and its last piece did not come: is there one (ending.ts)? */
      const lastPiece = async (made: string): Promise<void> => {
        if (!files.lacksLast || !bins.ffprobe) return
        try {
          const length = (await lengthInManifest().catch(() => undefined)) ?? (told?.duration || undefined)
          const before = !!length && clip?.end !== undefined && clip.end < length
          if (before || (length && goesToEnd(await madeEdges({ ffmpeg: '', ffprobe: bins.ffprobe, signal: planAbort.signal }, made, length), length))) files.lastIsNone()
          log.info(`${item.id}: its last piece is ${files.lacksLast ? 'missing' : 'none'}; its length is ${length ?? 'not known'}`)
        } catch (e) {
          log.debug(`${item.id}: nobody knows whether its last piece is missing`, e)
        }
        if (stopReason) throw stopError()
      }
      /** What yt-dlp has worked out the number of pieces from. The site may say something else of the video. */
      const lengthInManifest = async (): Promise<number | undefined> => {
        const url = manifest
        if (!url || !deps.part) return undefined
        const args = (): string[] => buildCommonArgs({ ...deps.binaries.commonArgs(), proxy: ctx.settings.proxy, cookieFile: cookieFile?.path, headers })
        const read = createReader({ exe: ytdlp, args, env: () => deps.binaries.processEnv(), tempDir: deps.tempDir, writeInfo: deps.part.writeInfo, signal: planAbort.signal })
        const [answer] = await read([{ url }])
        return answer && manifestLength(answer.body.toString('utf8'))
      }
      /** The video gets its name. Undefined: it is not there. */
      const named = async (made: Made): Promise<string | undefined> => {
        const besides = async (): Promise<Array<[string, string]>> =>
          (await ownFiles()).flatMap((p): Array<[string, string]> => (isSubtitles(p) && !useless.has(basename(p)) ? [[p, basename(p).slice(work.length)]] : []))
        const keep = async (now: Made): Promise<void> => {
          st.made = now
          save()
          await saved()
        }
        for (const [path] of await besides()) await toDisk(path)
        await keep(made)
        // The last moment to stop: a file with its name is a finished download.
        if (stopReason) throw stopError()
        const path = await giveName({ dir: st.outputDir, made, besides, reserved: deps.reserved(st.outputDir), keep })
        if (path) await clear()
        return path
      }
      /** yt-dlp is done with the video. Undefined: a part that has to be fetched again. */
      const finish = async (made: string): Promise<string | undefined> => {
        await tidyUp(made)
        if (part) return part.finish(made)
        const path = await inFolder(async () => {
          await toDisk(made)
          return named({ from: basename(made), name: `${st.base}${extname(made)}`, size: (await stat(made)).size })
        })
        if (!path) throw new EngineError('unknown', 'The finished file is gone', basename(made))
        return path
      }
      const ready = part ? await part.resume() : st.made && (await inFolder(() => named(st.made as Made)))
      if (ready) return await result(ready)
      st.made = undefined
      // The subtitles can be wanted in another way than at the last start, or no more: what is there of others would get the
      // video's name in the end. (An .srt was made to lie beside it. Into the video goes what the site gives.)
      const subs = item.request.subtitles ?? ctx.settings.subtitles
      const unwanted = (name: string): boolean => !subs.enabled || !subs.langs.some((lang) => isIn(lang, name)) || (subs.embed && /\.srt$/i.test(name))
      await removeFiles(st.outputDir, (await ownFiles()).filter((p) => isSubtitles(p) && unwanted(basename(p))))
      /**
       * What was being made when the last run was ended. yt-dlp writes an MP3, and a video that goes into another container,
       * straight to the last name, beside what it is made of; and a cover picture into the finished sound itself: it would take
       * what is there for finished. Everything else becomes "<work>.temp.<ext>" first; its ffmpeg may still be at that, and
       * another one would write to the same file.
       */
      const dropHalfMade = async (): Promise<void> => {
        const own = await ownFiles()
        const whole = own.filter((p) => isVideo(basename(p)))
        const made = whole.length > 1 ? whole.filter((p) => extname(p).slice(1) !== st.ext) : []
        const half = [...own.filter((p) => basename(p).startsWith(`${work}.temp.`)), ...(st.covering ? whole.filter((p) => COVER_IN_PLACE.test(p)) : made)]
        for (const p of half) {
          log.info(`${item.id}: ${basename(p)} may be half finished, it is made again`)
          await removeOnceDone(p, () => {
            if (stopReason) throw stopError()
            if (lastStatus === 'processing') return
            lastStatus = 'processing'
            cb.onStatus(lastStatus)
          })
        }
        st.covering = undefined
      }
      /** What every run gets. */
      const basics = () => ({
        ...deps.binaries.commonArgs(),
        url: downloadUrlFor(item.request.url, !!cookieFile),
        settings: ctx.settings,
        outputDir: st.outputDir,
        base: work,
        formatIds: st.formatIds,
        extendedPaths,
        proxy: ctx.settings.proxy,
        cookieFile: cookieFile?.path,
        headers
      })
      const settle = (look?: Look): Promise<void> => inFolder(() => files.settle(look))
      /** yt-dlp has complained about the video (not about its subtitles: they come before it says which format it takes); it says the file is done. */
      let complained = false
      let sawDone = false
      /** HTTP 416, see below; and so many times only the rest of a file came after one (chosen.ts). */
      let beyond = false
      let rests = 0
      /** So often it has begun anew in this start. */
      let anew = 0
      /** What it says of the format; where its pieces are listed. */
      let told: FormatInfo | undefined
      let manifest: string | null | undefined
      /** In a run for the pieces of a part it does not choose the formats itself (clip/part.ts). */
      let chooses = true
      /** Are the files of what it is about to write to them? */
      const compare = (now: Chosen[]): void => {
        if (st.others) return
        const was = st.chosen ?? []
        if (goesOnWith(was, now)) {
          const known = withKnown(was, now)
          if (JSON.stringify(known) === JSON.stringify(st.chosen)) return
          st.chosen = known
          return save()
        }
        fromNothing(`its files are of ${JSON.stringify(was)}, now it would be ${JSON.stringify(now)}`)
      }
      const fromNothing = (why: string): void => {
        log.info(`${item.id}: ${why}`)
        st.others = true
        void handle?.kill()
        save()
        void saved()
      }
      /** After a run: does the video have to begin anew? */
      const beginsAnew = (): boolean => {
        if (files.hasToBegin) {
          st.fromFirst = st.others = true
          save()
        }
        return !!st.others
      }
      /** The formats that the last run chose, the one that is fetched, and those of which a piece did not come. */
      let formats: string[] = []
      let fetching: string | undefined
      const without = new Set<string | undefined>()
      const formatOf = (file: string): string | undefined =>
        formats.find((id) => file.startsWith(`${work}.f${id}.`)) ?? (formats.length === 1 && file === `${work}${extname(file)}` ? formats[0] : undefined)
      let looks = 0
      /** A piece of the subtitles does not come: they get a run of their own before the video. */
      let subtitlesLack = false
      let subtitlesFirst: 'there' | undefined
      /** After that: the ones that came. The others are not asked for again. */
      const subtitlesThere = async (): Promise<SubtitleOptions> => {
        const names = (await ownFiles()).map((p) => basename(p)).filter(isSubtitles)
        return { ...subs, langs: subs.langs.filter((lang) => names.some((name) => isIn(lang, name))) }
      }

      /** A run on the side. */
      const aside = async (args: string[], onStdoutLine: (line: string) => void, reading: () => boolean): Promise<RunResult> => {
        const current = run({
          exe: ytdlp(),
          args,
          env: deps.binaries.processEnv(),
          stderrLines: 80,
          memoryLimit: { ...YTDLP_MEMORY, watch: reading },
          onStdoutLine,
          onStderrLine: (line) => cb.onLog?.(redactUrls(line))
        })
        handle = current
        if (stopReason) void current.kill()
        return current.done.finally(() => {
          handle = null
        })
      }

      /** A run that asks for a piece once more, and for those after it (`upTo`: only up to it). `gap`: if it has not come. */
      const ask = async (piece: Gap, formatId: string, answer: Answer, upTo = false): Promise<{ r: RunResult; heard: Heard; gap?: Gap }> => {
        await settle({ name: piece.name, piece: piece.piece, after: !upTo, stallMs: deps.lookStallMs ?? LOOK_STALL_MS, anew: saysNo(answer) })
        const heard = new Heard()
        let began = false
        const args = buildDownloadArgs({
          ...basics(),
          extractorArgs: EXTRACTOR_ARGS,
          retrySleep: deps.retrySleep,
          limitBytesPerSec: lease.share(),
          look: { formatId, file: piece.name, upTo }
        })
        const listen = (line: string): void => {
          heard.line(line)
          if (parseLine(line).type !== 'format') return
          began = true
          files.begins()
        }
        const keptUp = files.follow()
        let r: RunResult
        try {
          r = await aside(args, listen, () => !began)
        } finally {
          await keptUp(stopReason !== 'cancel')
        }
        if (stopReason) throw stopError()
        if (beginsAnew()) return { r, heard }
        for (const n of files.pages.get(piece.name) ?? []) heard.set(n, 'page')
        const gap = (await inFolder(() => files.gaps())).find((g) => g.name === piece.name && g.piece === piece.piece)
        return { r, heard, gap }
      }

      /** Does the site give us anything of this format now? Its beginning is asked for, into a file of its own (dropHalfMade). */
      const givesUs = async (gap: Gap, formatId: string, answer: Answer): Promise<boolean> => {
        log.info(`look ${item.id}: none came after ${gap.piece} of ${gap.name}; does the site give its beginning now?`)
        const name = `${work}.temp${gap.name.slice(work.length)}`
        await ask({ name, piece: 0, next: false, after: [], brought: false }, formatId, answer, true)
        return files.gaveSome(name)
      }

      /**
       * Is it this piece, or does the site not give us anything? (missing.ts) True: the download can go on. Otherwise how
       * the look ended, and what the site said in it.
       */
      const look = async (piece: Gap, formatId: string, answer: Answer, times: number): Promise<true | { r: RunResult; said: Answer }> => {
        log.info(`look ${item.id}: does the site give a piece after ${piece.piece} of ${piece.name}?`)
        const { r, heard, gap } = await ask(piece, formatId, answer)
        if (!gap) return true
        const { total } = heard
        const said = heard.get(gap.piece) ?? answer
        const atEnd = !r.killed && (r.code === 0 || answerOf(r.stderrTail) !== undefined)
        const counted = !isHls(gap.name)
        const to = LOCAL_FAILURES.has(mapYtDlpError(r.stderrTail, r.code).code) ? undefined : lastMissing({ gap, times, answer, heard, total, atEnd, counted })
        if (to === undefined || files.leftOut(gap.name) + to - gap.piece + 1 > mostMissing(total)) return { r, said }
        if (!gap.brought && !(await givesUs(gap, formatId, said))) return { r, said }
        // It may come by now. (After this all that comes before it is in the file, also of encrypted pieces.)
        const again = await ask(gap, formatId, said, true)
        if (!again.gap) return true
        const now = again.heard.get(gap.piece) ?? answerOf(again.r.stderrTail)
        if (!again.gap.next || again.gap.first || !alike(said, now)) return { r: again.r, said: now ?? said }
        files.leaveOut(again.gap, to, counted && !!total && to >= total)
        log.warn(`${item.id}: the site does not have pieces ${gap.piece} to ${to} of ${total ?? '?'} of ${gap.name}; on after them`)
        return true
      }

      /** The site did not give a piece. As look(); undefined: it is not time for one. */
      const goOnAfter = async (answer: Answer): Promise<true | { r: RunResult; said: Answer } | undefined> => {
        // It cannot go on after a piece.
        if (st.fromFirst) return undefined
        const all = await inFolder(() => files.gaps())
        // Another file may only have been in the middle of it when the run was over.
        const its = all.filter((gap) => without.has(formatOf(gap.name)))
        const gaps = its.length ? its : all
        const refused = gaps.reduce(countRefusal, st.refused ?? {})
        st.refused = refused
        cb.onEngineState({ ...st })
        for (const gap of gaps) {
          const formatId = formatOf(gap.name)
          if (!formatId || !worthALook(gap, refused[gap.name].times, answer) || ++looks > MOST_LOOKS) return undefined
          const found = await look(gap, formatId, answer, refused[gap.name].times)
          if (found !== true || st.others) return found
        }
        return gaps.length > 0 || undefined
      }

      const onLine = (line: string, stream: 'out' | 'err'): void => {
        const ev = parseLine(line)
        if (ev.type === 'line') {
          if (stream === 'err' || /^(WARNING|ERROR)/.test(line)) cb.onLog?.(redactUrls(line))
          const left = CANNOT_DELETE.exec(line)?.[1]
          if (left) useless.add(basename(left))
          if (stream === 'err' && sawFormat && !LEAVES_BEHIND.test(line)) {
            complained ||= /\bERROR:/.test(line)
            if (PIECE_FAILED.test(line)) {
              files.pieceFailed()
              without.add(fetching ?? formats[0])
            }
          }
          if (stream === 'err' && !sawFormat && !subtitlesFirst && SUBTITLE_PIECE_FAILED.test(line)) {
            subtitlesLack = true
            void handle?.kill()
          }
          return
        }
        if (ev.type === 'progress') {
          if (ev.p.status === 'downloading') flowingAt ??= Date.now()
          if (ev.p.status === 'finished') files.fileDone()
          if (sawFormat && ev.formatId && ev.formatId !== 'NA') {
            fetching = ev.formatId
            if (chooses && st.chosen) compare(st.chosen.map((c) => (c.id === ev.formatId ? withLength(c, ev.p) : c)))
            if (chooses && st.chosen?.some((c) => c.id === ev.formatId && onlyItsRest(c, ev.p))) {
              rests++
              fromNothing(`only the rest of format ${ev.formatId} came, ${ev.p.downloaded_bytes} bytes`)
            }
          }
        }
        if (ev.type === 'format') {
          told = ev.info
          manifest = ev.info.manifest_url
        }
        if (ev.type === 'parts') manifest ??= ev.parts.find((x) => x.manifest_url)?.manifest_url
        if (ev.type === 'parts' && chooses) compare(chosenOf(told, ev.parts))
        if (ev.type === 'format' || ev.type === 'parts') {
          const ids = ev.type === 'parts' ? ev.parts.map((x) => String(x.format_id ?? '')) : String(ev.info.format_id ?? '').split('+')
          if (ids.length) formats = ids
          const known = new Set(st.formatIds ?? [])
          const fresh = ids.filter((x) => x && x !== 'NA' && !known.has(x))
          if (fresh.length) {
            st.formatIds = [...known, ...fresh]
            cb.onEngineState({ ...st })
          }
        }
        if (ev.type === 'postprocess' && ev.pp === 'EmbedThumbnail') {
          st.covering = ev.status === 'started' || undefined
          save()
          void saved()
        }
        if (ev.type === 'format') {
          sawFormat = true
          if (ev.info.ext && ev.info.ext !== st.ext) {
            st.ext = ev.info.ext
            save()
          }
          // yt-dlp has read the info JSON (it chose the format from it): given back at once.
          if (info) void info.release()
          info = undefined
          if (ev.info.is_live === true || ev.info.live_status === 'is_live') {
            liveDetected = true
            void handle?.kill()
            return
          }
          if (typeof ev.info.ext === 'string' && refuses(`${st.base}.${ev.info.ext}`)) {
            refused = true
            void handle?.kill()
            return
          }
          const ext = st.plan?.ext ?? (isAudio ? undefined : container === 'mkv' ? 'mkv' : ev.info.ext)
          if (ext) cb.onMeta({ ext })
        }
        if (ev.type === 'done') sawDone = true
        const upd = tracker.handle(ev)
        if (!upd) return
        if (upd.status !== lastStatus) {
          lastStatus = upd.status
          cb.onStatus(upd.status)
        }
        cb.onProgress(upd.progress)
      }

      // One pass per yt-dlp run; another one only after a restart for a new speed-limit share, after
      // a run whose names were too long for a plain path (see pathTooLong), or after YouTube refused
      // the way the run fetched (see YouTubeTransport).
      for (;;) {
        if (stopReason) throw stopError()
        if (st.others) {
          if (++anew > MOST_ANEW) throw new EngineError('pieces-refused', 'The site gives something else every time')
          log.info(`${item.id}: what is there cannot be gone on with; from the beginning`)
          await startOver()
        }
        const pieces = await part?.prepare()
        chooses = !pieces
        const share = lease.share()
        const limited = share > 0
        const mode = st.yt
        const fallback = mode === 'plain' || mode === 'ipv4'
        // A whole format goes on in the file of 1.0.5's pieces: their notes are of no use to anybody.
        if (fallback && !st.joined) await removePieces(st.outputDir, work)
        await inFolder(dropHalfMade)
        await settle()
        // What was there after a crash can say so as well.
        if (beginsAnew()) continue
        // -N: one under a speed limit (yt-dlp applies --limit-rate per fragment thread) and after a
        // fallback; YouTube's fragments: youtubeConnections(); other sites: the connections setting.
        const connections = limited || fallback ? 1 : mode === 'dashy' ? youtubeConnections(ctx.settings.connections) : ctx.settings.connections
        const stored = pieces ? undefined : ((await part?.infoForWhole()) ?? takeInfo())
        const mostBytes = pieces ? undefined : part?.mostBytes()
        info = pieces ? await deps.part?.writeInfo(JSON.stringify(pieces.info)) : stored
        if (pieces && !info) throw new EngineError('disk-full', 'The temporary folder cannot be written to')
        const fromInfo = info?.path
        const wanted: DownloadArgsInput = {
          ...basics(),
          qualityId: st.qualityId,
          formatSelector: pieces ? pieces.ids.join('+') : sameAgain(st.chosen, st.selector),
          connections,
          clip: clip && { start: clip.start, end: clip.end, pieces: !!pieces, hls: pieces?.hls, mostBytes },
          retrySleep: deps.retrySleep ?? part?.tuning.retrySleep,
          gaps: files.leftOut(),
          limitBytesPerSec: limited ? share / connections : undefined,
          subtitles: subtitlesFirst ? await subtitlesThere() : item.request.subtitles,
          subtitlesFirst,
          plan: st.plan,
          extractorArgs: fallback ? [] : EXTRACTOR_ARGS,
          forceIpv4: mode === 'ipv4',
          youtube: !!mode,
          infoJson: fromInfo
        }

        cb.onStatus('downloading')
        log.info(
          `start ${item.id}: "${st.base}" [${st.selector}] -N ${connections}${mode ? ` youtube:${mode}` : ''}${pieces ? ' only the part' : fromInfo ? ' from the probe’s info JSON' : ''}${limited ? ` limit ${share} B/s` : ''}`
        )
        flowingAt = undefined
        sawFormat = false
        complained = sawDone = false
        fetching = undefined
        without.clear()
        const current = run({
          // What runs now: an engine update since ready() may have switched builds.
          exe: ytdlp(),
          args: buildDownloadArgs(wanted),
          env: deps.binaries.processEnv(),
          stderrLines: 80,
          // A manifest of a few hundred bytes can list millions of parts. Only until the bytes flow: from
          // then on the list is read, and a long video's is not worth a look every few seconds.
          memoryLimit: { ...YTDLP_MEMORY, watch: () => flowingAt === undefined },
          onStdoutLine: (l) => onLine(l, 'out'),
          onStderrLine: (l) => onLine(l, 'err')
        })
        handle = current
        if (stopReason) void current.kill()
        // While it downloads, the run follows the limiter (a new limit, downloads starting or ending).
        let follower: ShareFollower | undefined
        let restartFor: number | undefined
        const watch = setInterval(() => {
          if (stopReason || restartFor !== undefined || lastStatus !== 'downloading' || flowingAt === undefined) return
          follower ??= new ShareFollower(share, flowingAt, deps.shareTiming)
          const next = lease.share()
          if (!follower.update(next, Date.now())) return
          restartFor = next
          log.info(`restart ${item.id}: its share of the speed limit is now ${next ? `${next} B/s` : 'unlimited'} (was ${share ? `${share} B/s` : 'unlimited'})`)
          void current.kill()
        }, SHARE_POLL_MS)
        watch.unref?.()
        const keptUp = files.follow()
        let r: RunResult
        try {
          r = await current.done
        } finally {
          clearInterval(watch)
          handle = null
          await keptUp(stopReason !== 'cancel' && !st.others)
        }
        await info?.release()
        info = undefined

        if (stopReason === 'pause') throw new EngineError('paused', 'Paused')
        if (stopReason === 'cancel') throw new EngineError('canceled', 'Canceled')
        if (rests > 1) throw new EngineError('network', 'The site had a server error; try again')
        if (beginsAnew()) continue
        if (liveDetected) throw new EngineError('live', 'Live streams cannot be downloaded yet')
        if (refused || (tracker.finalPath && refuses(tracker.finalPath))) {
          await clear()
          log.warn(`refused ${item.id}: yt-dlp would have saved something other than media for the local API`)
          throw new EngineError('blocked-type', ONLY_MEDIA)
        }

        if (r.tooMuch) throw new EngineError('unsupported', TOO_MANY_PARTS, `stopped: too much ${r.tooMuch}`)
        // In a run with the video no piece may be left out, of the subtitles it may.
        if (subtitlesLack && !subtitlesFirst) {
          subtitlesFirst = 'there'
          log.info(`${item.id}: a piece of the subtitles does not come; first what there is of them, then the video`)
          await settle()
          const heard = new Heard()
          const listen = (line: string): void => {
            heard.line(line)
            if (heard.size > mostMissing()) void handle?.kill()
          }
          await aside(buildDownloadArgs({ ...wanted, infoJson: undefined, connections: 1, subtitlesFirst: 'alone' }), listen, () => true)
          continue
        }
        // yt-dlp took it for a piece, and may have finished a video that is none.
        const gotPage = files.pages.size > 0
        // Subtitles that do not come at all are no reason to call the video a failure.
        // 101: --max-downloads.
        if (!gotPage && (r.code === 0 || (!complained && !r.killed && (sawDone || r.code === 101)))) {
          const made = await findFinalFile(st.outputDir, work, reportedPath())
          // A row of a post whose video is not at its place any more: yt-dlp passed over it, or the list is shorter now.
          if (!made && r.code === 0 && !sawDone && itemOf(item.request.url).item) throw new EngineError('not-found', GONE, errorDetail(r.stderrTail))
          if (!made && part && mostBytes) throw part.onlyWhole(`it has more than ${mostBytes} bytes`)
          if (!made) throw new EngineError('unknown', 'yt-dlp finished but the file was not found', errorDetail(r.stderrTail))
          await lastPiece(made)
          const path = await finish(made)
          if (!path) continue
          const finished = await result(path)
          log.info(`done ${item.id}: ${path} (${finished.size} bytes, ${Math.round(r.durationMs / 100) / 10} s)`)
          return finished
        }
        // Stopped by us for the new share (not finished on its own meanwhile): the next run continues.
        if (restartFor !== undefined) continue
        // A piece did not come, and yt-dlp has put the formats together all the same: that is not the video.
        if (files.hasFailed) {
          const made = await findFinalFile(st.outputDir, work, reportedPath())
          if (made && !(await files.knows(made))) await rm(made, { force: true }).catch(() => {})
        }
        // EmbedThumbnail fails *after* the media is complete: keep the file, drop the thumbnail.
        if (!files.hasFailed && coverFailed(r.stderrTail, st.covering)) {
          const made = await findFinalFile(st.outputDir, work, reportedPath())
          if (made) {
            await deleteThumbnails(st.outputDir, work)
            const path = await finish(made)
            if (!path) continue
            log.warn(`thumbnail could not be embedded for ${item.id}; keeping ${path}`)
            return await result(path)
          }
        }
        // The folder looked short enough for plain paths, but yt-dlp's names (format ids longer than
        // assumed) reached Windows' limit: once more in the extended-length form, which has none.
        if (pathTooLong(r.stderrTail)) {
          if (!extendedPaths) {
            extendedPaths = true
            log.info(`again ${item.id}: a name reached Windows' path limit; the folder now in the extended-length form`)
            continue
          }
          log.warn(`failed ${item.id}: a path too long even in the extended-length form`)
          throw new EngineError('permission', 'The folder path is too long', errorDetail(r.stderrTail))
        }
        // A file that comes in one go does not have what comes next: what is here of it is of another one.
        if (!pieces && !beyond && /HTTP Error 416/.test(errorLines(r.stderrTail).join('\n')) && answerOf(r.stderrTail) === undefined) {
          beyond = st.others = true
          save()
          continue
        }
        let mapped = (part ? mapPartError : mapYtDlpError)(r.stderrTail, r.code)
        if (gotPage) mapped = whyNotAll('page', mapped)
        let said = r.stderrTail
        if (pieces) {
          if (await part?.otherWay(mapped.code, transportFailure(r.stderrTail))) continue
        } else if (!LOCAL_FAILURES.has(mapped.code) && !(part && sessionAtRisk(mapped.code, ctx.cookies))) {
          const answer = mode || !sawFormat ? undefined : gotPage ? 'page' : answerOf(r.stderrTail)
          for (const name of files.pages.keys()) {
            const id = formatOf(name)
            without.add(id)
            // How long a page was that came instead of the whole file says nothing of that one.
            st.chosen = st.chosen?.map((c) => (c.id === id ? { ...c, bytes: undefined } : c))
            save()
          }
          const looked = answer === undefined ? undefined : await goOnAfter(answer)
          if (looked === true) {
            await stored?.discard()
            fromPage = true
            log.info(`again ${item.id}: a piece did not come (${answer}); on from the page`)
            continue
          }
          // The stored URLs failed (expired, refused after a network change, or wanting a cookie the
          // site set while the probe read the page): yt-dlp does not go back to the page by itself.
          if (stored && !looked && !sessionAtRisk(mapped.code, ctx.cookies)) {
            await stored.discard()
            fromPage = true
            log.info(`again ${item.id}: the run from the probe’s info JSON failed; now from the page`)
            continue
          }
          // What the look ended on, if that was no piece: the page wants a login by now, the disk is full …
          const end = looked?.r
          const why = end?.code && !end.killed ? mapYtDlpError(end.stderrTail, end.code) : undefined
          if (end && why && (LOCAL_FAILURES.has(why.code) || (answerOf(end.stderrTail) === undefined && why.code !== 'unknown' && why.code !== 'unsupported'))) {
            mapped = why
            said = end.stderrTail
          } else if (answer !== undefined && (await files.gaveSome())) mapped = whyNotAll(looked?.said ?? answer, mapped)
          // YouTube refused the parallel fragments (or one of them): once with whole formats over one
          // connection, then over IPv4. Only for a run that got past extraction: a bot check or a
          // private video is not fixed by fewer connections.
          const refusal = mode && sawFormat ? transportFailure(r.stderrTail) : undefined
          const next = refusal && mode ? nextTransport(mode) : undefined
          if (next) {
            st.yt = next
            // A whole format goes on where the pieces in the file end; the notes and the waiting ones are of no use to it.
            if (mode === 'dashy') {
              await settle()
              await removePieces(st.outputDir, work)
              files.forget()
            }
            cb.onEngineState({ ...st })
            if (!sessionAtRisk(mapped.code, ctx.cookies)) {
              log.info(`again ${item.id}: ${refusal} from YouTube (${mode}); now ${next === 'plain' ? 'whole formats over one connection' : 'over IPv4'}`)
              continue
            }
          }
        }
        log.warn(`failed ${item.id}: ${mapped.code} — ${mapped.message}`)
        throw new EngineError(mapped.code, mapped.message, errorDetail(said))
      }
    } finally {
      lease.release()
      untrack?.()
      unreserve()
      await cookieFile?.dispose()
      await info?.release()
    }
  }

  const stopError = (): EngineError => (stopReason === 'cancel' ? new EngineError('canceled', 'Canceled') : new EngineError('paused', 'Paused'))

  let succeeded = false
  const done: Promise<TaskResult> = (async () => {
    try {
      const result = await execute()
      succeeded = true
      return result
    } catch (e) {
      if (stopReason === 'cancel') await clean()
      if (EngineError.is(e)) throw e
      const err = e as NodeJS.ErrnoException
      if (err?.code === 'ENOENT' && /spawn/i.test(String(err.message))) throw new EngineError('engine-missing', 'yt-dlp could not be started', err.message)
      throw new EngineError('unknown', err?.message ?? String(e))
    } finally {
      settled = true
    }
  })()
  done.catch(() => {})

  const stop = async (reason: 'pause' | 'cancel'): Promise<void> => {
    if (settled) {
      // canceling a failed task still cleans up its partials; a completed file is never touched
      if (reason === 'cancel' && !succeeded) await clean()
      return
    }
    if (!stopReason || reason === 'cancel') stopReason = reason
    planAbort.abort()
    await handle?.kill()
    await done.catch(() => {})
  }

  return {
    done,
    pause: () => stop('pause'),
    cancel: () => stop('cancel')
  }
}

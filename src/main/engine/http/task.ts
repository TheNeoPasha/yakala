/**
 * One HTTP file download (a DownloadTask): multi-connection transfer with dynamic
 * segmentation, resume via engineState + If-Range, per-connection retries, positional writes
 * into a preallocated `<final>.part`, progress / speed / ETA, pause and cancel.
 */
import { open, stat, type FileHandle } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, parse } from 'node:path'
import type { Dispatcher } from 'undici'
import type { DownloadItem, DownloadProgress } from '../../../shared/types'
import {
  EngineError,
  type DownloadTask,
  type Logger,
  type StartContext,
  type TaskCallbacks,
  type TaskResult
} from '../../contracts'
import { sanitizeFileName, splitExt, uniqueBaseName } from '../../util/files'
import { isHttpUrl } from '../../util/url'
import { Checkpointer, within } from './checkpoint'
import { buildBaseHeaders, headersFor } from './headers'
import { BINARY_EXT, chooseFileName, fileNameFromUrl, mimeOf, sniffBody } from './filename'
import { ensureDir, exists, freeSpace, fsCode, fsError, removeFile, renameRetry } from './fsops'
import { hostOf, type HostCaps } from './hostcaps'
import { isBrowserCheck, looksLikePage, NOT_TEXT, REFUSAL_HEAD, REFUSAL_MESSAGE, refusalOf, typedAsPage, type Refusal } from './links'
import { isMediaFile, ONLY_MEDIA } from '../filetypes'
import { unavailableDrive } from '../ytdlp/files'
import { markFromInternet } from './motw'
import {
  HttpStatusError,
  bytesBefore,
  classifyError,
  discardBody,
  header,
  httpGet,
  parseContentLength,
  parseContentRange,
  parseRetryAfter,
  peek,
  readHead,
  strongEtag,
  toEngineError,
  type Classified,
  type Dispatchers,
  type GetResult
} from './net'
import {
  KiB,
  MiB,
  commitSplit,
  confirmedBytes,
  connectionCount,
  divide,
  isComplete,
  joinNext,
  markForCheck,
  pendingRanges,
  proposeSplit,
  remaining,
  restoreSegments,
  splitEqual,
  takeFree,
  type Segment
} from './segments'
import { clearSparse, markSparse, SPARSE_PARTS } from './sparse'
import { SpeedMeter } from './speed'
import { belongsToLater, parseHttpState, type HttpState } from './state'

export interface HttpTuning {
  /** Backoff before each retry of a connection (its length = max retries). */
  retryDelaysMs: readonly number[]
  /** A longer Retry-After is not waited out silently: the download fails with that wait instead. */
  maxRetryAfterMs: number
  /** How long a host's refusal of extra connections caps later downloads from it. */
  hostCapMs: number
  stateIntervalMs: number
  /** Longest pause between two saved states: a disk whose flush takes long is asked less often … */
  stateMaxIntervalMs: number
  /** … so that flushing takes at most this share of the time. */
  flushShare: number
  /** How long a pause or a failure waits for the last flush. */
  lastFlushMs: number
  /** Bytes fetched again and compared before each resume point when no validator vouches for the file. */
  overlapBytes: number
  /** Files of at least this size are written as sparse files (NTFS); see SPARSE_PARTS. */
  sparseMinBytes: number
  progressIntervalMs: number
  /** Never split a segment into pieces smaller than this. */
  minPieceBytes: number
  /** Files smaller than this use a single connection. */
  multiThreshold: number
  /** One connection per this many bytes (up to settings.connections). */
  unitBytes: number
  headersTimeoutMs: number
  bodyTimeoutMs: number
  /** Restarts from zero after the remote file changed, per start(). */
  maxRestarts: number
  /** Free space to keep on top of the file size. */
  diskMarginBytes: number
}

export const DEFAULT_HTTP_TUNING: HttpTuning = {
  retryDelaysMs: [1000, 2000, 4000, 8000, 15_000, 30_000],
  maxRetryAfterMs: 60_000,
  hostCapMs: 20 * 60_000,
  stateIntervalMs: 2000,
  stateMaxIntervalMs: 30_000,
  flushShare: 0.1,
  lastFlushMs: 3000,
  overlapBytes: 64 * KiB,
  sparseMinBytes: SPARSE_PARTS ? 256 * MiB : Infinity,
  progressIntervalMs: 250,
  minPieceBytes: 512 * KiB,
  multiThreshold: 2 * MiB,
  unitBytes: 1 * MiB,
  headersTimeoutMs: 30_000,
  bodyTimeoutMs: 60_000,
  maxRestarts: 3,
  diskMarginBytes: 16 * MiB
}

export interface TaskDeps {
  log: Logger
  dispatchers: Dispatchers
  tuning: HttpTuning
  /** Shared by every task of the engine. */
  hostCaps: HostCaps
  /** Running downloads into sparse files: what each still needs on which drive. Shared by every task. */
  space: Map<object, { drive: string; open(): number }>
  /** Called once when the task has fully stopped (file closed, state flushed). */
  onSettled: () => void
}

/** A ranged request was answered with something unusable (200 / wrong range / refusal). */
class RangeRefused extends Error {
  constructor(detail: string) {
    super(`The server did not honour a byte-range request (${detail})`)
    this.name = 'RangeRefused'
  }
}

/** The remote file is not the one we started with → restart from zero. */
class RemoteChanged extends Error {
  constructor(detail: string) {
    super(`The file on the server changed (${detail})`)
    this.name = 'RemoteChanged'
  }
}

/** A web page came instead of the file: a login page, "one download at a time", a check for robots. */
class PageInstead extends EngineError {
  constructor(refusal: Refusal) {
    super(refusal, REFUSAL_MESSAGE[refusal])
  }
}

/** Disk problems end the whole download immediately (no retries). */
class DiskError extends Error {
  constructor(readonly inner: EngineError) {
    super(inner.message)
    this.name = 'DiskError'
  }
}

/** Transient "nothing arrived" condition, retried like a network error. */
class EmptyResponse extends Error {
  readonly code = 'ECONNRESET'
  constructor() {
    super('The server closed the connection without sending data')
    this.name = 'EmptyResponse'
  }
}

/** An address and the base headers that may go there (after a redirect to another host not all of them, net.ts). */
interface Target {
  url: string
  headers: Record<string, string>
}

/** An answer that brings the bytes that were asked for, after `skip` others. */
interface RangeAnswer {
  res: GetResult
  skip: number
}

/** What went wrong on one connection since it last got on. */
interface Trouble {
  failures: number
  /** … of which the server refused what it had given before. */
  refusals: number
}

/** The server answered, and gives this connection nothing. Anything else is trouble on the way there. */
function isRefusal(e: unknown): boolean {
  const c = classifyError(e)
  return e instanceof RangeRefused || !c.retryable || c.connectionLimit === true
}

type Plan =
  | { kind: 'fresh'; first?: GetResult }
  | { kind: 'resume'; first: RangeAnswer }
  | { kind: 'complete' }
  /** The previous run already renamed .part → final (e.g. the app quit during the rename). */
  | { kind: 'finished'; size: number }

/** Largest prefix we are willing to read and throw away when a server starts a range early. */
const MAX_SKIP = 8 * MiB
/** Path length budget (Windows MAX_PATH is 260 including the drive and terminator). */
const MAX_PATH = 240
/** HTTP statuses some servers use to refuse a Range request they dislike. */
const RANGE_REFUSAL_STATUS = new Set([400, 403, 405, 406, 416, 501])
/** Answers that bring a file. (202, 204 … are 2xx too, and have none.) */
const FILE_STATUS = new Set([200, 203, 206])
/** A finished file this small is looked into: a web page may have come under a file's type. */
const SMALL_FILE = 1 * MiB
/** A connection that broke after it brought this much got on: its failures are counted anew. */
const GOOD_RUN = 1 * MiB

const noop = (): void => {}

function withoutQuery(url: string | undefined): string | undefined {
  if (!url) return undefined
  try {
    const u = new URL(url)
    return `${u.origin}${u.pathname}`
  } catch {
    return undefined
  }
}

function formatWait(ms: number): string {
  return ms >= 90_000 ? `${Math.round(ms / 60_000)} min` : `${Math.ceil(ms / 1000)} s`
}

export class HttpDownloadTask implements DownloadTask {
  readonly done: Promise<TaskResult>
  private resolveDone!: (r: TaskResult) => void
  private rejectDone!: (e: unknown) => void

  private readonly item: DownloadItem
  private readonly ctx: StartContext
  private readonly cb: TaskCallbacks
  private readonly deps: TaskDeps
  private readonly log: Logger
  private readonly tuning: HttpTuning

  private readonly stopAc = new AbortController()
  private stopReason: 'pause' | 'cancel' | undefined
  private finalizing = false

  // target file
  private fh: FileHandle | undefined
  /** Set once the file is ours: created here, or named by the state of an earlier run. Cancel deletes it. */
  private partPath = ''
  private since?: number
  private finalPath = ''

  // remote file
  private dispatcher!: Dispatcher
  private headers: Record<string, string> = {}
  private readonly url: string
  private finalUrl: string | undefined
  /**
   * Where segment requests go within this run: the redirect target of the first response,
   * so extra connections skip the redirect hop (often a second TLS handshake to another host).
   */
  private direct: Target | undefined
  private size: number | undefined
  private etag: string | undefined
  private lastModified: string | undefined
  private mode: 'multi' | 'single' = 'single'

  // transfer
  private segments: Segment[] = []
  private phase: AbortController | undefined
  private alive = 0
  private idleWaiters: (() => void)[] = []
  /** Pieces being divided, and the idle connections that wait for the outcome (takeOver). */
  private takeOvers = 0
  private waiting: ((lookAgain: boolean) => void)[] = []
  private streams = 0
  /** Most connections that streamed at the same time (what the server demonstrably accepts). */
  private peakStreams = 0
  /**
   * The cap this task recorded for the host after it refused a connection. A refusal can be
   * handled before an accepted connection starts streaming (load, slow headers), so the cap is
   * raised whenever more connections are seen streaming at once.
   */
  private recordedCap: number | undefined
  private nextWorker = 0
  private fatal: unknown
  private lastError: unknown
  /** The server has answered a byte range with that range. */
  private ranged = false
  /** … and nobody gets one any more: the whole file has to come over one connection. */
  private rangeBroken = false
  /** The link gives no further request (it works once, or it has run out): what streams goes on, nothing is split. */
  private closed = false
  /** It had begun and started over (DownloadProgress.restarted). */
  private restarted = false
  private singleWritten = 0
  private received = 0

  // reporting
  private readonly speed = new SpeedMeter()
  private lastProgressAt = 0
  private progressTimer: ReturnType<typeof setInterval> | undefined
  private checkpointer: Checkpointer<HttpState> | undefined
  /** The handle the flushes run on (see checkpoint.ts); undefined inside: this drive gives no second one. */
  private flushFh: Promise<FileHandle | undefined> | undefined
  /** What the state handed out last claims: never more than what was flushed. */
  private claimed = 0
  /** … and whether nothing better can be said of them (HttpState.durable). */
  private claimedSafely = true
  private sparse = false
  private limiterHandle: { release(): void } | undefined

  constructor(item: DownloadItem, ctx: StartContext, cb: TaskCallbacks, deps: TaskDeps) {
    this.item = item
    this.ctx = ctx
    this.cb = cb
    this.deps = deps
    this.log = deps.log
    this.tuning = deps.tuning
    this.url = item.request.url
    this.done = new Promise<TaskResult>((resolve, reject) => {
      this.resolveDone = resolve
      this.rejectDone = reject
    })
    // The manager always listens; this only prevents an unhandled rejection if it does not.
    this.done.catch(noop)
    void this.run()
  }

  pause(): Promise<void> {
    return this.stop('pause')
  }

  cancel(): Promise<void> {
    return this.stop('cancel')
  }

  private stop(reason: 'pause' | 'cancel'): Promise<void> {
    if (!this.finalizing && this.stopReason !== 'cancel') {
      this.stopReason = reason
      this.stopAc.abort(new EngineError(reason === 'pause' ? 'paused' : 'canceled', reason))
    }
    return this.done.then(noop, noop)
  }

  private get stopped(): boolean {
    return this.stopAc.signal.aborted
  }

  /* ---------------------------------------------------------------------------------- */
  /* Lifecycle                                                                            */
  /* ---------------------------------------------------------------------------------- */

  private async run(): Promise<void> {
    let result: TaskResult | undefined
    let error: unknown
    try {
      this.limiterHandle = this.ctx.limiter.acquire()
      result = await this.execute()
    } catch (e) {
      error = e
    }
    if (this.progressTimer) clearInterval(this.progressTimer)
    this.progressTimer = undefined
    this.phase?.abort()
    await this.waitIdle()
    // Paused or failed: what is there is flushed first, then the state claims it.
    if (!result && this.stopReason !== 'cancel' && this.checkpointer) await this.checkpointer.finish(this.tuning.lastFlushMs)
    this.clearTimers()
    if (this.fh) {
      await this.fh.close().catch(noop)
      this.fh = undefined
    }
    this.closeFlushHandle()
    this.deps.space.delete(this)
    this.limiterHandle?.release()
    try {
      if (result) {
        this.resolveDone(result)
      } else if (this.stopReason === 'cancel') {
        if (this.partPath) await removeFile(this.partPath)
        this.rejectDone(new EngineError('canceled', 'Download canceled'))
      } else if (this.stopReason === 'pause') {
        this.emitUnclaimed()
        this.rejectDone(new EngineError('paused', 'Download paused'))
      } else {
        this.emitUnclaimed()
        const err = error instanceof DiskError ? error.inner : toEngineError(this.asExpired(error))
        this.log.warn(`download failed: ${err.code} ${err.message}`)
        this.rejectDone(err)
      }
    } finally {
      this.deps.onSettled()
    }
  }

  private async execute(): Promise<TaskResult> {
    const { item } = this
    if (!isHttpUrl(this.url)) throw new EngineError('invalid-url', 'Not an http(s) URL')
    if (!item.outputDir || !isAbsolute(item.outputDir)) throw new EngineError('permission', 'No valid target folder')
    try {
      await ensureDir(item.outputDir)
    } catch (e) {
      // An unplugged USB disk or a lost network drive is no permission problem: say which drive is gone.
      const drive = await unavailableDrive(item.outputDir)
      throw drive ? new EngineError('permission', `The drive ${drive} is not available`, EngineError.is(e) ? e.detail : String(e)) : e
    }
    this.dispatcher = this.deps.dispatchers.get(this.ctx.settings.proxy)
    this.headers = buildBaseHeaders(item.request.headers, item.request.pageUrl)
    this.cb.onStatus('downloading')
    this.speed.reset(0)
    this.progressTimer = setInterval(() => this.reportProgress(true), 1000)
    this.progressTimer.unref?.()

    let plan: Plan = { kind: 'fresh' }
    const saved = parseHttpState(item.engineState, item.outputDir)
    const state = saved && !belongsToLater(saved, item, this.ctx.others) ? saved : undefined
    if (saved && !state) this.log.warn('its unfinished file is another download’s by now: beginning anew')
    // A name chosen on an earlier run (by a version without this check, or before an update) is judged
    // again: a resumed download for the local API must end as a media file too.
    if (state && item.request.source === 'api' && !isMediaFile(state.finalPath)) throw new DiskError(new EngineError('blocked-type', ONLY_MEDIA))
    if (state) {
      this.finalPath = state.finalPath
      this.partPath = state.partPath
      this.since = state.since
      plan = await this.planResume(state)
    }
    if (plan.kind === 'finished') {
      this.log.info('the previous run had already finished this file')
      // The app may have quit between the rename and the mark.
      await this.markFile(this.finalPath)
      this.announceFile()
      this.cb.onProgress({ downloadedBytes: plan.size, totalBytes: plan.size, percent: 100, stage: 'file', connections: 0 })
      return { filePath: this.finalPath, size: plan.size }
    }
    for (let restarts = 0; ; ) {
      try {
        if (plan.kind === 'fresh') await this.runFresh(plan.first)
        else if (plan.kind === 'resume') await this.runMulti(plan.first)
        return await this.finalize()
      } catch (e) {
        if (e instanceof RemoteChanged && !this.stopped && restarts < this.tuning.maxRestarts) {
          restarts++
          this.restarted ||= this.received > 0 || this.claimed > 0
          this.log.info(`${e.message} — restarting from zero`)
          plan = { kind: 'fresh' }
          continue
        }
        throw e
      }
    }
  }

  /* ---------------------------------------------------------------------------------- */
  /* Requests                                                                             */
  /* ---------------------------------------------------------------------------------- */

  private request(range: string | undefined, signal: AbortSignal, ifRange?: string, to?: Target): Promise<GetResult> {
    return httpGet(to?.url ?? this.url, {
      dispatcher: this.dispatcher,
      headers: to?.headers ?? this.headers,
      cookies: this.ctx.cookies,
      range,
      ifRange,
      signal,
      headersTimeout: this.tuning.headersTimeoutMs,
      bodyTimeout: this.tuning.bodyTimeoutMs
    })
  }

  /**
   * A server that asks for a long pause (Retry-After beyond maxRetryAfterMs, e.g. a 10-minute ban)
   * gets an honest error now — "starting…" for half an hour helps nobody. The partial file stays.
   */
  private longWait(c: Classified, e: unknown): EngineError | undefined {
    const ms = c.retryAfterMs
    if (ms === undefined || ms <= this.tuning.maxRetryAfterMs) return undefined
    const status = e instanceof HttpStatusError ? ` (HTTP ${e.status})` : ''
    const code = c.code === 'network' ? 'network' : 'rate-limited'
    return new EngineError(code, `The server asks to wait ${formatWait(ms)} before the next try${status}`, undefined, ms)
  }

  private backoff(failures: number, retryAfterMs?: number): number {
    const delays = this.tuning.retryDelaysMs
    const base = delays[Math.min(failures, delays.length - 1)] ?? 1000
    return Math.min(this.tuning.maxRetryAfterMs, Math.max(base, retryAfterMs ?? 0))
  }

  private sleep(ms: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return Promise.resolve()
    return new Promise((resolve) => {
      const wake = (): void => {
        clearTimeout(timer)
        signal.removeEventListener('abort', wake)
        resolve()
      }
      const timer = setTimeout(wake, ms)
      signal.addEventListener('abort', wake, { once: true })
    })
  }

  /**
   * The first request of a run, retried on transient problems. Returns an answer with a file, or to a range also
   * a 416; everything else throws (HttpStatusError / network errors). `landed`: where the link led moments ago.
   */
  private async openFirst(range: string | undefined, ifRange?: string, landed?: Target): Promise<GetResult> {
    const signal = this.stopAc.signal
    for (let failures = 0; ; failures++) {
      try {
        const res = await this.request(range, signal, ifRange, landed)
        return res.statusCode === 416 && range ? res : await this.fileOrThrow(res, range === undefined)
      } catch (e) {
        if (this.stopped) throw e
        const c = classifyError(e)
        // Expired, used up or gone: the link itself leads to the right address again. Not after a 429: knocking
        // twice is what gets an address banned.
        if (landed && !(e instanceof HttpStatusError && e.status === 429)) {
          this.log.info(`the address the link led to is no use any more (${c.message}); asking the link`)
          landed = undefined
          failures--
          continue
        }
        if (!c.retryable || failures >= this.tuning.retryDelaysMs.length) throw e
        const long = this.longWait(c, e)
        if (long) throw long
        this.lastError = e
        const wait = this.backoff(failures, c.retryAfterMs)
        this.log.info(`request failed (${c.message}); retry ${failures + 1} in ${wait} ms`)
        this.reportProgress(true)
        await this.sleep(wait, signal)
        if (this.stopped) throw e
      }
    }
  }

  /** The error of an answer that brought no file; its first bytes may say why (an expired link, a browser check). */
  private async statusError(res: GetResult): Promise<HttpStatusError> {
    const textual = /^(?:text\/|application\/(?:xml|json|xhtml\+xml|problem\+json))/.test(mimeOf(res.headers['content-type']))
    const head = textual && res.statusCode >= 400 && res.statusCode !== 429 ? (await readHead(res, REFUSAL_HEAD)).toString('utf8') : ''
    discardBody(res.body)
    const code = refusalOf({ status: res.statusCode, headers: res.headers, head, urls: [this.url, res.url] })
    return new HttpStatusError(
      res.statusCode,
      parseRetryAfter(header(res.headers, 'retry-after')),
      code && { code, message: REFUSAL_MESSAGE[code] }
    )
  }

  /**
   * The file was there when the download was added (its size is known from then) or when it began, and now the
   * link is refused: it has run out, works once, or only while the person is signed in. "Not found" or "sign in"
   * would send people the wrong way.
   */
  private asExpired(e: unknown): unknown {
    const there = this.received > 0 || this.claimed > 0 || !!this.item.request.expectedSize
    if (!there || !(e instanceof HttpStatusError) || e.refusal || ![403, 404, 410].includes(e.status)) return e
    return new EngineError('link-expired', `The link no longer works (HTTP ${e.status}; it did before)`)
  }

  /** The extensions this download goes by: of its name, the one asked for, and the link (not of where that leads: a login page ends like a page). */
  private expectedExts(): string[] {
    const { item } = this
    const names = [this.finalPath, item.filePath, item.title, fileNameFromUrl(this.url)]
    return [item.ext ?? '', ...names.map((n) => (n ? splitExt(basename(n))[1] : ''))].filter(Boolean)
  }

  /** An answer out of a file of exactly our size is our file, whatever type the server gives it. */
  private ours(res: GetResult): boolean {
    if (this.size === undefined) return false
    const cr = res.statusCode === 206 ? parseContentRange(header(res.headers, 'content-range')) : undefined
    if (cr) return cr.total === undefined || cr.total === this.size
    return res.statusCode === 200 && parseContentLength(header(res.headers, 'content-length')) === this.size
  }

  /**
   * The kind of web page that came instead of the file: a login page, "one download at a time", a check for robots.
   * What only calls itself a page is judged by its first bytes, which stay in the answer.
   */
  private async pageInstead(res: GetResult): Promise<Refusal | undefined> {
    if (this.ours(res)) return undefined
    let head: Buffer = Buffer.alloc(0)
    if (!isBrowserCheck(res.headers)) {
      const exts = this.expectedExts()
      // A piece from the middle of something tells nothing.
      const middle = (parseContentRange(header(res.headers, 'content-range'))?.start ?? 0) !== 0
      if (middle || !typedAsPage(res.headers, exts)) return undefined
      head = await peek(res, REFUSAL_HEAD, NOT_TEXT)
      if (!looksLikePage(res.headers, head, exts)) return undefined
    }
    discardBody(res.body)
    return isBrowserCheck(res.headers, head.toString('utf8')) ? 'browser-check' : 'not-a-file'
  }

  /** Passes a file's answer on; neither a web page nor (where the `whole` file was asked for) a piece ever becomes it. */
  private async fileOrThrow(res: GetResult, whole: boolean): Promise<GetResult> {
    // Caches exist that mix requests up and send what somebody else asked for.
    const piece = whole && res.statusCode === 206 && !!header(res.headers, 'content-range') && bytesBefore(res.headers, 0, 0) === undefined
    if (!FILE_STATUS.has(res.statusCode) || piece) throw await this.statusError(res)
    const page = await this.pageInstead(res)
    if (page) throw new PageInstead(page)
    return res
  }

  /* ---------------------------------------------------------------------------------- */
  /* Fresh start / resume                                                                 */
  /* ---------------------------------------------------------------------------------- */

  private async planResume(state: HttpState): Promise<Plan> {
    if (!state.resumable || state.size === undefined) return { kind: 'fresh' }
    const segs = restoreSegments(state.segments, state.size)
    if (!segs) return { kind: 'fresh' }
    let info
    try {
      info = await stat(state.partPath)
    } catch {
      // No .part but the final file with exactly the expected size: our rename already happened.
      const done = await stat(state.finalPath).catch(() => undefined)
      if (done?.isFile() && state.size > 0 && done.size === state.size) return { kind: 'finished', size: done.size }
      return { kind: 'fresh' }
    }
    if (!info.isFile() || info.size !== state.size) return { kind: 'fresh' }
    try {
      this.fh = await open(state.partPath, 'r+')
    } catch (e) {
      throw new DiskError(fsError(e, 'opening the partial file'))
    }
    this.mode = 'multi'
    this.size = state.size
    this.etag = state.etag
    this.lastModified = state.lastModified
    this.finalUrl = state.finalUrl
    this.segments = segs
    this.claimed = state.downloaded
    this.sparse = state.sparse === true
    if (this.sparse) this.holdSpace(state.size)
    this.announceFile()
    this.reportProgress(true)
    if (segs.length === 0) return { kind: 'complete' }

    const first = segs[0]
    const validator = strongEtag(state.etag) ?? state.lastModified
    // Nothing the server could vouch with (or a state that may claim bytes a power cut took): the bytes
    // before every resume point are fetched again and compared with the file.
    if (!validator || !state.durable) markForCheck(segs, this.tuning.overlapBytes)
    const from = first.pos - (first.verify ?? 0)
    const res = await this.openFirst(`bytes=${from}-${first.end}`, validator)
    if (res.statusCode === 206) {
      const total = parseContentRange(header(res.headers, 'content-range'))?.total
      const skip = bytesBefore(res.headers, from, MAX_SKIP)
      const etagNow = strongEtag(header(res.headers, 'etag'))
      const etagThen = strongEtag(state.etag)
      const sameEtag = !etagNow || !etagThen || etagNow === etagThen
      const modifiedNow = header(res.headers, 'last-modified')
      const sameDate = !!(etagNow && etagThen) || !modifiedNow || !state.lastModified || modifiedNow === state.lastModified
      if (skip !== undefined && total === state.size && sameEtag && sameDate) {
        this.useTarget(res)
        this.ranged = true
        return { kind: 'resume', first: { res, skip } }
      }
      discardBody(res.body)
      this.restarted = state.downloaded > 0
      this.log.info('resume validation failed (range/size/etag differ) — restarting from zero')
      return { kind: 'fresh' }
    }
    if (res.statusCode === 200) {
      // If-Range did not match: the server sends the new file in full. Reuse that response. (Or it ignores
      // ranges now: then it is the same file, only from the beginning.)
      const etag = strongEtag(header(res.headers, 'etag'))
      const same = etag ? etag === strongEtag(state.etag) : !!state.lastModified && header(res.headers, 'last-modified') === state.lastModified
      this.restarted = state.downloaded > 0 && !!validator && !same
      this.log.info('the file changed on the server since the pause — restarting from zero')
      return { kind: 'fresh', first: res }
    }
    discardBody(res.body)
    // 416: it has no such bytes any more, the file is shorter now.
    if (res.statusCode === 416) this.restarted = state.downloaded > 0
    return { kind: 'fresh' }
  }

  /** Later requests of this run go straight to where the link led, with the headers that may go there. */
  private useTarget(res: GetResult): void {
    this.finalUrl = res.url
    this.direct = res.url === new URL(this.url).href ? undefined : { url: res.url, headers: res.sent }
  }

  /** Where the link led when it was looked at moments ago, if that is known. */
  private landed(): Target | undefined {
    const { finalUrl } = this.item.request
    if (!finalUrl || !isHttpUrl(finalUrl)) return undefined
    const [link, led] = [new URL(this.url), new URL(finalUrl)]
    return led.href === link.href ? undefined : { url: led.href, headers: headersFor(led, link, this.headers) }
  }

  private async runFresh(reuse?: GetResult): Promise<void> {
    let res = reuse
    if (!res) {
      try {
        res = await this.openFirst('bytes=0-', undefined, this.landed())
      } catch (e) {
        if (!(e instanceof HttpStatusError) || e.refusal || !RANGE_REFUSAL_STATUS.has(e.status)) throw e
        res = await this.openFirst(undefined)
      }
    }
    if (res.statusCode === 416) {
      const cr = parseContentRange(header(res.headers, 'content-range'))
      discardBody(res.body)
      if (cr && cr.total === 0) {
        this.size = 0
        this.mode = 'single'
        await this.prepareFile(res, 0, false)
        return
      }
      res = await this.openFirst(undefined)
    }

    let size: number | undefined
    let ranges = false
    if (res.statusCode === 206) {
      if (bytesBefore(res.headers, 0, 0) === undefined) {
        discardBody(res.body)
        res = await this.openFirst(undefined)
      } else {
        size = parseContentRange(header(res.headers, 'content-range'))?.total
        ranges = size !== undefined
      }
    }
    if (res.statusCode !== 206) {
      size = parseContentLength(header(res.headers, 'content-length'))
      ranges = size !== undefined && /\bbytes\b/i.test(header(res.headers, 'accept-ranges') ?? '')
    }
    try {
      // Before anything is overwritten: the saved state stops claiming the old content.
      await this.forgetClaims()
      this.size = size
      this.useTarget(res)
      this.closed = false
      this.ranged = res.statusCode === 206
      this.etag = header(res.headers, 'etag')
      this.lastModified = header(res.headers, 'last-modified')
      // Until its pieces are known: a file of pieces without any open one would count as complete.
      this.mode = 'single'
      this.segments = []
      this.singleWritten = 0
      this.received = 0
      this.speed.reset(0)
      await this.prepareFile(res, size, ranges)
    } catch (e) {
      discardBody(res.body)
      throw e
    }
    if (size === 0) {
      discardBody(res.body)
      return
    }
    if (ranges && size !== undefined) {
      this.mode = 'multi'
      const n = connectionCount(size, this.maxConnections(), { threshold: this.tuning.multiThreshold, unit: this.tuning.unitBytes })
      this.segments = splitEqual(size, n)
      await this.runMulti({ res, skip: 0 })
    } else {
      this.mode = 'single'
      // Nothing to resume byte-wise, so no checkpoints run; the .part is still worth telling once.
      // After a crash (no pause, no failure to report it) the next run then truncates and reuses that
      // file under its name, instead of starting "name (2)" next to an orphan .part.
      this.stopCheckpoints()
      this.emitState()
      await this.runSingle(res)
    }
  }

  private maxConnections(): number {
    const n = Math.round(Number(this.ctx.settings.connections))
    const wanted = Number.isFinite(n) ? Math.min(32, Math.max(1, n)) : 8
    const cap = this.deps.hostCaps.get(this.connectionHost())
    return cap === undefined ? wanted : Math.min(wanted, cap)
  }

  /** The host extra connections go to (the redirect target once known). */
  private connectionHost(): string {
    return hostOf(this.direct?.url ?? this.finalUrl ?? this.url)
  }

  /** Later downloads from this host start with what it accepted, instead of being refused again. */
  private recordHostCap(cap: number): void {
    this.recordedCap = Math.max(1, cap)
    this.deps.hostCaps.set(this.connectionHost(), this.recordedCap)
  }

  /** Chooses the final name (unless frozen by resume state), opens `.part`, checks space, preallocates. */
  private async prepareFile(res: GetResult, size: number | undefined, preallocate: boolean): Promise<void> {
    const dir = this.item.outputDir
    // Held for the file that was begun, when it starts over.
    this.deps.space.delete(this)
    if (size !== undefined && size > 0) {
      // Before creating anything, so a full disk leaves no empty .part behind.
      const drive = parse(dir).root.toLowerCase()
      const free = await freeSpace(dir)
      // A reopened .part is truncated and reused: what it takes now (a sparse one less than its size) counts as free.
      const have = this.fh ? await this.fh.stat().then((s) => s.blocks * 512, () => 0) : 0
      // Sparse files take their space only as they fill up: what the running ones still need is spoken for.
      let spoken = 0
      for (const use of this.deps.space.values()) if (use.drive === drive) spoken += use.open()
      if (free !== undefined && free + have - spoken < size + this.tuning.diskMarginBytes) {
        const others = spoken > 0 ? `, ${Math.ceil(spoken / MiB)} MB of them for running downloads` : ''
        throw new DiskError(new EngineError('disk-full', `Not enough disk space: ${Math.ceil(size / MiB)} MB needed, ${Math.floor(free / MiB)} MB free${others}`))
      }
    }
    if (!this.finalPath) {
      const name = chooseFileName({
        disposition: res.headers['content-disposition'],
        url: res.url,
        mime: mimeOf(res.headers['content-type'])
      })
      await this.createPart(dir, name)
    } else if (this.fh) {
      await this.fh.truncate(0).catch((e: unknown) => {
        throw new DiskError(fsError(e, 'resetting the partial file'))
      })
    } else {
      try {
        this.fh = await open(this.partPath, 'w+')
      } catch (e) {
        throw new DiskError(fsError(e, 'creating the file'))
      }
    }
    this.announceFile()

    if (preallocate && size !== undefined && size > 0) {
      if (!this.sparse && size >= this.tuning.sparseMinBytes && this.maxConnections() > 1) this.sparse = await markSparse(this.partPath)
      if (this.sparse) this.holdSpace(size)
      try {
        await this.fh!.truncate(size)
      } catch (e) {
        throw new DiskError(fsError(e, 'reserving disk space'))
      }
    }
  }

  /** A sparse file takes its space only as it fills up: the rest is spoken for until this run ends. */
  private holdSpace(size: number): void {
    const drive = parse(this.item.outputDir).root.toLowerCase()
    this.deps.space.set(this, { drive, open: () => Math.max(0, size - this.downloadedNow()) })
  }

  private async createPart(dir: string, probedName: string): Promise<void> {
    const [pbase, pext] = splitExt(probedName)
    const wanted = this.item.request.filename?.trim()
    let base = wanted ? sanitizeFileName(wanted) : pbase
    if (pext && base.toLowerCase().endsWith(`.${pext}`)) base = sanitizeFileName(base.slice(0, -(pext.length + 1)))
    // Keep the full path within MAX_PATH for other Windows apps — but never mangle a name
    // below 60 characters just because the folder is deep (Node itself handles long paths).
    const budget = Math.max(60, MAX_PATH - dir.length - 1 - (pext ? pext.length + 1 : 0) - '.part'.length - ' (999)'.length)
    if (base.length > budget) base = sanitizeFileName(base, budget)
    // The local API (the AI connection) saves only media: judged here, on the name the file would
    // really get (the server's Content-Disposition included), and before anything is created.
    if (this.item.request.source === 'api' && !isMediaFile(pext ? `${base}.${pext}` : base)) {
      throw new DiskError(new EngineError('blocked-type', ONLY_MEDIA))
    }
    for (let attempt = 0; attempt < 50; attempt++) {
      const unique = uniqueBaseName(dir, base, pext || undefined)
      const finalPath = join(dir, pext ? `${unique}.${pext}` : unique)
      const partPath = `${finalPath}.part`
      try {
        this.fh = await open(partPath, 'wx+')
      } catch (e) {
        if (fsCode(e) === 'EEXIST') continue
        throw new DiskError(fsError(e, 'creating the file'))
      }
      this.finalPath = finalPath
      this.partPath = partPath
      this.since = Date.now()
      return
    }
    throw new DiskError(new EngineError('permission', 'Could not find a free file name in the target folder'))
  }

  private announceFile(): void {
    const name = basename(this.finalPath)
    const ext = splitExt(name)[1]
    this.cb.onMeta({ filePath: this.finalPath, ext: ext || undefined, title: name })
  }

  /* ---------------------------------------------------------------------------------- */
  /* Multi-connection transfer                                                            */
  /* ---------------------------------------------------------------------------------- */

  private newPhase(): AbortSignal {
    const ac = new AbortController()
    this.phase = ac
    const stop = this.stopAc.signal
    if (stop.aborted) ac.abort(stop.reason)
    else stop.addEventListener('abort', () => ac.abort(stop.reason), { once: true })
    this.fatal = undefined
    this.rangeBroken = false
    return ac.signal
  }

  /** `first`: the answer that brings the first open piece. */
  private async runMulti(first: RangeAnswer): Promise<void> {
    this.newPhase()
    const size = this.size!
    const max = this.maxConnections()
    const open = size - confirmedBytes(this.segments, size)
    divide(this.segments, connectionCount(open, max, { threshold: this.tuning.multiThreshold, unit: this.tuning.unitBytes }), this.tuning.minPieceBytes)
    this.emitState()
    this.startCheckpoints()

    this.segments.slice(0, max).forEach((seg, i) => this.spawn(seg, i === 0 ? first : undefined))
    await this.waitIdle()

    if (this.segments.every(isComplete)) return
    if (this.stopped) throw this.stopAc.signal.reason
    if (this.fatal) throw this.fatal
    if (this.rangeBroken) {
      this.log.info('byte ranges stopped working — falling back to a single connection from the start')
      return this.runSingle(undefined)
    }
    throw this.lastError ?? new EngineError('network', 'The download stopped unexpectedly')
  }

  private spawn(seg: Segment, first?: RangeAnswer): void {
    const id = this.nextWorker++
    seg.owner = id
    this.alive++
    void this.worker(id, seg, first)
      .catch((e: unknown) => this.setFatal(e))
      .finally(() => {
        this.alive--
        if (this.alive === 0) for (const wake of this.idleWaiters.splice(0)) wake()
      })
  }

  private waitIdle(): Promise<void> {
    if (this.alive === 0) return Promise.resolve()
    return new Promise((resolve) => this.idleWaiters.push(resolve))
  }

  /**
   * An idle connection asks for the upper half of the largest running segment. The server answers first,
   * then the work is divided: a refusal changes nothing for the connection that is downloading it.
   */
  private async takeOver(id: number, signal: AbortSignal): Promise<{ seg: Segment; answer: RangeAnswer } | undefined> {
    const split = this.closed ? undefined : proposeSplit(this.segments, id, this.tuning.minPieceBytes)
    if (!split) return undefined
    let refused = false
    split.victim.splitting = true
    this.takeOvers++
    try {
      const { res, skip } = await this.ask(split.at, split.end, signal)
      const seg = commitSplit(this.segments, split, id, this.tuning.minPieceBytes, MAX_SKIP)
      if (seg) return { seg, answer: { res, skip: skip + (seg.start - split.at) } }
      discardBody(res.body)
      return undefined
    } catch (e) {
      refused = isRefusal(e)
      throw e
    } finally {
      split.victim.splitting = undefined
      this.takeOvers--
      for (const wake of this.waiting.splice(0)) wake(!refused)
    }
  }

  /**
   * An idle connection that finds every large piece being divided waits for the outcome: there may be more to divide
   * then. False: there is nothing to wait for, or the server refused one connection, which counts for all that wait.
   */
  private lookAgain(): Promise<boolean> {
    if (this.takeOvers === 0) return Promise.resolve(false)
    return new Promise((resolve) => this.waiting.push(resolve))
  }

  private setFatal(e: unknown): void {
    this.fatal ??= e
    this.phase?.abort()
  }

  /** Gives a segment back: unconfirmed bytes are fetched again by whoever takes it. */
  private release(seg: Segment | undefined): void {
    if (!seg) return
    seg.owner = undefined
    seg.pos = seg.written
  }

  /** One connection: takes a piece, brings it, takes the next one, until there is none or the server gives none. */
  private async worker(id: number, seg: Segment | undefined, first?: RangeAnswer): Promise<void> {
    const signal = this.phase!.signal
    let answer = first
    let trouble: Trouble = { failures: 0, refusals: 0 }
    let begun = 0
    try {
      while (!signal.aborted) {
        try {
          seg ??= takeFree(this.segments, id)
          if (!seg) {
            const taken = await this.takeOver(id, signal)
            if (taken) ({ seg, answer } = taken)
            else if (await this.lookAgain()) continue
            else return
          }
          begun = seg.written
          answer ??= await this.askFor(seg, signal)
          const got = await this.pump(answer, seg, signal)
          answer = undefined
          if (got > 0) trouble = { failures: 0, refusals: 0 }
          if (isComplete(seg)) {
            this.release(seg)
            seg = undefined
            // The last byte is there: a connection that still waits for an answer has nothing to do any more.
            if (this.segments.every(isComplete)) this.phase?.abort()
          } else if (got === 0) throw new EmptyResponse()
          // Else a short answer (the server caps ranges): the rest is asked for.
        } catch (e) {
          if (answer) discardBody(answer.res.body)
          answer = undefined
          if (signal.aborted) return
          if (seg && seg.written - begun >= GOOD_RUN) trouble = { failures: 0, refusals: 0 }
          // The others may take the piece meanwhile.
          this.release(seg)
          seg = undefined
          const wait = this.afterFailure(id, e, trouble)
          if (wait === undefined) return
          await this.sleep(wait, signal)
        }
      }
    } finally {
      if (answer) discardBody(answer.res.body)
      this.release(seg)
    }
  }

  /**
   * What a connection does after a request that brought no bytes, or that broke: it waits so many ms and goes on, or
   * it ends (undefined), and the download with it when the file cannot be had at all. While another connection
   * streams the file is there: the server just gives no further one now, which is never a failed download.
   */
  private afterFailure(id: number, e: unknown, t: Trouble): number | undefined {
    if (e instanceof DiskError || e instanceof RemoteChanged) {
      this.setFatal(e)
      return undefined
    }
    const c = classifyError(e)
    const say = (what: string): void => this.log.info(`connection ${id}: ${c.message}; ${what}`)
    const noRange = e instanceof RangeRefused || (e instanceof HttpStatusError && !e.refusal && RANGE_REFUSAL_STATUS.has(e.status))
    if (!(e instanceof RangeRefused)) this.lastError = e
    if (this.streams > 0 && isRefusal(e)) {
      say('fewer connections')
      // The cap is what the host served at once: a quick re-request can be refused while the server still counts
      // our previous answer.
      if (c.connectionLimit) this.recordHostCap(this.peakStreams)
      // Used up, run out, or leading to a page: it is not asked for halves any more.
      else if (!noRange) this.closed = true
      return undefined
    }
    // Refused where it worked a moment ago: by a server that still counts the connection that just ended, or by one of
    // several that knows no ranges. Once more; then the whole file is asked for.
    const doubtful = noRange || (e instanceof PageInstead && e.code === 'not-a-file')
    const again = doubtful ? this.ranged && ++t.refusals === 1 : c.retryable
    const long = again ? this.longWait(c, e) : undefined
    if (noRange && !again) this.rangeBroken = true
    else if (!again || (long && this.streams === 0)) this.setFatal(long ?? e)
    else if (long || t.failures >= this.tuning.retryDelaysMs.length) this.log.warn(`connection ${id}: giving up after ${t.failures} retries (${c.message})`)
    else {
      const wait = this.backoff(t.failures++, c.retryAfterMs)
      say(`retry ${t.failures} in ${wait} ms`)
      return wait
    }
    return undefined
  }

  /** True when both validators the server gave say that this is another file than the one begun. */
  private otherFile(res: GetResult): boolean {
    const etag = strongEtag(header(res.headers, 'etag'))
    const mine = strongEtag(this.etag)
    const date = header(res.headers, 'last-modified')
    // Servers behind one address may spell the ETag of the same file differently: the date has to differ too.
    return !!etag && !!mine && etag !== mine && !!date && !!this.lastModified && date !== this.lastModified
  }

  /** Checks the answer to a request for the bytes from `from` on; returns how many of its first bytes to skip. */
  private async checkRange(res: GetResult, from: number): Promise<number> {
    const s = res.statusCode
    if (s !== 416) await this.fileOrThrow(res, false)
    const no = (e: Error): never => {
      discardBody(res.body)
      throw e
    }
    // Not out of our file. While another connection brings that, a page in place of one more (asked for its middle:
    // 416, or another size) is no reason to start over.
    const notOurs = (detail: string): never =>
      no(this.streams > 0 && (s === 416 || typedAsPage(res.headers, this.expectedExts())) ? new RangeRefused(detail) : new RemoteChanged(detail))
    if (s === 416) return notOurs('range not satisfiable')
    if (this.otherFile(res)) return notOurs('ETag and date differ')
    const len = parseContentLength(header(res.headers, 'content-length'))
    if (s === 206) {
      const range = header(res.headers, 'content-range')
      const total = parseContentRange(range)?.total
      const skip = bytesBefore(res.headers, from, MAX_SKIP)
      if (skip === undefined) return no(new RangeRefused(`asked for ${from}-, got ${range ?? 'no Content-Range'} in ${len ?? 'an unknown number of'} bytes`))
      if (total !== undefined && total !== this.size) return notOurs(`size ${this.size} → ${total}`)
      return skip
    }
    // The whole file from its beginning. Another length alone does not prove another file: a server that gives no
    // second connection may answer with a few words of text. If the file did change, the fresh start finds out.
    if (from <= MAX_SKIP && len === this.size) return from
    return no(new RangeRefused(len === this.size ? 'the whole file came' : `answered ${s} with ${len ?? 'an unknown number of'} bytes`))
  }

  /** Asks for a byte range and checks the answer. */
  private async ask(from: number, end: number, signal: AbortSignal): Promise<RangeAnswer> {
    for (;;) {
      const direct = this.direct
      const res = await this.request(`bytes=${from}-${end}`, signal, undefined, direct)
      try {
        const skip = await this.checkRange(res, from)
        if (res.statusCode === 206) this.ranged = true
        return { res, skip }
      } catch (e) {
        // The signed address a link led to runs out: the link itself leads to a new one. Not after a 429: that is
        // no expired address, and knocking twice is what gets an IP banned.
        const gone = e instanceof PageInstead || (e instanceof HttpStatusError && e.status >= 400 && e.status < 500 && e.status !== 429)
        if (!direct || !gone) throw e
        if (this.direct === direct) {
          this.log.info(`the address the link led to gives no more (${classifyError(e).message}); asking the link`)
          this.direct = undefined
        }
      }
    }
  }

  /** Asks for the rest of a piece. A stream that comes to its beginning meanwhile reads on into it (joinNext). */
  private async askFor(seg: Segment, signal: AbortSignal): Promise<RangeAnswer> {
    seg.asked = true
    try {
      return await this.ask(seg.pos - (seg.verify ?? 0), seg.end, signal)
    } finally {
      seg.asked = undefined
    }
  }

  /** Last byte the answer brings. */
  private coverOf(res: GetResult): number {
    const cr = res.statusCode === 206 ? parseContentRange(header(res.headers, 'content-range')) : undefined
    return cr ? cr.end : (this.size ?? 0) - 1
  }

  /** The bytes before a resume point, fetched again: they must be the ones in the file. */
  private async compare(again: Buffer, at: number): Promise<void> {
    const have = Buffer.allocUnsafe(again.length)
    let off = 0
    while (off < have.length) {
      let n: number
      try {
        n = (await this.fh!.read(have, off, have.length - off, at + off)).bytesRead
      } catch (e) {
        throw new DiskError(fsError(e, 'reading the partial file'))
      }
      if (n === 0) break
      off += n
    }
    if (off < have.length || !have.equals(again)) throw new RemoteChanged('the bytes before the resume point are not the same')
  }

  /** Streams an answer into `seg` with positional writes, to the (moving) end of that and on into what nobody brings. */
  private async pump(answer: RangeAnswer, seg: Segment, signal: AbortSignal): Promise<number> {
    const { res } = answer
    const cover = this.coverOf(res)
    const through = (): boolean => seg.pos > seg.end && !joinNext(this.segments, seg, cover)
    let skip = answer.skip
    let check = seg.verify ?? 0
    let got = 0
    const kill = (): void => discardBody(res.body)
    signal.addEventListener('abort', kill, { once: true })
    this.rangeBroken = false
    this.streams++
    this.peakStreams = Math.max(this.peakStreams, this.streams)
    if (this.recordedCap !== undefined && this.streams > this.recordedCap) this.recordHostCap(this.streams)
    try {
      for await (const chunk of res.body as AsyncIterable<Buffer>) {
        let buf = chunk
        if (skip > 0) {
          if (buf.length <= skip) {
            skip -= buf.length
            continue
          }
          buf = buf.subarray(skip)
          skip = 0
        }
        if (check > 0) {
          const n = Math.min(check, buf.length)
          await this.compare(buf.subarray(0, n), seg.pos - check)
          check -= n
          if (check === 0) seg.verify = undefined
          buf = buf.subarray(n)
        }
        while (buf.length > 0 && !through()) {
          await this.ctx.limiter.take(Math.min(buf.length, remaining(seg)), signal)
          // Another connection may have taken over our tail while we waited.
          const n = Math.min(buf.length, remaining(seg))
          if (n === 0) continue
          const at = seg.pos
          seg.pos += n
          await this.writeAt(buf, n, at)
          seg.written = at + n
          got += n
          this.onBytes(n)
          buf = buf.subarray(n)
        }
        // Enough, though the answer goes on. (One that ends here is read to its end: the connection is used again.)
        if (seg.pos > seg.end && (buf.length > 0 || seg.end < cover) && through()) break
      }
    } finally {
      this.streams--
      signal.removeEventListener('abort', kill)
    }
    return got
  }

  private async writeAt(buf: Buffer, n: number, at: number): Promise<void> {
    let off = 0
    while (off < n) {
      let written: number
      try {
        written = (await this.fh!.write(buf, off, n - off, at + off)).bytesWritten
      } catch (e) {
        throw new DiskError(fsError(e, 'writing the file'))
      }
      if (written <= 0) throw new DiskError(new EngineError('unknown', 'The disk accepted no data'))
      off += written
    }
  }

  /* ---------------------------------------------------------------------------------- */
  /* Single-connection transfer (no ranges / unknown size)                                */
  /* ---------------------------------------------------------------------------------- */

  private async runSingle(first: GetResult | undefined): Promise<void> {
    const signal = this.newPhase()
    let res = first
    for (let failures = 0; ; ) {
      try {
        res ??= await this.fileOrThrow(await this.request(undefined, signal), true)
        // Only now that the whole file comes do the ranges that are there lose their worth.
        await this.forgetClaims()
        this.mode = 'single'
        const expected = parseContentRange(header(res.headers, 'content-range'))?.total ?? parseContentLength(header(res.headers, 'content-length'))
        // Of an earlier run or attempt: the size a file of ranges has from the start, or what came before it broke.
        await this.fh!.truncate(0).catch((e: unknown) => {
          throw new DiskError(fsError(e, 'resetting the file'))
        })
        this.singleWritten = 0
        const current = res
        res = undefined
        const got = await this.pumpSequential(current, signal)
        if (signal.aborted) throw this.stopAc.signal.reason ?? new Error('aborted')
        if (expected !== undefined && got < expected) throw new EmptyResponse()
        if (this.size !== undefined && got !== this.size) {
          if (expected === undefined || expected === got) throw new RemoteChanged(`size ${this.size} → ${got}`)
          throw new EmptyResponse()
        }
        this.size = got
        return
      } catch (e) {
        if (res) discardBody(res.body)
        res = undefined
        if (this.stopped || signal.aborted) throw this.stopAc.signal.reason ?? e
        if (e instanceof DiskError || e instanceof RemoteChanged) throw e
        const c = classifyError(e)
        this.lastError = e
        if (!c.retryable || failures >= this.tuning.retryDelaysMs.length) throw e
        const long = this.longWait(c, e)
        if (long) throw long
        const wait = this.backoff(failures, c.retryAfterMs)
        failures++
        this.log.info(`single connection: ${c.message}; restarting from zero in ${wait} ms`)
        await this.sleep(wait, signal)
      }
    }
  }

  private async pumpSequential(res: GetResult, signal: AbortSignal): Promise<number> {
    const kill = (): void => discardBody(res.body)
    signal.addEventListener('abort', kill, { once: true })
    this.streams++
    try {
      for await (const chunk of res.body as AsyncIterable<Buffer>) {
        await this.ctx.limiter.take(chunk.length, signal)
        await this.writeAt(chunk, chunk.length, this.singleWritten)
        this.singleWritten += chunk.length
        this.onBytes(chunk.length)
      }
    } finally {
      this.streams--
      signal.removeEventListener('abort', kill)
    }
    return this.singleWritten
  }

  /* ---------------------------------------------------------------------------------- */
  /* Finish                                                                               */
  /* ---------------------------------------------------------------------------------- */

  /** The finished file is on the disk before it gets its name: a flush the device refuses is no finished file. */
  private async flushWhole(fh: FileHandle): Promise<void> {
    try {
      await fh.datasync()
    } catch (e) {
      const code = fsCode(e)
      if (code === 'ENOSPC' || code === 'EDQUOT' || code === 'EIO') throw new DiskError(fsError(e, 'saving the file'))
      this.log.debug(`this drive cannot flush files (${code})`)
    }
  }

  /** A small "file" that is a web page in truth: a login or check page that came under the type of a video or an archive. */
  private async isPage(fh: FileHandle, size: number): Promise<boolean> {
    if (size === 0 || size > SMALL_FILE || !BINARY_EXT.test(splitExt(basename(this.finalPath))[1])) return false
    const head = Buffer.alloc(Math.min(1024, size))
    const { bytesRead } = await fh.read(head, 0, head.length, 0)
    return sniffBody(head.subarray(0, bytesRead)) === 'html'
  }

  private async finalize(): Promise<TaskResult> {
    this.finalizing = true
    this.clearTimers()
    const fh = this.fh
    if (!fh) throw new EngineError('unknown', 'The partial file is not open')
    if (this.mode === 'multi' && this.size !== undefined && confirmedBytes(this.segments, this.size) !== this.size)
      throw new EngineError('network', 'The download is incomplete')
    const actual = (await fh.stat()).size
    if (this.size !== undefined && actual !== this.size)
      throw new EngineError('network', `Size mismatch: expected ${this.size} bytes, got ${actual}`)
    const page = await this.isPage(fh, actual)
    if (!page) {
      await this.flushWhole(fh)
      // Should the rename fail (or the power), the next run only has to give the file its name.
      if (this.mode === 'multi') this.emitState()
    }
    await fh.close()
    this.fh = undefined
    this.closeFlushHandle()
    if (page) {
      await removeFile(this.partPath)
      // The name is free again: the next download that gets it has nothing to do with this one.
      this.partPath = this.finalPath = ''
      this.cb.onEngineState({})
      throw new EngineError('not-a-file', REFUSAL_MESSAGE['not-a-file'])
    }
    if (this.sparse && !(await clearSparse(this.partPath))) this.log.debug('the finished file stays marked as sparse')

    let target = this.finalPath
    if (await exists(target)) {
      // Someone created a file with our name while we were downloading.
      const dir = dirname(target)
      const [b, e] = splitExt(basename(target))
      const unique = uniqueBaseName(dir, b, e || undefined)
      target = join(dir, e ? `${unique}.${e}` : unique)
    }
    try {
      await renameRetry(this.partPath, target)
    } catch (e) {
      throw new DiskError(EngineError.is(e) ? e : fsError(e, 'renaming the finished file'))
    }
    if (target !== this.finalPath) {
      this.finalPath = target
      this.announceFile()
    }
    await this.markFile(target)
    this.cb.onProgress({
      downloadedBytes: actual,
      totalBytes: actual,
      percent: 100,
      stage: 'file',
      connections: 0
    })
    return { filePath: target, size: actual }
  }

  /**
   * What the browser would have done with this file (the extension may have handed it over):
   * Mark of the Web on programs, scripts, archives and documents — only on the finished file,
   * never on the .part, and never failing the download.
   */
  private async markFile(path: string): Promise<void> {
    try {
      if (await markFromInternet(path, this.finalUrl ?? this.url, this.item.request.pageUrl)) this.log.debug('marked as downloaded from the internet')
    } catch (e) {
      this.log.warn('could not mark the file as downloaded from the internet', e)
    }
  }

  /* ---------------------------------------------------------------------------------- */
  /* Reporting                                                                            */
  /* ---------------------------------------------------------------------------------- */

  private onBytes(n: number): void {
    this.received += n
    this.speed.update(this.received)
    this.reportProgress(false)
  }

  private downloadedNow(): number {
    if (this.mode === 'multi' && this.size !== undefined) return confirmedBytes(this.segments, this.size)
    return this.singleWritten
  }

  private reportProgress(force: boolean): void {
    const now = performance.now()
    if (!force && now - this.lastProgressAt < this.tuning.progressIntervalMs) return
    if (this.finalizing) return
    this.lastProgressAt = now
    const downloaded = this.downloadedNow()
    const p: DownloadProgress = { downloadedBytes: downloaded, stage: 'file', connections: this.streams }
    if (this.restarted) p.restarted = true
    if (this.size !== undefined) {
      p.totalBytes = this.size
      p.percent = this.size > 0 ? Math.min(100, (downloaded / this.size) * 100) : 100
    }
    const speed = this.speed.speed(now)
    if (speed !== undefined) {
      p.speed = Math.round(speed)
      if (this.size !== undefined && speed > 0) p.eta = Math.ceil(Math.max(0, this.size - downloaded) / speed)
    }
    try {
      this.cb.onProgress(p)
    } catch (e) {
      this.log.warn('progress callback failed', e)
    }
  }

  private snapshotState(): HttpState | undefined {
    if (!this.partPath || !this.finalPath) return undefined
    const resumable = this.mode === 'multi' && this.size !== undefined
    return {
      engine: 'http',
      v: 1,
      url: this.url,
      // Only for the Mark of the Web and the host's connection cap: a signed address is nothing to keep.
      finalUrl: withoutQuery(this.finalUrl),
      partPath: this.partPath,
      finalPath: this.finalPath,
      size: this.size,
      etag: this.etag,
      lastModified: this.lastModified,
      resumable,
      segments: resumable ? pendingRanges(this.segments) : [],
      downloaded: resumable ? confirmedBytes(this.segments, this.size!) : 0,
      // While a resumed state is still being compared it vouches for nothing.
      ...(resumable && !this.segments.some((s) => s.verify) ? { durable: true as const } : {}),
      ...(this.sparse ? { sparse: true as const } : {}),
      ...(this.since ? { since: this.since } : {})
    }
  }

  /** Hands a state out. Its claims must be on the disk (or none): only checkpoints and fresh starts call it. */
  private emitState(s: HttpState | undefined = this.snapshotState(), flushed = true): void {
    if (!s) return
    if (!flushed) s = { ...s, durable: undefined }
    this.claimed = s.resumable ? s.downloaded : 0
    this.claimedSafely = s.durable === true || this.claimed === 0 || !flushed
    try {
      this.cb.onEngineState(JSON.parse(JSON.stringify(s)) as Record<string, unknown>)
    } catch (e) {
      this.log.warn('engine state callback failed', e)
    }
  }

  /** At the end of a run: a state for a download that has no byte-wise resume (the names are still worth keeping). */
  private emitUnclaimed(): void {
    if (this.mode !== 'multi') this.emitState()
  }

  /**
   * The .part is about to be emptied: first the saved state stops claiming what is in it, and that is
   * on the disk too. Else a power cut right after would leave a state that calls the new file's holes finished.
   */
  private async forgetClaims(): Promise<void> {
    this.stopCheckpoints()
    if (this.claimed === 0) return
    const s = this.snapshotState()
    if (!s) return
    this.emitState({ ...s, resumable: false, segments: [], downloaded: 0 })
    if (this.cb.saveNow) await within(this.cb.saveNow(), 5000)
  }

  /** Flushes on a handle of its own (see checkpoint.ts), opened for the first checkpoint: most downloads end before it. */
  private async flushPart(): Promise<void> {
    this.flushFh ??= open(this.partPath, 'r+').catch(() => undefined)
    await ((await this.flushFh) ?? this.fh)?.datasync()
  }

  private startCheckpoints(): void {
    this.stopCheckpoints()
    this.checkpointer = new Checkpointer<HttpState>({
      take: () => {
        const s = this.snapshotState()
        return s && s.resumable && (s.downloaded !== this.claimed || (s.durable && !this.claimedSafely)) ? s : undefined
      },
      flush: () => this.flushPart(),
      emit: (s, flushed) => this.emitState(s, flushed),
      fail: (e) => this.setFatal(new DiskError(fsError(e, 'saving the file'))),
      log: this.log,
      minMs: this.tuning.stateIntervalMs,
      maxMs: this.tuning.stateMaxIntervalMs,
      busyShare: this.tuning.flushShare
    })
    this.checkpointer.start()
  }

  private stopCheckpoints(): void {
    this.checkpointer?.stop()
    this.checkpointer = undefined
  }

  /** It may just be opened, or a flush may still run on it: closing waits for that by itself, and nobody has to wait for the closing. */
  private closeFlushHandle(): void {
    void this.flushFh?.then((fh) => fh?.close()).catch(noop)
    this.flushFh = undefined
  }

  private clearTimers(): void {
    this.stopCheckpoints()
    if (this.progressTimer) clearInterval(this.progressTimer)
    this.progressTimer = undefined
  }
}

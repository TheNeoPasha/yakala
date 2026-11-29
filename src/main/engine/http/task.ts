/**
 * One HTTP file download (a DownloadTask): IDM-style multi-connection transfer with dynamic
 * segmentation, resume via engineState + If-Range, per-connection retries, positional writes
 * into a preallocated `<final>.part`, progress / speed / ETA, pause and cancel.
 */
import { open, stat, type FileHandle } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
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
import { buildBaseHeaders } from './headers'
import { chooseFileName, mimeOf } from './filename'
import { ensureDir, exists, freeSpace, fsCode, fsError, removeFile, renameRetry } from './fsops'
import { hostOf, type HostCaps } from './hostcaps'
import { isMediaFile, ONLY_MEDIA } from '../filetypes'
import { unavailableDrive } from '../ytdlp/files'
import { markFromInternet } from './motw'
import {
  HttpStatusError,
  classifyError,
  discardBody,
  header,
  httpGet,
  parseContentLength,
  parseContentRange,
  parseRetryAfter,
  strongEtag,
  toEngineError,
  type Classified,
  type Dispatchers,
  type GetResult
} from './net'
import {
  KiB,
  MiB,
  confirmedBytes,
  connectionCount,
  pendingRanges,
  restoreSegments,
  splitEqual,
  takeWork,
  type Segment
} from './segments'
import { SpeedMeter } from './speed'
import { parseHttpState, type HttpState } from './state'

export interface HttpTuning {
  /** Backoff before each retry of a connection (its length = max retries). */
  retryDelaysMs: readonly number[]
  /** A longer Retry-After is not waited out silently: the download fails with that wait instead. */
  maxRetryAfterMs: number
  /** How long a host's refusal of extra connections caps later downloads from it. */
  hostCapMs: number
  stateIntervalMs: number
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
  constructor(
    detail: string,
    readonly response?: GetResult
  ) {
    super(`The file on the server changed (${detail})`)
    this.name = 'RemoteChanged'
  }
}

/** Disk problems end the whole download immediately (no retries). */
class DiskError extends Error {
  constructor(readonly inner: EngineError) {
    super(inner.message)
    this.name = 'DiskError'
  }
}

/** The redirect target refused a segment request; retry right away via the original URL. */
class DirectRefused extends Error {
  constructor(readonly status: number) {
    super(`The redirect target refused the request (HTTP ${status}); using the original URL again`)
    this.name = 'DirectRefused'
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

type Plan =
  | { kind: 'fresh'; first?: GetResult }
  | { kind: 'resume'; first: GetResult; skip: number }
  | { kind: 'complete' }
  /** The previous run already renamed .part → final (e.g. the app quit during the rename). */
  | { kind: 'finished'; size: number }

/** Largest prefix we are willing to read and throw away when a server starts a range early. */
const MAX_SKIP = 8 * MiB
/** Path length budget (Windows MAX_PATH is 260 including the drive and terminator). */
const MAX_PATH = 240
/** HTTP statuses some servers use to refuse a Range request they dislike. */
const RANGE_REFUSAL_STATUS = new Set([400, 403, 405, 406, 416, 501])
/** Errors that mean the file really is unavailable — no fallback will help. */
const FINAL_STATUS = new Set([401, 404, 407, 410, 451])

const noop = (): void => {}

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
  private partPath = ''
  private finalPath = ''
  /** We created / validated the .part file ourselves, so cancel may delete it. */
  private ownsPart = false

  // remote file
  private dispatcher!: Dispatcher
  private headers: Record<string, string> = {}
  private readonly url: string
  private finalUrl: string | undefined
  /**
   * Where segment requests go within this run: the redirect target of the first response,
   * so extra connections skip the redirect hop (often a second TLS handshake to another host).
   */
  private directUrl: string | undefined
  private size: number | undefined
  private etag: string | undefined
  private lastModified: string | undefined
  private mode: 'multi' | 'single' = 'single'

  // transfer
  private segments: Segment[] = []
  private phase: AbortController | undefined
  private alive = 0
  private idleWaiters: (() => void)[] = []
  private target = 1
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
  private rangeBroken = false
  private changed: RemoteChanged | undefined
  private singleWritten = 0
  private received = 0

  // reporting
  private readonly speed = new SpeedMeter()
  private lastProgressAt = 0
  private progressTimer: ReturnType<typeof setInterval> | undefined
  private stateTimer: ReturnType<typeof setInterval> | undefined
  private limiterHandle: { release(): void } | undefined
  private readonly sleepers = new Set<() => void>()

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
      for (const wake of [...this.sleepers]) wake()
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
    this.clearTimers()
    this.phase?.abort()
    await this.waitIdle()
    if (this.fh) {
      await this.fh.close().catch(noop)
      this.fh = undefined
    }
    this.limiterHandle?.release()
    try {
      if (result) {
        this.resolveDone(result)
      } else if (this.stopReason === 'cancel') {
        if (this.ownsPart && this.partPath) await removeFile(this.partPath)
        this.rejectDone(new EngineError('canceled', 'Download canceled'))
      } else if (this.stopReason === 'pause') {
        this.emitState()
        this.rejectDone(new EngineError('paused', 'Download paused'))
      } else {
        this.emitState()
        const err = error instanceof DiskError ? error.inner : toEngineError(error)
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
    const state = parseHttpState(item.engineState, item.outputDir)
    // A name chosen on an earlier run (by a version without this check, or before an update) is judged
    // again: a resumed download for the local API must end as a media file too.
    if (state && item.request.source === 'api' && !isMediaFile(state.finalPath)) throw new DiskError(new EngineError('blocked-type', ONLY_MEDIA))
    if (state) {
      this.finalPath = state.finalPath
      this.partPath = state.partPath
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
        else if (plan.kind === 'resume') await this.runMulti({ res: plan.first, skip: plan.skip })
        return await this.finalize()
      } catch (e) {
        if (e instanceof RemoteChanged && !this.stopped && restarts < this.tuning.maxRestarts) {
          restarts++
          this.log.info(`${e.message} — restarting from zero`)
          plan = { kind: 'fresh', first: e.response }
          continue
        }
        if (e instanceof RemoteChanged && e.response) discardBody(e.response.body)
        throw e
      }
    }
  }

  /* ---------------------------------------------------------------------------------- */
  /* Requests                                                                             */
  /* ---------------------------------------------------------------------------------- */

  private request(range: string | undefined, signal: AbortSignal, ifRange?: string, direct = false): Promise<GetResult> {
    return httpGet(direct && this.directUrl ? this.directUrl : this.url, {
      dispatcher: this.dispatcher,
      headers: this.headers,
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
        this.sleepers.delete(wake)
        resolve()
      }
      const timer = setTimeout(wake, ms)
      signal.addEventListener('abort', wake, { once: true })
      this.sleepers.add(wake)
    })
  }

  /**
   * The first request of a run, retried on transient problems. Returns 2xx or 416 responses;
   * everything else throws (HttpStatusError / network errors).
   */
  private async openFirst(range: string | undefined, ifRange?: string): Promise<GetResult> {
    const signal = this.stopAc.signal
    for (let failures = 0; ; failures++) {
      try {
        const res = await this.request(range, signal, ifRange)
        if ((res.statusCode >= 200 && res.statusCode < 300) || res.statusCode === 416) return res
        discardBody(res.body)
        throw new HttpStatusError(res.statusCode, parseRetryAfter(header(res.headers, 'retry-after')))
      } catch (e) {
        if (this.stopped) throw e
        const c = classifyError(e)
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
    this.ownsPart = true
    this.mode = 'multi'
    this.size = state.size
    this.etag = state.etag
    this.lastModified = state.lastModified
    this.finalUrl = state.finalUrl
    this.segments = segs
    this.announceFile()
    this.reportProgress(true)
    if (segs.length === 0) return { kind: 'complete' }

    const first = segs[0]
    const validator = strongEtag(state.etag) ?? state.lastModified
    const res = await this.openFirst(`bytes=${first.pos}-${first.end}`, validator)
    if (res.statusCode === 206) {
      const cr = parseContentRange(header(res.headers, 'content-range'))
      const etagNow = strongEtag(header(res.headers, 'etag'))
      const etagThen = strongEtag(state.etag)
      const sameEtag = !etagNow || !etagThen || etagNow === etagThen
      if (cr && cr.start >= 0 && cr.start <= first.pos && first.pos - cr.start <= MAX_SKIP && cr.total === state.size && sameEtag) {
        this.finalUrl = res.url
        this.directUrl = res.url
        return { kind: 'resume', first: res, skip: first.pos - cr.start }
      }
      discardBody(res.body)
      this.log.info('resume validation failed (range/size/etag differ) — restarting from zero')
      return { kind: 'fresh' }
    }
    if (res.statusCode === 200) {
      // If-Range did not match: the server sends the new file in full. Reuse that response.
      this.log.info('the file changed on the server since the pause — restarting from zero')
      return { kind: 'fresh', first: res }
    }
    discardBody(res.body)
    return { kind: 'fresh' }
  }

  private async runFresh(reuse?: GetResult): Promise<void> {
    let res = reuse
    if (!res) {
      try {
        res = await this.openFirst('bytes=0-')
      } catch (e) {
        if (!(e instanceof HttpStatusError) || !RANGE_REFUSAL_STATUS.has(e.status)) throw e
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
      const cr = parseContentRange(header(res.headers, 'content-range'))
      if (!cr || cr.start !== 0) {
        discardBody(res.body)
        res = await this.openFirst(undefined)
      } else {
        size = cr.total
        ranges = size !== undefined
      }
    }
    if (res.statusCode !== 206) {
      size = parseContentLength(header(res.headers, 'content-length'))
      ranges = size !== undefined && /\bbytes\b/i.test(header(res.headers, 'accept-ranges') ?? '')
    }
    this.size = size
    this.finalUrl = res.url
    this.directUrl = res.url
    this.etag = header(res.headers, 'etag')
    this.lastModified = header(res.headers, 'last-modified')
    this.segments = []
    this.singleWritten = 0
    this.received = 0
    this.speed.reset(0)

    await this.prepareFile(res, size, ranges)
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
      // Nothing to resume byte-wise, so no state timer runs; the .part is still worth telling once.
      // After a crash (no pause, no failure to report it) the next run then truncates and reuses that
      // file under its name, instead of starting "name (2)" next to an orphan .part.
      this.stopStateTimer()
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
    return hostOf(this.directUrl ?? this.finalUrl ?? this.url)
  }

  /** Later downloads from this host start with what it accepted, instead of being refused again. */
  private recordHostCap(cap: number): void {
    this.recordedCap = Math.max(1, cap)
    this.deps.hostCaps.set(this.connectionHost(), this.recordedCap)
  }

  /** Chooses the final name (unless frozen by resume state), opens `.part`, checks space, preallocates. */
  private async prepareFile(res: GetResult, size: number | undefined, preallocate: boolean): Promise<void> {
    const dir = this.item.outputDir
    if (size !== undefined && size > 0) {
      // Before creating anything, so a full disk leaves no empty .part behind.
      const free = await freeSpace(dir)
      // A reopened .part is truncated and reused: its current allocation counts as free.
      const have = this.fh ? await this.fh.stat().then((s) => s.size, () => 0) : 0
      if (free !== undefined && free + have < size + this.tuning.diskMarginBytes)
        throw new DiskError(
          new EngineError('disk-full', `Not enough disk space: ${Math.ceil(size / MiB)} MB needed, ${Math.floor(free / MiB)} MB free`)
        )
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
        this.ownsPart = true
      } catch (e) {
        throw new DiskError(fsError(e, 'creating the file'))
      }
    }
    this.announceFile()

    if (preallocate && size !== undefined && size > 0) {
      try {
        await this.fh!.truncate(size)
      } catch (e) {
        throw new DiskError(fsError(e, 'reserving disk space'))
      }
    }
    if (preallocate) this.startStateTimer()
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
      this.ownsPart = true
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
    this.alive = 0
    this.streams = 0
    this.fatal = undefined
    this.changed = undefined
    this.rangeBroken = false
    return ac.signal
  }

  private async runMulti(first: { res: GetResult; skip: number }): Promise<void> {
    const signal = this.newPhase()
    const size = this.size!
    const remainingBytes = size - confirmedBytes(this.segments, size)
    this.target = connectionCount(remainingBytes, this.maxConnections(), {
      threshold: this.tuning.multiThreshold,
      unit: this.tuning.unitBytes
    })
    this.target = Math.max(this.target, Math.min(this.maxConnections(), this.segments.length))
    this.startStateTimer()
    this.emitState()

    const firstSeg = this.segments.find((s) => s.written <= s.end)
    if (firstSeg) this.spawn(firstSeg, first)
    else discardBody(first.res.body)
    this.ensureWorkers()
    await this.waitIdle()

    const complete = this.segments.every((s) => s.written > s.end)
    if (complete && confirmedBytes(this.segments, size) === size) return
    if (this.stopped) throw this.stopAc.signal.reason
    if (this.changed) throw this.changed
    if (this.fatal) throw this.fatal
    if (this.rangeBroken && !signal.aborted) {
      this.log.info('byte ranges stopped working — falling back to a single connection from the start')
      this.mode = 'single'
      this.stopStateTimer()
      await this.runSingle(undefined)
      return
    }
    throw this.lastError ?? new EngineError('network', 'The download stopped unexpectedly')
  }

  private spawn(seg?: Segment, first?: { res: GetResult; skip: number }): void {
    const id = this.nextWorker++
    if (seg) seg.owner = id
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

  private hasWork(): boolean {
    const min = this.tuning.minPieceBytes
    return this.segments.some((s) => s.pos <= s.end && (s.owner === undefined || s.end - s.pos + 1 >= 2 * min))
  }

  private ensureWorkers(): void {
    if (this.phase?.signal.aborted) return
    while (this.alive < this.target && this.hasWork()) {
      const before = this.alive
      this.spawn()
      if (this.alive === before) break
    }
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

  private async worker(id: number, seg: Segment | undefined, first?: { res: GetResult; skip: number }): Promise<void> {
    const signal = this.phase!.signal
    let pre = first
    let failures = 0
    try {
      while (!signal.aborted) {
        if (!seg) {
          seg = takeWork(this.segments, id, this.tuning.minPieceBytes)
          if (!seg) return
        }
        try {
          const got = await this.fetchSegment(seg, signal, pre)
          pre = undefined
          if (got > 0) failures = 0
          if (seg.written > seg.end) {
            seg.owner = undefined
            seg = undefined
            continue
          }
          if (signal.aborted) return
          if (got === 0) throw new EmptyResponse()
          // Short response (server capped the range): just ask for the rest.
        } catch (e) {
          if (pre) discardBody(pre.res.body)
          pre = undefined
          if (signal.aborted) return
          if (e instanceof DiskError) {
            this.setFatal(e)
            return
          }
          if (e instanceof RemoteChanged) {
            this.changed ??= e
            this.phase?.abort()
            return
          }
          if (e instanceof DirectRefused) {
            this.log.info(`connection ${id}: ${e.message}`)
            continue // same segment, original URL
          }
          const others = this.streams > 0
          if (e instanceof RangeRefused) {
            this.log.info(`connection ${id}: ${e.message}`)
            this.release(seg)
            seg = undefined
            if (!others) this.rangeBroken = true
            this.target = Math.max(1, Math.min(this.target, this.alive - 1))
            return
          }
          const c = classifyError(e)
          this.lastError = e
          if (e instanceof HttpStatusError && FINAL_STATUS.has(e.status)) {
            this.setFatal(e)
            return
          }
          if (c.connectionLimit && others) {
            // The server caps connections per client: keep fewer, never fail the download.
            this.log.info(`connection ${id}: ${c.message} — continuing with fewer connections`)
            this.release(seg)
            seg = undefined
            this.target = Math.max(1, Math.min(this.target, this.alive - 1))
            // What the host demonstrably served at once — not `target`: a quick re-request can
            // be refused while the server still counts our previous response, which says
            // nothing about its cap.
            this.recordHostCap(this.peakStreams || 1)
            return
          }
          if (!c.retryable) {
            this.release(seg)
            seg = undefined
            if (others) return
            if (e instanceof HttpStatusError && RANGE_REFUSAL_STATUS.has(e.status) && this.received > 0) {
              this.rangeBroken = true
              return
            }
            this.setFatal(e)
            return
          }
          if (failures >= this.tuning.retryDelaysMs.length) {
            this.log.warn(`connection ${id}: giving up after ${failures} retries (${c.message})`)
            this.release(seg)
            seg = undefined
            return
          }
          const long = this.longWait(c, e)
          if (long) {
            this.release(seg)
            seg = undefined
            if (!others) this.setFatal(long)
            return
          }
          const wait = this.backoff(failures, c.retryAfterMs)
          failures++
          this.log.info(`connection ${id}: ${c.message}; retry ${failures} in ${wait} ms`)
          // Let others pick the segment up while we wait.
          this.release(seg)
          seg = undefined
          await this.sleep(wait, signal)
        }
      }
    } finally {
      if (pre) discardBody(pre.res.body)
      this.release(seg)
    }
  }

  /** Validates a ranged response for `seg`; returns how many leading bytes to skip. */
  private checkRange(res: GetResult, seg: Segment): number {
    const s = res.statusCode
    if (s === 206) {
      const cr = parseContentRange(header(res.headers, 'content-range'))
      if (!cr || cr.start < 0 || cr.start > seg.pos || seg.pos - cr.start > MAX_SKIP) {
        discardBody(res.body)
        throw new RangeRefused(`asked for ${seg.pos}-, got ${header(res.headers, 'content-range') ?? 'no Content-Range'}`)
      }
      if (this.size !== undefined && cr.total !== undefined && cr.total !== this.size) {
        discardBody(res.body)
        throw new RemoteChanged(`size ${this.size} → ${cr.total}`)
      }
      return seg.pos - cr.start
    }
    if (s === 200) {
      const len = parseContentLength(header(res.headers, 'content-length'))
      if (this.size !== undefined && len !== undefined && len !== this.size) {
        // Not reusable: the phase abort that follows tears this response down.
        discardBody(res.body)
        throw new RemoteChanged(`size ${this.size} → ${len}`)
      }
      if (seg.pos <= MAX_SKIP) return seg.pos
      discardBody(res.body)
      throw new RangeRefused('answered 200 with the whole file')
    }
    if (s === 416) {
      discardBody(res.body)
      throw new RemoteChanged('range not satisfiable')
    }
    discardBody(res.body)
    throw new HttpStatusError(s, parseRetryAfter(header(res.headers, 'retry-after')))
  }

  private async fetchSegment(seg: Segment, signal: AbortSignal, pre?: { res: GetResult; skip: number }): Promise<number> {
    let res: GetResult
    let skip: number
    if (pre) {
      res = pre.res
      skip = pre.skip
    } else {
      const viaDirect = this.directUrl
      res = await this.request(`bytes=${seg.pos}-${seg.end}`, signal, undefined, true)
      try {
        skip = this.checkRange(res, seg)
      } catch (e) {
        // Signed redirect targets expire: go back to the original URL (which redirects again).
        // Only after a real redirect (else it is the same request twice), and not for 429: a
        // rate limit is no expired link, and knocking twice is what gets an IP banned.
        if (viaDirect && viaDirect !== this.url && e instanceof HttpStatusError && e.status >= 400 && e.status < 500 && e.status !== 429) {
          if (this.directUrl === viaDirect) this.directUrl = undefined
          throw new DirectRefused(e.status)
        }
        throw e
      }
    }
    return this.pump(res, seg, signal, skip)
  }

  /** Streams a response body into `seg` with positional writes; stops at the (moving) segment end. */
  private async pump(res: GetResult, seg: Segment, signal: AbortSignal, skip: number): Promise<number> {
    let got = 0
    const kill = (): void => discardBody(res.body)
    signal.addEventListener('abort', kill, { once: true })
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
        if (seg.end - seg.pos + 1 <= 0) break
        await this.ctx.limiter.take(Math.min(buf.length, seg.end - seg.pos + 1), signal)
        // Another connection may have taken over our tail while we waited.
        const room = seg.end - seg.pos + 1
        if (room <= 0) break
        const n = Math.min(buf.length, room)
        const at = seg.pos
        seg.pos += n
        await this.writeAt(buf, n, at)
        seg.written = at + n
        got += n
        this.onBytes(n)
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
        if (!res) {
          res = await this.request(undefined, signal)
          if (res.statusCode < 200 || res.statusCode >= 300) {
            discardBody(res.body)
            throw new HttpStatusError(res.statusCode, parseRetryAfter(header(res.headers, 'retry-after')))
          }
        }
        const expected = parseContentLength(header(res.headers, 'content-length'))
        if (this.singleWritten > 0 || this.received > 0) {
          await this.fh!.truncate(0).catch((e: unknown) => {
            throw new DiskError(fsError(e, 'resetting the file'))
          })
        }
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
    await fh.datasync().catch(noop)
    await fh.close()
    this.fh = undefined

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
      finalUrl: this.finalUrl,
      partPath: this.partPath,
      finalPath: this.finalPath,
      size: this.size,
      etag: this.etag,
      lastModified: this.lastModified,
      resumable,
      segments: resumable ? pendingRanges(this.segments) : [],
      downloaded: resumable ? confirmedBytes(this.segments, this.size!) : 0
    }
  }

  private emitState(): void {
    const s = this.snapshotState()
    if (!s) return
    try {
      this.cb.onEngineState(JSON.parse(JSON.stringify(s)) as Record<string, unknown>)
    } catch (e) {
      this.log.warn('engine state callback failed', e)
    }
  }

  private startStateTimer(): void {
    if (this.stateTimer) return
    this.stateTimer = setInterval(() => this.emitState(), this.tuning.stateIntervalMs)
    this.stateTimer.unref?.()
  }

  private stopStateTimer(): void {
    if (this.stateTimer) clearInterval(this.stateTimer)
    this.stateTimer = undefined
  }

  private clearTimers(): void {
    this.stopStateTimer()
    if (this.progressTimer) clearInterval(this.progressTimer)
    this.progressTimer = undefined
  }
}

/**
 * Main-process internal contracts between the modules:
 *
 *   engine (yt-dlp + binaries + facade)   src/main/engine/index.ts, ytdlp/**, binaries/**
 *   http file engine                      src/main/engine/http/**
 *   download core (manager/store/settings) src/main/core/manager.ts, store.ts, settings.ts, limiter.ts
 *   browser bridge (local API server)      src/main/core/api-server.ts
 *   electron shell (index/ipc/tray/...)    src/main/index.ts, core/ipc.ts, core/tray.ts, ...
 *
 * Module agents implement against these interfaces. DO NOT change this file from a module;
 * report the needed change instead. Implementations must not import `electron` unless they
 * are part of the electron shell (keeps everything unit-testable under plain Node/vitest),
 * with the single exception documented on EngineOptions.
 */
import type {
  AppError,
  BrowserFamily,
  CookieRecord,
  DownloadItem,
  DownloadProgress,
  DownloadRequest,
  EngineStatus,
  ErrorCode,
  ExtensionStatus,
  ExternalIntent,
  FileInfo,
  ManagerStats,
  ProbeRequest,
  ProbeResult,
  Settings
} from '../shared/types'

/* ------------------------------------------------------------------------------------ */
/* Logging                                                                                */
/* ------------------------------------------------------------------------------------ */

export interface Logger {
  debug(...args: unknown[]): void
  info(...args: unknown[]): void
  warn(...args: unknown[]): void
  error(...args: unknown[]): void
  /** Returns a logger that prefixes every line with `[scope]`. */
  child(scope: string): Logger
}

/* ------------------------------------------------------------------------------------ */
/* Errors                                                                                 */
/* ------------------------------------------------------------------------------------ */

export class EngineError extends Error {
  readonly code: ErrorCode
  readonly detail?: string
  /** The server asked to wait this long before the next attempt (HTTP Retry-After). Optional. */
  readonly retryAfterMs?: number
  constructor(code: ErrorCode, message: string, detail?: string, retryAfterMs?: number) {
    super(message)
    this.name = 'EngineError'
    this.code = code
    this.detail = detail
    if (retryAfterMs !== undefined) this.retryAfterMs = retryAfterMs
  }
  toAppError(): AppError {
    return { code: this.code, message: this.message, detail: this.detail }
  }
  static is(e: unknown): e is EngineError {
    return e instanceof EngineError || (typeof e === 'object' && e !== null && (e as { name?: string }).name === 'EngineError')
  }
}

/* ------------------------------------------------------------------------------------ */
/* Rate limiting (global speed limit shared by every download)                             */
/* ------------------------------------------------------------------------------------ */

export interface RateLimiter {
  /** bytes per second, 0 = unlimited */
  readonly limit: number
  setLimit(bytesPerSec: number): void
  /** Resolves when `bytes` may be consumed. Resolves immediately when unlimited. Rejects if signal aborts. */
  take(bytes: number, signal?: AbortSignal): Promise<void>
  /** Number of downloads currently sharing the limit (used to split it across yt-dlp processes). */
  readonly consumers: number
  /** Register / unregister a consumer; returns its current fair share in bytes/s (0 = unlimited). */
  acquire(): { share(): number; release(): void }
}

/* ------------------------------------------------------------------------------------ */
/* Download tasks                                                                          */
/* ------------------------------------------------------------------------------------ */

export interface TaskCallbacks {
  /** Full progress snapshot (not a delta). Call as often as you like; the manager throttles. */
  onProgress(progress: DownloadProgress): void
  onStatus(status: 'downloading' | 'merging' | 'processing'): void
  /** Metadata discovered while running (final path, real title, ext …). */
  onMeta(
    meta: Partial<Pick<DownloadItem, 'title' | 'thumbnail' | 'site' | 'duration' | 'qualityLabel' | 'filePath' | 'ext'>>
  ): void
  /** Opaque resume state; persisted with the item and handed back on the next start(). */
  onEngineState(state: Record<string, unknown>): void
  /**
   * Resolves once everything handed to onEngineState is saved (never rejects). For the moment before a
   * partial file is emptied: the saved state must not claim its old content any more. Optional.
   */
  saveNow?(): Promise<void>
  onLog?(line: string): void
}

export interface TaskResult {
  filePath: string
  size: number
  /** See DownloadItem.missingPieces. */
  missingPieces?: number
}

export interface DownloadTask {
  /**
   * Resolves on success. Rejects with EngineError:
   *   code 'paused'   after pause()  (partial data kept, start() again resumes)
   *   code 'canceled' after cancel() (partial data deleted)
   *   any other code  on failure
   */
  readonly done: Promise<TaskResult>
  pause(): Promise<void>
  cancel(): Promise<void>
}

export interface StartContext {
  settings: Settings
  limiter: RateLimiter
  /** In-memory cookies for this item (never persisted). */
  cookies?: CookieRecord[]
  /** The rows of the list, this download's too, only to be read: what belongs to another one is not this one's. */
  others?(): readonly DownloadItem[]
}

/* ------------------------------------------------------------------------------------ */
/* Engine facade — src/main/engine/index.ts exports createEngine()                        */
/* ------------------------------------------------------------------------------------ */

export interface EngineOptions {
  /** app.getPath('userData'). Binaries live in <userDataDir>/bin so yt-dlp can self-update. */
  userDataDir: string
  /** Read-only folder with binaries shipped in the installer (resources/bin), or null. */
  bundledBinDir: string | null
  /** Scratch folder for cookie files etc. */
  tempDir: string
  log: Logger
  /**
   * Optional fallback JavaScript runtime for yt-dlp's YouTube challenge solver when deno is missing:
   * the Electron binary itself run as Node (env ELECTRON_RUN_AS_NODE=1). Provided by the shell.
   */
  nodeRuntime?: { path: string; env: Record<string, string> }
}

export type EngineStatusListener = (status: EngineStatus) => void

export interface Engine {
  /** Ensure yt-dlp / ffmpeg / ffprobe / deno are present (copy bundled → userData/bin, or download). */
  init(onStatus: EngineStatusListener): Promise<EngineStatus>
  getStatus(): EngineStatus
  /** Update yt-dlp (respecting settings.engineChannel). Never throws; returns status with error set. */
  update(settings: Settings, onStatus: EngineStatusListener): Promise<EngineStatus>
  /**
   * Resolve a URL. Order: direct-file / manifest detection (HTTP HEAD/GET) → yt-dlp → sniffed candidates.
   * Never throws for user-level problems: returns { type: 'error' }.
   */
  probe(req: ProbeRequest, settings: Settings, signal?: AbortSignal): Promise<ProbeResult>
  /** Start (or resume, when item.engineState / partial files exist) a download. item.kind decides the engine. */
  start(item: DownloadItem, ctx: StartContext, cb: TaskCallbacks): DownloadTask
  /**
   * Delete partial / temporary data of an item that is NOT running (e.g. canceling a paused item). Never touches a completed
   * file. `others`: as in StartContext.
   */
  discard(item: DownloadItem, others?: StartContext['others']): Promise<void>
  /** Kill every child process (app quit). Partial data is kept. */
  dispose(): Promise<void>
}

export type CreateEngine = (opts: EngineOptions) => Engine

/* ------------------------------------------------------------------------------------ */
/* HTTP file engine — src/main/engine/http/index.ts exports createHttpEngine()            */
/* ------------------------------------------------------------------------------------ */

export interface HttpProbeOptions {
  headers?: Record<string, string>
  cookies?: CookieRecord[]
  proxy?: string
  signal?: AbortSignal
  timeoutMs?: number
}

export interface HttpProbeResult {
  /** HTTP status of the final response */
  status: number
  finalUrl: string
  contentType?: string
  /** true → this URL is a downloadable file (not an HTML page, not a streaming manifest) */
  isFile: boolean
  /** Set when the URL is an HLS / DASH manifest → hand to yt-dlp. */
  manifest?: 'hls' | 'dash'
  /** true → text/html (let yt-dlp try the page). */
  isHtml: boolean
  /** What the answer was about when it said more than its status (http/links.ts): the link has expired, the site wants to see a browser. */
  refusal?: ErrorCode
  file?: FileInfo
}

export interface HttpEngine {
  probe(url: string, opts?: HttpProbeOptions): Promise<HttpProbeResult>
  start(item: DownloadItem, ctx: StartContext, cb: TaskCallbacks): DownloadTask
  /** Delete the .part of a non-running item. `others`: as in StartContext. */
  discard(item: DownloadItem, others?: StartContext['others']): Promise<void>
  dispose(): Promise<void>
}

export type CreateHttpEngine = (opts: { log: Logger; tempDir: string }) => HttpEngine

/* ------------------------------------------------------------------------------------ */
/* Settings store — src/main/core/settings.ts exports createSettingsStore()               */
/* ------------------------------------------------------------------------------------ */

export interface SettingsStore {
  get(): Settings
  /** Validates + clamps values, persists (atomic write), emits 'change'. Returns the new settings. */
  update(patch: Partial<Settings>): Settings
  onChange(cb: (settings: Settings, prev: Settings) => void): () => void
  flush(): Promise<void>
}

/**
 * What a store recovered from, for a visible notice (the shell decides how to show it):
 * - 'unreadable': the file exists but could not be read at start (detail.code, e.g. 'EBUSY': another
 *   program has it open). The app runs on an empty list / the defaults and leaves the file alone.
 * - 'moved-aside': that file was moved to detail.backup right before the first save.
 * - 'corrupt': the file was damaged; the app started empty / with the defaults, and the damaged file
 *   is kept as detail.backup ('moved-aside' follows instead when it could not be moved yet).
 * - 'save-failed': a save failed (detail.code / error); reported once until a save succeeds again.
 */
export type SavedFileProblemKind = 'unreadable' | 'moved-aside' | 'corrupt' | 'save-failed'

export interface SavedFileProblem {
  /** The file concerned (downloads.json, settings.json, paired-browsers.json). */
  file: string
  /** Where its old content is now. */
  backup?: string
  /** errno code of the failure ('EBUSY', 'EPERM' …) when there is one. */
  code?: string
  /** The error text, for details. */
  error?: string
}

export type SavedFileProblemListener = (kind: SavedFileProblemKind, detail: SavedFileProblem) => void

export type CreateSettingsStore = (opts: {
  filePath: string
  defaults: Settings
  log: Logger
  /** Told what the store recovered from, for a visible notice. Problems found while loading arrive on a microtask. Optional. */
  onProblem?: SavedFileProblemListener
}) => SettingsStore

/* ------------------------------------------------------------------------------------ */
/* Download manager — src/main/core/manager.ts exports createDownloadManager()           */
/* ------------------------------------------------------------------------------------ */

/** What became of a download the browser offered (DownloadManager.take). */
export type TakeOutcome =
  /** Yakala downloads it: the first bytes are on the way. `duplicate`: it already did. */
  | { ok: true; item: DownloadItem; duplicate: boolean }
  /** The browser has to keep it: nothing of it is in the list or on the disk. */
  | { ok: false; error: AppError }

export interface DownloadManager {
  /** Load persisted items (interrupted downloads come back as 'paused', queued stay queued) and start the queue. */
  init(): Promise<void>
  list(): DownloadItem[]
  get(id: string): DownloadItem | undefined
  /**
   * Cheap lookup (no copies): is this link already in the list as the item's URL or page URL,
   * in any state but failed / canceled? For hot paths such as the clipboard watcher. Optional.
   */
  hasUrl?(url: string): boolean
  stats(): ManagerStats
  /** Cached for a few minutes per (url, noPlaylist, force). */
  probe(req: ProbeRequest): Promise<ProbeResult>
  /**
   * Adds requests to the queue. Requests without `kind` are probed first (status 'probing');
   * a request that resolves to a playlist is expanded into one item per entry.
   * Missing qualityId → settings.defaultQuality ('ask' is treated as 'best' here).
   */
  add(reqs: DownloadRequest[]): Promise<DownloadItem[]>
  /**
   * Takes over a download the browser is running (kind 'file'): starts it at once, whatever the queue
   * holds, and answers when its first bytes have arrived. Anything else (a refusal, a web page, another
   * size than the browser's, no answer in time) leaves no trace, and the browser keeps its download.
   */
  take(req: DownloadRequest): Promise<TakeOutcome>
  pause(ids: string[]): Promise<void>
  resume(ids: string[]): Promise<void>
  cancel(ids: string[]): Promise<void>
  retry(ids: string[]): Promise<void>
  remove(ids: string[], opts?: { deleteFiles?: boolean }): Promise<void>
  pauseAll(): Promise<void>
  resumeAll(): Promise<void>
  clearFinished(): Promise<void>
  /** Re-checks fileMissing for completed items: all of them, or only these ids. */
  refreshFiles(ids?: string[]): Promise<void>

  /** Throttled batches of changed items. */
  onItems(cb: (items: DownloadItem[]) => void): () => void
  onRemoved(cb: (ids: string[]) => void): () => void
  onStats(cb: (stats: ManagerStats) => void): () => void
  /** Fired once per item when it reaches 'completed' (notifications). */
  onCompleted(cb: (item: DownloadItem) => void): () => void
  onFailed(cb: (item: DownloadItem) => void): () => void

  /** Pause running tasks (keep partial data), flush the store. Call on app quit. */
  dispose(): Promise<void>
  /**
   * Saves the list (with every task's latest resume state) synchronously, without stopping
   * anything — for a Windows session end, when quit handlers never run. Optional.
   */
  flushSync?(): void
}

export type CreateDownloadManager = (deps: {
  engine: Engine
  settings: SettingsStore
  limiter: RateLimiter
  /** <userData>/downloads.json */
  storePath: string
  log: Logger
  /** Told what the store of downloads.json recovered from, for a visible notice. Optional. */
  onStoreProblem?: SavedFileProblemListener
}) => DownloadManager

/* ------------------------------------------------------------------------------------ */
/* Local API server for the browser extension — src/main/core/api-server.ts              */
/* ------------------------------------------------------------------------------------ */

/** One request of the extension, as the API server reports it: which browser install it came from. */
export interface ExtensionSeen extends ExtensionStatus {
  /** The random id the extension keeps per browser install (absent for extensions before 1.1). */
  instance?: string
  /** A paired add-on's origin (moz-extension://<uuid>): that install is that pairing. */
  origin?: string
  /** It showed its pairing secret. */
  paired?: boolean
  /** From the Origin: chrome-extension:// is 'chromium', moz-extension:// is 'gecko'. */
  family?: BrowserFamily
}

/** What a browser add-on sends when it asks to pair (POST /v1/pair). */
export interface PairAsk {
  /** The code the add-on shows ("K7Q-2M9"). */
  code: string
  browser?: string
  version?: string
  instance?: string
}

export type PairStart =
  | { ok: true; id: string; expiresAt: number }
  /**
   * busy: another add-on's request is waiting; hold: one was answered (Bağla or Reddet) a moment ago,
   * and for a few seconds none is taken; cooldown: this one was refused a moment ago; rate-limited:
   * too many requests lately, from this add-on or from all.
   */
  | { ok: false; reason: 'busy' | 'hold' | 'cooldown' | 'rate-limited'; retryAfterMs?: number }

export type PairPoll = { status: 'pending' } | { status: 'approved'; secret: string } | { status: 'denied' } | { status: 'expired' }

/**
 * Pairing of browser add-ons whose Origin cannot be pinned (Firefox): src/main/core/pairing.ts. The
 * person confirms each one in Yakala's window; a paired add-on then shows its secret on every request.
 */
export interface PairingPort {
  /** An origin that may pair (moz-extension://<uuid>); never one of `allowedOrigins`. */
  isPairable(origin: string): boolean
  isPaired(origin: string): boolean
  /**
   * The origin is paired and `secret` is its secret (compared in constant time). 'unknown': the saved
   * pairings cannot be read right now, so the add-on must not be told to pair again: while another
   * program holds the file, or for at most a minute and a half when it cannot be read for another
   * reason (then they count as gone, and the answer is false).
   */
  verify(origin: string, secret: string): boolean | 'unknown'
  /** Asks the person to pair this origin. */
  request(origin: string, ask: PairAsk): PairStart
  /** The answer to that request: waits up to `waitMs` while it is still open. The secret comes exactly once. */
  poll(origin: string, id: string, waitMs: number): Promise<PairPoll>
}

export interface ApiServerDeps {
  manager: DownloadManager
  settings: SettingsStore
  log: Logger
  appVersion: string
  /** The version of the browser extension this app ships: an older one that runs from the same folder reloads itself (ping). */
  extensionVersion?: string
  /** Allowed Origin header values (chrome-extension://<id>). */
  allowedOrigins: string[]
  /** The local key (core/api-token.ts): a request without an Origin that presents it is a trusted local program. */
  localToken: string
  /**
   * Settles once the saved download list is loaded. Every endpoint but `ping` waits for it, so that
   * a program that started Yakala is not told "not found" for a known id, or gets a second copy of a
   * finished download. Optional: without it the endpoints answer at once.
   */
  ready?: Promise<unknown>
  /** Ask the UI to open the add dialog / a view; the shell also brings the window to front. */
  emitIntent(intent: ExternalIntent): void
  /** Extension activity (for the "extension connected" indicator), per browser install. */
  onExtensionSeen(status: ExtensionSeen): void
  /**
   * Pairing for add-ons whose origin is not pinned (Firefox). Optional: without it such origins are
   * refused like any foreign one.
   */
  pairing?: PairingPort
}

export interface ApiServer {
  readonly port: number
  close(): Promise<void>
}

/** Binds 127.0.0.1 on settings.apiPort, falling back through the API_PORT_RANGE. */
export type StartApiServer = (deps: ApiServerDeps) => Promise<ApiServer>

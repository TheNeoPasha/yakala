/**
 * Download manager: the queue (FIFO, live concurrency), a small probing pool, playlist
 * expansion, pause/resume/cancel/retry/remove, auto-retry of transient failures, throttled
 * change events, stats, persistence (store.ts) and restart recovery.
 *
 * Every item is owned by one record; engine callbacks are tagged with the run generation
 * they belong to, so late callbacks of a stopped task can never touch a newer run.
 */
import { createHash, randomUUID } from 'node:crypto'
import { access, mkdir, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { extname, isAbsolute, join, parse, resolve } from 'node:path'
import type {
  AppError,
  CookieRecord,
  DownloadItem,
  DownloadProgress,
  DownloadRequest,
  DownloadStatus,
  ErrorCode,
  FileInfo,
  ManagerStats,
  MediaCandidate,
  MediaInfo,
  PlaylistInfo,
  ProbeRequest,
  ProbeResult,
  QualityOption,
  Settings
} from '../../shared/types'
import { CLIP_MIN_SECONDS, clipBytes, clipKey, clipLength, coerceClip } from '../../shared/clip'
import {
  EngineError,
  type CreateDownloadManager,
  type DownloadManager,
  type DownloadTask,
  type TakeOutcome,
  type TaskCallbacks,
  type TaskResult
} from '../contracts'
import { sessionAtRisk } from '../engine/session'
import { itemOf } from '../engine/ytdlp/playlist'
import { BIDI_CONTROLS, isPathInside, sanitizeFileName, splitExt } from '../util/files'
import { isHttpUrl, siteNameFromUrl } from '../util/url'
import {
  ERROR_CODES,
  REQUEST_SOURCES,
  coerceSubtitles,
  createDownloadStore,
  isPlainObject,
  selectPrunable,
  type DownloadStore
} from './store'

/* ------------------------------------------------------------------------------------ */
/* Tuning                                                                                 */
/* ------------------------------------------------------------------------------------ */

export interface ManagerTuning {
  /** Backoff before each automatic retry of a transient failure (length = max retries). */
  autoRetryDelaysMs: readonly number[]
  /** Minimum interval between progress emissions of one item. */
  progressThrottleMs: number
  probeConcurrency: number
  probeCacheTtlMs: number
  probeCacheMax: number
  /** How long pause/cancel/remove wait for an engine task to stop before detaching it. */
  stopTimeoutMs: number
  /** Same, during dispose() (app quit must not hang). */
  disposeTimeoutMs: number
  /** How long take() waits for the first bytes (the browser holds its download back for at most 15 s). */
  takeTimeoutMs: number
  maxFinished: number
  maxPlaylistEntries: number
  storeDebounceMs: number
  storeProgressDebounceMs: number
}

export const DEFAULT_MANAGER_TUNING: ManagerTuning = {
  autoRetryDelaysMs: [5000, 20_000],
  progressThrottleMs: 250,
  probeConcurrency: 3,
  probeCacheTtlMs: 10 * 60_000,
  probeCacheMax: 200,
  stopTimeoutMs: 15_000,
  disposeTimeoutMs: 5000,
  takeTimeoutMs: 8000,
  maxFinished: 5000,
  maxPlaylistEntries: 1000,
  storeDebounceMs: 1000,
  storeProgressDebounceMs: 5000
}

/* ------------------------------------------------------------------------------------ */
/* Request validation                                                                     */
/* ------------------------------------------------------------------------------------ */

const MAX_URL = 16 * 1024
const MAX_HEADERS = 64
const MAX_HEADER_BYTES = 64 * 1024
const MAX_COOKIES = 1000
const MAX_CANDIDATES = 100
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000a-\u001f\u007f]/

const ACTIVE: ReadonlySet<DownloadStatus> = new Set<DownloadStatus>([
  'queued',
  'probing',
  'downloading',
  'merging',
  'processing',
  'paused'
])
const RUNNING: ReadonlySet<DownloadStatus> = new Set<DownloadStatus>(['downloading', 'merging', 'processing'])
const INTERRUPTED: ReadonlySet<DownloadStatus> = new Set<DownloadStatus>(['probing', 'downloading', 'merging', 'processing'])
const FINISHED: ReadonlySet<DownloadStatus> = new Set<DownloadStatus>(['completed', 'failed', 'canceled'])
const TRANSIENT: ReadonlySet<ErrorCode> = new Set<ErrorCode>(['network', 'rate-limited', 'pieces-refused'])
/** Progress since the last failure that earns the item a fresh set of automatic retries. */
const RETRY_RESET_BYTES = 1024 * 1024

function text(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined
  // Bidi overrides from a site's title would render reversed in the list (and spoof extensions).
  const t = v.replace(BIDI_CONTROLS, '').trim()
  if (!t || CONTROL.test(t)) return undefined
  return t.length > max ? t.slice(0, max) : t
}

function finiteNonNeg(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined
}

function httpUrl(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined
  const t = v.trim()
  return t.length <= MAX_URL && isHttpUrl(t) ? t : undefined
}

function coerceCookie(v: unknown): CookieRecord | undefined {
  if (!isPlainObject(v)) return undefined
  const { name, value, domain, path, secure, httpOnly, hostOnly, expirationDate, sameSite } = v
  if (typeof name !== 'string' || !name || name.length > 4096) return undefined
  if (typeof value !== 'string' || value.length > 16 * 1024) return undefined
  if (typeof domain !== 'string' || !domain || domain.length > 1024) return undefined
  const c: CookieRecord = {
    name,
    value,
    domain,
    path: typeof path === 'string' && path ? path.slice(0, 4096) : '/',
    secure: secure === true,
    httpOnly: httpOnly === true
  }
  if (typeof hostOnly === 'boolean') c.hostOnly = hostOnly
  if (typeof expirationDate === 'number' && Number.isFinite(expirationDate)) c.expirationDate = expirationDate
  if (sameSite === 'no_restriction' || sameSite === 'lax' || sameSite === 'strict' || sameSite === 'unspecified')
    c.sameSite = sameSite
  return c
}

/** Validates headers; `null` = structurally invalid (too many, too large, bad names/values). */
function validateHeaders(v: unknown): Record<string, string> | null | undefined {
  if (v === undefined) return undefined
  if (!isPlainObject(v)) return null
  const entries = Object.entries(v)
  if (entries.length > MAX_HEADERS) return null
  const out: Record<string, string> = {}
  let bytes = 0
  for (const [name, value] of entries) {
    if (typeof value !== 'string' || !HEADER_NAME.test(name) || name.length > 256) return null
    // eslint-disable-next-line no-control-regex
    if (/[\r\n\u0000]/.test(value) || value.length > 16 * 1024) return null
    bytes += name.length + value.length + 4
    if (bytes > MAX_HEADER_BYTES) return null
    out[name] = value
  }
  return entries.length ? out : undefined
}

function coercePlaylistRef(v: unknown): DownloadRequest['playlist'] | undefined {
  if (!isPlainObject(v)) return undefined
  const id = text(v.id, 1000)
  const title = text(v.title, 1000)
  const { index, count } = v
  if (id === undefined || title === undefined) return undefined
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 1) return undefined
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1) return undefined
  return { id, title, index, count: Math.max(index, count) }
}

interface Validated {
  req: DownloadRequest
  cookies?: CookieRecord[]
  error?: AppError
}

/** Never throws: anything unusable becomes a request carrying an 'invalid-url' error. */
export function validateRequest(raw: unknown): Validated {
  if (!isPlainObject(raw)) return { req: { url: '', source: 'app' }, error: { code: 'invalid-url', message: 'The request is not an object' } }
  const source = REQUEST_SOURCES.includes(raw.source as DownloadRequest['source']) ? (raw.source as DownloadRequest['source']) : 'app'
  const rawUrl = typeof raw.url === 'string' ? raw.url.trim() : ''
  const req: DownloadRequest = { url: rawUrl.slice(0, MAX_URL), source }
  const fail = (message: string): Validated => ({ req, error: { code: 'invalid-url', message } })

  // Display fields first, so even a rejected request shows something sensible.
  const title = text(raw.title, 1000)
  if (title) req.title = title
  const thumbnail = httpUrl(raw.thumbnail)
  if (thumbnail) req.thumbnail = thumbnail
  const site = text(raw.site, 200)
  if (site) req.site = site
  const qualityLabel = text(raw.qualityLabel, 100)
  if (qualityLabel) req.qualityLabel = qualityLabel
  const qualityDetail = text(raw.qualityDetail, 200)
  if (qualityDetail) req.qualityDetail = qualityDetail
  const duration = finiteNonNeg(raw.duration)
  if (duration !== undefined) req.duration = duration
  const expectedSize = finiteNonNeg(raw.expectedSize)
  if (expectedSize !== undefined) req.expectedSize = expectedSize

  if (!rawUrl || rawUrl.length > MAX_URL || !isHttpUrl(rawUrl)) return fail('Not a valid http(s) link')
  if (raw.kind !== undefined) {
    if (raw.kind !== 'media' && raw.kind !== 'file') return fail('Unknown download kind')
    req.kind = raw.kind
  }
  const qualityId = text(raw.qualityId, 200)
  if (qualityId) req.qualityId = qualityId
  const formatSelector = text(raw.formatSelector, 400)
  if (formatSelector) req.formatSelector = formatSelector
  const filename = text(raw.filename, 255)
  if (filename) req.filename = filename
  const pageUrl = httpUrl(raw.pageUrl)
  if (pageUrl) req.pageUrl = pageUrl
  const finalUrl = httpUrl(raw.finalUrl)
  if (finalUrl && req.kind === 'file' && finalUrl !== req.url) req.finalUrl = finalUrl
  if (typeof raw.outputDir === 'string') {
    const dir = raw.outputDir.trim()
    if (dir && dir.length <= 1000 && isAbsolute(dir) && !dir.includes('\0')) req.outputDir = normalizeDir(dir)
  }
  const headers = validateHeaders(raw.headers)
  if (headers === null) return fail('Invalid or too many request headers')
  if (headers) req.headers = headers
  let cookies: CookieRecord[] | undefined
  if (raw.cookies !== undefined) {
    if (!Array.isArray(raw.cookies)) return fail('Invalid cookies')
    if (raw.cookies.length > MAX_COOKIES) return fail(`Too many cookies (max ${MAX_COOKIES})`)
    cookies = raw.cookies.map(coerceCookie).filter((c): c is CookieRecord => !!c)
  }
  const subtitles = coerceSubtitles(raw.subtitles)
  if (subtitles) req.subtitles = subtitles
  const playlist = coercePlaylistRef(raw.playlist)
  if (playlist) req.playlist = playlist
  if (raw.clip !== undefined) {
    const clip = coerceClip(raw.clip)
    if (!clip || req.kind === 'file') return fail('Not a usable part of the video')
    req.clip = clip
  }
  if (typeof raw.noPlaylist === 'boolean') req.noPlaylist = raw.noPlaylist
  if (typeof raw.startPaused === 'boolean') req.startPaused = raw.startPaused
  return { req, cookies: cookies?.length ? cookies : undefined }
}

function coerceCandidate(v: unknown): MediaCandidate | undefined {
  if (!isPlainObject(v)) return undefined
  const url = httpUrl(v.url)
  const kinds = ['hls', 'dash', 'video', 'audio', 'other'] as const
  const kind = kinds.find((k) => k === v.kind)
  if (!url || !kind) return undefined
  const c: MediaCandidate = { url, kind }
  const mime = text(v.mime, 200)
  if (mime) c.mime = mime
  const label = text(v.label, 200)
  if (label) c.label = label
  for (const key of ['size', 'width', 'height'] as const) {
    const n = finiteNonNeg(v[key])
    if (n !== undefined) c[key] = n
  }
  const headers = validateHeaders(v.headers)
  if (headers) c.headers = headers
  return c
}

/** Sanitizes a probe request; only an unusable URL is fatal. */
export function validateProbeRequest(raw: unknown): { req: ProbeRequest } | { error: AppError } {
  if (!isPlainObject(raw)) return { error: { code: 'invalid-url', message: 'The request is not an object' } }
  const url = httpUrl(raw.url)
  if (!url) return { error: { code: 'invalid-url', message: 'Not a valid http(s) link' } }
  const req: ProbeRequest = { url }
  const pageUrl = httpUrl(raw.pageUrl)
  if (pageUrl) req.pageUrl = pageUrl
  const titleHint = text(raw.titleHint, 1000)
  if (titleHint) req.titleHint = titleHint
  const headers = validateHeaders(raw.headers)
  if (headers) req.headers = headers
  if (Array.isArray(raw.cookies))
    req.cookies = raw.cookies
      .slice(0, MAX_COOKIES)
      .map(coerceCookie)
      .filter((c): c is CookieRecord => !!c)
  if (Array.isArray(raw.candidates))
    req.candidates = raw.candidates
      .slice(0, MAX_CANDIDATES)
      .map(coerceCandidate)
      .filter((c): c is MediaCandidate => !!c)
  if (typeof raw.noPlaylist === 'boolean') req.noPlaylist = raw.noPlaylist
  if (raw.force === 'media' || raw.force === 'file') req.force = raw.force
  return { req }
}

/* ------------------------------------------------------------------------------------ */
/* Helpers                                                                                */
/* ------------------------------------------------------------------------------------ */

interface Deferred {
  promise: Promise<void>
  resolve: () => void
}

function deferred(): Deferred {
  let resolve!: () => void
  const promise = new Promise<void>((r) => (resolve = r))
  return { promise, resolve }
}

/** Resolves when `p` has settled, and after `ms` in any case. */
function settled(p: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    const done = (): void => {
      clearTimeout(timer)
      resolve()
    }
    p.then(done, done)
  })
}

function toAppError(e: unknown, fallback: ErrorCode = 'unknown'): AppError {
  if (EngineError.is(e)) {
    const code = ERROR_CODES.includes(e.code) ? e.code : fallback
    const err: AppError = { code, message: e.message || code }
    if (e.detail) err.detail = String(e.detail).slice(0, 16 * 1024)
    return err
  }
  if (e instanceof Error) return { code: fallback, message: e.message || 'Unknown error' }
  return { code: fallback, message: typeof e === 'string' && e ? e : 'Unknown error' }
}

/** EngineError.retryAfterMs (also from errors that crossed a realm as plain objects). */
function retryAfterOf(e: unknown): number | undefined {
  if (!EngineError.is(e)) return undefined
  return finiteNonNeg((e as { retryAfterMs?: unknown }).retryAfterMs)
}

/** 'Q:' when the drive (or network share) of `dir` is not there at all: unplugged, unmapped, offline. */
export async function unavailableDrive(dir: string): Promise<string | undefined> {
  const root = parse(resolve(dir)).root
  if (!root) return undefined
  try {
    await access(root)
    return undefined
  } catch {
    return root.replace(/[\\/]+$/, '')
  }
}

async function folderError(e: unknown, dir: string): Promise<AppError> {
  const code = (e as NodeJS.ErrnoException)?.code ?? ''
  const message = e instanceof Error ? e.message : String(e)
  if (code === 'ENOSPC') return { code: 'disk-full', message: 'Not enough disk space', detail: message }
  // An unplugged USB disk or a lost network drive is no permission problem: say which drive is gone.
  const drive = await unavailableDrive(dir)
  if (drive) return { code: 'permission', message: `The drive ${drive} is not available`, detail: message }
  return { code: 'permission', message: 'Cannot create the target folder', detail: message }
}

function cleanProgress(p: unknown, prev: DownloadProgress): DownloadProgress {
  if (!isPlainObject(p)) return prev
  const out: DownloadProgress = { downloadedBytes: finiteNonNeg(p.downloadedBytes) ?? prev.downloadedBytes }
  for (const key of ['totalBytes', 'percent', 'speed', 'eta', 'partIndex', 'partCount', 'connections'] as const) {
    const n = finiteNonNeg(p[key])
    if (n !== undefined) out[key] = key === 'percent' ? Math.min(100, n) : n
  }
  if (typeof p.totalApprox === 'boolean') out.totalApprox = p.totalApprox
  if (p.restarted === true) out.restarted = true
  const stages = ['video', 'audio', 'file', 'merge', 'post'] as const
  const stage = stages.find((s) => s === p.stage)
  if (stage) out.stage = stage
  if (isPlainObject(p.fragments)) {
    const done = finiteNonNeg(p.fragments.done)
    const total = finiteNonNeg(p.fragments.total)
    if (done !== undefined && total !== undefined) out.fragments = { done, total }
  }
  return out
}

/** Progress without the live-only fields (speed, ETA, connections, that it started over). */
function restingProgress(p: DownloadProgress): DownloadProgress {
  const { speed: _s, eta: _e, connections: _c, restarted: _r, ...rest } = p
  return rest
}

function playlistFileName(pl: NonNullable<DownloadRequest['playlist']>, title: string): string {
  const width = Math.max(2, String(pl.count).length)
  return sanitizeFileName(`${String(pl.index).padStart(width, '0')} - ${title}`)
}

function defaultDownloadDir(): string {
  return join(homedir(), 'Downloads', 'Yakala')
}

/**
 * NTFS compares names case-insensitively, one character at a time, through a table of simple
 * pairs: 'i' matches 'I' and 'ş' matches 'Ş', but the dotless 'ı' does not match 'I' (whose own
 * lower case is 'i'), and 'ß' has no single upper-case letter. So a letter is folded only when its
 * upper case is one letter that folds back to it. engine/ytdlp/files.ts folds by the same rule: the
 * list and the engine must agree on which names are one file.
 */
function foldCase(s: string): string {
  let out = ''
  for (const ch of s) {
    const up = ch.toUpperCase()
    out += up !== ch && up.length === ch.length && up.toLowerCase() === ch ? up : ch
  }
  return out
}

/**
 * One spelling for a folder: forward or doubled separators, `.` and `..` resolved, no trailing
 * separator (a drive root keeps its own), the drive letter upper-case as Windows shows it.
 */
export function normalizeDir(dir: string): string {
  return resolve(dir).replace(/^[a-z](?=:)/, (d) => d.toUpperCase())
}

/** A path as Windows compares it: two spellings of one file or folder get the same key. */
export function pathKey(p: string): string {
  return foldCase(resolve(p))
}

/**
 * Same link + same quality + same output = the same download. Different subtitles, another part of the
 * video, a different file name or folder are a different file the user asked for, not a duplicate to merge away.
 * `folder` is the one the item really writes to, compared as Windows compares folders. A probe
 * rewrites the request afterwards (page link → media link, the chosen row's selector, "file"), so
 * the key is taken once, from what was asked, and kept with the item (DownloadItem.dedupeKey);
 * hashed, because it is saved with every item.
 */
function dedupeKey(req: DownloadRequest, folder: string): string {
  const subs = req.subtitles?.enabled
    ? JSON.stringify([[...(req.subtitles.langs ?? [])].sort(), !!req.subtitles.embed, !!req.subtitles.auto])
    : ''
  const raw = [req.url, req.qualityId ?? '', req.formatSelector ?? '', subs, req.filename ?? '', pathKey(folder)]
  // Added only for a part: the keys of whole videos stay what lists already saved say.
  if (req.clip) raw.push(clipKey(req.clip))
  return createHash('sha256').update(raw.join('\u0000')).digest('base64url')
}

/**
 * The key kept with the item, so that a restart finds the download that was asked for; else (a
 * list saved before the key was kept) the one its stored request gives.
 */
function savedKey(item: DownloadItem): string {
  return item.dedupeKey || dedupeKey(item.request, item.outputDir)
}

/**
 * The files that removing `ids` with "delete files" may delete: those of completed rows, inside
 * their download folder, that no row staying in the list still claims (paths compared as Windows
 * compares them). A name freed on disk can be chosen again, so two rows may name one file. A row
 * still running claims the name it announced (its file may be renamed into place right now); a
 * failed or canceled one claims nothing: it has no finished file, only a name it once announced.
 */
export function filesToDelete(items: readonly DownloadItem[], ids: readonly string[]): string[] {
  const leaving = new Set(ids)
  const claimed = new Set<string>()
  for (const i of items) {
    if (!leaving.has(i.id) && i.filePath && i.status !== 'failed' && i.status !== 'canceled') claimed.add(pathKey(i.filePath))
  }
  const files = new Map<string, string>()
  for (const i of items) {
    if (!leaving.has(i.id) || i.status !== 'completed' || !i.filePath || !isPathInside(i.filePath, i.outputDir)) continue
    const key = pathKey(i.filePath)
    if (!claimed.has(key) && !files.has(key)) files.set(key, i.filePath)
  }
  return [...files.values()]
}

export function chooseQuality(options: readonly QualityOption[] | undefined, id: string | undefined): QualityOption | undefined {
  if (!Array.isArray(options) || options.length === 0) return undefined
  if (id) {
    const exact = options.find((o) => o.id === id)
    if (exact) return exact
    if (id.startsWith('fmt:')) return undefined
    // "En uyumlu" (most compatible) must stay H.264/AAC: never substitute an AV1/VP9/Opus row for it.
    const compat = id.startsWith('compat-')
    const m = /^(?:compat-)?h(\d+)$/.exec(id)
    if (m) {
      const max = Number(m[1])
      const fit = options
        .filter(
          (o) =>
            o.kind === 'video' &&
            typeof o.height === 'number' &&
            o.height <= max &&
            (!compat || o.compatible === true || o.id.startsWith('compat-'))
        )
        .sort((a, b) => (b.height ?? 0) - (a.height ?? 0))[0]
      if (fit) return fit
      // Every stream is taller than asked: the closest is the smallest one, not the largest.
      const smallest = compat
        ? undefined
        : options.filter((o) => o.kind === 'video' && typeof o.height === 'number').sort((a, b) => (a.height ?? 0) - (b.height ?? 0))[0]
      if (smallest) return smallest
    }
    // A site whose best streams already are H.264 + AAC gets no separate "compat-best" row: its
    // best compatible row is the one (the recommended one among equals).
    if (id === 'compat-best') {
      return options
        .filter((o) => o.kind === 'video' && o.compatible === true)
        .sort((a, b) => (b.height ?? 0) - (a.height ?? 0) || Number(!!b.recommended) - Number(!!a.recommended))[0]
    }
    // No matching row: let the engine resolve the id with its own rule (compat / audio variants)
    // instead of silently downloading something else.
    if (compat || id.startsWith('audio')) return undefined
  }
  return options.find((o) => o.recommended) ?? options[0]
}

function urlFileName(url: string): string | undefined {
  try {
    const seg = new URL(url).pathname.split('/').filter(Boolean).pop()
    return seg ? decodeURIComponent(seg) : undefined
  } catch {
    return undefined
  }
}

/* ------------------------------------------------------------------------------------ */
/* Manager                                                                                */
/* ------------------------------------------------------------------------------------ */

interface Rec {
  item: DownloadItem
  seq: number
  /** Bumped on every change (store serialization cache). */
  rev: number
  /** Duplicate guard key, fixed when the item is created. */
  key: string
  /** pathKey of item.filePath, kept with the path it was computed for. */
  fileKey?: [path: string, key: string]
  /** Holds a download slot (starting or running). */
  active: boolean
  task?: DownloadTask
  /** Run generation; callbacks from older runs are ignored. */
  gen: number
  stopping?: 'pause' | 'cancel' | 'remove' | 'dispose'
  idle?: Deferred
  autoRetries: number
  failBytes: number
  notBefore?: number
  retryTimer?: ReturnType<typeof setTimeout>
  probeGen: number
  probeAbort?: AbortController
  pauseAfterProbe: boolean
}

type Listener<T> = (value: T) => void

export function createDownloadManagerWith(
  deps: Parameters<CreateDownloadManager>[0],
  tuningOverrides: Partial<ManagerTuning> = {}
): DownloadManager {
  const { engine, settings, limiter } = deps
  const log = deps.log.child('manager')
  const tuning: ManagerTuning = { ...DEFAULT_MANAGER_TUNING, ...tuningOverrides }

  const recs = new Map<string, Rec>()
  const cookieJar = new Map<string, CookieRecord[]>()
  let seqCounter = 0
  let started = false
  let disposed = false
  let persist = false
  let initPromise: Promise<void> | undefined
  let unsubscribeSettings: (() => void) | undefined

  const itemsListeners = new Set<Listener<DownloadItem[]>>()
  const removedListeners = new Set<Listener<string[]>>()
  const statsListeners = new Set<Listener<ManagerStats>>()
  const completedListeners = new Set<Listener<DownloadItem>>()
  const failedListeners = new Set<Listener<DownloadItem>>()

  const store: DownloadStore = createDownloadStore({
    filePath: deps.storePath,
    log,
    entries: () => [...recs.values()].map((r) => ({ item: r.item, rev: r.rev })),
    debounceMs: tuning.storeDebounceMs,
    progressDebounceMs: tuning.storeProgressDebounceMs,
    maxFinished: tuning.maxFinished,
    onProblem: deps.onStoreProblem
  })

  /* ---------------------------------------------------------------------------------- */
  /* Events                                                                               */
  /* ---------------------------------------------------------------------------------- */

  const emit = <T>(set: Set<Listener<T>>, value: T): void => {
    for (const cb of [...set]) {
      try {
        cb(value)
      } catch (e) {
        log.error('listener failed', e)
      }
    }
  }

  const snapshot = (item: DownloadItem): DownloadItem => structuredClone(item)

  const pendingUrgent = new Set<string>()
  const pendingProgress = new Set<string>()
  let urgentHandle: ReturnType<typeof setImmediate> | undefined
  let tickTimer: ReturnType<typeof setTimeout> | undefined
  let lastTick = 0

  const flush = (includeProgress: boolean): void => {
    const ids = new Set(pendingUrgent)
    pendingUrgent.clear()
    if (includeProgress) {
      for (const id of pendingProgress) ids.add(id)
      pendingProgress.clear()
      lastTick = Date.now()
    } else {
      for (const id of ids) pendingProgress.delete(id)
    }
    const batch: DownloadItem[] = []
    for (const id of ids) {
      const rec = recs.get(id)
      if (rec) batch.push(snapshot(rec.item))
    }
    if (batch.length === 0) return
    emit(itemsListeners, batch)
    emit(statsListeners, computeStats())
  }

  const scheduleTick = (): void => {
    if (tickTimer || pendingProgress.size === 0) return
    const wait = Math.max(0, lastTick + tuning.progressThrottleMs - Date.now())
    tickTimer = setTimeout(() => {
      tickTimer = undefined
      flush(true)
      scheduleTick()
    }, wait)
  }

  /** Records a change. `urgent` (status, list) is emitted on the next tick; progress at most every 250 ms. */
  const touch = (rec: Rec, urgent: boolean): void => {
    rec.item.updatedAt = Date.now()
    rec.rev++
    if (persist) store.markDirty(urgent)
    if (urgent) {
      pendingUrgent.add(rec.item.id)
      urgentHandle ??= setImmediate(() => {
        urgentHandle = undefined
        flush(false)
      })
    } else {
      pendingProgress.add(rec.item.id)
      scheduleTick()
    }
  }

  /** Persist without telling the UI (engine resume state). */
  const persistOnly = (rec: Rec): void => {
    rec.rev++
    if (persist) store.markDirty(false)
  }

  const emitRemoved = (ids: string[]): void => {
    if (ids.length === 0) return
    for (const id of ids) {
      pendingUrgent.delete(id)
      pendingProgress.delete(id)
    }
    if (persist) store.markDirty(true)
    emit(removedListeners, ids)
    emit(statsListeners, computeStats())
  }

  const computeStats = (): ManagerStats => {
    let active = 0
    let queued = 0
    let paused = 0
    let completed = 0
    let failed = 0
    let speed = 0
    let total = 0
    let done = 0
    for (const { item } of recs.values()) {
      switch (item.status) {
        case 'probing':
        case 'downloading':
        case 'merging':
        case 'processing': {
          active++
          speed += item.progress.speed ?? 0
          const t = item.progress.totalBytes
          if (t && t > 0) {
            total += t
            done +=
              item.progress.percent !== undefined
                ? (t * Math.min(100, item.progress.percent)) / 100
                : Math.min(t, item.progress.downloadedBytes)
          }
          break
        }
        case 'queued':
          queued++
          break
        case 'paused':
          paused++
          break
        case 'completed':
          completed++
          break
        case 'failed':
          failed++
          break
        default:
          break
      }
    }
    const stats: ManagerStats = { active, queued, paused, completed, failed, speed: Math.round(speed) }
    if (total > 0) stats.percent = Math.min(100, (done / total) * 100)
    return stats
  }

  /* ---------------------------------------------------------------------------------- */
  /* Records                                                                              */
  /* ---------------------------------------------------------------------------------- */

  const register = (item: DownloadItem): Rec => {
    const rec: Rec = {
      item,
      seq: ++seqCounter,
      rev: 0,
      key: savedKey(item),
      active: false,
      gen: 0,
      autoRetries: 0,
      failBytes: 0,
      probeGen: 0,
      pauseAfterProbe: false
    }
    recs.set(item.id, rec)
    return rec
  }

  const isCurrent = (rec: Rec): boolean => recs.get(rec.item.id) === rec

  /**
   * A download still in progress or paused that was asked the same way. A program with the local key
   * ('api': in practice an AI app) is answered only with a download of its own: anything else may
   * have been queued by a caller without the key, with a title, a stream or a file type of its
   * choice, and the answer is handed to the AI connection. (The person's own downloads are not told
   * apart from those.)
   */
  const findActiveDuplicate = (key: string, program: boolean): Rec | undefined => {
    for (const rec of recs.values()) {
      if (rec.key !== key || !ACTIVE.has(rec.item.status)) continue
      if (program && (rec.item.request.source !== 'api' || rec.item.preKey)) continue
      return rec
    }
    return undefined
  }

  const clearRetry = (rec: Rec): void => {
    if (rec.retryTimer) clearTimeout(rec.retryTimer)
    rec.retryTimer = undefined
    rec.notBefore = undefined
  }

  const abortProbe = (rec: Rec): void => {
    rec.probeGen++
    rec.probeAbort?.abort()
    rec.probeAbort = undefined
  }

  const setStatus = (rec: Rec, status: DownloadStatus): void => {
    rec.item.status = status
    if (!RUNNING.has(status) && status !== 'probing') rec.item.progress = restingProgress(rec.item.progress)
    touch(rec, true)
  }

  const setPaused = (rec: Rec): void => setStatus(rec, 'paused')

  const setCanceled = (rec: Rec): void => {
    const item = rec.item
    item.engineState = undefined
    item.error = undefined
    item.progress = { downloadedBytes: 0, ...(item.progress.totalBytes !== undefined ? { totalBytes: item.progress.totalBytes } : {}) }
    setStatus(rec, 'canceled')
  }

  const setFailed = (rec: Rec, error: AppError): void => {
    rec.item.error = error
    setStatus(rec, 'failed')
    emit(failedListeners, snapshot(rec.item))
    pruneFinished()
  }

  const dropRecord = (rec: Rec): void => {
    clearRetry(rec)
    abortProbe(rec)
    recs.delete(rec.item.id)
    cookieJar.delete(rec.item.id)
  }

  const pruneFinished = (): void => {
    const ids = selectPrunable(
      [...recs.values()].map((r) => r.item),
      tuning.maxFinished
    )
    if (ids.length === 0) return
    for (const id of ids) {
      const rec = recs.get(id)
      if (!rec) continue
      // What there is of a video that failed goes with its row, as in remove(): nobody would know of it any more.
      if (rec.item.status === 'failed') void discardPartials(rec.item)
      dropRecord(rec)
    }
    log.info(`pruned ${ids.length} old finished downloads`)
    emitRemoved(ids)
  }

  /** For the engine, which only reads them. */
  const others = (): DownloadItem[] => [...recs.values()].map((rec) => rec.item)

  const discardPartials = async (item: DownloadItem): Promise<void> => {
    try {
      await engine.discard(snapshot(item), others)
    } catch (e) {
      log.warn(`could not delete partial data of ${item.id}`, e)
    }
  }

  const resolveOutputDir = (req: DownloadRequest, s: Settings): string => {
    if (req.outputDir) return req.outputDir
    const base = s.downloadDir && isAbsolute(s.downloadDir) ? s.downloadDir : defaultDownloadDir()
    if (req.playlist && s.playlistSubfolder) return join(base, sanitizeFileName(req.playlist.title || 'Playlist'))
    return base
  }

  /* ---------------------------------------------------------------------------------- */
  /* Queue                                                                                */
  /* ---------------------------------------------------------------------------------- */

  let pumpQueued = false
  const schedulePump = (): void => {
    if (pumpQueued) return
    pumpQueued = true
    queueMicrotask(() => {
      pumpQueued = false
      pump()
    })
  }

  const pump = (): void => {
    if (!started || disposed) return
    const max = Math.min(10, Math.max(1, Math.round(settings.get().maxConcurrent) || 1))
    let running = 0
    for (const r of recs.values()) if (r.active) running++
    if (running >= max) return
    const now = Date.now()
    const ready: Rec[] = []
    for (const r of recs.values())
      if (r.item.status === 'queued' && !r.active && (r.notBefore === undefined || r.notBefore <= now)) ready.push(r)
    ready.sort((a, b) => a.item.createdAt - b.item.createdAt || a.seq - b.seq)
    for (const r of ready) {
      if (running >= max) break
      startTask(r)
      running++
    }
  }

  const endRun = (rec: Rec, gen: number): boolean => {
    if (rec.gen !== gen) return false
    rec.active = false
    rec.task = undefined
    const idle = rec.idle
    rec.idle = undefined
    idle?.resolve()
    schedulePump()
    return true
  }

  const callbacksFor = (rec: Rec, gen: number): TaskCallbacks => {
    const live = (): boolean => rec.gen === gen && rec.active && isCurrent(rec)
    return {
      onProgress(p) {
        if (!live()) return
        rec.item.progress = cleanProgress(p, rec.item.progress)
        touch(rec, false)
      },
      onStatus(s) {
        if (!live() || rec.stopping) return
        if (!RUNNING.has(s) || rec.item.status === s) return
        rec.item.status = s
        touch(rec, true)
      },
      onMeta(meta) {
        if (!live() || !isPlainObject(meta)) return
        if (applyMeta(rec.item, meta)) touch(rec, true)
      },
      onEngineState(state) {
        if (!live() || !isPlainObject(state)) return
        rec.item.engineState = state
        persistOnly(rec)
      },
      saveNow: () => store.flush(),
      onLog(line) {
        if (typeof line === 'string') log.debug(`[${rec.item.id.slice(0, 8)}] ${line.slice(0, 2000)}`)
      }
    }
  }

  const applyMeta = (item: DownloadItem, meta: Record<string, unknown>): boolean => {
    let changed = false
    // For media this is the real video title; for files the final file name (spec: title = file name).
    const title = text(meta.title, 4000)
    if (title && title !== item.title) {
      item.title = title
      changed = true
    }
    const thumbnail = httpUrl(meta.thumbnail)
    if (thumbnail && thumbnail !== item.thumbnail) {
      item.thumbnail = thumbnail
      changed = true
    }
    for (const key of ['site', 'qualityLabel'] as const) {
      const v = text(meta[key], 200)
      if (v && v !== item[key]) {
        item[key] = v
        changed = true
      }
    }
    const filePath = text(meta.filePath, 4000)
    if (filePath && isAbsolute(filePath) && filePath !== item.filePath) {
      item.filePath = filePath
      changed = true
    }
    const ext = typeof meta.ext === 'string' ? meta.ext.replace(/^\./, '').toLowerCase() : ''
    if (ext && /^[a-z0-9]{1,10}$/.test(ext) && ext !== item.ext) {
      item.ext = ext
      changed = true
    }
    const duration = finiteNonNeg(meta.duration)
    if (duration !== undefined && duration !== item.duration) {
      item.duration = duration
      changed = true
    }
    return changed
  }

  /**
   * Hands the item to the engine — synchronously, so engines see starts in FIFO order. The
   * folder was created by add(); both engines create it again if it disappeared meanwhile.
   */
  const startTask = (rec: Rec): void => {
    const item = rec.item
    clearRetry(rec)
    rec.active = true
    rec.stopping = undefined
    const gen = ++rec.gen
    rec.idle = deferred()
    item.status = 'downloading'
    item.error = undefined
    item.startedAt = Date.now()
    item.progress = restingProgress(item.progress)
    touch(rec, true)
    let task: DownloadTask
    try {
      task = engine.start(snapshot(item), { settings: settings.get(), limiter, cookies: cookieJar.get(item.id), others }, callbacksFor(rec, gen))
    } catch (e) {
      onTaskError(rec, gen, e)
      return
    }
    if (rec.gen !== gen) return
    rec.task = task
    task.done.then(
      (result) => onTaskDone(rec, gen, result),
      (err: unknown) => onTaskError(rec, gen, err)
    )
  }

  const onTaskDone = (rec: Rec, gen: number, result: TaskResult): void => {
    const how = rec.stopping
    if (!endRun(rec, gen)) return
    rec.stopping = undefined
    if (!isCurrent(rec) || how === 'remove') return
    const item = rec.item
    const size =
      result && typeof result.size === 'number' && Number.isFinite(result.size)
        ? result.size
        : (item.progress.totalBytes ?? item.progress.downloadedBytes)
    if (result && typeof result.filePath === 'string' && result.filePath) {
      item.filePath = result.filePath
      if (!item.ext) {
        const ext = extname(result.filePath).slice(1).toLowerCase()
        if (/^[a-z0-9]{1,10}$/.test(ext)) item.ext = ext
      }
    }
    item.status = 'completed'
    item.completedAt = Date.now()
    item.error = undefined
    item.engineState = undefined
    delete item.fileMissing
    if (result?.missingPieces) item.missingPieces = result.missingPieces
    else delete item.missingPieces
    item.progress = { downloadedBytes: size, totalBytes: size, percent: 100, ...(item.progress.stage ? { stage: item.progress.stage } : {}) }
    rec.autoRetries = 0
    rec.failBytes = 0
    cookieJar.delete(item.id)
    touch(rec, true)
    if (item.filePath) supersede(rec)
    emit(completedListeners, snapshot(item))
    pruneFinished()
  }

  /**
   * A finished download owns its file. A name freed on disk (the user deleted an older download's
   * file) is chosen again for a new one, and the older row must then stop pointing at the newer
   * file: "delete with file" on it would delete the newer download's only copy. The row stays, its
   * own file is gone for good, so refreshFiles never takes it back.
   */
  const supersede = (owner: Rec): void => {
    const key = fileKeyOf(owner)
    for (const rec of recs.values()) {
      if (rec !== owner && rec.item.status === 'completed' && fileKeyOf(rec) === key) loseFile(rec, owner)
    }
  }

  const loseFile = (rec: Rec, owner: Rec): void => {
    const it = rec.item
    log.info(`${it.id}: ${it.filePath} now belongs to ${owner.item.id}`)
    delete it.filePath
    it.fileMissing = true
    touch(rec, true)
  }

  const fileKeyOf = (rec: Rec): string | undefined => {
    const p = rec.item.filePath
    if (!p) return undefined
    if (rec.fileKey?.[0] !== p) rec.fileKey = [p, pathKey(p)]
    return rec.fileKey[1]
  }

  /** A list saved before supersede() existed can hold finished rows that name one file: the newest keeps it. */
  const settleClaims = (): void => {
    const finishedAt = (r: Rec): number => r.item.completedAt ?? r.item.updatedAt
    const owners = new Map<string, Rec>()
    const stale: Array<[Rec, string]> = []
    for (const rec of recs.values()) {
      const key = rec.item.status === 'completed' ? fileKeyOf(rec) : undefined
      if (!key) continue
      const other = owners.get(key)
      if (!other) owners.set(key, rec)
      else if (finishedAt(rec) > finishedAt(other)) {
        owners.set(key, rec)
        stale.push([other, key])
      } else stale.push([rec, key])
    }
    for (const [rec, key] of stale) loseFile(rec, owners.get(key)!)
  }

  const onTaskError = (rec: Rec, gen: number, err: unknown): void => {
    const how = rec.stopping
    if (!endRun(rec, gen)) return
    rec.stopping = undefined
    if (!isCurrent(rec) || how === 'remove') return
    const error = toAppError(err)
    if (how === 'cancel') {
      // The engine may have paused instead (race): its partial data must go as well.
      if (error.code !== 'canceled') void discardPartials(rec.item)
      setCanceled(rec)
      return
    }
    if (how === 'pause' || how === 'dispose' || error.code === 'paused') {
      setPaused(rec)
      return
    }
    if (error.code === 'canceled') {
      setCanceled(rec)
      return
    }
    const item = rec.item
    // The server said how long to stay away (Retry-After): beyond our retry horizon an automatic
    // retry would only knock again, so the user gets the honest error (and the retry button) now.
    const serverWait = retryAfterOf(err)
    const horizon = tuning.autoRetryDelaysMs[tuning.autoRetryDelaysMs.length - 1] ?? 0
    // For a file "too many requests" is about connections: there the waits are kept to.
    const complained = item.kind === 'media' && sessionAtRisk(error.code, cookieJar.get(item.id))
    if (TRANSIENT.has(error.code) && !complained && !(serverWait !== undefined && serverWait > horizon)) {
      if (item.progress.downloadedBytes >= rec.failBytes + RETRY_RESET_BYTES) rec.autoRetries = 0
      rec.failBytes = item.progress.downloadedBytes
      if (rec.autoRetries < tuning.autoRetryDelaysMs.length) {
        const wait = Math.max(tuning.autoRetryDelaysMs[rec.autoRetries++], serverWait ?? 0)
        log.info(`${item.id}: ${error.code} (${error.message}); automatic retry ${rec.autoRetries} in ${wait} ms`)
        item.error = error
        rec.notBefore = Date.now() + wait
        rec.retryTimer = setTimeout(() => {
          rec.retryTimer = undefined
          rec.notBefore = undefined
          schedulePump()
        }, wait)
        setStatus(rec, 'queued')
        return
      }
    }
    log.warn(`${item.id} failed: ${error.code} ${error.message}`)
    setFailed(rec, error)
  }

  /** Waits for the current run of `rec` to end; detaches a task that does not stop in time. */
  const waitStop = async (rec: Rec, timeoutMs: number): Promise<void> => {
    const idle = rec.idle
    if (!idle) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const stoppedInTime = await Promise.race([
      idle.promise.then(() => true),
      new Promise<boolean>((r) => {
        timer = setTimeout(() => r(false), timeoutMs)
      })
    ])
    if (timer) clearTimeout(timer)
    if (stoppedInTime || rec.idle !== idle) return
    log.warn(`${rec.item.id}: the engine did not stop within ${timeoutMs} ms; detaching it`)
    const how = rec.stopping
    endRun(rec, rec.gen)
    rec.gen++
    rec.stopping = undefined
    if (!isCurrent(rec) || how === 'remove') return
    if (how === 'cancel') setCanceled(rec)
    else setPaused(rec)
  }

  /* ---------------------------------------------------------------------------------- */
  /* Probing                                                                              */
  /* ---------------------------------------------------------------------------------- */

  const probeCache = new Map<string, { at: number; result: ProbeResult }>()
  const probeInflight = new Map<string, Promise<ProbeResult>>()
  const probeQueue: Rec[] = []
  let probesRunning = 0
  /** Playlist placeholder id → the entry items that replaced it (so add() can answer with them). */
  const replacements = new Map<string, string[]>()

  /**
   * Who asks matters as much as what: without the browser session (or the Referer / page a CDN
   * wants) a site can show a preview, a login wall or nothing where the session sees the video,
   * and with it a request without the session would be shown formats it cannot download. So the
   * key holds a hash of which cookies came (by name — sites rotate session values such as SIDCC
   * on every visit), the headers and the page; never the values themselves. And the streams a caller
   * offered (`candidates`, from the page the extension sees): a result built from those answers only a
   * probe that offered the same ones, never one that reads the page itself. Otherwise anything that
   * may probe (a program without the key too) could make its own stream the answer for a link, for
   * an AI app's download of it as well.
   */
  const contextOf = (req: ProbeRequest, offered = true): string => {
    const cookies = [...new Set((req.cookies ?? []).map((c) => [c.domain.replace(/^\./, '').toLowerCase(), c.path, c.name].join('\t')))].sort()
    const headers = Object.entries(req.headers ?? {})
      .map(([k, v]) => `${k.toLowerCase()}:${v}`)
      .sort()
    const candidates = [
      ...new Set(
        (offered ? (req.candidates ?? []) : []).map((c) =>
          JSON.stringify([c.kind, c.url, Object.entries(c.headers ?? {}).map(([k, v]) => `${k.toLowerCase()}:${v}`).sort()])
        )
      )
    ].sort()
    // A title hint names a result the site gives no title (the file name): the same rule.
    if (!cookies.length && !headers.length && !req.pageUrl && !candidates.length && !req.titleHint) return ''
    return createHash('sha256')
      .update(JSON.stringify([cookies, headers, req.pageUrl ?? '', candidates, req.titleHint ?? '']))
      .digest('base64url')
  }

  /**
   * Settings that shape a probe result: the container decides each row's ext and selector (MP4
   * mode picks AAC audio), the default quality decides the recommended row, the proxy the network
   * path, the language and the subtitle languages which translated captions are offered and in
   * which order (buildSubtitles). A result probed under other values must never answer: it would
   * label a row "mkv" and then deliver AV1 + Opus inside an .mp4.
   */
  const probeSettingsOf = (s: Settings): string => JSON.stringify([s.container, s.defaultQuality, s.proxy, s.language, s.subtitles.langs])
  const probeSettings = (): string => probeSettingsOf(settings.get())

  const probeKey = (url: string, single: boolean, force: ProbeRequest['force'], context: string): string =>
    JSON.stringify([url, single, force ?? null, context, probeSettings()])

  const cachedProbe = (key: string): ProbeResult | undefined => {
    const hit = probeCache.get(key)
    if (!hit) return undefined
    if (Date.now() - hit.at < tuning.probeCacheTtlMs) return hit.result
    probeCache.delete(key)
    return undefined
  }

  /**
   * The Add dialog and the extension probe with `noPlaylist` unset (they show the playlist too),
   * the queue probes with `noPlaylist: true`. A playlist-aware result answers a single-video
   * request when it is a video or a file, or a list that carries its video (watch?v=…&list=…).
   * A list without its video does not: that video may have failed on its own (private, age gate,
   * timeout), and a single-video request must get that answer, never the whole list. The other
   * way round only a direct file is the same answer — a single-video probe says nothing about
   * the list.
   */
  const asSingle = (result: ProbeResult): ProbeResult | undefined => {
    if (result.type !== 'playlist') return result
    return result.video ? { type: 'video', info: result.video } : undefined
  }
  const fromOtherProbe = (result: ProbeResult, single: boolean): ProbeResult | undefined =>
    single ? asSingle(result) : result.type === 'file' ? result : undefined

  const remember = (key: string, result: ProbeResult): void => {
    probeCache.delete(key)
    probeCache.set(key, { at: Date.now(), result })
    while (probeCache.size > tuning.probeCacheMax) {
      const oldest = probeCache.keys().next().value
      if (oldest === undefined) break
      probeCache.delete(oldest)
    }
  }

  /**
   * `pageKey`: the key without the streams the caller offered. A result read from the page itself is
   * kept there too, for a probe that offers other streams; one built from the offered streams is not.
   */
  const runProbe = async (req: ProbeRequest, key: string, single: boolean, pageKey: string): Promise<ProbeResult> => {
    const started = Date.now()
    let result: ProbeResult
    try {
      result = await engine.probe(req, settings.get())
    } catch (e) {
      result = { type: 'error', error: toAppError(e) }
    }
    if (!isPlainObject(result) || typeof result.type !== 'string')
      result = { type: 'error', error: { code: 'unknown', message: 'The engine returned no result' } }
    if (result.type !== 'error') {
      remember(key, result)
      if (pageKey !== key && !('fromCandidates' in result && result.fromCandidates)) remember(pageKey, result)
    }
    log.debug(`probe ${result.type} in ${Date.now() - started} ms (noPlaylist=${single})`)
    return result
  }

  const probe = async (raw: ProbeRequest): Promise<ProbeResult> => {
    const v = validateProbeRequest(raw)
    if ('error' in v) return { type: 'error', error: v.error }
    const req = v.req
    const single = req.noPlaylist === true
    const context = contextOf(req)
    const key = probeKey(req.url, single, req.force, context)
    const otherKey = probeKey(req.url, !single, req.force, context)
    // Without the offered streams: only results read from the page itself are kept there (runProbe).
    const page = contextOf(req, false)
    const pageKey = probeKey(req.url, single, req.force, page)
    const fromCache = (k: string, otherK: string): ProbeResult | undefined => {
      const other = cachedProbe(otherK)
      return cachedProbe(k) ?? (other && fromOtherProbe(other, single))
    }
    const hit = fromCache(key, otherKey) ?? (page !== context ? fromCache(pageKey, probeKey(req.url, !single, req.force, page)) : undefined)
    if (hit) return structuredClone(hit)
    let pending = probeInflight.get(key)
    if (!pending) {
      // A single-video request joins a running playlist-aware probe of the same link (errors
      // included: that probe tried the single video as well) and probes on its own only when that
      // one ends without the video. Registered under its own key, so later single-video requests
      // join it instead of starting yet another run.
      const wider = single ? probeInflight.get(otherKey) : undefined
      const run = wider ? wider.then((r) => asSingle(r) ?? runProbe(req, key, single, pageKey)) : runProbe(req, key, single, pageKey)
      const tracked: Promise<ProbeResult> = run.finally(() => {
        if (probeInflight.get(key) === tracked) probeInflight.delete(key)
      })
      probeInflight.set(key, tracked)
      pending = tracked
    }
    return structuredClone(await pending)
  }

  const enqueueProbe = (rec: Rec): void => {
    rec.item.status = 'probing'
    probeQueue.push(rec)
    runProbes()
  }

  const runProbes = (): void => {
    if (!started || disposed) return
    while (probesRunning < tuning.probeConcurrency && probeQueue.length > 0) {
      const rec = probeQueue.shift()!
      if (!isCurrent(rec) || rec.item.status !== 'probing' || rec.probeAbort) continue
      probesRunning++
      const gen = ++rec.probeGen
      const ac = new AbortController()
      rec.probeAbort = ac
      const r = rec.item.request
      const req: ProbeRequest = { url: r.url, noPlaylist: r.noPlaylist ?? true }
      if (r.pageUrl) req.pageUrl = r.pageUrl
      if (r.headers) req.headers = r.headers
      if (r.title) req.titleHint = r.title
      const cookies = cookieJar.get(rec.item.id)
      if (cookies) req.cookies = cookies
      const aborted = new Promise<null>((resolve) => ac.signal.addEventListener('abort', () => resolve(null), { once: true }))
      void Promise.race([probe(req), aborted])
        .then((result) => {
          if (result) applyProbe(rec, gen, result)
        })
        .catch((e: unknown) => applyProbe(rec, gen, { type: 'error', error: toAppError(e) }))
        .finally(() => {
          probesRunning--
          if (rec.probeAbort === ac) rec.probeAbort = undefined
          runProbes()
        })
    }
  }

  const afterProbe = (rec: Rec): void => {
    setStatus(rec, rec.pauseAfterProbe ? 'paused' : 'queued')
    rec.pauseAfterProbe = false
    schedulePump()
  }

  const applyProbe = (rec: Rec, gen: number, result: ProbeResult): void => {
    if (rec.probeGen !== gen || !isCurrent(rec) || rec.item.status !== 'probing') return
    rec.probeAbort = undefined
    switch (result.type) {
      case 'video':
        if (startsTooLate(rec, result.info)) return
        applyMedia(rec, result.info)
        afterProbe(rec)
        return
      case 'file':
        if (rec.item.request.clip) {
          setFailed(rec, { code: 'unsupported', message: 'A part can only be taken from a video page, not from a link to a file' })
          return
        }
        applyFile(rec, result.file)
        afterProbe(rec)
        return
      case 'playlist': {
        const noPlaylist = rec.item.request.noPlaylist ?? true
        if (noPlaylist && result.video) {
          if (startsTooLate(rec, result.video)) return
          applyMedia(rec, result.video)
          afterProbe(rec)
        } else if (rec.item.request.clip) {
          setFailed(rec, { code: 'unsupported', message: 'A part can only be taken from one video, not from a list' })
        } else if (rec.item.request.source === 'api') {
          // A program with the local key (an AI connection) never gets a whole list or channel queued
          // (up to a thousand videos): it asks for the videos one by one. The bridge refuses lists before it
          // queues anything; this holds for any other program with the key as well.
          setFailed(rec, { code: 'unsupported', message: 'A playlist or channel link: ask for its videos one by one' })
        } else {
          expandPlaylist(rec, result.playlist)
        }
        return
      }
      case 'error':
        setFailed(rec, isPlainObject(result.error) ? toAppError(new EngineError(result.error.code, result.error.message, result.error.detail)) : { code: 'unknown', message: 'Probe failed' })
        return
      default:
        setFailed(rec, { code: 'unknown', message: 'Unexpected probe result' })
    }
  }

  /** A part that begins after the end of the video: said now, not after yt-dlp ran. */
  const startsTooLate = (rec: Rec, info: MediaInfo): boolean => {
    const clip = rec.item.request.clip
    const full = isPlainObject(info) ? finiteNonNeg(info.duration) : undefined
    if (!clip || !full || clip.start < full - CLIP_MIN_SECONDS + 0.001) return false
    setFailed(rec, { code: 'unsupported', message: `The part begins at ${clip.start} s, but the video is only ${full} s long` })
    return true
  }

  const applyMedia = (rec: Rec, info: MediaInfo): void => {
    const item = rec.item
    const req = item.request
    item.kind = 'media'
    req.kind = 'media'
    if (!isPlainObject(info)) return
    const mediaUrl = httpUrl(info.url)
    if (mediaUrl && mediaUrl !== req.url) {
      if (!req.pageUrl) req.pageUrl = req.url
      req.url = mediaUrl
    }
    const infoHeaders = validateHeaders(info.headers)
    if (infoHeaders) req.headers = { ...infoHeaders, ...(req.headers ?? {}) }
    const title = text(info.title, 1000)
    if (title) item.title = title
    item.thumbnail ??= httpUrl(info.thumbnail)
    item.site = text(info.site, 200) ?? item.site
    const full = finiteNonNeg(info.duration)
    if (req.clip) {
      // The request keeps the video's length (the part's end may be "to the end"); the list shows the part's.
      if (full !== undefined) req.duration = full
      item.duration = clipLength(req.clip, full) ?? item.duration
    } else item.duration ??= full
    const q = chooseQuality(info.qualities, req.qualityId)
    if (q) {
      // A row standing in for "compat-best" only describes it: the engine keeps its own H.264 + AAC
      // rule for the download, whose fallbacks never leave those codecs (the row's selector would).
      const describesOnly = req.qualityId === 'compat-best' && q.id !== 'compat-best'
      if (!describesOnly && !req.formatSelector && typeof q.formatSelector === 'string' && q.formatSelector) req.formatSelector = q.formatSelector
      item.qualityLabel = req.qualityLabel ?? text(q.label, 100) ?? item.qualityLabel
      item.qualityDetail = req.qualityDetail ?? text(q.detail, 200) ?? item.qualityDetail
      const size = clipBytes(finiteNonNeg(q.filesize), full, req.clip, q.kind !== 'audio')
      if (size && !req.expectedSize) {
        req.expectedSize = size
        item.progress.totalBytes = size
        if (q.filesizeApprox || req.clip) item.progress.totalApprox = true
      }
      if (!item.ext && typeof q.ext === 'string' && /^[a-z0-9]{1,10}$/i.test(q.ext)) item.ext = q.ext.toLowerCase()
    }
  }

  const applyFile = (rec: Rec, file: FileInfo): void => {
    const item = rec.item
    const req = item.request
    item.kind = 'file'
    req.kind = 'file'
    req.qualityId = 'file'
    if (!isPlainObject(file)) return
    const fileHeaders = validateHeaders(file.headers)
    if (fileHeaders) req.headers = { ...fileHeaders, ...(req.headers ?? {}) }
    const finalUrl = httpUrl(file.finalUrl)
    if (finalUrl && file.url === req.url) req.finalUrl = finalUrl
    const name = text(file.filename, 1000)
    if (name) item.title = name
    const size = finiteNonNeg(file.size)
    if (size !== undefined) {
      req.expectedSize = size
      item.progress.totalBytes = size
    }
    const ext = name ? splitExt(name)[1] : ''
    if (ext && /^[a-z0-9]{1,10}$/.test(ext)) item.ext = ext
    // The link's own site, not the storage server it redirected to (archive.org, not dn710604.ca.archive.org).
    item.site ??= siteNameFromUrl(file.url ?? req.url ?? file.finalUrl) || undefined
  }

  const expandPlaylist = (rec: Rec, pl: PlaylistInfo): void => {
    const entries = (isPlainObject(pl) && Array.isArray(pl.entries) ? pl.entries : []).filter(
      (e) => isPlainObject(e) && !e.unavailable && !!httpUrl(e.url)
    )
    if (entries.length === 0) {
      setFailed(rec, { code: 'unsupported', message: 'The playlist has no downloadable entries' })
      return
    }
    if (entries.length > tuning.maxPlaylistEntries)
      log.warn(`playlist "${pl.title}" has ${entries.length} entries; adding the first ${tuning.maxPlaylistEntries}`)
    const use = entries.slice(0, tuning.maxPlaylistEntries)
    const base = rec.item.request
    const count = Math.max(Number.isInteger(pl.count) ? pl.count : 0, use.length, ...use.map((e) => (Number.isInteger(e.index) ? e.index : 0)))
    const plTitle = text(pl.title, 1000) ?? 'Playlist'
    const plId = text(pl.id, 1000) ?? plTitle
    const cookies = cookieJar.get(rec.item.id)
    const startPaused = rec.pauseAfterProbe || base.startPaused === true
    const s = settings.get()

    dropRecord(rec)
    emitRemoved([rec.item.id])
    const dirs = new Set<string>()
    const entryIds: string[] = []
    replacements.set(rec.item.id, entryIds)
    setTimeout(() => replacements.delete(rec.item.id), 60_000).unref?.()
    use.forEach((e, i) => {
      const index = Number.isInteger(e.index) && e.index > 0 ? e.index : i + 1
      const entryTitle = text(e.title, 1000)
      const req: DownloadRequest = {
        url: e.url,
        kind: 'media',
        source: base.source,
        playlist: { id: plId, title: plTitle, index, count },
        noPlaylist: true
      }
      if (entryTitle) req.title = entryTitle
      if (base.qualityId) req.qualityId = base.qualityId
      if (base.formatSelector) req.formatSelector = base.formatSelector
      if (base.qualityLabel) req.qualityLabel = base.qualityLabel
      if (base.qualityDetail) req.qualityDetail = base.qualityDetail
      if (base.outputDir) req.outputDir = base.outputDir
      if (base.headers) req.headers = base.headers
      if (base.pageUrl) req.pageUrl = base.pageUrl
      if (base.subtitles) req.subtitles = base.subtitles
      const thumb = httpUrl(e.thumbnail)
      if (thumb) req.thumbnail = thumb
      const duration = finiteNonNeg(e.duration)
      if (duration !== undefined) req.duration = duration
      const site = text(pl.site, 200) ?? base.site
      if (site) req.site = site
      req.filename = playlistFileName(req.playlist!, entryTitle ?? text(e.id, 200) ?? 'video')
      if (startPaused) req.startPaused = true
      const created = createItem({ ...req, cookies }, s)
      if (created.isNew) dirs.add(created.rec.item.outputDir)
      if (!entryIds.includes(created.rec.item.id)) entryIds.push(created.rec.item.id)
    })
    void ensureDirs(dirs)
  }

  /* ---------------------------------------------------------------------------------- */
  /* Adding                                                                               */
  /* ---------------------------------------------------------------------------------- */

  const newItem = (req: DownloadRequest, outputDir: string, key: string, status: DownloadStatus): DownloadItem => {
    const now = Date.now()
    const item: DownloadItem = {
      id: randomUUID(),
      kind: req.kind ?? 'media',
      status,
      request: req,
      title: req.title ?? (req.kind === 'file' ? urlFileName(req.url) : undefined) ?? (req.url || 'Link'),
      outputDir,
      progress: { downloadedBytes: 0 },
      createdAt: now,
      updatedAt: now,
      dedupeKey: key
    }
    if (req.expectedSize !== undefined) {
      item.progress.totalBytes = req.expectedSize
      if (req.clip) item.progress.totalApprox = true
    }
    if (req.thumbnail) item.thumbnail = req.thumbnail
    const site = req.site ?? (req.url ? siteNameFromUrl(req.url) : '')
    if (site) item.site = site
    const length = req.clip ? clipLength(req.clip, req.duration) : req.duration
    if (length !== undefined) item.duration = length
    if (req.qualityLabel) item.qualityLabel = req.qualityLabel
    if (req.qualityDetail) item.qualityDetail = req.qualityDetail
    return item
  }

  const createItem = (raw: unknown, s: Settings): { rec: Rec; isNew: boolean } => {
    const v = validateRequest(raw)
    const req = v.req
    if (!v.error && !req.qualityId) req.qualityId = req.kind === 'file' ? 'file' : s.defaultQuality === 'ask' ? 'best' : s.defaultQuality
    if (req.playlist && !req.filename && req.title) req.filename = playlistFileName(req.playlist, req.title)
    const outputDir = resolveOutputDir(req, s)
    const key = dedupeKey(req, outputDir)
    if (!v.error) {
      const existing = findActiveDuplicate(key, req.source === 'api')
      if (existing) {
        if (v.cookies) cookieJar.set(existing.item.id, v.cookies)
        return { rec: existing, isNew: false }
      }
    }
    const status: DownloadStatus = v.error ? 'failed' : !req.kind ? 'probing' : req.startPaused ? 'paused' : 'queued'
    const item = newItem(req, outputDir, key, status)
    if (v.error) item.error = v.error
    const rec = register(item)
    if (v.cookies) cookieJar.set(item.id, v.cookies)
    touch(rec, true)
    if (status === 'failed') {
      emit(failedListeners, snapshot(item))
    } else if (status === 'probing') {
      rec.pauseAfterProbe = req.startPaused === true
      enqueueProbe(rec)
    } else if (status === 'queued') {
      schedulePump()
    }
    return { rec, isNew: true }
  }

  /** Offers that are being decided (take), by the download they ask for. */
  const takes = new Map<string, { outcome: Promise<TakeOutcome>; giveUp: (why: string) => void }>()
  const notTaken = (code: ErrorCode, message: string): TakeOutcome => ({ ok: false, error: { code, message } })

  /** See DownloadManager.take. */
  const take = async (raw: DownloadRequest): Promise<TakeOutcome> => {
    if (!started || disposed) return notTaken('unknown', 'Yakala is not ready')
    const v = validateRequest(raw)
    if (v.error) return { ok: false, error: v.error }
    const req = v.req
    if (req.kind !== 'file') return notTaken('unsupported', 'Only files are taken over')
    req.qualityId = 'file'
    const outputDir = resolveOutputDir(req, settings.get())
    const key = dedupeKey(req, outputDir)
    // An address may give another file each time it is opened.
    const already = (item: DownloadItem): TakeOutcome =>
      req.expectedSize === undefined || req.expectedSize === item.progress.totalBytes
        ? { ok: true, item: snapshot(item), duplicate: true }
        : notTaken('unknown', 'Yakala downloads another file of this address')
    // Clicked twice, or offered again because the answer got lost: one download, and one answer for both.
    const same = takes.get(key)
    if (same) {
      const r = await same.outcome
      return r.ok ? already(r.item) : r
    }
    const twin = findActiveDuplicate(key, false)
    if (twin) {
      // One that waits, is paused or gets nothing right now may never get the file: the browser goes on then.
      const { connections = 0, speed } = twin.item.progress
      return twin.active && connections > 0 && speed !== 0 ? already(twin.item) : notTaken('unknown', 'This download already waits in the list')
    }
    let giveUp!: (why: string) => void
    const givenUp = new Promise<{ error: EngineError }>((r) => (giveUp = (why) => r({ error: new EngineError('network', why) })))
    const timer = setTimeout(() => giveUp('No bytes arrived in time'), tuning.takeTimeoutMs)
    const outcome = startTaken(req, v.cookies, outputDir, key, givenUp).finally(() => {
      clearTimeout(timer)
      takes.delete(key)
    })
    takes.set(key, { outcome, giveUp })
    return outcome
  }

  /**
   * Starts what was offered and decides who goes on with it. It enters the list only once its bytes come; when the
   * browser has to go on, nothing of it is left.
   */
  const startTaken = async (
    req: DownloadRequest,
    cookies: CookieRecord[] | undefined,
    outputDir: string,
    key: string,
    givenUp: Promise<{ error: EngineError }>
  ): Promise<TakeOutcome> => {
    try {
      const late = await Promise.race([mkdir(outputDir, { recursive: true }).then(() => undefined), givenUp])
      if (late) return { ok: false, error: toAppError(late.error) }
    } catch (e) {
      return { ok: false, error: await folderError(e, outputDir) }
    }
    const item = newItem(req, outputDir, key, 'downloading')
    item.startedAt = item.createdAt
    // Until the download runs its reports are kept here; from then on they go the usual way.
    let live: TaskCallbacks | undefined
    let progress: DownloadProgress | undefined
    let state: Record<string, unknown> | undefined
    const meta: Record<string, unknown> = {}
    let begun!: () => void
    const begins = new Promise<{ begun: true }>((r) => (begun = () => r({ begun: true })))
    let other: { error: EngineError } | undefined
    const compare = (size: number | undefined): void => {
      if (req.expectedSize === undefined || req.expectedSize === size) return
      other ??= { error: new EngineError('not-a-file', `The server gives Yakala ${size ?? 'an unknown number of'} bytes, the browser ${req.expectedSize}`) }
    }
    const cb: TaskCallbacks = {
      onProgress(p) {
        if (live) return live.onProgress(p)
        progress = p
        if (p.totalBytes !== undefined || p.downloadedBytes > 0) compare(p.totalBytes)
        if (other || p.downloadedBytes > 0) begun()
      },
      onStatus: (st) => live?.onStatus(st),
      onMeta: (m) => (live ? live.onMeta(m) : void Object.assign(meta, m)),
      onEngineState: (st) => (live ? live.onEngineState(st) : void (state = st)),
      saveNow: () => live?.saveNow?.() ?? Promise.resolve(),
      onLog: (line) => live?.onLog?.(line)
    }
    let task: DownloadTask
    try {
      task = engine.start(snapshot(item), { settings: settings.get(), limiter, cookies }, cb)
    } catch (e) {
      return { ok: false, error: toAppError(e) }
    }
    const ended = task.done.then(
      (result) => ({ result }),
      (error: unknown) => ({ error })
    )
    const first = await Promise.race([begins, ended, givenUp])
    if ('result' in first) compare(first.result.size)
    const failed = other ?? ('error' in first ? first : disposed ? { error: new EngineError('network', 'Yakala is closing') } : undefined)
    if (failed) {
      const clean = async (): Promise<void> => {
        await task.cancel().catch(() => undefined)
        const end = await ended
        // A very small file may have been finished already, a part has stayed when the connection broke.
        if ('result' in end) await rm(end.result.filePath, { force: true }).catch(() => undefined)
        else if (state) await engine.discard({ ...snapshot(item), engineState: state }).catch(() => undefined)
      }
      await settled(clean(), tuning.stopTimeoutMs)
      return { ok: false, error: toAppError(failed.error) }
    }
    const rec = register(item)
    if (cookies) cookieJar.set(item.id, cookies)
    rec.active = true
    rec.task = task
    const gen = ++rec.gen
    rec.idle = deferred()
    applyMeta(item, meta)
    if (progress) item.progress = cleanProgress(progress, item.progress)
    if (state) item.engineState = state
    live = callbacksFor(rec, gen)
    touch(rec, true)
    void ended.then((end) => ('result' in end ? onTaskDone(rec, gen, end.result) : onTaskError(rec, gen, end.error)))
    // The browser drops its own download when it hears this: the list has to be on the disk by then.
    await store.flush()
    return { ok: true, item: snapshot(item), duplicate: false }
  }

  const ensureDirs = async (dirs: Iterable<string>): Promise<void> => {
    for (const dir of dirs) {
      try {
        await mkdir(dir, { recursive: true })
      } catch (e) {
        const error = await folderError(e, dir)
        log.warn(`cannot create ${dir}`, e)
        for (const rec of [...recs.values()]) {
          const st = rec.item.status
          if (rec.item.outputDir !== dir || rec.active || !(st === 'queued' || st === 'paused' || st === 'probing')) continue
          if (st === 'probing') abortProbe(rec)
          clearRetry(rec)
          setFailed(rec, error)
        }
      }
    }
  }

  /* ---------------------------------------------------------------------------------- */
  /* Public API                                                                           */
  /* ---------------------------------------------------------------------------------- */

  const uniqueIds = (ids: unknown): string[] =>
    Array.isArray(ids) ? [...new Set(ids.filter((id): id is string => typeof id === 'string'))] : []

  const pause = async (ids: string[]): Promise<void> => {
    const waits: Promise<void>[] = []
    for (const id of uniqueIds(ids)) {
      const rec = recs.get(id)
      if (!rec) continue
      if (rec.active) {
        if (!rec.stopping) {
          rec.stopping = 'pause'
          rec.task?.pause().catch((e: unknown) => log.warn(`pause of ${id} failed`, e))
        }
        waits.push(waitStop(rec, tuning.stopTimeoutMs))
      } else if (rec.item.status === 'queued') {
        clearRetry(rec)
        setPaused(rec)
      } else if (rec.item.status === 'probing') {
        abortProbe(rec)
        setPaused(rec)
      }
    }
    await Promise.all(waits)
  }

  const requeue = (rec: Rec): void => {
    rec.autoRetries = 0
    rec.failBytes = 0
    clearRetry(rec)
    if (!rec.item.request.kind) {
      setStatus(rec, 'probing')
      enqueueProbe(rec)
    } else {
      setStatus(rec, 'queued')
      schedulePump()
    }
  }

  const resume = async (ids: string[]): Promise<void> => {
    for (const id of uniqueIds(ids)) {
      const rec = recs.get(id)
      if (rec && rec.item.status === 'paused' && !rec.active) requeue(rec)
    }
  }

  const retry = async (ids: string[]): Promise<void> => {
    for (const id of uniqueIds(ids)) {
      const rec = recs.get(id)
      if (!rec || rec.active) continue
      const item = rec.item
      if (item.status !== 'failed' && item.status !== 'canceled') continue
      // Rejected input (bad link, headers, cookies …) would only fail again.
      if (item.error?.code === 'invalid-url' || !isHttpUrl(item.request.url)) continue
      if (item.status === 'canceled') {
        item.engineState = undefined
        item.progress = { downloadedBytes: 0, ...(item.progress.totalBytes !== undefined ? { totalBytes: item.progress.totalBytes } : {}) }
      }
      item.error = undefined
      item.completedAt = undefined
      requeue(rec)
    }
  }

  const cancel = async (ids: string[]): Promise<void> => {
    const waits: Promise<void>[] = []
    for (const id of uniqueIds(ids)) {
      const rec = recs.get(id)
      if (!rec) continue
      if (rec.active) {
        if (rec.stopping !== 'cancel' && rec.stopping !== 'remove') {
          rec.stopping = 'cancel'
          rec.task?.cancel().catch((e: unknown) => log.warn(`cancel of ${id} failed`, e))
        }
        waits.push(waitStop(rec, tuning.stopTimeoutMs))
        continue
      }
      const st = rec.item.status
      if (st === 'probing') {
        abortProbe(rec)
        setCanceled(rec)
      } else if (st === 'queued' || st === 'paused' || st === 'failed') {
        clearRetry(rec)
        waits.push(discardPartials(rec.item).then(() => {
          if (isCurrent(rec) && !rec.active && rec.item.status === st) setCanceled(rec)
        }))
      }
    }
    await Promise.all(waits)
  }

  const deleteFile = async (file: string): Promise<void> => {
    try {
      await rm(file, { force: true })
    } catch (e) {
      log.warn(`could not delete ${file}`, e)
    }
  }

  const remove = async (ids: string[], opts?: { deleteFiles?: boolean }): Promise<void> => {
    const list = uniqueIds(ids)
    // Decided before any row leaves the list: a file that a row staying in it still names is kept.
    const files = opts?.deleteFiles === true ? filesToDelete([...recs.values()].map((r) => r.item), list) : []
    const deleting = new Set(files.map(pathKey))
    const removed: string[] = []
    const cleanups: Promise<void>[] = []
    for (const id of list) {
      const rec = recs.get(id)
      if (!rec) continue
      const item = rec.item
      if (rec.active) {
        rec.stopping = 'remove'
        rec.task?.cancel().catch((e: unknown) => log.warn(`cancel of ${id} failed`, e))
        cleanups.push(waitStop(rec, tuning.stopTimeoutMs))
      } else if (item.status === 'queued' || item.status === 'paused' || item.status === 'failed') {
        cleanups.push(discardPartials(item))
      }
      if (opts?.deleteFiles === true && item.status === 'completed' && item.filePath && !deleting.has(pathKey(item.filePath)))
        log.warn(`not deleting ${item.filePath}: it is outside the download folder, or another download in the list has it`)
      dropRecord(rec)
      removed.push(id)
    }
    for (const file of files) cleanups.push(deleteFile(file))
    emitRemoved(removed)
    await Promise.all(cleanups)
  }

  const refreshFiles = async (ids?: string[]): Promise<void> => {
    // Only the given downloads when there are some: a file on a share that is offline can take each
    // look many seconds, and the local API asks for one download whose file it has just found.
    const only = ids && new Set(ids)
    const targets = [...recs.values()].filter((r) => (!only || only.has(r.item.id)) && r.item.status === 'completed' && r.item.filePath)
    for (let i = 0; i < targets.length; i += 64) {
      await Promise.all(
        targets.slice(i, i + 64).map(async (rec) => {
          let missing = false
          try {
            await access(rec.item.filePath!)
          } catch {
            missing = true
          }
          if (!isCurrent(rec) || rec.item.status !== 'completed') return
          if (!!rec.item.fileMissing === missing) return
          if (missing) rec.item.fileMissing = true
          else delete rec.item.fileMissing
          touch(rec, true)
        })
      )
    }
  }

  const manager: DownloadManager = {
    init() {
      initPromise ??= (async () => {
        const loaded = await store.load()
        for (const item of loaded) {
          if (recs.has(item.id)) continue
          if (INTERRUPTED.has(item.status)) {
            item.status = 'paused'
            item.progress = restingProgress(item.progress)
          }
          register(item)
        }
        persist = true
        if (recs.size !== loaded.length) store.markDirty(true)
        limiter.setLimit(settings.get().speedLimitKBps * 1024)
        unsubscribeSettings = settings.onChange((next, prev) => {
          if (next.speedLimitKBps !== prev.speedLimitKBps) limiter.setLimit(next.speedLimitKBps * 1024)
          if (next.maxConcurrent !== prev.maxConcurrent) schedulePump()
          // Results probed under the old values can never be served again (see probeSettings).
          if (probeSettingsOf(next) !== probeSettingsOf(prev)) probeCache.clear()
        })
        pruneFinished()
        settleClaims()
        await refreshFiles()
        started = !disposed
        runProbes()
        schedulePump()
        emit(statsListeners, computeStats())
      })()
      return initPromise
    },

    list() {
      return [...recs.values()]
        .sort((a, b) => b.item.createdAt - a.item.createdAt || b.seq - a.seq)
        .map((r) => snapshot(r.item))
    },

    get(id) {
      const rec = recs.get(id)
      return rec ? snapshot(rec.item) : undefined
    },

    hasUrl(url) {
      if (typeof url !== 'string' || !url) return false
      for (const { item } of recs.values()) {
        if (item.status === 'failed' || item.status === 'canceled') continue
        if (item.request.url === url || item.request.pageUrl === url) return true
        // A row of a post with several videos: the post's own link (engine/ytdlp/playlist.ts).
        if (item.request.url.startsWith(url) && itemOf(item.request.url).page === url) return true
      }
      return false
    },

    stats: () => computeStats(),

    probe,

    async add(reqs) {
      if (disposed || !Array.isArray(reqs)) return []
      const s = settings.get()
      const out: DownloadItem[] = []
      const dirs = new Set<string>()
      for (const raw of reqs) {
        const { rec, isNew } = createItem(raw, s)
        if (isNew && rec.item.status !== 'failed') dirs.add(rec.item.outputDir)
        out.push(snapshot(rec.item))
      }
      await ensureDirs(dirs)
      // One answer per request, in the current state — but never an item that is already gone:
      // a removed playlist placeholder would reappear in the UI after its onRemoved event, so
      // it is answered with the entries that replaced it.
      const answer: DownloadItem[] = []
      for (const it of out) {
        const rec = recs.get(it.id)
        if (rec) {
          answer.push(snapshot(rec.item))
          continue
        }
        for (const id of replacements.get(it.id) ?? []) {
          const entry = recs.get(id)
          if (entry) answer.push(snapshot(entry.item))
        }
      }
      return answer
    },

    take,

    pause,
    resume,
    cancel,
    retry,
    remove,

    async pauseAll() {
      await pause([...recs.values()].filter((r) => r.active || r.item.status === 'queued' || r.item.status === 'probing').map((r) => r.item.id))
    },

    async resumeAll() {
      await resume([...recs.values()].filter((r) => r.item.status === 'paused').map((r) => r.item.id))
    },

    async clearFinished() {
      await remove([...recs.values()].filter((r) => !r.active && FINISHED.has(r.item.status)).map((r) => r.item.id))
    },

    refreshFiles,

    onItems(cb) {
      itemsListeners.add(cb)
      return () => void itemsListeners.delete(cb)
    },
    onRemoved(cb) {
      removedListeners.add(cb)
      return () => void removedListeners.delete(cb)
    },
    onStats(cb) {
      statsListeners.add(cb)
      return () => void statsListeners.delete(cb)
    },
    onCompleted(cb) {
      completedListeners.add(cb)
      return () => void completedListeners.delete(cb)
    },
    onFailed(cb) {
      failedListeners.add(cb)
      return () => void failedListeners.delete(cb)
    },

    async dispose() {
      if (disposed) return
      disposed = true
      started = false
      unsubscribeSettings?.()
      for (const rec of recs.values()) {
        clearRetry(rec)
        if (rec.item.status === 'probing') {
          abortProbe(rec)
          setPaused(rec)
        }
      }
      const waits: Promise<void>[] = []
      for (const t of takes.values()) {
        t.giveUp('Yakala is closing')
        waits.push(settled(t.outcome, tuning.disposeTimeoutMs))
      }
      for (const rec of recs.values()) {
        if (!rec.active) continue
        rec.stopping ??= 'dispose'
        rec.task?.pause().catch(() => undefined)
        waits.push(waitStop(rec, tuning.disposeTimeoutMs))
      }
      await Promise.all(waits)
      if (urgentHandle) clearImmediate(urgentHandle)
      urgentHandle = undefined
      if (tickTimer) clearTimeout(tickTimer)
      tickTimer = undefined
      flush(true)
      await store.close()
      await settings.flush()
    },

    flushSync() {
      if (persist) store.flushSync()
    }
  }
  return manager
}

export const createDownloadManager: CreateDownloadManager = (deps) => createDownloadManagerWith(deps)

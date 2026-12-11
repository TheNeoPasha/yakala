/**
 * Persistence of the download list: `<userData>/downloads.json` → `{ version: 2, items }`.
 *
 * - Version 2 (1.0.4): a program's download (`source: 'api'`) comes from a program with the local key.
 *   In a list written before (version 1), any program on this computer got 'api': those items are
 *   marked `preKey` when they are read, and never taken as an AI app's own.
 *
 * - Atomic writes (temp file + rename, retried on Windows sharing violations; a read-only target
 *   has its attribute cleared once).
 * - Throttled: status changes reach the disk within ~1 s, progress-only changes within ~5 s.
 * - Cookies (and cookie / credential headers) are never written.
 * - Loading validates the shape and drops garbage. The user's list is never silently replaced: a
 *   corrupt file is moved aside as `downloads.json.corrupt-<time>` (the newest 5 stay); a file that
 *   cannot be read (another program has it open, no permission) is left alone, and once the first
 *   new list is safely on disk it is moved aside as `downloads.json.unreadable-<time>` (never
 *   deleted: it holds the user's whole list).
 */
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { chmod, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import type {
  AppError,
  DownloadItem,
  DownloadProgress,
  DownloadRequest,
  DownloadStatus,
  ErrorCode,
  SubtitleOptions
} from '../../shared/types'
import { coerceClip } from '../../shared/clip'
import type { Logger, SavedFileProblem, SavedFileProblemKind, SavedFileProblemListener } from '../contracts'

export const STORE_VERSION = 2
/** The first version whose 'api' downloads all came from a program with the local key (see the top). */
export const KEYED_STORE_VERSION = 2
export const MAX_FINISHED_ITEMS = 5000

export const ALL_STATUSES: readonly DownloadStatus[] = [
  'queued',
  'probing',
  'downloading',
  'merging',
  'processing',
  'paused',
  'completed',
  'failed',
  'canceled'
]

export const ERROR_CODES: readonly ErrorCode[] = [
  'unsupported',
  'blocked-type',
  'drm',
  'no-parts',
  'login-required',
  'private',
  'age-restricted',
  'geo-blocked',
  'not-found',
  'rate-limited',
  'network',
  'pieces-refused',
  'live',
  'disk-full',
  'permission',
  'engine-missing',
  'invalid-url',
  'link-expired',
  'browser-check',
  'not-a-file',
  'paused',
  'canceled',
  'unknown'
]

export const REQUEST_SOURCES: readonly DownloadRequest['source'][] = ['app', 'extension', 'clipboard', 'protocol', 'api']

const FINISHED: ReadonlySet<DownloadStatus> = new Set<DownloadStatus>(['completed', 'failed', 'canceled'])
/** Headers that carry credentials; never persisted. */
const SECRET_HEADERS = new Set(['cookie', 'authorization', 'proxy-authorization'])
/** Sanity cap for any single persisted string (title, URL …). */
const MAX_STRING = 64 * 1024

/* ------------------------------------------------------------------------------------ */
/* Small type guards                                                                     */
/* ------------------------------------------------------------------------------------ */

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false
  const proto = Object.getPrototypeOf(v) as unknown
  return proto === Object.prototype || proto === null
}

function optString(v: unknown, max = MAX_STRING): string | undefined {
  return typeof v === 'string' && v.length <= max ? v : undefined
}

function optNumber(v: unknown, min = 0): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v >= min ? v : undefined
}

function optBool(v: unknown): boolean | undefined {
  return typeof v === 'boolean' ? v : undefined
}

function optInt(v: unknown, min: number): number | undefined {
  return typeof v === 'number' && Number.isInteger(v) && v >= min ? v : undefined
}

/* ------------------------------------------------------------------------------------ */
/* Atomic file writes and patient reads (shared with the settings store)                  */
/* ------------------------------------------------------------------------------------ */

const RETRYABLE_FS = new Set(['EPERM', 'EACCES', 'EBUSY', 'EAGAIN', 'ENOTEMPTY'])
/** What a rename onto a read-only file fails with (attribute R, e.g. a profile copied back from a backup). */
const DENIED = new Set(['EPERM', 'EACCES'])
/** Read errors that pass with time: another program (antivirus, backup, sync) has the file open. */
const TRANSIENT_READ = new Set(['EBUSY', 'EPERM', 'EACCES', 'EAGAIN'])
/** Waits between read attempts, about 1.5 s in all; only a file that stays busy ever waits that long. */
export const READ_RETRY_MS: readonly number[] = [50, 100, 200, 400, 800]

const delay = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** Blocks the thread: only for the synchronous paths (settings at start-up, Windows session end). */
const delaySync = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

export const errorCode = (e: unknown): string => (e as NodeJS.ErrnoException | undefined)?.code ?? ''

/** No file can be there (it, or a folder on its path, does not exist): nothing to load or to keep. */
export const isNoFile = (e: unknown): boolean => {
  const code = errorCode(e)
  return code === 'ENOENT' || code === 'ENOTDIR'
}

/**
 * Clears the read-only attribute of the file at `filePath` when it is set; true when it was. Only
 * the owner's write bit is added: on Windows that clears the attribute, elsewhere nothing is widened.
 */
async function clearReadOnly(filePath: string): Promise<boolean> {
  try {
    const st = await stat(filePath)
    if (!st.isFile() || st.mode & 0o200) return false
    await chmod(filePath, (st.mode & 0o777) | 0o200)
    return true
  } catch {
    return false
  }
}

function clearReadOnlySync(filePath: string): boolean {
  try {
    const st = statSync(filePath)
    if (!st.isFile() || st.mode & 0o200) return false
    chmodSync(filePath, (st.mode & 0o777) | 0o200)
    return true
  } catch {
    return false
  }
}

/**
 * `fs.rename` with retries — on Windows antivirus / indexers briefly lock freshly written files.
 * A read-only target refuses every attempt, so its attribute is cleared once and the rename tried
 * again at once. `stillWanted` is asked again before every retry: a newer write (e.g. the
 * synchronous save at a Windows session end) may have landed during the wait, and the old content
 * must not follow it. Returns false when the rename was given up for that reason.
 */
export async function renameWithRetry(from: string, to: string, attempts = 8, stillWanted?: () => boolean): Promise<boolean> {
  let readOnlyChecked = false
  for (let i = 0; ; i++) {
    try {
      await rename(from, to)
      return true
    } catch (e) {
      const code = errorCode(e)
      if (!readOnlyChecked && DENIED.has(code)) {
        readOnlyChecked = true
        if (await clearReadOnly(to)) {
          if (stillWanted && !stillWanted()) return false
          continue
        }
      }
      if (i >= attempts - 1 || !RETRYABLE_FS.has(code)) throw e
      await delay(25 * 2 ** i)
      if (stillWanted && !stillWanted()) return false
    }
  }
}

/** Synchronous renameWithRetry: at most ~0.4 s of waiting, the caller may have little time left. */
function renameWithRetrySync(from: string, to: string, attempts = 5): void {
  let readOnlyChecked = false
  for (let i = 0; ; i++) {
    try {
      renameSync(from, to)
      return
    } catch (e) {
      const code = errorCode(e)
      if (!readOnlyChecked && DENIED.has(code)) {
        readOnlyChecked = true
        if (clearReadOnlySync(to)) continue
      }
      if (i >= attempts - 1 || !RETRYABLE_FS.has(code)) throw e
      delaySync(25 * 2 ** i)
    }
  }
}

const tempPath = (filePath: string): string => `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`

/** A temp file that is not renamed into place goes; one that stays behind is only clutter. */
const dropTemp = (tmp: string): Promise<void> => rm(tmp, { force: true }).catch(() => undefined)

function dropTempSync(tmp: string): void {
  try {
    rmSync(tmp, { force: true })
  } catch {
    /* best effort */
  }
}

/**
 * Writes `data` to `filePath` so that readers only ever see the old or the new complete file.
 * Two optional checks, made once the new content is safely in its temp file:
 * - `stillWanted`, before and after makeRoom and before each retry of the rename: false drops this
 *   write (a newer one won).
 * - `makeRoom`, right before the rename: false holds this write back and leaves the old file as it
 *   is. It is where a file that must not be written over is moved out of the way: only once the new
 *   content exists, so a write that fails (disk full …) never leaves the folder without the file.
 * Returns true when the new content is in place.
 */
export async function writeFileAtomic(
  filePath: string,
  data: string,
  stillWanted?: () => boolean,
  makeRoom?: () => boolean | Promise<boolean>
): Promise<boolean> {
  await mkdir(dirname(filePath), { recursive: true })
  const tmp = tempPath(filePath)
  const wanted = (): boolean => !stillWanted || stillWanted()
  try {
    await writeFile(tmp, data, { encoding: 'utf8', flush: true })
    // Asked again after makeRoom: a newer write may have landed while it ran.
    const go = wanted() && (!makeRoom || (await makeRoom())) && wanted()
    if (go && (await renameWithRetry(tmp, filePath, undefined, stillWanted))) return true
    await dropTemp(tmp)
    return false
  } catch (e) {
    await dropTemp(tmp)
    throw e
  }
}

/**
 * Synchronous writeFileAtomic, for when the process may end right after (Windows session end).
 * `makeRoom` as there; returns true when the new content is in place.
 */
export function writeFileAtomicSync(filePath: string, data: string, makeRoom?: () => boolean): boolean {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = tempPath(filePath)
  try {
    writeFileSync(tmp, data, { encoding: 'utf8', flush: true })
    if (makeRoom && !makeRoom()) {
      dropTempSync(tmp)
      return false
    }
    renameWithRetrySync(tmp, filePath)
    return true
  } catch (e) {
    dropTempSync(tmp)
    throw e
  }
}

/** readFile (utf8) that tries again while the file is busy; throws the last error. */
export async function readFileWithRetry(filePath: string, waits: readonly number[] = READ_RETRY_MS): Promise<string> {
  for (let i = 0; ; i++) {
    try {
      return await readFile(filePath, 'utf8')
    } catch (e) {
      if (i >= waits.length || !TRANSIENT_READ.has(errorCode(e))) throw e
      await delay(waits[i])
    }
  }
}

/** Synchronous readFileWithRetry; it blocks while it waits (the settings at start-up). */
export function readFileWithRetrySync(filePath: string, waits: readonly number[] = READ_RETRY_MS): string {
  for (let i = 0; ; i++) {
    try {
      return readFileSync(filePath, 'utf8')
    } catch (e) {
      if (i >= waits.length || !TRANSIENT_READ.has(errorCode(e))) throw e
      delaySync(waits[i])
    }
  }
}

/* ------------------------------------------------------------------------------------ */
/* Saved files that cannot be used as they are (shared with the settings store)           */
/* ------------------------------------------------------------------------------------ */

/** Why a saved file is moved aside: its content is damaged, or it could not be read at all. */
export type KeptKind = 'corrupt' | 'unreadable'

/**
 * Copies of each kind that stay next to a file; older ones (only of our own naming) are deleted.
 * A damaged file is kept only to show what went wrong, so a few do. A file that could not be read
 * was the user's whole list (or settings) at that start, and may be the only copy of it: none is
 * ever deleted, however often a program that holds the file at every start makes a new one.
 */
export const KEEP_COPIES: Readonly<Record<KeptKind, number>> = { corrupt: 5, unreadable: Infinity }

// The problem types are defined in contracts.ts; tests and settings.ts take them from here too.
export type { SavedFileProblem, SavedFileProblemKind, SavedFileProblemListener } from '../contracts'

/** The detail of a problem that comes with an error. */
export function problemDetail(file: string, e: unknown): SavedFileProblem {
  const code = errorCode(e)
  const error = e instanceof Error ? e.message : String(e)
  return code ? { file, code, error } : { file, error }
}

/** Calls the optional listener; a listener that throws never breaks loading or saving. */
export function reportProblem(
  listener: SavedFileProblemListener | undefined,
  log: Logger,
  kind: SavedFileProblemKind,
  detail: SavedFileProblem
): void {
  if (!listener) return
  try {
    listener(kind, detail)
  } catch (e) {
    log.error('problem listener failed', e)
  }
}

/** Plain words for the log line of a failed save, when the file may not be replaced. */
export function saveFailureHint(e: unknown): string {
  return DENIED.has(errorCode(e))
    ? ' (no permission to replace the file: another program has it open, security software blocks it, or it is not ours to write)'
    : ''
}

const pad2 = (n: number): string => String(n).padStart(2, '0')

/** `20261127-142305` in local time: sorts by time and is a valid Windows file name. */
export function fileStamp(d: Date): string {
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`
}

/** `<file>.<kind>-<stamp>`, or `…-2`, `…-3` when that is taken: never the name of something that exists. */
export function keptPath(filePath: string, kind: KeptKind, now: Date, taken: (path: string) => boolean): string {
  const first = `${filePath}.${kind}-${fileStamp(now)}`
  if (!taken(first)) return first
  for (let n = 2; n < 10_000; n++) if (!taken(`${first}-${n}`)) return `${first}-${n}`
  throw new Error(`no free name next to ${first}`)
}

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The names in a folder listing that are `kind` copies of `fileName` beyond the newest `keep`
 * (KEEP_COPIES of that kind unless given): the ones to delete. Only names keptPath makes are ever
 * chosen, so nothing else in the folder is touched; `spare` (the copy just made) always stays, even
 * when the clock was set back.
 */
export function selectOldKept(
  names: readonly string[],
  fileName: string,
  kind: KeptKind,
  keep = KEEP_COPIES[kind],
  spare?: string
): string[] {
  const re = new RegExp(`^${escapeRegExp(fileName)}\\.${kind}-(\\d{8}-\\d{6})(?:-(\\d+))?$`)
  const ours: { name: string; stamp: string; n: number }[] = []
  for (const name of names) {
    const m = re.exec(name)
    if (m && name !== spare) ours.push({ name, stamp: m[1], n: Number(m[2] ?? 1) })
  }
  // Newest first: by time, then by the -2, -3 … of copies made within the same second.
  ours.sort((a, b) => (a.stamp === b.stamp ? b.n - a.n : a.stamp < b.stamp ? 1 : -1))
  return ours.slice(Math.max(0, spare === undefined ? keep : keep - 1)).map((o) => o.name)
}

/** Something (a file, a folder, even one we may not look at) already has this name. */
function nameTaken(path: string): boolean {
  try {
    lstatSync(path)
    return true
  } catch (e) {
    return errorCode(e) !== 'ENOENT'
  }
}

/**
 * Moves `filePath` aside as a kept copy (see keptPath) and deletes our older copies of that kind
 * beyond KEEP_COPIES. Returns the new path; throws when the file cannot be moved (still locked …).
 */
export async function moveAside(filePath: string, kind: KeptKind, now = new Date()): Promise<string> {
  const to = keptPath(filePath, kind, now, nameTaken)
  await renameWithRetry(filePath, to, 5)
  try {
    const dir = dirname(filePath)
    const old = selectOldKept(await readdir(dir), basename(filePath), kind, KEEP_COPIES[kind], basename(to))
    await Promise.all(old.map((name) => rm(join(dir, name), { force: true }).catch(() => undefined)))
  } catch {
    /* only tidying: one copy too many is harmless */
  }
  return to
}

/**
 * Synchronous moveAside (settings at start-up, the download list's saves). `attempts` 1 makes a
 * single try that never waits on this thread.
 */
export function moveAsideSync(filePath: string, kind: KeptKind, now = new Date(), attempts?: number): string {
  const to = keptPath(filePath, kind, now, nameTaken)
  renameWithRetrySync(filePath, to, attempts)
  try {
    const dir = dirname(filePath)
    for (const name of selectOldKept(readdirSync(dir), basename(filePath), kind, KEEP_COPIES[kind], basename(to))) {
      try {
        rmSync(join(dir, name), { force: true })
      } catch {
        /* only tidying */
      }
    }
  } catch {
    /* only tidying: one copy too many is harmless */
  }
  return to
}

/* ------------------------------------------------------------------------------------ */
/* Shape validation                                                                       */
/* ------------------------------------------------------------------------------------ */

function coerceHeaders(v: unknown): Record<string, string> | undefined {
  if (!isPlainObject(v)) return undefined
  const out: Record<string, string> = {}
  let n = 0
  for (const [k, val] of Object.entries(v)) {
    if (typeof val !== 'string' || !k || k.length > 256 || val.length > 16 * 1024) continue
    out[k] = val
    if (++n >= 100) break
  }
  return n > 0 ? out : undefined
}

export function coerceSubtitles(v: unknown): SubtitleOptions | undefined {
  if (!isPlainObject(v)) return undefined
  const { enabled, embed, auto, langs } = v
  if (typeof enabled !== 'boolean' || typeof embed !== 'boolean' || typeof auto !== 'boolean' || !Array.isArray(langs))
    return undefined
  const clean = langs.filter((l): l is string => typeof l === 'string' && /^[\w.*+-]{1,35}$/.test(l)).slice(0, 20)
  return { enabled, embed, auto, langs: [...new Set(clean)] }
}

function coercePlaylist(v: unknown): DownloadRequest['playlist'] | undefined {
  if (!isPlainObject(v)) return undefined
  const id = optString(v.id, 2000)
  const title = optString(v.title, 2000)
  const index = optInt(v.index, 1)
  const count = optInt(v.count, 1)
  if (id === undefined || title === undefined || index === undefined || count === undefined) return undefined
  return { id, title, index, count: Math.max(count, index) }
}

/** Shape-level request validation for persisted data. Cookies are always dropped. */
export function coerceRequest(raw: unknown): DownloadRequest | null {
  if (!isPlainObject(raw)) return null
  const url = optString(raw.url)
  if (url === undefined) return null
  const source = REQUEST_SOURCES.includes(raw.source as DownloadRequest['source'])
    ? (raw.source as DownloadRequest['source'])
    : 'app'
  const req: DownloadRequest = { url, source }
  if (raw.kind === 'media' || raw.kind === 'file') req.kind = raw.kind
  const strings = ['qualityId', 'formatSelector', 'title', 'thumbnail', 'site', 'qualityLabel', 'qualityDetail', 'outputDir', 'filename', 'pageUrl'] as const
  for (const key of strings) {
    const s = optString(raw[key])
    if (s !== undefined) req[key] = s
  }
  const duration = optNumber(raw.duration)
  if (duration !== undefined) req.duration = duration
  const expectedSize = optNumber(raw.expectedSize)
  if (expectedSize !== undefined) req.expectedSize = expectedSize
  const headers = coerceHeaders(raw.headers)
  if (headers) req.headers = headers
  const subtitles = coerceSubtitles(raw.subtitles)
  if (subtitles) req.subtitles = subtitles
  const playlist = coercePlaylist(raw.playlist)
  if (playlist) req.playlist = playlist
  if (raw.clip !== undefined) {
    // A part whose range cannot be read must not come back as the whole video.
    const clip = coerceClip(raw.clip)
    if (!clip) return null
    req.clip = clip
  }
  const noPlaylist = optBool(raw.noPlaylist)
  if (noPlaylist !== undefined) req.noPlaylist = noPlaylist
  const startPaused = optBool(raw.startPaused)
  if (startPaused !== undefined) req.startPaused = startPaused
  return req
}

function coerceProgress(v: unknown): DownloadProgress {
  const p: DownloadProgress = { downloadedBytes: 0 }
  if (!isPlainObject(v)) return p
  p.downloadedBytes = optNumber(v.downloadedBytes) ?? 0
  const totalBytes = optNumber(v.totalBytes)
  if (totalBytes !== undefined) p.totalBytes = totalBytes
  const totalApprox = optBool(v.totalApprox)
  if (totalApprox !== undefined) p.totalApprox = totalApprox
  const percent = optNumber(v.percent)
  if (percent !== undefined) p.percent = Math.min(100, percent)
  const stages = ['video', 'audio', 'file', 'merge', 'post'] as const
  if (stages.includes(v.stage as (typeof stages)[number])) p.stage = v.stage as DownloadProgress['stage']
  const partIndex = optInt(v.partIndex, 1)
  const partCount = optInt(v.partCount, 1)
  if (partIndex !== undefined && partCount !== undefined) {
    p.partIndex = partIndex
    p.partCount = partCount
  }
  if (isPlainObject(v.fragments)) {
    const done = optInt(v.fragments.done, 0)
    const total = optInt(v.fragments.total, 0)
    if (done !== undefined && total !== undefined) p.fragments = { done, total }
  }
  return p
}

function coerceError(v: unknown): AppError | undefined {
  if (!isPlainObject(v)) return undefined
  const code = ERROR_CODES.includes(v.code as ErrorCode) ? (v.code as ErrorCode) : undefined
  const message = optString(v.message, 4000)
  if (!code || message === undefined) return undefined
  const err: AppError = { code, message }
  const detail = optString(v.detail, 16 * 1024)
  if (detail !== undefined) err.detail = detail
  return err
}

/** Validates one persisted item; returns null for garbage. */
export function coerceItem(raw: unknown): DownloadItem | null {
  if (!isPlainObject(raw)) return null
  const id = optString(raw.id, 200)
  if (!id) return null
  const kind = raw.kind === 'media' || raw.kind === 'file' ? raw.kind : null
  const status = ALL_STATUSES.includes(raw.status as DownloadStatus) ? (raw.status as DownloadStatus) : null
  const request = coerceRequest(raw.request)
  const outputDir = optString(raw.outputDir, 4000)
  if (!kind || !status || !request || !outputDir) return null
  const now = Date.now()
  const item: DownloadItem = {
    id,
    kind,
    status,
    request,
    title: optString(raw.title, 4000) ?? request.title ?? request.url,
    outputDir,
    progress: coerceProgress(raw.progress),
    createdAt: optNumber(raw.createdAt) ?? now,
    updatedAt: optNumber(raw.updatedAt) ?? now
  }
  const strings = ['thumbnail', 'site', 'qualityLabel', 'qualityDetail', 'ext', 'filePath'] as const
  for (const key of strings) {
    const s = optString(raw[key])
    if (s !== undefined) item[key] = s
  }
  const duration = optNumber(raw.duration)
  if (duration !== undefined) item.duration = duration
  const error = coerceError(raw.error)
  if (error) item.error = error
  const startedAt = optNumber(raw.startedAt)
  if (startedAt !== undefined) item.startedAt = startedAt
  const completedAt = optNumber(raw.completedAt)
  if (completedAt !== undefined) item.completedAt = completedAt
  if (raw.fileMissing === true) item.fileMissing = true
  const missingPieces = optNumber(raw.missingPieces)
  if (missingPieces !== undefined && Number.isInteger(missingPieces) && missingPieces > 0) item.missingPieces = missingPieces
  if (isPlainObject(raw.engineState)) item.engineState = raw.engineState
  // The manager's duplicate key, taken when the item was created: keeps a restart from downloading it again.
  const dedupeKey = optString(raw.dedupeKey, 200)
  if (dedupeKey !== undefined) item.dedupeKey = dedupeKey
  if (raw.preKey === true) item.preKey = true
  return item
}

/** Copy of an item that is safe to write to disk (no cookies, no credential headers, no signed address a link led to). */
export function itemForDisk(item: DownloadItem): DownloadItem {
  const { cookies: _cookies, finalUrl: _finalUrl, headers, ...rest } = item.request
  const request: DownloadRequest = { ...rest }
  if (headers) {
    const kept: Record<string, string> = {}
    let any = false
    for (const [k, v] of Object.entries(headers)) {
      if (SECRET_HEADERS.has(k.toLowerCase())) continue
      kept[k] = v
      any = true
    }
    if (any) request.headers = kept
  }
  return { ...item, request }
}

/** Ids of the oldest finished items beyond `maxFinished`. */
export function selectPrunable(items: Iterable<DownloadItem>, maxFinished = MAX_FINISHED_ITEMS): string[] {
  const finished: DownloadItem[] = []
  for (const it of items) if (FINISHED.has(it.status)) finished.push(it)
  if (finished.length <= maxFinished) return []
  const at = (it: DownloadItem): number => it.completedAt ?? it.updatedAt ?? it.createdAt
  finished.sort((a, b) => at(a) - at(b))
  return finished.slice(0, finished.length - maxFinished).map((it) => it.id)
}

/** Parses the file content; returns the valid items and how many entries were dropped. */
export function parseStoreData(data: unknown): { items: DownloadItem[]; dropped: number } | null {
  if (!isPlainObject(data) || !Array.isArray(data.items)) return null
  const items: DownloadItem[] = []
  const seen = new Set<string>()
  let dropped = 0
  const beforeKey = !(typeof data.version === 'number' && data.version >= KEYED_STORE_VERSION)
  for (const raw of data.items) {
    const item = coerceItem(raw)
    if (!item || seen.has(item.id)) {
      dropped++
      continue
    }
    seen.add(item.id)
    if (beforeKey && item.request.source === 'api') item.preKey = true
    items.push(item)
  }
  return { items, dropped }
}

/* ------------------------------------------------------------------------------------ */
/* Store                                                                                  */
/* ------------------------------------------------------------------------------------ */

export interface StoreEntry {
  item: DownloadItem
  /** Bumped by the owner on every change; lets the store reuse the serialized JSON. */
  rev: number
}

export interface DownloadStore {
  load(): Promise<DownloadItem[]>
  /** Something changed. `urgent` (status/list changes) → disk within ~1 s, else within ~5 s. */
  markDirty(urgent: boolean): void
  /** Writes pending changes now and waits for the write to finish. Never rejects. */
  flush(): Promise<void>
  /**
   * Writes pending (or still in-flight) changes synchronously — for a Windows session end, when
   * the process may be gone as soon as the handler returns. Never throws; the store stays usable.
   */
  flushSync(): void
  /** Final flush; afterwards markDirty() is ignored. */
  close(): Promise<void>
}

export interface DownloadStoreOptions {
  filePath: string
  log: Logger
  /** Snapshot of the current list, called at write time. */
  entries: () => Iterable<StoreEntry>
  debounceMs?: number
  progressDebounceMs?: number
  maxFinished?: number
  /** Told what the store recovered from (see SavedFileProblemKind), for a visible notice. Optional. */
  onProblem?: SavedFileProblemListener
}

export function createDownloadStore(opts: DownloadStoreOptions): DownloadStore {
  const { filePath, log } = opts
  const urgentMs = opts.debounceMs ?? 1000
  const lazyMs = opts.progressDebounceMs ?? 5000
  const maxFinished = opts.maxFinished ?? MAX_FINISHED_ITEMS
  const cache = new Map<string, { rev: number; json: string }>()
  let timer: ReturnType<typeof setTimeout> | null = null
  let dueAt = Infinity
  let dirty = false
  let closed = false
  let chain: Promise<void> = Promise.resolve()
  /** Bumped by every write: an older write still in flight must not land after a newer one. */
  let generation = 0
  /** An async write has serialized the list but not renamed it into place yet. */
  let inFlight = false
  /**
   * The file still holds a list this session could not load ('unreadable': another program has it
   * open, no permission …; 'corrupt': moving it aside at load failed). It is moved aside once the
   * first new list is safely on disk, right before that is renamed into place, and nothing is
   * written while that move fails: the list is never replaced.
   */
  let keep: KeptKind | null = null
  /** A failed save was reported; the next successful one arms the report again. */
  let failing = false

  const report = (kind: SavedFileProblemKind, detail: SavedFileProblem): void => reportProblem(opts.onProblem, log, kind, detail)

  const failed = (what: string, e: unknown): void => {
    log.error(`${what}${saveFailureHint(e)}`, e)
    if (failing) return
    failing = true
    report('save-failed', problemDetail(filePath, e))
  }

  /**
   * A save's makeRoom (see writeFileAtomic): moves the file this session could not load out of the
   * way once the new list is in its temp file, so a save that fails before that (disk full …)
   * leaves it where it is. False while it has to stay: nothing is written, and the save is tried
   * again a little later.
   * Always synchronous, from the async save too: a move still waiting for its next try could land
   * after a session-end save (flushSync) had moved the file and written the new list, and would then
   * put that list over the kept copy. The async save makes one try (`attempts` 1, no waiting on this
   * thread) and tries again with its usual retry; the session end, which has no later, waits a little.
   */
  const keepOldFile = (attempts?: number): boolean => {
    if (!keep) return true
    try {
      const backup = moveAsideSync(filePath, keep, new Date(), attempts)
      keep = null
      log.warn(`the downloads file this session could not load was kept as ${backup}`)
      report('moved-aside', { file: filePath, backup })
      return true
    } catch (e) {
      if (isNoFile(e)) {
        keep = null // removed or moved by someone else meanwhile: nothing left to protect
        return true
      }
      failed('could not move the downloads file this session could not load out of the way, so nothing is saved over it', e)
      markDirty(false) // the old file stays as it is; try again a little later
      return false
    }
  }

  /** A damaged file can never be loaded: it is moved aside at once, under a name no later start reuses. */
  const keepCorrupt = async (what: string, cause?: unknown): Promise<void> => {
    const why = cause === undefined ? [] : [cause]
    try {
      const backup = await moveAside(filePath, 'corrupt')
      log.warn(`${what}, starting with an empty list (kept as ${backup})`, ...why)
      report('corrupt', { file: filePath, backup })
    } catch (e) {
      keep = 'corrupt'
      log.warn(`${what}, starting with an empty list; it is moved aside before the first save`, ...why, e)
      report('corrupt', problemDetail(filePath, e))
    }
  }

  const serialize = (): string => {
    const parts: string[] = []
    const live = new Set<string>()
    for (const { item, rev } of opts.entries()) {
      live.add(item.id)
      const hit = cache.get(item.id)
      if (hit && hit.rev === rev) {
        parts.push(hit.json)
        continue
      }
      const json = JSON.stringify(itemForDisk(item))
      cache.set(item.id, { rev, json })
      parts.push(json)
    }
    for (const id of cache.keys()) if (!live.has(id)) cache.delete(id)
    return `{"version":${STORE_VERSION},"items":[${parts.join(',')}]}`
  }

  const writeNow = (): Promise<void> => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    dueAt = Infinity
    if (!dirty) return chain
    dirty = false
    chain = chain.then(async () => {
      const mine = ++generation
      inFlight = true
      try {
        if (await writeFileAtomic(filePath, serialize(), () => mine === generation, () => keepOldFile(1))) failing = false
      } catch (e) {
        failed('failed to save downloads', e)
        markDirty(false) // try again a little later
      } finally {
        if (mine === generation) inFlight = false
      }
    })
    return chain
  }

  const flushSync = (): void => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    dueAt = Infinity
    // Nothing loaded or changed yet → nothing to write (never replace the file with an empty list).
    if (!dirty && !inFlight) return
    dirty = false
    generation++
    inFlight = false
    try {
      if (writeFileAtomicSync(filePath, serialize(), () => keepOldFile())) failing = false
    } catch (e) {
      failed('failed to save downloads', e)
      markDirty(false)
    }
  }

  const markDirty = (urgent: boolean): void => {
    if (closed) return
    dirty = true
    const due = Date.now() + (urgent ? urgentMs : lazyMs)
    if (due >= dueAt) return
    dueAt = due
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => void writeNow(), Math.max(0, due - Date.now()))
  }

  return {
    async load() {
      let text: string
      try {
        text = await readFileWithRetry(filePath)
      } catch (e) {
        if (isNoFile(e)) return []
        // Not "no list": another program holds the file, or it may not be read. The app has to start
        // with an empty list, but the file stays as it is and is moved aside before the first write.
        keep = 'unreadable'
        log.warn('could not read the downloads file; starting with an empty list, the file is kept as it is', e)
        report('unreadable', problemDetail(filePath, e))
        return []
      }
      let data: unknown
      try {
        data = JSON.parse(text.replace(/^﻿/, ''))
      } catch (e) {
        await keepCorrupt('downloads file is corrupt', e)
        return []
      }
      const parsed = parseStoreData(data)
      if (!parsed) {
        await keepCorrupt('downloads file has an unexpected shape')
        return []
      }
      if (isPlainObject(data) && typeof data.version === 'number' && data.version > STORE_VERSION)
        log.warn(`downloads file version ${data.version} is newer than ${STORE_VERSION}; reading what we understand`)
      if (parsed.dropped > 0) log.warn(`dropped ${parsed.dropped} invalid entries from the downloads file`)
      const prune = new Set(selectPrunable(parsed.items, maxFinished))
      return prune.size ? parsed.items.filter((it) => !prune.has(it.id)) : parsed.items
    },
    markDirty,
    flush: () => writeNow(),
    flushSync,
    async close() {
      await writeNow()
      closed = true
    }
  }
}

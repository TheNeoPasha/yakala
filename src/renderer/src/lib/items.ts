/** Pure helpers about DownloadItems (no React, no DOM). */
import type { DownloadItem, DownloadStatus, ErrorCode } from '../../../shared/types'
import { foldForSearch } from './text'
import { displayUrl, siteNameFromUrl } from './urls'

export type NavFilter = 'all' | 'active' | 'completed' | 'problems' | 'video' | 'audio' | 'file'
export type SortKey = 'newest' | 'name' | 'size'
export type ItemType = 'video' | 'audio' | 'file'

export const NAV_FILTERS: readonly NavFilter[] = ['all', 'active', 'completed', 'problems', 'video', 'audio', 'file']
export const SORT_KEYS: readonly SortKey[] = ['newest', 'name', 'size']

const ACTIVE_GROUP = new Set<DownloadStatus>(['downloading', 'queued', 'paused', 'probing', 'merging', 'processing'])
const RUNNING = new Set<DownloadStatus>(['downloading', 'probing', 'merging', 'processing'])
const FINISHED = new Set<DownloadStatus>(['completed', 'failed', 'canceled'])

const VIDEO_EXT = new Set(['mp4', 'mkv', 'webm', 'mov', 'm4v', 'avi', 'flv', 'ts', 'm2ts', 'wmv', '3gp', 'mpg', 'mpeg'])
const AUDIO_EXT = new Set(['m4a', 'mp3', 'opus', 'ogg', 'oga', 'flac', 'wav', 'aac', 'weba', 'wma', 'alac', 'aiff'])

/** "Devam eden" group: everything that is not finished yet. */
export function isInProgress(status: DownloadStatus): boolean {
  return ACTIVE_GROUP.has(status)
}

/** A task is currently working (network / ffmpeg). */
export function isRunning(status: DownloadStatus): boolean {
  return RUNNING.has(status)
}

export function isFinished(status: DownloadStatus): boolean {
  return FINISHED.has(status)
}

export function isProblem(status: DownloadStatus): boolean {
  return status === 'failed' || status === 'canceled'
}

/** Extension of the final (or expected) file, lower-case, without dot. */
export function itemExt(item: DownloadItem): string {
  if (item.ext) return item.ext.toLowerCase().replace(/^\./, '')
  const fromPath = item.filePath ?? item.request.filename ?? ''
  const m = /\.([a-z0-9]{1,8})$/i.exec(fromPath)
  if (m) return m[1].toLowerCase()
  if (item.kind === 'file') {
    const t = /\.([a-z0-9]{1,8})$/i.exec(item.title)
    if (t) return t[1].toLowerCase()
  }
  return ''
}

/** Video / audio / other — what the user would call it (a direct .mp4 is still a video). */
export function itemType(item: DownloadItem): ItemType {
  const q = item.request.qualityId ?? ''
  if (item.kind === 'media') {
    if (q === 'audio' || q.startsWith('audio-')) return 'audio'
    const ext = itemExt(item)
    if (ext && AUDIO_EXT.has(ext)) return 'audio'
    return 'video'
  }
  const ext = itemExt(item)
  if (VIDEO_EXT.has(ext)) return 'video'
  if (AUDIO_EXT.has(ext)) return 'audio'
  return 'file'
}

export function matchesFilter(item: DownloadItem, filter: NavFilter): boolean {
  switch (filter) {
    case 'all':
      return true
    case 'active':
      return isInProgress(item.status)
    case 'completed':
      return item.status === 'completed'
    case 'problems':
      return isProblem(item.status)
    case 'video':
    case 'audio':
    case 'file':
      return itemType(item) === filter
  }
}

export type NavCounts = Record<NavFilter, number>

export function computeCounts(items: Iterable<DownloadItem>): NavCounts {
  const c: NavCounts = { all: 0, active: 0, completed: 0, problems: 0, video: 0, audio: 0, file: 0 }
  for (const it of items) {
    c.all++
    if (isInProgress(it.status)) c.active++
    else if (it.status === 'completed') c.completed++
    else if (isProblem(it.status)) c.problems++
    c[itemType(it)]++
  }
  return c
}

/** Best known size: final/total bytes, else the estimate from the probe. */
export function itemSize(item: DownloadItem): number | undefined {
  const p = item.progress
  if (item.status === 'completed' && p.totalBytes) return p.totalBytes
  if (p.totalBytes) return p.totalBytes
  if (item.request.expectedSize) return item.request.expectedSize
  if (item.status === 'completed' && p.downloadedBytes) return p.downloadedBytes
  return undefined
}

/** While the real title is unknown (probing), the link says more than a bare site name. */
export function displayTitle(item: DownloadItem): string {
  const t = item.title?.trim() ?? ''
  // No real title (e.g. a sign-in video that failed before its title was known): show the link
  // the short way, "instagram.com/reel/…", never the raw "https://www.…".
  if (!t || t === item.request.url) return displayUrl(item.request.url, 90)
  const placeholder = t === itemSite(item) || t === siteNameFromUrl(item.request.url)
  return placeholder && item.status === 'probing' ? displayUrl(item.request.url, 90) : t
}

export function itemSite(item: DownloadItem): string {
  return item.site || item.request.site || siteNameFromUrl(item.request.pageUrl || item.request.url)
}

// Items are immutable snapshots (every update is a new object), so the folded text can be cached
// per object: typing in the search box no longer re-folds thousands of titles per keystroke.
const haystacks = new WeakMap<DownloadItem, string>()

/** Text used by the search box: title + site + host. */
export function searchHaystack(item: DownloadItem): string {
  const cached = haystacks.get(item)
  if (cached !== undefined) return cached
  let host = ''
  try {
    host = new URL(item.request.url).hostname
  } catch {
    /* ignore */
  }
  const hay = foldForSearch(`${item.title} ${itemSite(item)} ${host} ${item.qualityLabel ?? ''}`)
  haystacks.set(item, hay)
  return hay
}

const collator = new Intl.Collator('tr-TR', { sensitivity: 'base', numeric: true })

export function compareItems(a: DownloadItem, b: DownloadItem, sort: SortKey): number {
  switch (sort) {
    case 'name': {
      const r = collator.compare(a.title, b.title)
      return r !== 0 ? r : b.createdAt - a.createdAt
    }
    case 'size': {
      const r = (itemSize(b) ?? -1) - (itemSize(a) ?? -1)
      return r !== 0 ? r : b.createdAt - a.createdAt
    }
    case 'newest':
    default:
      return b.createdAt - a.createdAt || a.id.localeCompare(b.id)
  }
}

/** Ids to show for the current filter / search / sort. */
export function selectVisibleIds(
  items: ReadonlyMap<string, DownloadItem>,
  filter: NavFilter,
  search: string,
  sort: SortKey
): string[] {
  const q = foldForSearch(search)
  const terms = q ? q.split(' ') : []
  const out: DownloadItem[] = []
  for (const it of items.values()) {
    if (!matchesFilter(it, filter)) continue
    if (terms.length) {
      const hay = searchHaystack(it)
      if (!terms.every((t) => hay.includes(t))) continue
    }
    out.push(it)
  }
  out.sort((a, b) => compareItems(a, b, sort))
  return out.map((i) => i.id)
}

/** Lossless unless the user explicitly picked the MP3 conversion. */
export function isLossless(item: DownloadItem): boolean {
  return item.kind === 'media' && item.request.qualityId !== 'audio-mp3'
}

/** Whether the lossless / converted badge means anything for this row: not for failures, and nothing that lacks pieces is "lossless". */
export function showsQualityBadge(item: DownloadItem): boolean {
  if (isLossless(item) && lackedPieces(item)) return false
  return item.kind === 'media' && item.status !== 'failed' && item.status !== 'canceled'
}

/** Short codec text we can derive without extra metadata. */
export function derivedCodec(item: DownloadItem): string | undefined {
  const q = item.request.qualityId ?? ''
  if (q.startsWith('compat-')) return 'H.264 · AAC'
  if (q === 'audio-mp3') return 'MP3'
  if (q === 'audio-m4a') return 'AAC'
  return undefined
}

/**
 * Failures only the user's own browser session can fix (sign-in, age check, private videos the
 * user can see). Retrying from the app alone fails again; the browser extension downloads them
 * with the session of the browser instead.
 */
export function needsBrowserSession(code: ErrorCode | undefined): boolean {
  return code === 'login-required' || code === 'age-restricted' || code === 'private'
}

/**
 * Failures only the page in the browser gets past: a fresh link (the old one has expired) or an "are you
 * human" check. The address to open there, with or without the extension; none for an expired link whose
 * page is not known.
 */
export function browserPageFor(code: ErrorCode | undefined, url: string, pageUrl: string | undefined): string | undefined {
  if (code === 'browser-check' || code === 'not-a-file') return pageUrl || url
  return code === 'link-expired' ? pageUrl : undefined
}

/** Failures that will not change by trying again (DRM is never circumvented). */
const PERMANENT_ERRORS = new Set(['drm', 'unsupported', 'invalid-url', 'no-parts'])

export function isRetryable(item: DownloadItem): boolean {
  if (item.status === 'canceled') return true
  return item.status === 'failed' && !PERMANENT_ERRORS.has(item.error?.code ?? 'unknown')
}

export type PrimaryAction = 'pause' | 'resume' | 'retry' | 'open' | 'redownload' | 'details' | 'busy'

/** The one action that is always visible on a row. */
export function primaryAction(item: DownloadItem): PrimaryAction {
  switch (item.status) {
    case 'downloading':
    case 'queued':
    case 'probing':
      return 'pause'
    case 'paused':
      return 'resume'
    case 'failed':
      return isRetryable(item) ? 'retry' : 'details'
    case 'canceled':
      return 'retry'
    case 'completed':
      return item.fileMissing ? 'redownload' : 'open'
    case 'merging':
    case 'processing':
      return 'busy'
  }
}

/**
 * How many pieces a finished video lacks because its site did not have them. Also once its file is gone: downloaded again in the
 * same quality it would lack them again.
 */
export function lackedPieces(item: DownloadItem): number {
  return item.status === 'completed' ? (item.missingPieces ?? 0) : 0
}

/** Upper-case for technical tokens (file extensions): locale-independent, so "zip" never becomes "ZİP". */
export function upperToken(s: string): string {
  return s.toUpperCase()
}

export const can = {
  pause: (i: DownloadItem): boolean => i.status === 'downloading' || i.status === 'queued' || i.status === 'probing',
  resume: (i: DownloadItem): boolean => i.status === 'paused',
  cancel: (i: DownloadItem): boolean => isInProgress(i.status),
  retry: (i: DownloadItem): boolean => isRetryable(i),
  open: (i: DownloadItem): boolean => i.status === 'completed' && !i.fileMissing,
  showInFolder: (i: DownloadItem): boolean => !(i.status === 'completed' && i.fileMissing),
  /** There are details: why it failed, or what it lacks. */
  explain: (i: DownloadItem): boolean => i.status === 'failed' || lackedPieces(i) > 0,
  deleteFile: (i: DownloadItem): boolean => i.status === 'completed' && !i.fileMissing && !!i.filePath
}

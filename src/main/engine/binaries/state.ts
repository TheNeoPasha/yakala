/**
 * <userData>/bin/state.json — remembers versions (keyed by path + size + mtime so we do not spawn
 * every binary on every start), where yt-dlp came from, and when we last checked for updates.
 */
import { existsSync, readFileSync, renameSync, statSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

export interface VersionCacheEntry {
  size: number
  mtimeMs: number
  version: string
}

export interface BinState {
  v: 1
  lastUpdateCheck?: number
  /** Where the yt-dlp copy in <userData>/bin came from. */
  ytdlpOrigin?: 'bundled' | 'downloaded'
  versions: Record<string, VersionCacheEntry>
}

export function loadState(file: string): BinState {
  try {
    const j = JSON.parse(readFileSync(file, 'utf8')) as Partial<BinState>
    if (j && typeof j === 'object' && j.v === 1) {
      return {
        v: 1,
        lastUpdateCheck: typeof j.lastUpdateCheck === 'number' ? j.lastUpdateCheck : undefined,
        ytdlpOrigin: j.ytdlpOrigin === 'bundled' || j.ytdlpOrigin === 'downloaded' ? j.ytdlpOrigin : undefined,
        versions: j.versions && typeof j.versions === 'object' ? j.versions : {}
      }
    }
  } catch {
    /* missing or corrupt → fresh */
  }
  return { v: 1, versions: {} }
}

export function saveState(file: string, state: BinState): void {
  try {
    mkdirSync(dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(state, null, 2))
    renameSync(tmp, file)
  } catch {
    /* non-fatal */
  }
}

export function cachedVersion(state: BinState, path: string): string | undefined {
  const e = state.versions[path.toLowerCase()]
  if (!e || !existsSync(path)) return undefined
  try {
    const s = statSync(path)
    return s.size === e.size && Math.abs(s.mtimeMs - e.mtimeMs) < 1 ? e.version : undefined
  } catch {
    return undefined
  }
}

export function rememberVersion(state: BinState, path: string, version: string): void {
  try {
    const s = statSync(path)
    state.versions[path.toLowerCase()] = { size: s.size, mtimeMs: s.mtimeMs, version }
  } catch {
    /* ignore */
  }
}

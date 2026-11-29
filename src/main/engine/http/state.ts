/**
 * Resume state of an HTTP file download, stored opaquely in DownloadItem.engineState.
 */
import { isAbsolute } from 'node:path'
import { isPathInside } from '../../util/files'

export interface HttpStateRange {
  start: number
  end: number
  /** Next byte not yet on disk. */
  pos: number
}

export interface HttpState {
  engine: 'http'
  v: 1
  /** URL requested (redirects are followed again on resume — signed targets expire). */
  url: string
  finalUrl?: string
  partPath: string
  finalPath: string
  /** Total size; undefined when the server did not say. */
  size?: number
  etag?: string
  lastModified?: string
  /** false → the next start restarts from zero (no byte ranges / unknown size). */
  resumable: boolean
  /** Unfinished ranges (only meaningful when resumable). */
  segments: HttpStateRange[]
  /** Bytes already on disk, for the progress display. */
  downloaded: number
}

function str(v: unknown, max = 64 * 1024): string | undefined {
  return typeof v === 'string' && v.length > 0 && v.length <= max ? v : undefined
}

/**
 * Validates persisted state. Paths must be absolute, inside `outputDir`, and the part file
 * must be `<finalPath>.part` — so a tampered state can never point us at foreign files.
 */
export function parseHttpState(raw: unknown, outputDir: string): HttpState | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const r = raw as Record<string, unknown>
  if (r.engine !== 'http' || r.v !== 1) return undefined
  const url = str(r.url)
  const partPath = str(r.partPath, 4096)
  const finalPath = str(r.finalPath, 4096)
  if (!url || !partPath || !finalPath) return undefined
  if (!isAbsolute(finalPath) || partPath !== `${finalPath}.part`) return undefined
  if (!isPathInside(finalPath, outputDir) || finalPath === outputDir) return undefined
  const size = r.size === undefined ? undefined : Number.isSafeInteger(r.size) && (r.size as number) >= 0 ? (r.size as number) : null
  if (size === null) return undefined
  const resumable = r.resumable === true && size !== undefined
  const downloaded = Number.isSafeInteger(r.downloaded) && (r.downloaded as number) >= 0 ? (r.downloaded as number) : 0
  return {
    engine: 'http',
    v: 1,
    url,
    finalUrl: str(r.finalUrl),
    partPath,
    finalPath,
    size,
    etag: str(r.etag, 1024),
    lastModified: str(r.lastModified, 256),
    resumable,
    segments: Array.isArray(r.segments) ? (r.segments as HttpStateRange[]) : [],
    downloaded: size !== undefined ? Math.min(downloaded, size) : downloaded
  }
}

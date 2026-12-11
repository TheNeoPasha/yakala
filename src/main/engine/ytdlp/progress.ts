/**
 * Machine-readable yt-dlp output → one overall DownloadProgress across all parts. Pure.
 *
 * We make yt-dlp print only JSON markers (see PROGRESS_ARGS):
 *   YKF {…}            before_dl: the chosen format (ids, ext, size, live flag)
 *   YKRF […]           before_dl: requested_formats (the parts of a merge; [] for one format)
 *   YKP "<fid>" {…}    download progress of the part with format id <fid>
 *   YKPP {…}           post-processor started/finished (Merger, ExtractAudio, …) — on stderr
 *   YKDONE "<path>"    after_move: the final file
 * JSON output of `%(…)j` is ASCII-only (\uXXXX escapes), so Unicode paths survive any console code page.
 */
import type { DownloadProgress } from '../../../shared/types'

export const PROGRESS_ARGS: readonly string[] = [
  '--newline',
  '--progress',
  '--progress-delta',
  '0.25',
  '--progress-template',
  'download:YKP %(info.format_id)j %(progress.{status,downloaded_bytes,total_bytes,total_bytes_estimate,speed,eta,elapsed,fragment_index,fragment_count})j',
  '--progress-template',
  'postprocess:YKPP %(progress.{status,postprocessor})j',
  '--print',
  'before_dl:YKF %(.{id,title,format_id,ext,protocol,manifest_url,filesize,filesize_approx,tbr,duration,vcodec,acodec,width,height,fps,is_live,live_status})j',
  '--print',
  'before_dl:YKRF %(requested_formats.:.{format_id,ext,protocol,manifest_url,vcodec,acodec,filesize,filesize_approx,tbr,width,height})j',
  '--print',
  'after_move:YKDONE %(filepath)j'
]

export interface FormatInfo {
  id?: string
  title?: string
  format_id?: string
  ext?: string
  protocol?: string | null
  manifest_url?: string | null
  filesize?: number | null
  filesize_approx?: number | null
  tbr?: number | null
  duration?: number | null
  vcodec?: string | null
  acodec?: string | null
  width?: number | null
  height?: number | null
  fps?: number | null
  is_live?: boolean | null
  live_status?: string | null
}

export interface ProgressInfo {
  status?: string
  downloaded_bytes?: number | null
  total_bytes?: number | null
  total_bytes_estimate?: number | null
  speed?: number | null
  eta?: number | null
  elapsed?: number | null
  fragment_index?: number | null
  fragment_count?: number | null
}

export type YtEvent =
  | { type: 'format'; info: FormatInfo }
  | { type: 'parts'; parts: FormatInfo[] }
  | { type: 'progress'; formatId: string | null; p: ProgressInfo }
  | { type: 'postprocess'; status: string; pp: string }
  | { type: 'done'; path: string }
  | { type: 'line'; line: string }

function parseJson<T>(s: string): T | undefined {
  try {
    return JSON.parse(s) as T
  } catch {
    return undefined
  }
}

/** One output line → event. Unknown lines become `{type:'line'}` (warnings, errors, info). */
export function parseLine(raw: string): YtEvent {
  // BreaklineStatusPrinter prefixes "N: " when several progress lines are active.
  const line = raw.replace(/^\d{1,2}: (?=YK)/, '')
  let m = /^YKP (\S+) (\{.*\})\s*$/.exec(line)
  if (m) {
    const id = m[1] === 'NA' || m[1] === 'null' ? null : (parseJson<string>(m[1]) ?? m[1])
    const p = parseJson<ProgressInfo>(m[2])
    if (p) return { type: 'progress', formatId: typeof id === 'string' ? id : id === null ? null : String(id), p }
  }
  m = /^YKPP (\{.*\})\s*$/.exec(line)
  if (m) {
    const j = parseJson<{ status?: string; postprocessor?: string }>(m[1])
    if (j) return { type: 'postprocess', status: String(j.status ?? ''), pp: String(j.postprocessor ?? '') }
  }
  m = /^YKF (\{.*\})\s*$/.exec(line)
  if (m) {
    const info = parseJson<FormatInfo>(m[1])
    if (info) return { type: 'format', info }
  }
  m = /^YKRF (.*)$/.exec(line)
  if (m) {
    const parts = parseJson<FormatInfo[]>(m[1].trim())
    return { type: 'parts', parts: Array.isArray(parts) ? parts.filter((x) => x && typeof x === 'object') : [] }
  }
  m = /^YKDONE (.+)$/.exec(line)
  if (m) {
    const p = parseJson<string>(m[1].trim())
    if (typeof p === 'string' && p) return { type: 'done', path: p }
    const bare = m[1].trim()
    if (bare && bare !== 'NA') return { type: 'done', path: bare }
  }
  return { type: 'line', line: raw }
}

/* ------------------------------------------------------------------------------------ */
/* Tracker                                                                                */
/* ------------------------------------------------------------------------------------ */

interface Part {
  id: string
  hasVideo: boolean
  /** expected bytes (exact or estimate) */
  size?: number
  approx: boolean
  /** estimate from the format metadata (filesize_approx / tbr × duration), kept as a floor */
  metaSize?: number
  downloaded: number
  total?: number
  done: boolean
}

const pos = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined)

function expectedSize(f: FormatInfo, duration?: number): { size?: number; approx: boolean } {
  const exact = pos(f.filesize)
  if (exact) return { size: exact, approx: false }
  const approx = pos(f.filesize_approx)
  if (approx) return { size: approx, approx: true }
  const tbr = pos(f.tbr)
  if (tbr && duration) return { size: Math.round(tbr * duration * 125), approx: true }
  // HLS audio renditions rarely declare a bitrate; ~128 kbps keeps the video/audio weighting sane.
  if (f.vcodec === 'none' && duration) return { size: Math.round(128 * duration * 125), approx: true }
  return { approx: true }
}

export type TrackerStatus = 'downloading' | 'merging' | 'processing'

export interface TrackerUpdate {
  progress: DownloadProgress
  status: TrackerStatus
}

/**
 * Aggregates per-part progress into one overall snapshot. Feed it parsed events; it returns a
 * new snapshot whenever something visible changed.
 */
export class ProgressTracker {
  private parts: Part[] = []
  private current = -1
  private status: TrackerStatus = 'downloading'
  private stage: DownloadProgress['stage']
  private speed?: number
  private eta?: number
  private fragments?: { done: number; total: number }
  private duration?: number
  private finishedDownload = false
  info?: FormatInfo
  finalPath?: string

  /** `smoothing`: EMA factor for the speed (0..1, higher = more reactive). */
  constructor(private readonly opts: { smoothing?: number } = {}) {}

  handle(ev: YtEvent): TrackerUpdate | undefined {
    switch (ev.type) {
      case 'format': {
        this.info = ev.info
        this.duration = pos(ev.info.duration)
        if (!this.parts.length) this.setParts([ev.info])
        return undefined
      }
      case 'parts': {
        if (ev.parts.length) this.setParts(ev.parts)
        return undefined
      }
      case 'progress':
        return this.onProgress(ev.formatId, ev.p)
      case 'postprocess': {
        if (ev.status !== 'started') return undefined
        if (ev.pp === 'MoveFiles') return undefined
        const merging = ev.pp === 'Merger'
        // Some PPs run before the download (SubtitlesConvertor is a before_dl PP): only a PP that
        // starts after every part finished (or the Merger) means the download phase is over.
        const downloadOver = merging || (this.current >= 0 && this.parts.every((p) => p.done))
        if (!downloadOver) return undefined
        const next: TrackerStatus = merging ? 'merging' : 'processing'
        if (this.status === next && this.stage === (merging ? 'merge' : 'post')) return undefined
        this.status = next
        this.stage = merging ? 'merge' : 'post'
        this.finishedDownload = true
        for (const p of this.parts) p.done = true
        this.speed = undefined
        this.eta = undefined
        this.fragments = undefined
        return this.snapshot()
      }
      case 'done':
        this.finalPath = ev.path
        return undefined
      default:
        return undefined
    }
  }

  private setParts(list: FormatInfo[]): void {
    const duration = this.duration ?? pos(this.info?.duration)
    const keep = new Map(this.parts.map((p) => [p.id, p]))
    this.parts = list.map((f, i) => {
      const id = String(f.format_id ?? `#${i}`)
      const prev = keep.get(id)
      const { size, approx } = expectedSize(f, duration)
      return (
        prev ?? {
          id,
          hasVideo: !!f.vcodec && f.vcodec !== 'none',
          size,
          approx,
          metaSize: approx ? size : undefined,
          downloaded: 0,
          done: false
        }
      )
    })
  }

  private onProgress(formatId: string | null, p: ProgressInfo): TrackerUpdate | undefined {
    if (this.finishedDownload) return undefined
    // "<v>+<a>" = the merged file itself was already there (resume after the merge finished)
    if (formatId && formatId.includes('+') && p.status === 'finished' && this.parts.length > 1) {
      for (const part of this.parts) part.done = true
      this.current = this.parts.length - 1
      return this.snapshot()
    }
    let idx = formatId ? this.parts.findIndex((x) => x.id === formatId) : -1
    if (idx < 0) {
      // Subtitle / thumbnail downloads report progress too (format id "NA"); ignore those.
      if (formatId === null || this.parts.length) return undefined
      this.parts.push({ id: formatId, hasVideo: true, approx: true, downloaded: 0, done: false })
      idx = 0
    }
    const part = this.parts[idx]
    this.current = idx
    const total = pos(p.total_bytes) ?? pos(p.total_bytes_estimate)
    if (total) {
      part.total = total
      if (pos(p.total_bytes)) {
        part.size = total
        part.approx = false
      } else if (!part.size || part.approx) {
        // Fragment downloads start with absurd estimates (= bytes so far): never go below the metadata guess.
        part.size = Math.max(total, part.metaSize ?? 0, part.downloaded)
      }
    }
    const downloaded = pos(p.downloaded_bytes) ?? 0
    part.downloaded = Math.max(downloaded, p.status === 'finished' ? (part.total ?? downloaded) : 0)
    if (p.status === 'finished') {
      part.done = true
      if (!part.size || part.approx) part.size = part.downloaded || part.size
      part.approx = false
      this.speed = undefined
      this.eta = undefined
      this.fragments = undefined
    } else {
      const s = pos(p.speed)
      const alpha = this.opts.smoothing ?? 0.35
      if (s) this.speed = this.speed ? this.speed + alpha * (s - this.speed) : s
      const fi = pos(p.fragment_index)
      const fc = pos(p.fragment_count)
      this.fragments = fi && fc ? { done: Math.min(fi, fc), total: fc } : undefined
      this.eta = pos(p.eta)
    }
    this.stage = part.hasVideo ? 'video' : 'audio'
    this.status = 'downloading'
    return this.snapshot()
  }

  get partCount(): number {
    return this.parts.length
  }

  /** The same download starts over (a part that needs a piece more). */
  restart(): void {
    this.parts = []
    this.current = -1
    this.status = 'downloading'
    this.stage = undefined
    this.finishedDownload = false
    this.finalPath = undefined
  }

  snapshot(): TrackerUpdate {
    const parts = this.parts
    const known = parts.filter((p) => p.size)
    const avg = known.length ? known.reduce((n, p) => n + (p.size ?? 0), 0) / known.length : 0
    let downloaded = 0
    let total = 0
    let approx = false
    let weighted = 0
    let weights = 0
    parts.forEach((p, i) => {
      const size = p.size ?? (avg || undefined)
      const done = p.done ? (p.size ?? p.downloaded) : p.downloaded
      downloaded += done
      if (size) total += Math.max(size, done)
      approx ||= p.approx || !p.size
      // weight by size when known (else the average / equal weights)
      const w = size ?? 1
      let frac = 0
      if (p.done || this.finishedDownload) frac = 1
      else if (p.size) frac = Math.min(1, p.downloaded / p.size)
      else if (i === this.current && this.fragments) frac = this.fragments.done / this.fragments.total
      weighted += w * frac
      weights += w
    })
    const percent = weights > 0 ? Math.max(0, Math.min(100, (weighted / weights) * 100)) : undefined

    const progress: DownloadProgress = {
      downloadedBytes: Math.round(downloaded),
      totalBytes: total > 0 ? Math.round(total) : undefined,
      totalApprox: total > 0 ? approx || undefined : undefined,
      percent: percent === undefined ? undefined : Math.round(percent * 10) / 10,
      speed: this.speed ? Math.round(this.speed) : undefined,
      eta: undefined,
      stage: this.stage,
      partIndex: this.current >= 0 && parts.length ? this.current + 1 : undefined,
      partCount: parts.length || undefined,
      fragments: this.fragments
    }
    if (!this.finishedDownload) {
      if (this.speed && total > downloaded) progress.eta = Math.round((total - downloaded) / this.speed)
      else if (this.eta !== undefined) progress.eta = this.eta
    }
    return { progress, status: this.status }
  }
}

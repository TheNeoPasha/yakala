/** Test doubles around the engine facade: limiter, callback recorder, fake HttpEngine, item factory. */
import { join } from 'node:path'
import type { DownloadItem, DownloadProgress, DownloadRequest, Settings } from '../../../src/shared/types'
import { DEFAULT_SETTINGS } from '../../../src/shared/constants'
import type { HttpEngine, HttpProbeResult, RateLimiter, TaskCallbacks } from '../../../src/main/contracts'
import { createLogger, nullLogger } from '../../../src/main/util/logger'

export const testLog = process.env.YAKALA_TEST_LOG ? createLogger({ debug: true }) : nullLogger

export function settings(patch: Partial<Settings> = {}): Settings {
  return { ...DEFAULT_SETTINGS, downloadDir: '', ...patch }
}

export function fakeLimiter(limit = 0): RateLimiter & { acquired: number; released: number } {
  const l = {
    limit,
    consumers: 0,
    acquired: 0,
    released: 0,
    setLimit(b: number) {
      l.limit = b
    },
    take: async () => {},
    acquire() {
      l.acquired++
      l.consumers++
      return {
        share: () => (l.limit ? Math.floor(l.limit / Math.max(1, l.consumers)) : 0),
        release: () => {
          l.released++
          l.consumers--
        }
      }
    }
  }
  return l
}

export interface Recorder extends TaskCallbacks {
  progress: DownloadProgress[]
  statuses: string[]
  meta: Array<Record<string, unknown>>
  engineState?: Record<string, unknown>
  logs: string[]
  last(): DownloadProgress | undefined
}

export function recorder(onProgress?: (p: DownloadProgress) => void): Recorder {
  const r: Recorder = {
    progress: [],
    statuses: [],
    meta: [],
    logs: [],
    onProgress(p) {
      r.progress.push(p)
      onProgress?.(p)
    },
    onStatus(s) {
      r.statuses.push(s)
    },
    onMeta(m) {
      r.meta.push(m)
    },
    onEngineState(s) {
      r.engineState = s
    },
    onLog(l) {
      r.logs.push(l)
    },
    last: () => r.progress[r.progress.length - 1]
  }
  return r
}

let n = 0
export function mediaItem(req: Partial<DownloadRequest> & { url: string }, outputDir: string, extra: Partial<DownloadItem> = {}): DownloadItem {
  n++
  const now = Date.now()
  return {
    id: `t${n}-${now}`,
    kind: 'media',
    status: 'queued',
    request: { source: 'app', ...req },
    title: req.title ?? 'test',
    outputDir,
    progress: { downloadedBytes: 0 },
    createdAt: now,
    updatedAt: now,
    ...extra
  }
}

/** Minimal HttpEngine stand-in: classifies by extension like the real pre-probe does. */
export function fakeHttpEngine(): HttpEngine & { probes: string[] } {
  const probes: string[] = []
  return {
    probes,
    async probe(url): Promise<HttpProbeResult> {
      probes.push(url)
      const p = new URL(url).pathname.toLowerCase()
      if (p.endsWith('.m3u8')) return { status: 200, finalUrl: url, contentType: 'application/vnd.apple.mpegurl', isFile: false, manifest: 'hls', isHtml: false }
      if (p.endsWith('.mpd')) return { status: 200, finalUrl: url, contentType: 'application/dash+xml', isFile: false, manifest: 'dash', isHtml: false }
      if (/\.(mp4|zip|exe|pdf)$/.test(p)) {
        const filename = p.split('/').pop() ?? 'file'
        return { status: 200, finalUrl: url, contentType: 'video/mp4', isFile: true, isHtml: false, file: { url, filename, size: 1234, resumable: true } }
      }
      if (p.endsWith('.html')) return { status: 200, finalUrl: url, contentType: 'text/html', isFile: false, isHtml: true }
      return { status: 404, finalUrl: url, isFile: false, isHtml: false }
    },
    start() {
      throw new Error('fake http engine: start not supported')
    },
    async discard() {},
    async dispose() {}
  }
}

export function outDir(base: string, name: string): string {
  return join(base, name)
}

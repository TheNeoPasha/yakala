/**
 * HTTP file engine — IDM-class multi-connection downloader for direct files.
 *
 *   probe()   GET Range: bytes=0-0 → file / HTML / HLS-DASH manifest, size, name, ranges
 *   start()   multi-connection with dynamic segmentation, resumable through engineState
 *   discard() deletes the .part of a non-running item
 */
import { EngineError, type CreateHttpEngine, type DownloadTask, type HttpEngine, type Logger } from '../../contracts'
import { isPathInside } from '../../util/files'
import { removeFile } from './fsops'
import { HostCaps } from './hostcaps'
import { Dispatchers } from './net'
import { probeHttp } from './probe'
import { parseHttpState } from './state'
import { DEFAULT_HTTP_TUNING, HttpDownloadTask, type HttpTuning } from './task'

export { DEFAULT_USER_AGENT, cookieHeaderFor } from './headers'
export { DEFAULT_HTTP_TUNING, type HttpTuning } from './task'

function failedTask(err: EngineError): DownloadTask {
  const done = Promise.reject(err)
  done.catch(() => undefined)
  return { done, pause: async () => undefined, cancel: async () => undefined }
}

/** Same as createHttpEngine, with tunable timings (used by tests). */
export function createHttpEngineWith(opts: { log: Logger; tempDir: string }, tuning: Partial<HttpTuning> = {}): HttpEngine {
  const log = opts.log.child('http')
  const t: HttpTuning = { ...DEFAULT_HTTP_TUNING, ...tuning }
  const dispatchers = new Dispatchers()
  const hostCaps = new HostCaps(t.hostCapMs)
  const running = new Map<string, HttpDownloadTask>()
  let disposed = false

  return {
    probe(url, probeOpts = {}) {
      return probeHttp(url, probeOpts, dispatchers)
    },

    start(item, ctx, cb) {
      if (disposed) return failedTask(new EngineError('unknown', 'The download engine is shutting down'))
      if (running.has(item.id)) return failedTask(new EngineError('unknown', 'This download is already running'))
      const task: HttpDownloadTask = new HttpDownloadTask(item, ctx, cb, {
        log: log.child(item.id.slice(0, 8)),
        dispatchers,
        tuning: t,
        hostCaps,
        onSettled: () => {
          if (running.get(item.id) === task) running.delete(item.id)
        }
      })
      running.set(item.id, task)
      return task
    },

    async discard(item) {
      if (running.has(item.id)) {
        log.warn(`discard ignored for ${item.id}: the download is running`)
        return
      }
      const paths = new Set<string>()
      const state = parseHttpState(item.engineState, item.outputDir)
      if (state) paths.add(state.partPath)
      if (item.filePath && item.status !== 'completed') paths.add(`${item.filePath}.part`)
      for (const p of paths) {
        if (!p.toLowerCase().endsWith('.part') || !isPathInside(p, item.outputDir)) continue
        await removeFile(p)
      }
    },

    async dispose() {
      disposed = true
      await Promise.allSettled([...running.values()].map((task) => task.pause()))
      await dispatchers.close()
    }
  }
}

export const createHttpEngine: CreateHttpEngine = (opts) => createHttpEngineWith(opts)

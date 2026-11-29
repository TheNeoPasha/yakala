/**
 * Engine facade logic (exported through src/main/engine/index.ts as createEngine).
 *
 * probe:  invalid URL → error · force file → HTTP · known media host → yt-dlp ·
 *         else HTTP pre-probe (8 s): file → file, manifest/HTML/error → yt-dlp ·
 *         yt-dlp "unsupported" + sniffed candidates → try them (HLS/DASH first, then the largest video) ·
 *         DRM reported honestly, never circumvented.
 * start:  kind 'file' → HttpEngine, 'media' → yt-dlp task.
 */
import type { DownloadItem, EngineStatus, FileInfo, MediaCandidate, ProbeRequest, ProbeResult, Settings } from '../../../shared/types'
import {
  EngineError,
  type CreateHttpEngine,
  type DownloadTask,
  type Engine,
  type EngineOptions,
  type HttpEngine,
  type HttpProbeResult,
  type StartContext,
  type TaskCallbacks
} from '../../contracts'
import { sanitizeFileName, splitExt } from '../../util/files'
import { isHttpUrl, isKnownMediaHost, siteNameFromUrl } from '../../util/url'
import { createBinaries, type Binaries } from '../binaries'
import type { EngineFetch } from '../binaries/fetcher'
import type { DownloadPlan } from './args'
import { deleteCookieFilesSync, sweepCookieFiles } from './cookies'
import { createMediaTask, idSet, parseMediaState } from './download'
import { isDrmHost } from './errors'
import { deleteOwnedFiles, folderKey } from './files'
import { createInfoJsonStore } from './infojson'
import { probeWithYtDlp, type YtProbeInput } from './probe'
import { buildMedia, isGenericTitle, planForFormat, type BuildResult, type QualityPlan } from './qualities'
import type { YtInfo } from './types'

/** What the shell adds to EngineOptions for the engine's own downloads (setup and updates of yt-dlp, FFmpeg, deno). */
export interface EngineNetOptions {
  /** Their network: the app hands over Chromium's (binaries/chromium-net.ts); default Node's fetch. */
  netFetch?: EngineFetch
  /** The proxy setting as it is now (setup downloads; an update goes by the settings it is given). */
  proxy?: () => string | undefined
}

/** The engine as the shell gets it: Engine (contracts.ts) and what a Windows session end needs. */
export interface AppEngine extends Engine {
  /**
   * For a Windows shutdown, restart or sign-out, when before-quit and dispose() never run and the
   * process may end before any await resolves: deletes at once, synchronously, the temporary files
   * with the video details (yk-info-*) and the browser's cookies (yk-cookies-*), also those running
   * probes and downloads use. Nothing else is stopped (the session ends the processes). Never
   * throws; a file still open stays for the next start's sweep.
   */
  disposeSync(): void
}

export interface EngineDeps {
  /** A ready HttpEngine (tests). */
  httpEngine?: HttpEngine
  /** Factory for the real HttpEngine (index.ts passes createHttpEngine from ./http). */
  createHttpEngine?: CreateHttpEngine
  /** Override the binaries manager (tests). */
  binaries?: Binaries
  /** Pre-probe timeout (ms) for unknown hosts. */
  httpProbeTimeoutMs?: number
}

const HTTP_PROBE_TIMEOUT = 8000
const CACHE_TTL = 6 * 3600_000
const CACHE_MAX = 300
const CONTAINERS: Settings['container'][] = ['auto', 'mp4', 'mkv']

interface CacheEntry {
  at: number
  plans: Record<Settings['container'], Record<string, QualityPlan>>
  formats: BuildResult['formats']
}

function cacheKey(url: string | undefined): string | undefined {
  if (!url) return undefined
  try {
    const u = new URL(url.trim())
    u.hash = ''
    return u.toString()
  } catch {
    return undefined
  }
}

/** Generic file names from CDNs: use the page title instead when we have one. */
function withTitle(file: FileInfo, titleHint: string | undefined): FileInfo {
  const hint = titleHint?.trim()
  if (!hint) return file
  const [stem, ext] = splitExt(file.filename)
  if (!isGenericTitle(stem) && !/^(download|file|video|media|get|stream|play)$/i.test(stem)) return file
  const name = sanitizeFileName(hint, 150)
  return { ...file, filename: ext ? `${name}.${ext}` : name }
}

function rankCandidate(c: MediaCandidate): number {
  if (c.kind === 'hls' || c.kind === 'dash') return 0
  if (c.kind === 'video') return 1
  if (c.kind === 'audio') return 2
  return 3
}

export function orderCandidates(list: readonly MediaCandidate[] | undefined, max = 6): MediaCandidate[] {
  const seen = new Set<string>()
  return (list ?? [])
    .filter((c) => c && typeof c.url === 'string' && isHttpUrl(c.url) && !seen.has(c.url) && seen.add(c.url))
    .sort((a, b) => rankCandidate(a) - rankCandidate(b) || (b.size ?? 0) - (a.size ?? 0) || (b.height ?? 0) - (a.height ?? 0))
    .slice(0, max)
}

function failedTask(err: EngineError): DownloadTask {
  const done = Promise.reject(err)
  done.catch(() => {})
  return { done, pause: async () => {}, cancel: async () => {} }
}

export function createEngineWith(opts: EngineOptions & EngineNetOptions, deps: EngineDeps = {}): AppEngine {
  const log = opts.log
  const binaries =
    deps.binaries ??
    createBinaries({
      userDataDir: opts.userDataDir,
      bundledBinDir: opts.bundledBinDir,
      tempDir: opts.tempDir,
      log: log.child('bin'),
      nodeRuntime: opts.nodeRuntime,
      fetch: opts.netFetch,
      proxy: opts.proxy
    })
  let http: HttpEngine | undefined = deps.httpEngine
  let httpFailed = false
  const getHttp = (): HttpEngine | undefined => {
    if (http || httpFailed || !deps.createHttpEngine) return http
    try {
      http = deps.createHttpEngine({ log: log.child('http'), tempDir: opts.tempDir })
    } catch (err) {
      httpFailed = true
      log.error('HTTP engine could not be created', err)
    }
    return http
  }

  const tasks = new Set<DownloadTask>()
  const cache = new Map<string, CacheEntry>()
  /** The probes' info JSON, so a download starts without extracting the page again (infojson.ts). */
  const infoJson = createInfoJsonStore(opts.tempDir)
  const reservations = new Map<string, Set<string>>()
  /** Aborted by dispose(): running probes are killed on app quit, not orphaned. */
  const lifetime = new AbortController()

  /* ---------------- probe cache (plans for start()) ---------------- */

  function remember(urls: Array<string | undefined>, json: YtInfo | undefined, build: BuildResult | undefined, settings: Settings): void {
    if (!build) return
    const plans = {} as CacheEntry['plans']
    for (const c of CONTAINERS) plans[c] = c === settings.container || !json ? build.plans : buildMedia(json, { ...settings, container: c }).plans
    const entry: CacheEntry = { at: Date.now(), plans, formats: build.formats }
    for (const u of urls) {
      const k = cacheKey(u)
      if (k) {
        cache.delete(k)
        cache.set(k, entry)
      }
    }
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string)
  }

  function cachedPlan(item: DownloadItem, ctx: StartContext): DownloadPlan | undefined {
    for (const u of [item.request.url, item.request.pageUrl]) {
      const k = cacheKey(u)
      const e = k ? cache.get(k) : undefined
      if (!e || Date.now() - e.at > CACHE_TTL) continue
      const q = item.request.qualityId ?? 'best'
      const p = q.startsWith('fmt:') ? planForFormat(e.formats, q.slice(4), ctx.settings) : e.plans[ctx.settings.container]?.[q]
      if (p) return { ext: p.ext, extractAudio: p.extractAudio, merge: p.merge }
    }
    return undefined
  }

  /**
   * Plan for the first start of a media item: from the probe cache, else — when the user picked
   * a concrete row in the picker (formatSelector), e.g. queued before an app restart — from a
   * fresh probe, because the container shown in the picker must be what we produce. Presets
   * without a selector (playlist items, quick downloads) use yt-dlp's own decisions instead of
   * paying a second extraction per item.
   */
  async function planFor(item: DownloadItem, ctx: StartContext, signal: AbortSignal): Promise<DownloadPlan | undefined> {
    const hit = cachedPlan(item, ctx)
    if (hit || !item.request.formatSelector) return hit
    const r = await ytProbe({
      url: item.request.url,
      settings: ctx.settings,
      headers: item.request.headers,
      cookies: ctx.cookies,
      pageUrl: item.request.pageUrl,
      titleHint: item.title,
      noPlaylist: true,
      signal
    })
    if (r.type === 'error') log.info(`no plan for ${item.id}: ${r.error.code}`)
    return cachedPlan(item, ctx)
  }

  /* ---------------- yt-dlp probing ---------------- */

  async function ytProbe(input: YtProbeInput): Promise<ProbeResult> {
    const signal = input.signal ? AbortSignal.any([input.signal, lifetime.signal]) : lifetime.signal
    const out = await probeWithYtDlp({ binaries, log: log.child('probe'), tempDir: opts.tempDir }, { ...input, signal })
    if (out.result.type === 'video' || (out.result.type === 'playlist' && out.result.video)) {
      const info = out.result.type === 'video' ? out.result.info : out.result.video
      remember([input.url, info?.url, info?.webpageUrl], out.json, out.build, input.settings)
      // Written before the result goes out: the queue may start the download right away.
      if (out.infoJson) await infoJson.put([input.url, info?.url, info?.webpageUrl], out.infoJson).catch((err) => log.debug('info JSON not kept', err instanceof Error ? err.message : err))
    }
    return out.result
  }

  async function httpProbe(url: string, req: ProbeRequest, settings: Settings, signal?: AbortSignal): Promise<HttpProbeResult | undefined> {
    const h = getHttp()
    if (!h) return undefined
    try {
      return await h.probe(url, {
        headers: req.headers,
        cookies: req.cookies,
        proxy: settings.proxy || undefined,
        signal,
        timeoutMs: deps.httpProbeTimeoutMs ?? HTTP_PROBE_TIMEOUT
      })
    } catch (err) {
      log.debug('HTTP pre-probe failed', err instanceof Error ? err.message : err)
      return undefined
    }
  }

  async function tryCandidates(req: ProbeRequest, settings: Settings, signal?: AbortSignal): Promise<ProbeResult | undefined> {
    const candidates = orderCandidates(req.candidates)
    // Reasons worth reporting over the page's own error when no candidate works (DRM, a live stream).
    let notable: ProbeResult | undefined
    for (const c of candidates) {
      if (signal?.aborted) return undefined
      const headers: Record<string, string> = { ...(req.headers ?? {}), ...(c.headers ?? {}) }
      if (req.pageUrl && !Object.keys(headers).some((k) => k.toLowerCase() === 'referer')) headers.Referer = req.pageUrl
      const asMedia = async (): Promise<ProbeResult | undefined> => {
        const r = await ytProbe({
          url: c.url,
          settings,
          headers,
          cookies: req.cookies,
          pageUrl: req.pageUrl,
          titleHint: req.titleHint,
          noPlaylist: true,
          signal
        })
        if (r.type === 'video') {
          const info = { ...r.info, url: c.url, headers: { ...headers, ...(r.info.headers ?? {}) } }
          if (req.pageUrl) {
            info.webpageUrl = req.pageUrl
            info.site = siteNameFromUrl(req.pageUrl) || info.site
          }
          return { type: 'video', info, fromCandidates: true }
        }
        if (r.type === 'error' && (r.error.code === 'drm' || (r.error.code === 'live' && !notable))) notable = r
        return undefined
      }
      if (c.kind === 'hls' || c.kind === 'dash') {
        const r = await asMedia()
        if (r) return r
        continue
      }
      const hp = await httpProbe(c.url, { ...req, headers }, settings, signal)
      if (hp?.isFile && hp.file) {
        // The sniffed stream may only be served with the browser's Referer/Origin: hand them on.
        const file = withTitle(hp.file, req.titleHint)
        return { type: 'file', file: Object.keys(headers).length ? { ...file, headers } : file, fromCandidates: true }
      }
      const r = await asMedia()
      if (r) return r
    }
    return notable
  }

  /* ---------------- Engine ---------------- */

  const engine: AppEngine = {
    async init(onStatus) {
      void sweepCookieFiles(opts.tempDir)
      void infoJson.sweepFiles()
      return binaries.init(onStatus)
    },

    getStatus(): EngineStatus {
      return binaries.getStatus()
    },

    update(settings, onStatus) {
      return binaries.update(settings, onStatus)
    },

    async probe(req, settings, signal) {
      const t0 = Date.now()
      const url = typeof req?.url === 'string' ? req.url.trim() : ''
      if (!isHttpUrl(url)) return { type: 'error', error: { code: 'invalid-url', message: 'Not a valid http(s) URL' } }
      const ytInput = (u: string): YtProbeInput => ({
        url: u,
        settings,
        headers: req.headers,
        cookies: req.cookies,
        pageUrl: req.pageUrl,
        titleHint: req.titleHint,
        noPlaylist: req.noPlaylist,
        signal
      })

      try {
        if (req.force === 'file') {
          const hp = await httpProbe(url, req, settings, signal)
          if (hp?.file) return { type: 'file', file: withTitle(hp.file, req.titleHint) }
          if (!getHttp()) return { type: 'error', error: { code: 'engine-missing', message: 'The file engine is not available' } }
          return { type: 'error', error: { code: hp && hp.status >= 400 ? 'not-found' : 'network', message: hp ? `HTTP ${hp.status}` : 'The file could not be reached' } }
        }

        if (req.force !== 'media' && !isKnownMediaHost(url)) {
          const hp = await httpProbe(url, req, settings, signal)
          if (hp?.isFile && hp.file && !hp.manifest) {
            log.info(`probe: direct file ${hp.file.filename} (${Date.now() - t0} ms)`)
            return { type: 'file', file: withTitle(hp.file, req.titleHint) }
          }
          // manifest, HTML page, HTTP error or no HTTP engine → yt-dlp (on the original URL: it follows redirects itself)
        }
        const result = await ytProbe(ytInput(url))

        // Whatever made yt-dlp fail on the page (unsupported, login wall …), the streams the browser
        // really played may still work — except for DRM, where sniffed previews would mislead, and a
        // live stream, whose sniffed streams are that same live stream.
        const fallback = result.type === 'error' && !['canceled', 'drm', 'live'].includes(result.error.code)
        if (fallback && req.candidates?.length) {
          const viaCandidates = await tryCandidates(req, settings, signal)
          if (viaCandidates) return viaCandidates
        }
        if (result.type === 'error' && result.error.code === 'unsupported' && isDrmHost(url)) {
          return { type: 'error', error: { code: 'drm', message: 'This service uses DRM protection', detail: result.error.detail } }
        }
        return result
      } catch (err) {
        log.error('probe failed', err)
        return { type: 'error', error: { code: 'unknown', message: err instanceof Error ? err.message : String(err) } }
      }
    },

    start(item: DownloadItem, ctx: StartContext, cb: TaskCallbacks): DownloadTask {
      if (item.kind === 'file') {
        const h = getHttp()
        if (!h) return failedTask(new EngineError('engine-missing', 'The file engine is not available'))
        return h.start(item, ctx, cb)
      }
      const task = createMediaTask(
        {
          binaries,
          log: log.child('dl'),
          tempDir: opts.tempDir,
          planFor,
          infoJson: (urls, fingerprint, formatIds) => infoJson.acquire(urls, fingerprint, formatIds),
          reserve: (dir, base) => {
            const k = folderKey(dir)
            const set = reservations.get(k) ?? new Set<string>()
            reservations.set(k, set)
            const b = base.toLowerCase()
            set.add(b)
            return () => {
              set.delete(b)
              if (!set.size) reservations.delete(k)
            }
          },
          reserved: (dir) => reservations.get(folderKey(dir)) ?? new Set<string>()
        },
        item,
        ctx,
        cb
      )
      tasks.add(task)
      void task.done.catch(() => {}).finally(() => tasks.delete(task))
      return task
    },

    async discard(item: DownloadItem) {
      if (item.kind === 'file') {
        await getHttp()?.discard(item)
        return
      }
      if (item.status === 'completed') return
      const st = parseMediaState(item.engineState)
      if (!st) return
      const removed = await deleteOwnedFiles(st.outputDir, st.base, item.filePath ? [item.filePath] : [], idSet(st))
      if (removed.length) log.info(`discarded ${removed.length} partial file(s) of ${item.id}`)
    },

    async dispose() {
      lifetime.abort()
      await Promise.allSettled([...tasks].map((t) => t.pause()))
      tasks.clear()
      await infoJson.dispose().catch(() => {})
      await http?.dispose().catch((err) => log.warn('HTTP engine dispose failed', err))
    },

    disposeSync() {
      infoJson.disposeSync()
      deleteCookieFilesSync(opts.tempDir)
    }
  }
  return engine
}


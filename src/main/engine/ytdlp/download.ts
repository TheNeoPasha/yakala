/**
 * The DownloadTask for media (yt-dlp + ffmpeg).
 *
 *  start   → frozen output base + selector in engineState (resume continues the same .part files)
 *  pause   → kill the process tree; partial files stay; done rejects EngineError('paused')
 *  cancel  → kill the process tree; delete only this download's files; done rejects 'canceled'
 *  failure → stderr mapped to an ErrorCode; the cookie file is always deleted
 */
import { access, mkdir, readdir, rm, stat } from 'node:fs/promises'
import { constants as fsConstants } from 'node:fs'
import { extname, join } from 'node:path'
import { youtubeConnections } from '../../../shared/constants'
import type { DownloadItem, ErrorCode } from '../../../shared/types'
import { EngineError, type DownloadTask, type Logger, type StartContext, type TaskCallbacks, type TaskResult } from '../../contracts'
import type { Binaries } from '../binaries'
import { isMediaFile, ONLY_MEDIA } from '../filetypes'
import { markFromInternet } from '../http/motw'
import { buildDownloadArgs, EXTRACTOR_ARGS, isExtendedPath, plainPath, resolveFormat, selectorIds, type DownloadPlan } from './args'
import { writeCookieFile, type CookieFile } from './cookies'
import { errorDetail, mapYtDlpError, redactUrls } from './errors'
import { decideBase, deleteOwnedFiles, listOwnedFiles, unavailableDrive } from './files'
import { sanitizeHeaders, withReferer } from './headers'
import { requestFingerprint, type InfoJsonLease } from './infojson'
import { parseLine, ProgressTracker, type TrackerStatus } from './progress'
import { run, type RunHandle, type RunResult } from './run'
import { downloadUrlFor, isYouTubeUrl } from './sites'

/**
 * How a YouTube download fetches its formats:
 *  - 'dashy': 10 MiB range fragments, -N of them at once (youtubeConnections), from the probe's info JSON;
 *  - 'plain': each format whole over one connection, the page extracted again (the first fallback);
 *  - 'ipv4':  'plain' over IPv4 only (the second; YouTube refuses some IPv6 ranges).
 * Each fallback is taken once, on HTTP 403 / 429 or fragments that could not be fetched, and kept in
 * engineState: a resumed download goes on as it went, because fragments appended to a .part file a
 * plain download wrote would corrupt it.
 */
export type YouTubeTransport = 'dashy' | 'plain' | 'ipv4'

export interface MediaEngineState {
  v: 1
  engine: 'ytdlp'
  outputDir: string
  base: string
  selector: string
  qualityId?: string
  plan?: DownloadPlan
  /** Format ids yt-dlp actually downloads (before_dl print) — bounds what cancel/discard may delete. */
  formatIds?: string[]
  /** YouTube only. A state without it was written before dashy: it goes on 'plain'. */
  yt?: YouTubeTransport
  createdAt: number
}

/** The next way to try after `t` failed (see YouTubeTransport). */
export function nextTransport(t: YouTubeTransport): YouTubeTransport | undefined {
  return t === 'dashy' ? 'plain' : t === 'plain' ? 'ipv4' : undefined
}

/**
 * The ERROR lines of a stderr tail. yt-dlp starts some messages with '\r' ("ERROR: \r[download] Got
 * error: HTTP Error 403 …"), which the line splitter cuts in two: such a line is joined to the next.
 */
export function errorLines(lines: readonly string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!/\bERROR:/.test(line)) continue
    out.push(/ERROR:$/.test(line) && i + 1 < lines.length ? `${line} ${lines[++i].trim()}` : line)
  }
  return out
}

/**
 * Why a YouTube run that got as far as downloading failed, when fewer connections or IPv4 may fix it:
 * HTTP 403 / 429, or fragments that could not be fetched. Undefined for anything else (disk full …).
 * Only the ERROR lines count: a warning (a subtitle refused with 429) is not why the run failed.
 */
export function transportFailure(lines: readonly string[]): string | undefined {
  const text = errorLines(lines).join('\n')
  if (/HTTP Error 403|403: Forbidden/i.test(text)) return 'HTTP 403'
  if (/HTTP Error 429|429: Too Many Requests/i.test(text)) return 'HTTP 429'
  if (/fragment \d+ not found|Giving up after \d+ fragment retries|unable to download (?:video data|fragment)|Did not get any data blocks|got 0 bytes|The downloaded file is empty/i.test(text)) return 'fragments'
  return undefined
}

/** Failures of this computer, not of the way a run fetched: no other way of fetching fixes them. */
const LOCAL_FAILURES: ReadonlySet<ErrorCode> = new Set<ErrorCode>(['disk-full', 'permission', 'engine-missing'])

export function parseMediaState(raw: unknown): MediaEngineState | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const s = raw as Partial<MediaEngineState>
  if (s.v !== 1 || s.engine !== 'ytdlp' || typeof s.outputDir !== 'string' || typeof s.base !== 'string' || !s.base || typeof s.selector !== 'string') {
    return undefined
  }
  const rawPlan = s.plan && typeof s.plan === 'object' ? s.plan : undefined
  const plan: DownloadPlan | undefined = rawPlan
    ? {
        ext: typeof rawPlan.ext === 'string' ? rawPlan.ext : undefined,
        extractAudio: typeof rawPlan.extractAudio === 'boolean' ? rawPlan.extractAudio : undefined,
        merge: rawPlan.merge === 'mp4' || rawPlan.merge === 'mkv' ? rawPlan.merge : undefined
      }
    : undefined
  return {
    v: 1,
    engine: 'ytdlp',
    outputDir: s.outputDir,
    base: s.base,
    selector: s.selector,
    qualityId: typeof s.qualityId === 'string' ? s.qualityId : undefined,
    plan,
    formatIds: Array.isArray(s.formatIds) ? s.formatIds.filter((x): x is string => typeof x === 'string').slice(0, 20) : undefined,
    yt: s.yt === 'dashy' || s.yt === 'plain' || s.yt === 'ipv4' ? s.yt : undefined,
    createdAt: typeof s.createdAt === 'number' ? s.createdAt : Date.now()
  }
}

/** Format ids recorded in the state (undefined → the generic f<id> pattern applies). */
export function idSet(state: MediaEngineState): ReadonlySet<string> | undefined {
  return state.formatIds?.length ? new Set(state.formatIds) : undefined
}

export interface MediaTaskDeps {
  binaries: Binaries
  log: Logger
  tempDir: string
  /** Facts from the probe (container, merge format, -x) for this item's quality, when known. */
  planFor?(item: DownloadItem, ctx: StartContext, signal: AbortSignal): Promise<DownloadPlan | undefined>
  /** The probe's info JSON for one of `urls`, when it was asked for the same way (requestFingerprint) and has `formatIds`; held by one run. */
  infoJson?(urls: ReadonlyArray<string | undefined>, fingerprint: string, formatIds: readonly string[]): InfoJsonLease | undefined
  /** In-process reservation of output bases, so two parallel downloads never share one. */
  reserve(dir: string, base: string): () => void
  reserved(dir: string): ReadonlySet<string>
  /** When a running yt-dlp is restarted for a new share of the speed limit (tests shorten it). */
  shareTiming?: ShareTiming
}

const MEDIA_EXT = /^\.(mp4|m4v|mkv|webm|mov|flv|3gp|ts|avi|ogv|m4a|mka|opus|ogg|oga|mp3|aac|flac|wav|weba|wma|aiff|alac)$/i
const THUMB_EMBED_FAILED = /Postprocessing: .*thumbnail embedding|EmbedThumbnail.*(?:error|failed)|Supported filetypes for thumbnail embedding/i

async function permissionError(e: unknown, dir: string): Promise<EngineError> {
  const code = (e as NodeJS.ErrnoException)?.code
  if (code === 'ENOSPC') return new EngineError('disk-full', 'Not enough disk space', dir)
  // An unplugged USB disk or a lost network drive is no permission problem: say which drive is gone.
  const drive = await unavailableDrive(dir)
  if (drive) return new EngineError('permission', `The drive ${drive} is not available`, `${dir}: ${code ?? String(e)}`)
  return new EngineError('permission', 'Cannot write to the download folder', `${dir}: ${code ?? String(e)}`)
}

/** Windows' limit for a folder (MAX_PATH less room for an 8.3 name); a file's is 260. */
const MAX_DIR_PATH = 248

/**
 * yt-dlp's last error is Windows refusing a path for its length: "[Errno 2] No such file or
 * directory: '<path>'", "[WinError 3] <localised words>: '<path>'" or "[WinError 206] …", naming
 * a plain (not extended-length) path of 248 characters or more. The path is Python's repr of it:
 * quoted, every backslash doubled.
 */
export function pathTooLong(lines: readonly string[]): boolean {
  const last = [...lines].reverse().find((l) => /\bERROR:/.test(l))
  const m = last ? /\[(?:Errno 2|WinError (?:3|206))\][^'"]*(['"])(.*)\1/.exec(last) : null
  if (!m) return false
  const path = m[2].replace(/\\\\/g, '\\').replace(/\\(['"])/g, '$1')
  return path.length >= MAX_DIR_PATH && /^(?:[A-Za-z]:\\|\\\\)/.test(path) && !isExtendedPath(path)
}

/* ------------------------------------------------------------------------------------ */
/* Following the speed limit                                                              */
/* ------------------------------------------------------------------------------------ */

/** How often a running yt-dlp asks the limiter for its share (cheap: no I/O). */
export const SHARE_POLL_MS = 500

export interface ShareTiming {
  /** A new share must hold this long before yt-dlp is restarted for it (a burst of changes → one restart). */
  settleMs: number
  /**
   * A run is never restarted sooner than this after its bytes began to flow: every restart costs
   * the start-up again (for YouTube the whole extraction), so each run moves the download on first.
   */
  minRunMs: number
}

export const SHARE_TIMING: ShareTiming = { settleMs: 1500, minRunMs: 5000 }

/** Smaller changes are not worth a restart (the start-up costs more than the difference). */
const SHARE_TOLERANCE = 0.05

/** Does a process running with `running` B/s (0 = unlimited) need a restart for `next`? */
export function shareChanged(running: number, next: number): boolean {
  if (running <= 0 || next <= 0) return running > 0 !== next > 0
  return Math.abs(next - running) / running >= SHARE_TOLERANCE
}

/**
 * yt-dlp only takes a speed limit on its command line (--limit-rate), so a running download
 * follows a new limit, or a new number of downloads sharing it, by being restarted: it continues
 * from its .part and fragment files, as after pause and resume. One follower per run decides
 * when. Pure: the caller passes the time.
 */
export class ShareFollower {
  private since: number | undefined

  constructor(
    /** The share this run was started with (0 = unlimited). */
    readonly running: number,
    /** When this run's bytes began to flow. */
    private readonly flowingSince: number,
    private readonly timing: ShareTiming = SHARE_TIMING
  ) {}

  /** Feeds the share the limiter gives now; true → restart the run with it. */
  update(next: number, now: number): boolean {
    if (!shareChanged(this.running, next)) {
      this.since = undefined
      return false
    }
    this.since ??= now
    return now - this.since >= this.timing.settleMs && now - this.flowingSince >= this.timing.minRunMs
  }
}

/** The finished media file: yt-dlp's after_move path, else the largest "<base>.<media ext>" we own. */
async function findFinalFile(dir: string, base: string, reported?: string): Promise<string | undefined> {
  if (reported) {
    try {
      const s = await stat(reported)
      if (s.isFile() && s.size > 0) return reported
    } catch {
      /* fall through */
    }
  }
  let best: { p: string; size: number } | undefined
  for (const p of await listOwnedFiles(dir, base)) {
    const name = p.slice(dir.length + 1)
    const rest = name.slice(base.length)
    if (rest.split('.').length !== 2 || !MEDIA_EXT.test(extname(name))) continue // "<base>.<ext>" only
    try {
      const s = await stat(p)
      if (s.isFile() && (!best || s.size > best.size)) best = { p, size: s.size }
    } catch {
      /* gone */
    }
  }
  return best?.p
}

/** The names in `dir` that start with "<base>.": taken before a run, to know later what it created. */
async function namesOf(dir: string, base: string): Promise<Set<string>> {
  try {
    return new Set((await readdir(dir)).filter((n) => n.startsWith(`${base}.`)))
  } catch {
    return new Set()
  }
}

/**
 * After a refusal: whatever this download's runs created under its base name ("<base>.url",
 * "<base>.f0.asx.part" …), which deleteOwnedFiles leaves alone because it only knows media. A file
 * that was there before (a user's own "Rapor.exe" next to a resumed "Rapor") is never touched.
 * Windows can briefly hold the handles of a process that was just killed: tried a few times.
 */
async function removeCreated(dir: string, base: string, before: ReadonlySet<string>, log: Logger): Promise<void> {
  for (const name of await namesOf(dir, base)) {
    if (before.has(name)) continue
    for (let attempt = 0; ; attempt++) {
      try {
        await rm(join(dir, name), { force: true })
        break
      } catch (e) {
        if (attempt >= 5) {
          log.warn(`could not remove the refused file ${name}`, e)
          break
        }
        await new Promise((r) => setTimeout(r, 150 * (attempt + 1)))
      }
    }
  }
}

/** After a fallback from fragments to whole formats, the fragment run's .ytdl and -Frag files are left over. */
async function removeFragmentLeftovers(dir: string, base: string, ids?: ReadonlySet<string>): Promise<void> {
  for (const p of await listOwnedFiles(dir, base, ids)) {
    if (/\.ytdl$|\.part-Frag\d+(?:\.part)?$/i.test(p)) await rm(p, { force: true }).catch(() => {})
  }
}

async function deleteThumbnails(dir: string, base: string): Promise<void> {
  for (const ext of ['webp', 'png', 'jpg', 'jpeg']) await rm(join(dir, `${base}.${ext}`), { force: true }).catch(() => {})
}

export function createMediaTask(deps: MediaTaskDeps, item: DownloadItem, ctx: StartContext, cb: TaskCallbacks): DownloadTask {
  const log = deps.log
  let stopReason: 'pause' | 'cancel' | null = null
  let handle: RunHandle | null = null
  let settled = false
  let state: MediaEngineState | undefined = parseMediaState(item.engineState)
  /** No state yet: the item's first start (a retry or a resume has one). */
  const firstStart = !state
  const planAbort = new AbortController()

  const execute = async (): Promise<TaskResult> => {
    // Taken first, before anything is awaited: downloads the manager starts together count each
    // other before any of them reads its share of the speed limit.
    const lease = ctx.limiter.acquire()
    let unreserve: () => void = () => {}
    let cookieFile: CookieFile | undefined
    let untrack: (() => void) | undefined
    let info: InfoJsonLease | undefined
    try {
      const bins = await deps.binaries.ready({ forDownload: true })
      if (stopReason) throw stopError()
      if (!bins.ytdlp) throw new EngineError('engine-missing', 'yt-dlp is not available')

      const outputDir = state?.outputDir ?? item.outputDir
      try {
        await mkdir(outputDir, { recursive: true })
        await access(outputDir, fsConstants.W_OK)
      } catch (e) {
        throw await permissionError(e, outputDir)
      }

      /* ---- output naming: decided once, reserved at once, then frozen in engineState ---- */
      const youtube = isYouTubeUrl(item.request.url)
      if (!state) {
        const base = decideBase(outputDir, item.request.filename, item.title || 'video', deps.reserved(outputDir))
        unreserve = deps.reserve(outputDir, base)
        const fmt = resolveFormat(item.request.qualityId, item.request.formatSelector, ctx.settings.container)
        const plan = await deps.planFor?.(item, ctx, planAbort.signal).catch(() => undefined)
        if (stopReason) throw stopError()
        state = {
          v: 1,
          engine: 'ytdlp',
          outputDir,
          base,
          selector: fmt.selector,
          qualityId: item.request.qualityId,
          plan,
          yt: youtube ? 'dashy' : undefined,
          createdAt: Date.now()
        }
      } else {
        unreserve = deps.reserve(outputDir, state.base)
      }
      const st = state
      // Begun before dashy existed: it goes on with whole formats (see YouTubeTransport).
      if (youtube && !st.yt) st.yt = 'plain'
      cb.onEngineState({ ...st })
      const before = await namesOf(st.outputDir, st.base)

      untrack = deps.binaries.track()
      // One tracker for every run: after a restart the parts it knows (sizes, finished ones) stay.
      const tracker = new ProgressTracker()
      let liveDetected = false
      // The local API (the AI connection) saves only media (filetypes.ts). yt-dlp keeps to its own
      // list of safe extensions, but that list has room for more than media (.asx, .url …): another
      // kind is refused as soon as yt-dlp says what it is about to write, and again on the finished file.
      const refuses = (name: string): boolean => item.request.source === 'api' && !isMediaFile(name)
      let refused = false
      let lastStatus: TrackerStatus = 'downloading'
      /** When the current run's bytes began to flow (undefined while yt-dlp still starts or extracts). */
      let flowingAt: number | undefined
      /** The current run got past extraction (yt-dlp printed the chosen format). */
      let sawFormat = false
      /** Set after a run failed on a name too long for a plain path: the next runs use the extended form. */
      let extendedPaths = false
      if (ctx.cookies?.length) cookieFile = await writeCookieFile(ctx.cookies, deps.tempDir)
      const headers = withReferer(sanitizeHeaders(item.request.headers), item.request.pageUrl, item.request.url)
      // The probe's info JSON when this download asks the way the probe did: no second extraction.
      // Only on the item's first start (a retry or a resume reads the page), looked up by the link
      // itself (never the page a sniffed stream came from), taken by each run of this start (a restart
      // for the speed limit) until a run from it fails. The whole formats of a fallback read the page.
      const fingerprint = requestFingerprint({ proxy: ctx.settings.proxy, headers, cookies: ctx.cookies, extractorArgs: EXTRACTOR_ARGS })
      let fromPage = !firstStart
      const takeInfo = (): InfoJsonLease | undefined =>
        fromPage || st.yt === 'plain' || st.yt === 'ipv4' ? undefined : deps.infoJson?.([item.request.url], fingerprint, selectorIds(st.selector))
      const container = ctx.settings.container
      const isAudio = resolveFormat(st.qualityId, st.selector, container).audio !== false
      // In a deep folder yt-dlp got (and reports) the extended-length form; the item keeps the plain one.
      const reportedPath = (): string | undefined => (tracker.finalPath ? plainPath(tracker.finalPath) : undefined)

      const onLine = (line: string, stream: 'out' | 'err'): void => {
        const ev = parseLine(line)
        if (ev.type === 'line') {
          if (stream === 'err' || /^(WARNING|ERROR)/.test(line)) cb.onLog?.(redactUrls(line))
          return
        }
        if (ev.type === 'progress' && ev.p.status === 'downloading') flowingAt ??= Date.now()
        if (ev.type === 'format' || ev.type === 'parts') {
          const ids = ev.type === 'parts' ? ev.parts.map((x) => String(x.format_id ?? '')) : String(ev.info.format_id ?? '').split('+')
          const known = new Set(st.formatIds ?? [])
          const fresh = ids.filter((x) => x && x !== 'NA' && !known.has(x))
          if (fresh.length) {
            st.formatIds = [...known, ...fresh]
            cb.onEngineState({ ...st })
          }
        }
        if (ev.type === 'format') {
          sawFormat = true
          // yt-dlp has read the info JSON (it chose the format from it): given back at once.
          if (info) void info.release()
          info = undefined
          if (ev.info.is_live === true || ev.info.live_status === 'is_live') {
            liveDetected = true
            void handle?.kill()
            return
          }
          if (typeof ev.info.ext === 'string' && refuses(`${st.base}.${ev.info.ext}`)) {
            refused = true
            void handle?.kill()
            return
          }
          const ext = st.plan?.ext ?? (isAudio ? undefined : container === 'mkv' ? 'mkv' : ev.info.ext)
          if (ext) cb.onMeta({ ext })
        }
        const upd = tracker.handle(ev)
        if (!upd) return
        if (upd.status !== lastStatus) {
          lastStatus = upd.status
          cb.onStatus(upd.status)
        }
        cb.onProgress(upd.progress)
      }

      // One pass per yt-dlp run; another one only after a restart for a new speed-limit share, after
      // a run whose names were too long for a plain path (see pathTooLong), or after YouTube refused
      // the way the run fetched (see YouTubeTransport).
      for (;;) {
        if (stopReason) throw stopError()
        const share = lease.share()
        const limited = share > 0
        const mode = st.yt
        const fallback = mode === 'plain' || mode === 'ipv4'
        // -N: one under a speed limit (yt-dlp applies --limit-rate per fragment thread) and after a
        // fallback; YouTube's fragments: youtubeConnections(); other sites: the connections setting.
        const connections = limited || fallback ? 1 : mode === 'dashy' ? youtubeConnections(ctx.settings.connections) : ctx.settings.connections
        const stored = takeInfo()
        info = stored
        const fromInfo = stored?.path
        const args = buildDownloadArgs({
          ...deps.binaries.commonArgs(),
          url: downloadUrlFor(item.request.url, !!cookieFile),
          qualityId: st.qualityId,
          formatSelector: st.selector,
          settings: ctx.settings,
          connections,
          outputDir: st.outputDir,
          base: st.base,
          limitBytesPerSec: limited ? share : undefined,
          subtitles: item.request.subtitles,
          plan: st.plan,
          formatIds: st.formatIds,
          extendedPaths,
          proxy: ctx.settings.proxy,
          cookieFile: cookieFile?.path,
          headers,
          extractorArgs: fallback ? [] : EXTRACTOR_ARGS,
          forceIpv4: mode === 'ipv4',
          youtube: !!mode,
          infoJson: fromInfo
        })

        cb.onStatus('downloading')
        log.info(
          `start ${item.id}: "${st.base}" [${st.selector}] -N ${connections}${mode ? ` youtube:${mode}` : ''}${fromInfo ? ' from the probe’s info JSON' : ''}${limited ? ` limit ${share} B/s` : ''}`
        )
        flowingAt = undefined
        sawFormat = false
        const current = run({
          // What runs now: an engine update since ready() may have switched builds.
          exe: deps.binaries.current?.().ytdlp ?? bins.ytdlp,
          args,
          env: deps.binaries.processEnv(),
          stderrLines: 80,
          onStdoutLine: (l) => onLine(l, 'out'),
          onStderrLine: (l) => onLine(l, 'err')
        })
        handle = current
        if (stopReason) void current.kill()
        // While it downloads, the run follows the limiter (a new limit, downloads starting or ending).
        let follower: ShareFollower | undefined
        let restartFor: number | undefined
        const watch = setInterval(() => {
          if (stopReason || restartFor !== undefined || lastStatus !== 'downloading' || flowingAt === undefined) return
          follower ??= new ShareFollower(share, flowingAt, deps.shareTiming)
          const next = lease.share()
          if (!follower.update(next, Date.now())) return
          restartFor = next
          log.info(`restart ${item.id}: its share of the speed limit is now ${next ? `${next} B/s` : 'unlimited'} (was ${share ? `${share} B/s` : 'unlimited'})`)
          void current.kill()
        }, SHARE_POLL_MS)
        watch.unref?.()
        let r: RunResult
        try {
          r = await current.done
        } finally {
          clearInterval(watch)
          handle = null
        }
        await info?.release()
        info = undefined

        if (stopReason === 'pause') throw new EngineError('paused', 'Paused')
        if (stopReason === 'cancel') throw new EngineError('canceled', 'Canceled')
        if (liveDetected) throw new EngineError('live', 'Live streams cannot be downloaded yet')
        if (refused || (tracker.finalPath && refuses(tracker.finalPath))) {
          await deleteOwnedFiles(st.outputDir, st.base, [], idSet(st))
          await removeCreated(st.outputDir, st.base, before, log)
          log.warn(`refused ${item.id}: yt-dlp would have saved something other than media for the local API`)
          throw new EngineError('blocked-type', ONLY_MEDIA)
        }

        if (r.code === 0) {
          const path = await findFinalFile(st.outputDir, st.base, reportedPath())
          if (!path) throw new EngineError('unknown', 'yt-dlp finished but the file was not found', errorDetail(r.stderrTail))
          if (fallback) await removeFragmentLeftovers(st.outputDir, st.base, idSet(st))
          const size = (await stat(path)).size
          // As a browser would: a document or playlist that yt-dlp was handed as a "video" carries the
          // Mark of the Web (media files are left as they are; see needsMark).
          await markFromInternet(path, item.request.url, item.request.pageUrl)
          cb.onMeta({ filePath: path, ext: extname(path).slice(1).toLowerCase() })
          log.info(`done ${item.id}: ${path} (${size} bytes, ${Math.round(r.durationMs / 100) / 10} s)`)
          return { filePath: path, size }
        }
        // Stopped by us for the new share (not finished on its own meanwhile): the next run continues.
        if (restartFor !== undefined) continue
        // EmbedThumbnail fails *after* the media is complete: keep the file, drop the thumbnail.
        if (r.stderrTail.some((l) => THUMB_EMBED_FAILED.test(l))) {
          const path = await findFinalFile(st.outputDir, st.base, reportedPath())
          if (path) {
            await deleteThumbnails(st.outputDir, st.base)
            await markFromInternet(path, item.request.url, item.request.pageUrl)
            const size = (await stat(path)).size
            log.warn(`thumbnail could not be embedded for ${item.id}; keeping ${path}`)
            cb.onMeta({ filePath: path, ext: extname(path).slice(1).toLowerCase() })
            return { filePath: path, size }
          }
        }
        // The folder looked short enough for plain paths, but yt-dlp's names (format ids longer than
        // assumed) reached Windows' limit: once more in the extended-length form, which has none.
        if (pathTooLong(r.stderrTail)) {
          if (!extendedPaths) {
            extendedPaths = true
            log.info(`again ${item.id}: a name reached Windows' path limit; the folder now in the extended-length form`)
            continue
          }
          log.warn(`failed ${item.id}: a path too long even in the extended-length form`)
          throw new EngineError('permission', 'The folder path is too long', errorDetail(r.stderrTail))
        }
        const mapped = mapYtDlpError(r.stderrTail, r.code)
        if (!LOCAL_FAILURES.has(mapped.code)) {
          // The stored URLs failed (expired, refused after a network change, or wanting a cookie the
          // site set while the probe read the page): yt-dlp does not go back to the page by itself.
          if (stored) {
            await stored.discard()
            fromPage = true
            log.info(`again ${item.id}: the run from the probe’s info JSON failed; now from the page`)
            continue
          }
          // YouTube refused the parallel fragments (or one of them): once with whole formats over one
          // connection, then over IPv4. Only for a run that got past extraction: a bot check or a
          // private video is not fixed by fewer connections.
          const why = mode && sawFormat ? transportFailure(r.stderrTail) : undefined
          const next = why && mode ? nextTransport(mode) : undefined
          if (next) {
            log.info(`again ${item.id}: ${why} from YouTube (${mode}); now ${next === 'plain' ? 'whole formats over one connection' : 'over IPv4'}`)
            st.yt = next
            cb.onEngineState({ ...st })
            continue
          }
        }
        log.warn(`failed ${item.id}: ${mapped.code} — ${mapped.message}`)
        throw new EngineError(mapped.code, mapped.message, errorDetail(r.stderrTail))
      }
    } finally {
      lease.release()
      untrack?.()
      unreserve()
      await cookieFile?.dispose()
      await info?.release()
    }
  }

  const stopError = (): EngineError => (stopReason === 'cancel' ? new EngineError('canceled', 'Canceled') : new EngineError('paused', 'Paused'))

  let succeeded = false
  const done: Promise<TaskResult> = (async () => {
    try {
      const result = await execute()
      succeeded = true
      return result
    } catch (e) {
      if (stopReason === 'cancel' && state) {
        await deleteOwnedFiles(state.outputDir, state.base, [], idSet(state))
      }
      if (EngineError.is(e)) throw e
      const err = e as NodeJS.ErrnoException
      if (err?.code === 'ENOENT' && /spawn/i.test(String(err.message))) throw new EngineError('engine-missing', 'yt-dlp could not be started', err.message)
      throw new EngineError('unknown', err?.message ?? String(e))
    } finally {
      settled = true
    }
  })()
  done.catch(() => {})

  const stop = async (reason: 'pause' | 'cancel'): Promise<void> => {
    if (settled) {
      // canceling a failed task still cleans up its partials; a completed file is never touched
      if (reason === 'cancel' && state && !succeeded) await deleteOwnedFiles(state.outputDir, state.base, [], idSet(state))
      return
    }
    if (!stopReason || reason === 'cancel') stopReason = reason
    planAbort.abort()
    await handle?.kill()
    await done.catch(() => {})
  }

  return {
    done,
    pause: () => stop('pause'),
    cancel: () => stop('cancel')
  }
}

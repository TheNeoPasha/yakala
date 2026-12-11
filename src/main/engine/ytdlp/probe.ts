/**
 * `yt-dlp -J --flat-playlist` → ProbeResult. Never throws for user-level problems.
 */
import type { AppError, CookieRecord, ProbeResult, Settings } from '../../../shared/types'
import type { Logger } from '../../contracts'
import { isKnownMediaHost } from '../../util/url'
import type { Binaries } from '../binaries'
import { sessionAtRisk } from '../session'
import { buildCommonArgs, EXTRACTOR_ARGS } from './args'
import { writeCookieFile, type CookieFile } from './cookies'
import { httpGet, readHead, type Dispatchers } from '../http/net'
import { errorDetail, isDrmHost, manifestHasDrm, mapYtDlpError, redactUrls } from './errors'
import { buildBaseHeaders } from '../http/headers'
import { sanitizeHeaders, withReferer } from './headers'
import { formatIdsOf, requestFingerprint, urlExpiry, type ProbedInfo } from './infojson'
import { buildPlaylist, GONE, isPlaylistJson, itemOf, looksLikeList, namesVideoInPlaylist } from './playlist'
import { buildMedia, type BuildResult } from './qualities'
import { run, TOO_MANY_PARTS, YTDLP_MEMORY } from './run'
import { vimeoPlayerUrl } from './sites'
import type { YtInfo } from './types'

export interface YtProbeInput {
  url: string
  settings: Settings
  headers?: Record<string, string>
  cookies?: CookieRecord[]
  pageUrl?: string
  titleHint?: string
  noPlaylist?: boolean
  signal?: AbortSignal
  timeoutMs?: number
}

export interface YtProbeOutput {
  result: ProbeResult
  /** Internal build data of the video (plans per quality) — cached by the facade for start(). */
  build?: BuildResult
  /** Raw yt-dlp JSON of the video (lets the facade compute plans for other container settings). */
  json?: YtInfo
  /** The video's -J output and how it was asked for: the download starts from it (infojson.ts). */
  infoJson?: ProbedInfo
  durationMs: number
}

export interface ProbeDeps {
  binaries: Binaries
  log: Logger
  tempDir: string
  /** The HTTP engine's way to the network (settings.proxy); without one the DRM look is left out. */
  dispatchers?: Dispatchers
  /** Process runner (tests replace yt-dlp with canned output). */
  run?: typeof run
}

/**
 * A page's details are about 1 MB (a thousand playlist entries too). A manifest of a few hundred bytes can
 * list millions of parts, which yt-dlp keeps in memory and prints: beyond these it is stopped.
 */
const MAX_JSON_BYTES = 64 * 1024 * 1024

const PROBE_TIMEOUT = 45_000
const LIST_TIMEOUT = 120_000

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)

const err = (code: AppError['code'], message: string, detail?: string): ProbeResult => ({
  type: 'error',
  error: { code, message, ...(detail ? { detail } : {}) }
})

/** Headers to keep on the MediaInfo so the download reuses them (only for non-dedicated sites). */
function mediaHeaders(input: YtProbeInput, headers: Array<[string, string]>): Record<string, string> | undefined {
  if (!headers.length) return undefined
  if (isKnownMediaHost(input.url) && !input.headers) return undefined
  return Object.fromEntries(headers)
}

/** youtube.com/@handle (also /channel/UC…, /c/…, /user/…) without a tab → its /videos tab. */
export function youtubeChannelTab(url: string): string | undefined {
  try {
    const u = new URL(url)
    if (!/^(www\.|m\.)?youtube\.com$/i.test(u.hostname)) return undefined
    const m = /^\/(@[^/]+|channel\/[\w-]+|c\/[^/]+|user\/[^/]+)\/?$/.exec(u.pathname)
    return m ? `https://www.youtube.com/${m[1]}/videos` : undefined
  } catch {
    return undefined
  }
}

/** Exact format ids at the head of an engine selector ("701+251/bv*+ba/b" → ["701", "251"]). */
function exactIds(selector: string | undefined): string[] {
  const head = (selector ?? '').split('/')[0]
  return /[[\]*]/.test(head) ? [] : head.split('+').filter(Boolean)
}

/**
 * HLS DRM often shows only in the *media* playlist (FairPlay / Widevine keys), which yt-dlp reads
 * at download time ("This format is DRM protected"). Peek at the best rendition's playlist now,
 * so the picker says "DRM" instead of failing after the click. Network problems are ignored, and so is
 * a proxy this cannot use (socks4): asked around the proxy the server would see the user's address.
 */
export async function hlsMediaHasDrm(json: YtInfo, ids: readonly string[], net: { dispatchers: Dispatchers; proxy?: string }, signal?: AbortSignal): Promise<boolean> {
  const formats = Array.isArray(json.formats) ? json.formats : []
  const targets = ids
    .map((id) => formats.find((f) => f?.format_id === id))
    .filter((f): f is NonNullable<typeof f> => !!f && /m3u8/.test(f.protocol ?? '') && typeof f.url === 'string' && /^https?:/i.test(f.url))
  for (const f of targets.slice(0, 2)) {
    const late = AbortSignal.timeout(5000)
    try {
      const res = await httpGet(f.url as string, {
        dispatcher: net.dispatchers.get(net.proxy),
        headers: buildBaseHeaders(Object.fromEntries(Object.entries(f.http_headers ?? {}).filter((e): e is [string, string] => typeof e[1] === 'string'))),
        signal: signal ? AbortSignal.any([signal, late]) : late
      })
      // Keys come before the first segment: the rest of a long list is not read.
      const text = (await readHead(res, 256 * 1024, 5000, /#EXTINF/)).toString('utf8')
      if (res.statusCode === 200 && manifestHasDrm(text)) return true
    } catch {
      /* unreachable / blocked / a proxy this cannot use: let the download decide */
    }
  }
  return false
}

async function probeOnce(deps: ProbeDeps, input: YtProbeInput, noPlaylist: boolean): Promise<YtProbeOutput> {
  const t0 = Date.now()
  const bins = await deps.binaries.ready()
  if (!bins.ytdlp) return { result: err('engine-missing', 'yt-dlp is not available'), durationMs: 0 }

  let cookieFile: CookieFile | undefined
  const release = deps.binaries.track()
  try {
    if (input.cookies?.length) cookieFile = await writeCookieFile(input.cookies, deps.tempDir)
    const headers = withReferer(sanitizeHeaders(input.headers), input.pageUrl, input.url)
    const common = deps.binaries.commonArgs()
    const { page, item, id } = itemOf(input.url)
    const args = [
      ...buildCommonArgs({ ...common, proxy: input.settings.proxy, cookieFile: cookieFile?.path, headers, extractorArgs: EXTRACTOR_ARGS }),
      '-J',
      '--flat-playlist',
      '--playlist-items',
      item ? String(item) : '1:1000'
    ]
    // One of the page's videos is only found in the list.
    if (noPlaylist && !item) args.push('--no-playlist')
    args.push('--', page)

    const timeoutMs = input.timeoutMs ?? (!noPlaylist && looksLikeList(input.url) ? LIST_TIMEOUT : PROBE_TIMEOUT)
    const h = (deps.run ?? run)({
      // What runs now: an update finished since ready() may have switched builds.
      exe: deps.binaries.current?.().ytdlp ?? bins.ytdlp,
      args,
      env: deps.binaries.processEnv(),
      timeoutMs,
      signal: input.signal,
      collectStdout: true,
      maxStdoutBytes: MAX_JSON_BYTES,
      memoryLimit: YTDLP_MEMORY,
      stderrLines: 80
    })
    const r = await h.done
    const durationMs = Date.now() - t0
    if (r.aborted) return { result: err('canceled', 'Probe canceled'), durationMs }
    if (r.tooMuch) return { result: err('unsupported', TOO_MANY_PARTS, `stopped: too much ${r.tooMuch}`), durationMs }
    if (r.timedOut) return { result: err('network', 'Timed out while reading the page', errorDetail(r.stderrTail)), durationMs }

    const text = r.stdout.trim()
    let json: YtInfo | undefined
    let raw = ''
    if (text) {
      raw = text.startsWith('{') ? text : text.slice(text.indexOf('{'))
      try {
        json = JSON.parse(raw) as YtInfo
      } catch {
        json = undefined
      }
    }
    if (!json || typeof json !== 'object') {
      const mapped = mapYtDlpError(r.stderrTail, r.code)
      deps.log.info(`probe failed (${durationMs} ms): ${mapped.code} — ${mapped.message}`)
      return { result: err(mapped.code, mapped.message, errorDetail(r.stderrTail)), durationMs }
    }

    if (item) {
      let one: YtInfo | undefined = json
      if (isPlaylistJson(json)) {
        one = json.entries?.find((e) => e && typeof e === 'object') ?? undefined
        // yt-dlp says why it could not take that one (DRM, no formats …); else the list is shorter now.
        if (!one && r.code) {
          const mapped = mapYtDlpError(r.stderrTail, r.code)
          return { result: err(mapped.code, mapped.message, errorDetail(r.stderrTail)), durationMs }
        }
      }
      // Not there, a list in the list, or another video at that place: the post has changed since its list was read. A page that
      // is no list any more gives its one video, whatever the place: only its id tells.
      if (!one || isPlaylistJson(one) || (id !== undefined && one.id !== id)) return { result: err('not-found', GONE), durationMs }
      json = one
      raw = JSON.stringify(one)
    }

    // DRM services (Netflix, Disney+, BluTV …): the generic extractor only finds trailers/previews.
    if (isDrmHost(input.url) && (json.extractor_key ?? 'Generic') === 'Generic') {
      return { result: err('drm', 'This service uses DRM protection', 'Only previews/trailers were found on the page'), durationMs }
    }

    // A running live stream: the download would be refused once yt-dlp starts (it never ends, there
    // is no file to finish), so say it now instead of offering qualities that cannot be downloaded.
    if (json.is_live === true || json.live_status === 'is_live') {
      // Signed stream URLs carry tokens in the query: never log more than the redacted form.
      deps.log.info(`probe: "${str(json.title) ?? redactUrls(input.url)}" is live (${durationMs} ms)`)
      return { result: err('live', 'This is a live stream; it can be downloaded once it has ended'), durationMs }
    }

    if (isPlaylistJson(json)) {
      const playlist = buildPlaylist(json, input.url)
      if (!playlist.entries.length) return { result: err('unsupported', 'The playlist is empty'), durationMs }
      deps.log.info(`probe: playlist "${playlist.title}" ${playlist.entries.length}/${playlist.count} entries (${durationMs} ms)`)
      return { result: { type: 'playlist', playlist }, durationMs }
    }

    const build = buildMedia(json, input.settings, {
      url: input.url,
      titleHint: input.titleHint,
      headers: mediaHeaders(input, headers)
    })
    // The page's address alone would stand for the first of its videos (also in what the AI connection is told).
    if (item) build.info.url = build.info.webpageUrl = input.url
    if (!build.info.qualities.length) {
      if (json._has_drm) return { result: err('drm', 'This video is DRM protected'), durationMs }
      const mapped = r.code ? mapYtDlpError(r.stderrTail, r.code) : { code: 'unsupported' as const, message: 'No downloadable formats found' }
      return { result: err(mapped.code, mapped.message, errorDetail(r.stderrTail)), durationMs }
    }
    if (deps.dispatchers && (await hlsMediaHasDrm(json, exactIds(build.info.qualities[0]?.formatSelector), { dispatchers: deps.dispatchers, proxy: input.settings.proxy }, input.signal))) {
      deps.log.info(`probe: ${build.info.extractor} "${build.info.title}" is DRM protected (HLS keys)`)
      return { result: err('drm', 'This video is DRM protected', 'The HLS media playlist uses FairPlay/Widevine/PlayReady keys'), durationMs: Date.now() - t0 }
    }
    deps.log.info(
      `probe: ${build.info.extractor} "${build.info.title}" ${build.info.qualities.length} qualities, best ${build.info.qualities[0]?.label} ${build.info.qualities[0]?.ext} (${durationMs} ms)`
    )
    // Signed URLs, and the cookies yt-dlp copied in (the store takes them out before writing): handed on, never logged.
    const infoJson: ProbedInfo = {
      text: raw,
      fingerprint: requestFingerprint({ proxy: input.settings.proxy, headers, cookies: input.cookies, extractorArgs: EXTRACTOR_ARGS }),
      formatIds: formatIdsOf(json),
      expiresAt: urlExpiry(json),
      withCookies: !!input.cookies?.length
    }
    return { result: { type: 'video', info: build.info }, build, json, infoJson, durationMs }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    deps.log.error('probe crashed', message)
    return { result: err('unknown', 'Probe failed', message), durationMs: Date.now() - t0 }
  } finally {
    release()
    await cookieFile?.dispose()
  }
}

/**
 * Probes `url`. For YouTube "watch?v=X&list=Y" (unless noPlaylist) the playlist and the single
 * video are probed in parallel and returned together.
 */
export async function probeWithYtDlp(deps: ProbeDeps, input: YtProbeInput): Promise<YtProbeOutput> {
  const noPlaylist = !!input.noPlaylist
  const player = vimeoPlayerUrl(input.url)
  if (player) return probeVimeo(deps, input, player, noPlaylist)
  // A channel root lists its Videos / Live / Shorts tabs; people mean "the videos".
  const tab = noPlaylist ? undefined : youtubeChannelTab(input.url)
  if (tab) {
    const r = await probeOnce(deps, { ...input, url: tab }, false)
    if (r.result.type === 'playlist' || (r.result.type === 'error' && (r.result.error.code === 'canceled' || sessionAtRisk(r.result.error.code, input.cookies)))) return r
  }
  if (noPlaylist || !namesVideoInPlaylist(input.url)) return probeOnce(deps, input, noPlaylist)

  const [list, single] = await Promise.all([probeOnce(deps, input, false), probeOnce(deps, input, true)])
  if (list.result.type === 'playlist') {
    const video = single.result.type === 'video' ? single.result.info : undefined
    return { result: { ...list.result, video }, build: single.build, json: single.json, infoJson: single.infoJson, durationMs: Math.max(list.durationMs, single.durationMs) }
  }
  if (single.result.type === 'video') return single
  // Both failed. The link names one video, so its own reason (age gate, private, sign-in) is what
  // the user needs to hear, not the list's (often "not found" for a mix or a private list).
  if (single.result.type === 'error' && single.result.error.code !== 'canceled') return single
  return list
}

/**
 * vimeo.com/<id>: yt-dlp's page extraction needs a logged-in account, the public player does not
 * (see sites.ts). Without cookies the player goes first (saves a doomed ~2 s run); with cookies
 * the page goes first and the player is the fallback. A DRM verdict from the player is final
 * (Vimeo encrypts some videos with FairPlay/Widevine); for other player errors the page's error is
 * the honest one (private, password, removed, embed-only …).
 */
async function probeVimeo(deps: ProbeDeps, input: YtProbeInput, player: string, noPlaylist: boolean): Promise<YtProbeOutput> {
  const usable = (r: YtProbeOutput): boolean => r.result.type !== 'error' || r.result.error.code === 'canceled' || r.result.error.code === 'drm'
  if (!input.cookies?.length) {
    const viaPlayer = await probeOnce(deps, { ...input, url: player }, true)
    if (usable(viaPlayer)) return viaPlayer
    deps.log.info(`probe: Vimeo player failed (${viaPlayer.result.type === 'error' ? viaPlayer.result.error.code : ''}); trying the page`)
    return probeOnce(deps, input, noPlaylist)
  }
  const page = await probeOnce(deps, input, noPlaylist)
  if (page.result.type !== 'error' || page.result.error.code !== 'login-required') return page
  const viaPlayer = await probeOnce(deps, { ...input, url: player }, true)
  return usable(viaPlayer) ? viaPlayer : page
}

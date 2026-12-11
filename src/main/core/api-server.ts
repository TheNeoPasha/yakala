/**
 * Local HTTP API for the Yakala browser extension. Full protocol: docs/extension-protocol.md.
 *
 * Any web page can make the browser send requests to 127.0.0.1, and a DNS-rebinding page can
 * even make them look same-origin. The defences, checked in this order for every request:
 *   1. POST only (plus CORS preflights), bound to 127.0.0.1 — never 0.0.0.0;
 *   2. Host must be 127.0.0.1:<port> or localhost:<port> → rebinding pages (Host: evil.test) fail;
 *   3. an Origin, when present, must be allow-listed (the pinned Chromium extension) or a paired
 *      add-on that shows its secret (Firefox, core/pairing.ts) → cross-site pages fail (browsers
 *      always send Origin on cross-origin POSTs); an add-on that is not paired may only ping and pair;
 *   4. the custom X-Yakala-Client header is required → a page cannot add it without a preflight,
 *      and we refuse preflights from foreign origins → CSRF-proof even without an Origin;
 *   5. size-limited JSON; every field is validated and copied into a fresh object, so nothing
 *      from the wire reaches the manager unchecked.
 * Cookies only travel to the manager in memory. They are never logged and never echoed back;
 * logs carry the endpoint, the status and the target URL's host — never paths, queries or values.
 *
 * Trusted local programs. The MCP bridge (mcp/yakala-mcp.mjs) needs two things the browser side must
 * never get: to choose the folder a download is written to (`outputDir`; think of the Startup
 * folder) and to learn where a finished file is (`items`). "No Origin header" does not prove a
 * request is a program: a web page cannot drop that header, but another browser extension can strip
 * it from its own requests. So those two powers need the local key (core/api-token.ts) in
 * X-Yakala-Token, which only something that can read the user's files knows, and no Origin at all.
 */
import { createHmac } from 'node:crypto'
import { realpath, stat } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import { API_CLIENT_HEADER, API_PAIR_HEADER, API_PORT_DEFAULT, API_PORT_RANGE, API_TOKEN_HEADER, API_VERSION } from '../../shared/constants'
import type {
  AppError,
  CookieRecord,
  DownloadItem,
  DownloadKind,
  DownloadRequest,
  ExternalIntent,
  MediaCandidate,
  MediaInfo,
  ProbeRequest,
  ProbeResult,
  SubtitleOptions
} from '../../shared/types'
import { clipEnd, clipKey, coerceClip } from '../../shared/clip'
import { EngineError, type ApiServer, type ApiServerDeps, type ExtensionSeen, type Logger, type StartApiServer } from '../contracts'
import { isMediaFile } from '../engine/filetypes'
import { sameToken } from './api-token'
import { sanitizeFileName } from '../util/files'
import { isHttpUrl } from '../util/url'

/* ------------------------------------------------------------------------------------ */
/* Limits                                                                                 */
/* ------------------------------------------------------------------------------------ */

const MAX_BODY_BYTES = 4 * 1024 * 1024
/** Requests whose declared body is this large are not drained before the 413 (we hang up instead). */
const MAX_DRAIN_BYTES = 64 * 1024 * 1024
const MAX_URL = 16_384
const MAX_TITLE = 2_000
const MAX_HEADERS = 64
const MAX_HEADER_VALUE = 8_192
const MAX_COOKIES = 1_000
const MAX_CANDIDATES = 100
const MAX_CLIENT_HEADER = 200
/** yt-dlp probes are heavy (one process each); more than this from the browser at once is a bug. */
const MAX_PARALLEL_PROBES = 4
const MAX_QUEUED_PROBES = 32
const RECENT_ITEMS = 5
const RECENT_FINISHED_MS = 30 * 60 * 1000
const MAX_ITEM_IDS = 50
const MAX_FOLDER = 1_000
/** A pairing poll waits this long for the person's answer before it says "pending" (the add-on asks again). */
const PAIR_POLL_WAIT_MS = 8_000
const PAIR_CODE = /^[A-HJ-NP-Z2-9]{3}-[A-HJ-NP-Z2-9]{3}$/
const PAIR_REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/
/** The random id the extension keeps per browser install (ping's ext.instance, and the client header). */
const INSTANCE = /^[A-Za-z0-9_-]{16,64}$/
/** "extension/1.1.0 (<instance>)": the extension's client header since 1.1. */
const CLIENT_INSTANCE = /^extension\/[0-9A-Za-z.+-]{1,32} \(([A-Za-z0-9_-]{16,64})\)$/

/* ------------------------------------------------------------------------------------ */
/* Errors                                                                                 */
/* ------------------------------------------------------------------------------------ */

export type ApiErrorCode =
  | 'bad-request'
  | 'forbidden'
  /** The request needs the local key and showed none (403). */
  | 'key-required'
  /** The request showed a local key that is not this app's, or showed one from a browser context (403). */
  | 'invalid-key'
  | 'not-found'
  | 'method-not-allowed'
  | 'payload-too-large'
  | 'unsupported-media-type'
  | 'busy'
  | 'internal'
  /** An add-on whose origin is not pinned (Firefox) is not paired, or showed a wrong secret (403). */
  | 'not-paired'
  /** The app cannot read its paired browsers right now: a secret may still count, ask again (503). */
  | 'pair-unknown'
  /** Another add-on's pairing request is waiting for the person (409). */
  | 'pair-busy'
  /** A pairing request was answered (Bağla or Reddet) a moment ago: none is taken for a few seconds (409). */
  | 'pair-hold'
  /** The person refused this add-on a moment ago (429). */
  | 'pair-denied'
  /** Too many pairing requests lately (429). */
  | 'rate-limited'

class ApiHttpError extends Error {
  readonly status: number
  readonly code: ApiErrorCode
  /** Close the connection after answering (the rest of the request is not worth reading). */
  readonly hangUp: boolean
  /** Extra response headers (Retry-After). */
  readonly headers?: Record<string, string>
  constructor(status: number, code: ApiErrorCode, message: string, hangUp = false, headers?: Record<string, string>) {
    super(message)
    this.name = 'ApiHttpError'
    this.status = status
    this.code = code
    this.hangUp = hangUp
    if (headers) this.headers = headers
  }
}

function bad(field: string, why: string): never {
  throw new ApiHttpError(400, 'bad-request', `Invalid ${field}: ${why}`)
}

/* ------------------------------------------------------------------------------------ */
/* Validation — every helper copies into fresh values; unknown fields are dropped        */
/* ------------------------------------------------------------------------------------ */

type Obj = Record<string, unknown>

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const absent = (v: unknown): v is undefined | null => v === undefined || v === null

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/
// eslint-disable-next-line no-control-regex
const CONTROL_RUNS = /[\u0000-\u001f\u007f]+/g
/**
 * Bidi embeddings / overrides / isolates. Page titles become file names: "Tatil\u202Egpj.exe" + ".mp4"
 * would show up in Explorer as "Tatil4pm.exe.jpg". Real RTL titles do not need them.
 */
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/g
// Header values may contain HTAB, nothing else from C0.
// eslint-disable-next-line no-control-regex
const HEADER_VALUE_FORBIDDEN = /[\u0000-\u0008\u000a-\u001f\u007f]/
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,128}$/
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
/** Never forwarded: hop-by-hop / framing headers, and Cookie (cookies travel as CookieRecord[]). */
const DROPPED_HEADERS = new Set([
  'host',
  'connection',
  'content-length',
  'transfer-encoding',
  'keep-alive',
  'upgrade',
  'te',
  'trailer',
  'expect',
  'proxy-connection',
  'proxy-authorization',
  'http2-settings',
  'cookie'
])
const QUALITY_ID = /^[\w.:+\-=/,~@]{1,200}$/
const SUB_LANG = /^[\w.\-*]{1,40}$/
const CANDIDATE_KINDS: ReadonlySet<string> = new Set<MediaCandidate['kind']>(['hls', 'dash', 'video', 'audio', 'other'])
const SAME_SITE: ReadonlySet<string> = new Set<NonNullable<CookieRecord['sameSite']>>([
  'no_restriction',
  'lax',
  'strict',
  'unspecified'
])

function optString(v: unknown, field: string, max: number): string | undefined {
  if (absent(v)) return undefined
  if (typeof v !== 'string') bad(field, 'expected a string')
  if (v.length > max) bad(field, `longer than ${max} characters`)
  return v
}

/** Display text: control characters collapse to a space, bidi overrides go; empty → undefined. */
function optText(v: unknown, field: string, max: number): string | undefined {
  const s = optString(v, field, max)
  if (s === undefined) return undefined
  const t = s.replace(CONTROL_RUNS, ' ').replace(BIDI_CONTROLS, '').trim()
  return t || undefined
}

function optBool(v: unknown, field: string): boolean | undefined {
  if (absent(v)) return undefined
  if (typeof v !== 'boolean') bad(field, 'expected a boolean')
  return v
}

function optNumber(v: unknown, field: string, min: number, max: number, integer = false): number | undefined {
  if (absent(v)) return undefined
  if (typeof v !== 'number' || !Number.isFinite(v)) bad(field, 'expected a number')
  if (v < min || v > max) bad(field, `out of range ${min}..${max}`)
  if (integer && !Number.isInteger(v)) bad(field, 'expected an integer')
  return v
}

function optEnum<T extends string>(v: unknown, field: string, allowed: readonly T[]): T | undefined {
  if (absent(v)) return undefined
  if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) bad(field, `expected one of ${allowed.join(', ')}`)
  return v as T
}

function cleanUrl(v: string): string | undefined {
  const s = v.trim()
  if (!s || s.length > MAX_URL || CONTROL.test(s) || !isHttpUrl(s)) return undefined
  return s
}

function reqUrl(v: unknown, field: string): string {
  if (typeof v !== 'string') bad(field, 'expected an http(s) URL')
  if (v.trim().length > MAX_URL) bad(field, `longer than ${MAX_URL} characters`)
  const url = cleanUrl(v)
  if (!url) bad(field, 'not an http(s) URL')
  return url
}

function optUrl(v: unknown, field: string): string | undefined {
  if (absent(v) || v === '') return undefined
  return reqUrl(v, field)
}

/** Optional URL that is silently dropped when unusable (thumbnails may be data:/blob:). */
function lenientUrl(v: unknown): string | undefined {
  return typeof v === 'string' ? cleanUrl(v) : undefined
}

/** `C:\…` or `\\server\share\…`: a path that means the same folder whatever the app's working folder is. */
const ABSOLUTE_FOLDER = /^[A-Za-z]:[\\/]/
/**
 * \\server\share, \\?\…, \\.\…: refused before anything touches the file system. Looking at a network
 * path makes Windows log in to that server with the user's own credentials, without asking: a page
 * that talks an assistant into naming its server would collect them. Mapped drive letters still work.
 */
const NETWORK_OR_DEVICE = /^[\\/]{2}/

/** A folder path from a local program. Whether the folder exists is checked by the endpoint. */
function optFolder(v: unknown, field: string): string | undefined {
  const s = optString(v, field, MAX_FOLDER)?.trim()
  if (!s) return undefined
  if (NETWORK_OR_DEVICE.test(s)) bad(field, 'network paths are not accepted: use a drive letter (a mapped network drive works)')
  if (CONTROL.test(s) || !ABSOLUTE_FOLDER.test(s)) bad(field, 'expected an absolute folder path with a drive letter')
  return s
}

/**
 * Folders whose contents Windows or Office run on their own: the Startup folder of the user and of
 * all users (and what is below them), Word's and Excel's start folders. Even a trusted program does
 * not get to download into them: an AI connection acts on what an assistant was told, and an
 * assistant can be told things by the pages it reads. Takes the real path (links resolved).
 */
const AUTO_START = /\\(?:Start Menu\\Programs\\Start ?up|Microsoft\\Word\\STARTUP|Microsoft\\Excel\\XLSTART)(?:\\|$)/i

export function isAutoStartFolder(realPath: string): boolean {
  return AUTO_START.test(realPath.replace(/\//g, '\\'))
}

function optHeaders(v: unknown, field: string): Record<string, string> | undefined {
  if (absent(v)) return undefined
  if (!isObj(v)) bad(field, 'expected an object of header names to values')
  const entries = Object.entries(v)
  if (entries.length > MAX_HEADERS) bad(field, `more than ${MAX_HEADERS} headers`)
  const out: Record<string, string> = {}
  for (const [name, value] of entries) {
    if (!HEADER_NAME.test(name) || RESERVED_KEYS.has(name)) bad(field, 'invalid header name')
    if (typeof value !== 'string' || value.length > MAX_HEADER_VALUE || HEADER_VALUE_FORBIDDEN.test(value)) {
      bad(field, `invalid value for header ${name}`)
    }
    if (DROPPED_HEADERS.has(name.toLowerCase())) continue
    out[name] = value.trim()
  }
  return Object.keys(out).length ? out : undefined
}

function optCookies(v: unknown, field: string): CookieRecord[] | undefined {
  if (absent(v)) return undefined
  if (!Array.isArray(v)) bad(field, 'expected an array')
  if (v.length > MAX_COOKIES) bad(field, `more than ${MAX_COOKIES} cookies`)
  const out: CookieRecord[] = []
  v.forEach((c: unknown, i) => {
    const f = `${field}[${i}]`
    if (!isObj(c)) bad(f, 'expected an object')
    const name = c.name
    const value = c.value
    const domain = c.domain
    const path = absent(c.path) ? '/' : c.path
    if (typeof name !== 'string' || name.length > 4_096) bad(`${f}.name`, 'expected a string')
    if (typeof value !== 'string' || value.length > 16_384) bad(`${f}.value`, 'expected a string')
    if (typeof domain !== 'string' || domain.length > 255) bad(`${f}.domain`, 'expected a string')
    if (typeof path !== 'string' || path.length > 4_096) bad(`${f}.path`, 'expected a string')
    const secure = optBool(c.secure, `${f}.secure`) ?? false
    const httpOnly = optBool(c.httpOnly, `${f}.httpOnly`) ?? false
    const hostOnly = optBool(c.hostOnly, `${f}.hostOnly`)
    const expirationDate = optNumber(c.expirationDate, `${f}.expirationDate`, 0, 1e13)
    const sameSite =
      typeof c.sameSite === 'string' && SAME_SITE.has(c.sameSite) ? (c.sameSite as CookieRecord['sameSite']) : undefined
    // A cookie that cannot be written safely into a cookies.txt line is dropped, not fatal.
    if (!name || !domain || /\s/.test(domain) || CONTROL.test(name + value + domain + path)) return
    const rec: CookieRecord = { name, value, domain, path: path || '/', secure, httpOnly }
    if (hostOnly !== undefined) rec.hostOnly = hostOnly
    if (expirationDate !== undefined) rec.expirationDate = expirationDate
    if (sameSite) rec.sameSite = sameSite
    out.push(rec)
  })
  return out.length ? out : undefined
}

function optCandidates(v: unknown, field: string): MediaCandidate[] | undefined {
  if (absent(v)) return undefined
  if (!Array.isArray(v)) bad(field, 'expected an array')
  if (v.length > MAX_CANDIDATES) bad(field, `more than ${MAX_CANDIDATES} candidates`)
  const out: MediaCandidate[] = []
  v.forEach((c: unknown, i) => {
    const f = `${field}[${i}]`
    if (!isObj(c)) bad(f, 'expected an object')
    if (typeof c.url !== 'string') bad(`${f}.url`, 'expected a string')
    const url = cleanUrl(c.url)
    if (!url) return // blob:, data:, mediastream: … are useless to the app
    const kind = typeof c.kind === 'string' && CANDIDATE_KINDS.has(c.kind) ? (c.kind as MediaCandidate['kind']) : 'other'
    const cand: MediaCandidate = { url, kind }
    const mime = optText(c.mime, `${f}.mime`, 200)
    const size = optNumber(c.size, `${f}.size`, 0, Number.MAX_SAFE_INTEGER)
    const width = optNumber(c.width, `${f}.width`, 0, 100_000)
    const height = optNumber(c.height, `${f}.height`, 0, 100_000)
    const label = optText(c.label, `${f}.label`, 300)
    const headers = optHeaders(c.headers, `${f}.headers`)
    if (mime) cand.mime = mime
    if (size !== undefined) cand.size = size
    if (width !== undefined) cand.width = Math.round(width)
    if (height !== undefined) cand.height = Math.round(height)
    if (label) cand.label = label
    if (headers) cand.headers = headers
    out.push(cand)
  })
  return out.length ? out : undefined
}

function optSubtitles(v: unknown, field: string): SubtitleOptions | undefined {
  if (absent(v)) return undefined
  if (!isObj(v)) bad(field, 'expected an object')
  const enabled = optBool(v.enabled, `${field}.enabled`)
  if (enabled === undefined) bad(`${field}.enabled`, 'required')
  if (!Array.isArray(v.langs) || v.langs.length > 50) bad(`${field}.langs`, 'expected an array of language codes')
  const langs = v.langs.map((l: unknown) => {
    if (typeof l !== 'string' || !SUB_LANG.test(l)) bad(`${field}.langs`, 'invalid language code')
    return l
  })
  return {
    enabled,
    langs,
    embed: optBool(v.embed, `${field}.embed`) ?? true,
    auto: optBool(v.auto, `${field}.auto`) ?? false
  }
}

function optPlaylist(v: unknown, field: string): DownloadRequest['playlist'] {
  if (absent(v)) return undefined
  if (!isObj(v)) bad(field, 'expected an object')
  const id = optText(v.id, `${field}.id`, 300)
  const index = optNumber(v.index, `${field}.index`, 1, 1_000_000, true)
  const count = optNumber(v.count, `${field}.count`, 1, 1_000_000, true)
  if (!id || index === undefined || count === undefined) bad(field, 'id, index and count are required')
  return { id, title: optText(v.title, `${field}.title`, MAX_TITLE) ?? '', index, count }
}

/** A part of the video, in seconds. Refused when it cannot be used: the whole video is not what was asked for. */
function optClip(v: unknown, field: string): DownloadRequest['clip'] {
  if (absent(v)) return undefined
  const clip = coerceClip(v)
  if (!clip) bad(field, 'expected { start, end? } in seconds, with at least one second between them')
  // Only the window tells a person that a large video is downloaded whole for it.
  delete clip.whole
  return clip
}

function parseProbeRequest(v: unknown, field: string): ProbeRequest {
  if (!isObj(v)) bad(field, 'expected an object')
  const req: ProbeRequest = { url: reqUrl(v.url, `${field}.url`) }
  const pageUrl = optUrl(v.pageUrl, `${field}.pageUrl`)
  const titleHint = optText(v.titleHint, `${field}.titleHint`, MAX_TITLE)
  const headers = optHeaders(v.headers, `${field}.headers`)
  const cookies = optCookies(v.cookies, `${field}.cookies`)
  const candidates = optCandidates(v.candidates, `${field}.candidates`)
  const noPlaylist = optBool(v.noPlaylist, `${field}.noPlaylist`)
  const force = optEnum<DownloadKind>(v.force, `${field}.force`, ['media', 'file'])
  if (pageUrl) req.pageUrl = pageUrl
  if (titleHint) req.titleHint = titleHint
  if (headers) req.headers = headers
  if (cookies) req.cookies = cookies
  if (candidates) req.candidates = candidates
  if (noPlaylist !== undefined) req.noPlaylist = noPlaylist
  if (force) req.force = force
  return req
}

function parseDownloadRequest(v: unknown, field: string, from: { fromExtension: boolean; local: boolean }): DownloadRequest {
  if (!isObj(v)) bad(field, 'expected an object')
  // `source` is forced, whatever the body claims. 'api' is a program with the local key (an AI
  // connection): only its downloads are a program's own, which an AI connection sees and may be
  // handed again (findDownloaded). Anything else, the browser extension or a program without the key
  // (another extension can strip its Origin, or call itself the extension), can do no more than the
  // extension and is 'extension': what it queued may carry what it chose (a stream, a format, a title).
  const req: DownloadRequest = { url: reqUrl(v.url, `${field}.url`), source: from.local ? 'api' : 'extension' }
  const kind = optEnum<DownloadKind>(v.kind, `${field}.kind`, ['media', 'file'])
  const qualityId = optString(v.qualityId, `${field}.qualityId`, 200)
  if (qualityId !== undefined && !QUALITY_ID.test(qualityId)) bad(`${field}.qualityId`, 'invalid quality id')
  const formatSelector = optString(v.formatSelector, `${field}.formatSelector`, 1_000)
  if (formatSelector !== undefined && CONTROL.test(formatSelector)) bad(`${field}.formatSelector`, 'invalid characters')
  const title = optText(v.title, `${field}.title`, MAX_TITLE)
  const thumbnail = lenientUrl(v.thumbnail)
  const site = optText(v.site, `${field}.site`, 200)
  const duration = optNumber(v.duration, `${field}.duration`, 0, 1e8)
  const qualityLabel = optText(v.qualityLabel, `${field}.qualityLabel`, 100)
  const qualityDetail = optText(v.qualityDetail, `${field}.qualityDetail`, 200)
  const expectedSize = optNumber(v.expectedSize, `${field}.expectedSize`, 0, Number.MAX_SAFE_INTEGER)
  const filenameRaw = optText(v.filename, `${field}.filename`, 400)
  const pageUrl = optUrl(v.pageUrl, `${field}.pageUrl`)
  const finalUrl = optUrl(v.finalUrl, `${field}.finalUrl`)
  const headers = optHeaders(v.headers, `${field}.headers`)
  const cookies = optCookies(v.cookies, `${field}.cookies`)
  const subtitles = optSubtitles(v.subtitles, `${field}.subtitles`)
  const playlist = optPlaylist(v.playlist, `${field}.playlist`)
  const clip = optClip(v.clip, `${field}.clip`)
  if (clip && kind === 'file') bad(`${field}.clip`, 'a file is saved whole')
  const noPlaylist = optBool(v.noPlaylist, `${field}.noPlaylist`)
  const startPaused = optBool(v.startPaused, `${field}.startPaused`)
  // A browser must never decide where files are written: `outputDir` is read for trusted local
  // programs only. The extension's is dropped as it always was; a program without the key is told.
  const asksFolder = typeof v.outputDir === 'string' ? v.outputDir.trim() !== '' : !absent(v.outputDir)
  if (!from.local && !from.fromExtension && asksFolder) {
    if (typeof v.outputDir !== 'string') bad(`${field}.outputDir`, 'expected a string')
    throw new ApiHttpError(403, 'key-required', 'Choosing the folder needs the local key (X-Yakala-Token)')
  }
  const outputDir = from.local ? optFolder(v.outputDir, `${field}.outputDir`) : undefined
  if (outputDir) req.outputDir = outputDir
  if (kind) req.kind = kind
  if (qualityId) req.qualityId = qualityId
  if (formatSelector) req.formatSelector = formatSelector
  if (title) req.title = title
  if (thumbnail) req.thumbnail = thumbnail
  if (site) req.site = site
  if (duration !== undefined) req.duration = duration
  if (qualityLabel) req.qualityLabel = qualityLabel
  if (qualityDetail) req.qualityDetail = qualityDetail
  if (expectedSize !== undefined) req.expectedSize = expectedSize
  if (filenameRaw) req.filename = sanitizeFileName(filenameRaw)
  // The page a download was started on: the extension's tab. A program with the key sends none (a Referer
  // goes in `headers`): for its downloads the manager keeps the link it asked for there, and
  // findDownloaded counts on that.
  if (pageUrl && req.source === 'extension') req.pageUrl = pageUrl
  // Where the browser (or the probe) saw the link lead. Never a program's word for it: its download would be
  // another link's file, and be handed to it again as that link's (findDownloaded).
  if (finalUrl && kind === 'file' && req.source === 'extension') req.finalUrl = finalUrl
  if (headers) req.headers = headers
  if (cookies) req.cookies = cookies
  if (subtitles) req.subtitles = subtitles
  if (playlist) req.playlist = playlist
  if (clip) req.clip = clip
  if (noPlaylist !== undefined) req.noPlaylist = noPlaylist
  if (startPaused !== undefined) req.startPaused = startPaused
  return req
}

/* ------------------------------------------------------------------------------------ */
/* Response shaping                                                                       */
/* ------------------------------------------------------------------------------------ */

function withoutCookieHeaders(headers: Record<string, string> | undefined): Record<string, string> | undefined {
  if (!headers) return undefined
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(headers)) {
    const l = k.toLowerCase()
    if (l !== 'cookie' && l !== 'set-cookie') out[k] = v
  }
  return out
}

/** The extension only needs `qualities`/`subtitles`; the raw format table stays in the app. */
function slimInfo(info: MediaInfo): MediaInfo {
  const slim: MediaInfo = { ...info, formats: [] }
  const headers = withoutCookieHeaders(info.headers)
  if (headers) slim.headers = headers
  else delete slim.headers
  return slim
}

function forExtension(result: ProbeResult): ProbeResult {
  switch (result.type) {
    case 'video':
      return { type: 'video', info: slimInfo(result.info) }
    case 'playlist':
      return result.video
        ? { type: 'playlist', playlist: result.playlist, video: slimInfo(result.video) }
        : { type: 'playlist', playlist: result.playlist }
    case 'file': {
      const file = { ...result.file }
      const headers = withoutCookieHeaders(file.headers)
      if (headers && Object.keys(headers).length) file.headers = headers
      else delete file.headers
      return { type: 'file', file }
    }
    default:
      return result
  }
}

const ACTIVE = new Set<DownloadItem['status']>(['probing', 'downloading', 'merging', 'processing'])

interface RecentItem {
  id: string
  title: string
  status: DownloadItem['status']
  kind: DownloadKind
  site?: string
  qualityLabel?: string
  thumbnail?: string
  percent?: number
  speed?: number
  eta?: number
  downloadedBytes: number
  totalBytes?: number
  /** Only when completed: the site did not have this many of the video's pieces. */
  missingPieces?: number
  errorCode?: string
}

/**
 * HMAC-SHA256 with the local key of the port this app listens on and a program's nonce, hex: proves
 * the key without showing it. The port is in it so that a listener on another port that hands the
 * nonce on to this app gets a proof for this app's port, which the program does not take for its own.
 */
export function keyProof(key: string, port: number, nonce: string): string {
  return createHmac('sha256', key).update(`yakala-key-proof:${port}:${nonce}`).digest('hex')
}

/**
 * The id a paired add-on knows this user's Yakala by (`store`), made from the local key: the same as
 * long as the key is (restarts, updates, a damaged or unreadable paired-browsers.json), different for
 * every Windows user, and it tells nothing about the key (an HMAC with a label of its own, never one
 * a key proof uses). Not a secret: the add-on keeps it with its pairing secret, and forgets the secret
 * only when the Yakala with this id says it is not paired (not when another user's Yakala does).
 */
export function pairingStoreId(key: string): string {
  return createHmac('sha256', key).update('yakala-pairing-store').digest('base64url').slice(0, 22)
}

/** A few items for the popup's "İndirmeler" strip: running/queued/paused first, then just-finished ones. */
function recentItems(items: DownloadItem[], now: number): RecentItem[] {
  const rank = (i: DownloadItem): number =>
    ACTIVE.has(i.status) ? 0 : i.status === 'queued' ? 1 : i.status === 'paused' ? 2 : 3
  return items
    .filter((i) => rank(i) < 3 || now - i.updatedAt < RECENT_FINISHED_MS)
    .sort((a, b) => rank(a) - rank(b) || b.updatedAt - a.updatedAt)
    .slice(0, RECENT_ITEMS)
    .map((i) => {
      const r: RecentItem = {
        id: i.id,
        title: i.title,
        status: i.status,
        kind: i.kind,
        downloadedBytes: i.progress?.downloadedBytes ?? 0
      }
      if (i.site) r.site = i.site
      if (i.qualityLabel) r.qualityLabel = i.qualityLabel
      if (i.thumbnail) r.thumbnail = i.thumbnail
      if (i.progress?.percent !== undefined) r.percent = i.progress.percent
      if (i.progress?.speed !== undefined) r.speed = i.progress.speed
      if (i.progress?.eta !== undefined) r.eta = i.progress.eta
      if (i.progress?.totalBytes !== undefined) r.totalBytes = i.progress.totalBytes
      if (i.status === 'completed' && i.missingPieces) r.missingPieces = i.missingPieces
      if (i.error) r.errorCode = i.error.code
      return r
    })
}

/** Who is asking, as far as the endpoints care. */
interface From {
  /** The browser extension: its Origin, or its client header. */
  fromExtension: boolean
  /** A trusted program on this computer: no Origin, the local key, and not calling itself the extension. */
  local: boolean
  /** An AI connection (client header mcp/…: the MCP bridge), with or without the key. */
  assistant: boolean
  /** An add-on whose origin is not pinned (Firefox): paired (it showed its secret) or not (only ping and pair). */
  addon?: { origin: string; paired: boolean }
  /** The extension's install id from its client header ("extension/1.1.0 (<instance>)"). */
  instance?: string
  /** The extension's browser family, by its Origin. */
  family?: 'chromium' | 'gecko'
  /** The version in an "extension/<ver>" client header. */
  clientVersion?: string
}

/** What an AI connection without the key is told: it was started by an older Yakala and must reconnect. */
const RECONNECT = "This AI connection was started by an older Yakala: restart the AI app's session or reload its MCP servers to reconnect to Yakala"

/** One spelling per folder, also for folders saved before outputDir was resolved: slashes, `.`, `..`, case. */
const folderKey = (dir: string): string => resolve(dir).replace(/[\\/]+$/, '').toLowerCase()

/**
 * The folder where Windows really finds it (links, junctions, substituted and mapped drives
 * resolved), as folderKey spells it; as written when it cannot be resolved (gone, no access). A
 * folder named in a request is stored resolved, Yakala's own folder and the user's downloads as
 * they were written: only this way do both spellings of one folder meet.
 */
const realFolderKey = async (dir: string): Promise<string> => folderKey(await realpath(dir).catch(() => dir))

/**
 * The folder a download named, where Windows says it really is (links and 8.3 short names
 * resolved), so that a detour cannot hide where the files would land. Typos must not create folder
 * trees: it has to be there already. Refused (400) when it is missing, may not be looked at, or is
 * a folder that Windows starts things from.
 */
async function usableFolder(dir: string): Promise<string> {
  let real: string | undefined
  try {
    real = await realpath(dir)
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    // The unresolved path is never used instead: the link check needs the real one.
    bad('request.outputDir', code === 'EPERM' || code === 'EACCES' ? 'Yakala may not look at this folder (permissions)' : 'the folder does not exist')
  }
  const isFolder = await stat(real).then(
    (s) => s.isDirectory(),
    () => false
  )
  if (!isFolder) bad('request.outputDir', 'the folder does not exist')
  if (isAutoStartFolder(real)) bad('request.outputDir', 'Windows starts what is in this folder: downloads cannot go there')
  return real
}

/**
 * A completed download that a program with the local key asked for before (source 'api': in practice
 * an AI app's), of the same link, in the same quality and folder, whose file is still on disk. The manager
 * happily downloads a finished video again ("Video (2).mp4"): right for a person who clicks twice,
 * wrong for a program that repeats a call whose answer it lost. The user's own downloads are never
 * answered this way, nor what anything without the key queued (it is 'extension': it may carry a
 * stream, a format or a title of its choice). Only a media file, as a program's downloads are.
 */
async function findDownloaded(items: DownloadItem[], req: DownloadRequest, defaultDir: string): Promise<DownloadItem | undefined> {
  if (!req.qualityId) return undefined
  let folder: string | undefined
  for (const i of items) {
    // A program's download saved before the key (preKey) may have come from any program: not the assistant's.
    if (i.request.source !== 'api' || i.preKey) continue
    if (i.status !== 'completed' || !i.filePath || !isMediaFile(i.filePath)) continue
    // A link that is a file itself has no quality to compare (the manager stores "file" for it).
    if (i.kind !== 'file' && i.request.qualityId !== req.qualityId) continue
    // The same part of it, as it was asked; a part is never the whole video, nor the other way round.
    if (clipKey(i.request.clip) !== clipKey(req.clip)) continue
    // The link as it was asked. The manager replaces `url` with the address the site reports and keeps
    // the asked one in pageUrl, which a program with the key never sends itself. Every video of a
    // playlist inherits the list's page instead, so for those only their own url counts.
    const asked = i.request.url === req.url || (!i.request.playlist && i.request.pageUrl === req.url)
    if (!asked) continue
    folder ??= await realFolderKey(req.outputDir ?? defaultDir)
    if (folderKey(i.outputDir) !== folder && (await realFolderKey(i.outputDir)) !== folder) continue
    // Still the file that was downloaded: there, and of the size it had when it was finished.
    const size = i.progress.totalBytes
    const onDisk = await stat(i.filePath).then(
      (s) => s.isFile() && (!size || s.size === size),
      () => false
    )
    if (onDisk) return i
  }
  return undefined
}

/** What a local program learns about one download (`items`): its state and, once finished, the file. */
interface ItemState {
  id: string
  title: string
  status: DownloadItem['status']
  kind: DownloadKind
  outputDir: string
  /** Only when completed: before that the path is not final and the file is not whole. */
  filePath?: string
  fileMissing?: boolean
  /** The site did not have this many of the video's pieces. */
  missingPieces?: number
  site?: string
  duration?: number
  /** Only this part of the video was asked for (`duration` is the part's). */
  clip?: { start: number; end?: number }
  qualityLabel?: string
  qualityDetail?: string
  percent?: number
  speed?: number
  eta?: number
  downloadedBytes: number
  totalBytes?: number
  error?: Pick<AppError, 'code' | 'message'>
}

/** No request, no headers, no cookies: only what is needed to follow a download and use its file. */
function itemState(i: DownloadItem): ItemState {
  const s: ItemState = {
    id: i.id,
    title: i.title,
    status: i.status,
    kind: i.kind,
    outputDir: i.outputDir,
    downloadedBytes: i.progress?.downloadedBytes ?? 0
  }
  if (i.status === 'completed') {
    if (i.filePath) s.filePath = i.filePath
    // Also without a path: the manager drops the path of an older row whose file now belongs to a
    // newer download, and a "completed" without a file must not read as a finished file.
    if (i.fileMissing || !i.filePath) s.fileMissing = true
    if (i.missingPieces) s.missingPieces = i.missingPieces
  }
  if (i.site) s.site = i.site
  if (i.duration !== undefined) s.duration = i.duration
  const clip = i.request.clip
  if (clip) {
    const end = clipEnd(clip, i.request.duration)
    s.clip = { start: clip.start, ...(end === undefined ? {} : { end }) }
  }
  if (i.qualityLabel) s.qualityLabel = i.qualityLabel
  if (i.qualityDetail) s.qualityDetail = i.qualityDetail
  if (i.progress?.percent !== undefined) s.percent = i.progress.percent
  if (i.progress?.speed !== undefined) s.speed = i.progress.speed
  if (i.progress?.eta !== undefined) s.eta = i.progress.eta
  if (i.progress?.totalBytes !== undefined) s.totalBytes = i.progress.totalBytes
  if (i.error) s.error = { code: i.error.code, message: i.error.message }
  return s
}

/* ------------------------------------------------------------------------------------ */
/* HTTP plumbing                                                                          */
/* ------------------------------------------------------------------------------------ */

const ENDPOINTS = ['ping', 'probe', 'download', 'open', 'status', 'items', 'pair'] as const
type Endpoint = (typeof ENDPOINTS)[number]

function endpointOf(rawUrl: string | undefined): Endpoint | undefined {
  if (!rawUrl) return undefined
  const path = rawUrl.split('?', 1)[0].replace(/\/+$/, '')
  const m = /^\/v1\/([a-z]+)$/.exec(path)
  return m && (ENDPOINTS as readonly string[]).includes(m[1]) ? (m[1] as Endpoint) : undefined
}

function headerValue(req: IncomingMessage, name: string): string | undefined {
  const v = req.headers[name]
  return Array.isArray(v) ? v[0] : v
}

function isJsonContentType(value: string | undefined): boolean {
  if (!value) return false
  const [type, ...params] = value.split(';').map((s) => s.trim().toLowerCase())
  if (type !== 'application/json') return false
  const charset = params.find((p) => p.startsWith('charset='))
  return !charset || /^charset="?utf-?8"?$/.test(charset)
}

function hostOf(url: string | undefined): string {
  if (!url) return ''
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? `${e.name}: ${e.message}` : String(e)
}

const utf8 = new TextDecoder('utf-8', { fatal: true })

/**
 * Reads the body (≤ MAX_BODY_BYTES). Oversized bodies are drained (up to MAX_DRAIN_BYTES) before
 * the 413 so the client sees a clean response instead of a connection reset.
 */
function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const tooLargeError = (hangUp: boolean): ApiHttpError =>
      new ApiHttpError(413, 'payload-too-large', 'Body larger than 4 MB', hangUp)
    const declared = Number(headerValue(req, 'content-length'))
    if (Number.isFinite(declared) && declared > MAX_DRAIN_BYTES) {
      reject(tooLargeError(true))
      return
    }
    const chunks: Buffer[] = []
    let size = 0
    let ended = false
    let tooLarge = Number.isFinite(declared) && declared > MAX_BODY_BYTES
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (tooLarge || size > MAX_BODY_BYTES) {
        tooLarge = true
        chunks.length = 0
        if (size > MAX_DRAIN_BYTES) {
          reject(tooLargeError(true))
          req.destroy()
        }
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      ended = true
      if (tooLarge) reject(tooLargeError(false))
      else resolve(Buffer.concat(chunks, size))
    })
    req.on('error', reject)
    req.on('close', () => {
      if (!ended) reject(new ApiHttpError(400, 'bad-request', 'Request aborted', true))
    })
  })
}

function listen(server: Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (err: Error): void => {
      server.off('listening', onListening)
      reject(err)
    }
    const onListening = (): void => {
      server.off('error', onError)
      resolve()
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen({ port, host: '127.0.0.1', exclusive: true })
  })
}

/**
 * The configured port, then the next ones inside its window of API_PORT_RANGE ports
 * (47821 → 47821…47830, which is exactly what the extension scans).
 */
export function candidatePorts(configured: number): number[] {
  const first = Number.isInteger(configured) && configured >= 1 && configured <= 65_535 ? configured : API_PORT_DEFAULT
  const defaultLast = API_PORT_DEFAULT + API_PORT_RANGE - 1
  const last =
    first >= API_PORT_DEFAULT && first <= defaultLast ? defaultLast : Math.min(65_535, first + API_PORT_RANGE - 1)
  const ports: number[] = []
  for (let p = first; p <= last; p++) ports.push(p)
  return ports
}

/* ------------------------------------------------------------------------------------ */
/* Server                                                                                 */
/* ------------------------------------------------------------------------------------ */

type Reply = Record<string, unknown> & { ok: boolean }

export const startApiServer: StartApiServer = async (deps: ApiServerDeps): Promise<ApiServer> => {
  const log: Logger = deps.log
  const allowedOrigins = new Set(deps.allowedOrigins)
  const pairing = deps.pairing
  const ports = candidatePorts(deps.settings.get().apiPort)
  /** Told to add-ons that may pair (ping with `store: true`, the approved secret, a refusal of one). */
  const storeId = pairingStoreId(deps.localToken)

  /** What each browser install said last (version, browser), so a request without it is still named. */
  const lastExt = new Map<string, { version?: string; browser?: string }>()
  let lastRejectLog = 0
  let suppressedRejects = 0

  // What an AI connection may see: the downloads of programs with the key (source 'api', not saved
  // before the key). Not the rest of the list: a web page may be steering the model. Ids handed to it
  // in an answer are remembered too, as a fallback: every answer is such a download now (findDownloaded
  // and the manager's guard answer a program only with a program's). Bounded; the oldest are forgotten first.
  const handedIds = new Set<string>()
  const handed = {
    add(id: string): void {
      handedIds.delete(id)
      handedIds.add(id)
      if (handedIds.size > 1000) handedIds.delete(handedIds.values().next().value as string)
    }
  }
  const seenByAssistant = (i: DownloadItem): boolean => (i.request.source === 'api' && !i.preKey) || handedIds.has(i.id)

  let activeProbes = 0
  const probeWaiters: Array<() => void> = []
  const acquireProbeSlot = async (): Promise<void> => {
    if (activeProbes < MAX_PARALLEL_PROBES) {
      activeProbes++
      return
    }
    if (probeWaiters.length >= MAX_QUEUED_PROBES) throw new ApiHttpError(503, 'busy', 'Too many probes in progress')
    await new Promise<void>((resolve) => probeWaiters.push(resolve)) // the releasing probe hands its slot over
  }
  const releaseProbeSlot = (): void => {
    const next = probeWaiters.shift()
    if (next) next()
    else activeProbes--
  }

  /** One browser install of the extension made a request: `who` says which (instance id, paired origin). */
  const seen = (ext: { version?: string; browser?: string }, who: { instance?: string; origin?: string; family?: 'chromium' | 'gecko' } = {}): void => {
    const key = who.instance ?? who.origin ?? ''
    const prev = lastExt.get(key) ?? {}
    const merged = { version: ext.version ?? prev.version, browser: ext.browser ?? prev.browser }
    lastExt.delete(key)
    lastExt.set(key, merged)
    if (lastExt.size > 50) lastExt.delete(lastExt.keys().next().value as string)
    const status: ExtensionSeen = { connected: true, lastSeen: Date.now() }
    if (merged.version) status.version = merged.version
    if (merged.browser) status.browser = merged.browser
    if (who.instance) status.instance = who.instance
    if (who.origin) {
      status.origin = who.origin
      status.paired = true
    }
    if (who.family) status.family = who.family
    try {
      deps.onExtensionSeen(status)
    } catch (e) {
      log.warn('onExtensionSeen failed:', errorMessage(e))
    }
  }

  const emit = (intent: ExternalIntent): void => {
    try {
      deps.emitIntent(intent)
    } catch (e) {
      log.error('emitIntent failed:', errorMessage(e))
      throw new ApiHttpError(500, 'internal', 'Could not open Yakala')
    }
  }

  const logRejection = (status: number, reason: string): void => {
    // A hostile page can hammer the port; keep the log useful instead of flooding it.
    const now = Date.now()
    if (now - lastRejectLog < 1_000) {
      suppressedRejects++
      return
    }
    const extra = suppressedRejects ? ` (+${suppressedRejects} similar)` : ''
    suppressedRejects = 0
    lastRejectLog = now
    log.warn(`rejected request: ${status} ${reason}${extra}`)
  }

  /* -------------------------------- endpoints -------------------------------- */

  /** The add-on's own description in a ping or pair body: version, browser name, install id. */
  const extOf = (body: Obj): { version?: string; browser?: string; instance?: string } => {
    if (absent(body.ext)) return {}
    if (!isObj(body.ext)) bad('ext', 'expected an object')
    const instance = optString(body.ext.instance, 'ext.instance', 64)
    return {
      version: optText(body.ext.version, 'ext.version', 64),
      browser: optText(body.ext.browser, 'ext.browser', 100),
      // Only to tell browser installs apart: one that is not of the expected form is left out.
      instance: instance !== undefined && INSTANCE.test(instance) ? instance : undefined
    }
  }

  const handlers: Record<Endpoint, (body: Obj, from: From, port: number) => Promise<{ reply: Reply; host?: string }>> = {
    async ping(body, from, port) {
      const { fromExtension, addon } = from
      const { instance, ...ext } = extOf(body)
      const s = deps.settings.get()
      // An add-on that may pair asks which Yakala answers: the one it paired with, or another user's.
      const askedStore = optBool(body.store, 'store') === true && !!addon
      // An add-on that is not paired learns only that Yakala runs, which one, and that it has to pair:
      // it is not the extension (no "Eklenti bağlandı"), and it gets nothing else.
      if (addon && !addon.paired) {
        return { reply: { ok: true, app: 'yakala', apiVersion: API_VERSION, language: s.language, paired: false, ...(askedStore ? { store: storeId } : {}) } }
      }
      // Any local program may ping to see whether Yakala runs; only the extension counts as "connected".
      if (fromExtension) seen({ version: ext.version ?? from.clientVersion, browser: ext.browser }, { instance: instance ?? from.instance, origin: addon?.origin, family: from.family })
      const reply: Reply = {
        ok: true,
        app: 'yakala',
        version: deps.appVersion,
        ...(deps.extensionVersion ? { extension: deps.extensionVersion } : {}),
        apiVersion: API_VERSION,
        language: s.language,
        defaultQuality: s.defaultQuality,
        // For a program that has to know before it asks (the extension ships with the app's protocol version).
        ...(fromExtension ? {} : { features: ['clip'] }),
        // A paired add-on learns that its secret still counts (the pinned extension never pairs).
        ...(addon ? { paired: true } : {}),
        ...(askedStore ? { store: storeId } : {})
      }
      // A program about to show the local key first asks this app to prove it has the same key: other
      // users of this computer reach the same 127.0.0.1 ports, and their Yakala (or anything listening
      // there) must never receive it. Only an HMAC of this port and the program's own random nonce goes
      // back: the program checks it against the port it asked, so a proof passed on from here to
      // another port is no proof there.
      if (!absent(body.nonce)) {
        if (typeof body.nonce !== 'string' || !/^[0-9a-f]{32,128}$/.test(body.nonce)) bad('nonce', 'expected 32-128 hex characters')
        reply.proof = keyProof(deps.localToken, port, body.nonce)
      }
      return { reply }
    },

    async probe(body) {
      const request = parseProbeRequest(body.request, 'request')
      await acquireProbeSlot()
      try {
        let result: ProbeResult
        try {
          result = await deps.manager.probe(request)
        } catch (e) {
          if (!EngineError.is(e)) throw e
          result = { type: 'error', error: e.toAppError() }
        }
        return { reply: { ok: true, result: forExtension(result) }, host: hostOf(request.url) }
      } finally {
        releaseProbeSlot()
      }
    },

    async download(body, from) {
      const { local } = from
      // An AI connection that shows no key cannot learn where its file went: refuse before anything
      // is queued. Seen with the bridge of an older Yakala still running in an open AI app session.
      if (from.assistant && !local) throw new ApiHttpError(403, 'key-required', RECONNECT)
      const request = parseDownloadRequest(body.request, 'request', from)
      const mode = optEnum(body.mode, 'mode', ['quick', 'ask', 'reuse', 'take'] as const) ?? 'quick'
      const host = hostOf(request.url)
      // "take": a download the browser is running right now (the extension's hand-off). Yakala starts it
      // at once and says whether it has it; the extension cancels the browser's own only then.
      if (mode === 'take') {
        if (!from.fromExtension) throw new ApiHttpError(403, 'forbidden', 'Only the browser extension hands downloads over')
        if (request.kind !== 'file') bad('request.kind', 'only files are handed over')
        const t = await deps.manager.take(request)
        if (!t.ok) return { reply: { ok: true, action: 'refused', reason: t.error.code }, host }
        return { reply: { ok: true, action: 'taken', items: [{ id: t.item.id, title: t.item.title, status: t.item.status, duplicate: t.duplicate }] }, host }
      }
      // "reuse": only what is downloaded already; nothing is queued and no window opens. A program asks
      // this before it has the page read, so that a video it was given before is handed over even when
      // the page cannot be read any more (taken down, no connection, a site that limits requests).
      const reuse = mode === 'reuse'
      if (reuse && !local) throw new ApiHttpError(403, from.fromExtension ? 'forbidden' : 'key-required', 'Finished downloads are only told to a program with the local key (X-Yakala-Token)')
      if (request.outputDir) {
        try {
          // From here on the folder that was checked is the one used: a link swapped in later cannot
          // move the download somewhere else.
          request.outputDir = await usableFolder(request.outputDir)
        } catch (e) {
          // Nothing can have finished in a folder that cannot be used. And a question that changes
          // nothing must not tell which folders exist: a page that steers an assistant could list them.
          if (reuse && e instanceof ApiHttpError) return { reply: { ok: true, action: 'none' }, host }
          throw e
        }
      }
      const candidates = optCandidates(body.candidates, 'candidates')
      // A finished download this program (the AI app) asked for before, of this very link, quality and folder.
      const downloaded = async (): Promise<{ reply: Reply; host?: string } | undefined> => {
        const have = await findDownloaded(deps.manager.list(), request, deps.settings.get().downloadDir)
        if (!have) return undefined
        // Its file was just found, unchanged. A mark that it was gone (Yakala started before its drive
        // was connected) is out of date, and would tell the program the opposite.
        if (have.fileMissing) await deps.manager.refreshFiles([have.id]).catch((e) => log.warn('refreshFiles failed:', errorMessage(e)))
        if (from.assistant) handed.add(have.id)
        return { reply: { ok: true, action: 'queued', items: [{ id: have.id, title: have.title, status: have.status, duplicate: true }] }, host }
      }
      if (reuse) return (await downloaded()) ?? { reply: { ok: true, action: 'none' }, host }
      const hasQuality = !!(request.qualityId || request.formatSelector)
      // A direct file has no quality to choose, so "always ask" does not apply to it.
      const askByDefault = !hasQuality && request.kind !== 'file' && deps.settings.get().defaultQuality === 'ask'
      if (mode === 'ask' || askByDefault) {
        const probe: ProbeRequest = { url: request.url }
        if (request.pageUrl) probe.pageUrl = request.pageUrl
        if (request.title) probe.titleHint = request.title
        if (request.headers) probe.headers = request.headers
        if (request.cookies) probe.cookies = request.cookies
        if (candidates) probe.candidates = candidates
        if (request.noPlaylist !== undefined) probe.noPlaylist = request.noPlaylist
        if (request.kind === 'file') probe.force = 'file'
        // The person confirms this one in Yakala's window, so it is theirs ('app'), not the program's: the
        // limits for what programs may save do not apply to what a person saw and chose.
        emit({ type: 'add', request: probe, autoProbe: true, source: request.source === 'api' ? 'app' : request.source })
        return { reply: { ok: true, action: 'opened' }, host }
      }
      if (local) {
        const have = await downloaded()
        if (have) return have
      }
      const known = new Set(deps.manager.list().map((i) => i.id))
      const items = await deps.manager.add([request])
      // The manager may answer with a download of the same request still in progress: for a program
      // with the key only one of a program's own (findActiveDuplicate), which it may follow.
      if (from.assistant) for (const i of items) handed.add(i.id)
      return {
        reply: {
          ok: true,
          action: 'queued',
          items: items.map((i) => ({ id: i.id, title: i.title, status: i.status, duplicate: known.has(i.id) }))
        },
        host
      }
    },

    async open(body) {
      const view = optEnum(body.view, 'view', ['downloads', 'settings', 'extension'] as const)
      if (absent(body.request)) {
        emit(view ? { type: 'show', view } : { type: 'show' })
        return { reply: { ok: true, action: 'opened' } }
      }
      const request = parseProbeRequest(body.request, 'request')
      emit({ type: 'add', request, autoProbe: true, source: 'extension' })
      return { reply: { ok: true, action: 'opened' }, host: hostOf(request.url) }
    },

    async status(_body, { assistant }) {
      // An AI connection sees only what it asked for: the titles of the user's own downloads
      // would otherwise reach a model that a web page may be steering.
      return {
        reply: { ok: true, stats: deps.manager.stats(), recent: recentItems(assistant ? deps.manager.list().filter(seenByAssistant) : deps.manager.list(), Date.now()) }
      }
    },

    async items(body, { local, fromExtension, assistant }) {
      // File paths are for trusted programs on this computer; the browser side never gets them.
      // The extension is simply not allowed; a program is told what it is missing.
      if (!local) throw new ApiHttpError(403, fromExtension ? 'forbidden' : 'key-required', assistant ? RECONNECT : 'File paths need the local key (X-Yakala-Token)')
      const list: unknown = body.ids
      if (!Array.isArray(list) || list.length === 0 || list.length > MAX_ITEM_IDS) bad('ids', `expected 1..${MAX_ITEM_IDS} download ids`)
      const ids = new Set(
        list.map((v, i) => {
          if (typeof v !== 'string' || !v || v.length > 100 || CONTROL.test(v)) bad(`ids[${i}]`, 'expected a download id')
          return v
        })
      )
      const items: ItemState[] = []
      const missing: string[] = []
      for (const id of ids) {
        const item = deps.manager.get(id)
        if (item && (!assistant || seenByAssistant(item))) items.push(itemState(item))
        else missing.push(id)
      }
      return { reply: { ok: true, items, missing } }
    },

    /**
     * An add-on whose origin is not pinned (Firefox) asks to pair ({code, ext}), then asks for the
     * answer ({request}): see core/pairing.ts. Only such add-ons: the pinned extension needs no
     * pairing, and a program has no origin to pair.
     */
    async pair(body, { addon }) {
      if (!addon || !pairing) throw new ApiHttpError(403, 'forbidden', 'Pairing is only for browser add-ons without a fixed id')
      if (addon.paired) return { reply: { ok: true, status: 'paired' } }
      if (!absent(body.request)) {
        const id = optString(body.request, 'request', 64)
        if (!id || !PAIR_REQUEST_ID.test(id)) bad('request', 'expected a pairing request id')
        const answer = await pairing.poll(addon.origin, id, PAIR_POLL_WAIT_MS)
        // The secret is in this answer exactly once; it is never logged (only "pair 200 …" is). The
        // add-on keeps it with the id of this Yakala, which gave it.
        return { reply: { ok: true, ...answer, ...(answer.status === 'approved' ? { store: storeId } : {}) } }
      }
      const code = optString(body.code, 'code', 16)
      if (!code || !PAIR_CODE.test(code)) bad('code', 'expected a code like K7Q-2M9')
      const ext = extOf(body)
      const started = pairing.request(addon.origin, { code, ...ext })
      if (!started.ok) {
        const retry = started.retryAfterMs ? { 'Retry-After': String(Math.max(1, Math.ceil(started.retryAfterMs / 1000))) } : undefined
        if (started.reason === 'busy') throw new ApiHttpError(409, 'pair-busy', 'Another pairing request is waiting for an answer', false, retry)
        if (started.reason === 'hold') throw new ApiHttpError(409, 'pair-hold', 'A pairing request was answered a moment ago: ask again in a few seconds', false, retry)
        if (started.reason === 'cooldown') throw new ApiHttpError(429, 'pair-denied', 'Pairing was refused a moment ago', false, retry)
        throw new ApiHttpError(429, 'rate-limited', 'Too many pairing requests', false, retry)
      }
      return { reply: { ok: true, status: 'pending', request: started.id, expiresIn: Math.max(0, started.expiresAt - Date.now()) } }
    }
  }

  /* -------------------------------- request pipeline -------------------------------- */

  const handle = async (req: IncomingMessage, res: ServerResponse, port: number): Promise<void> => {
    const started = Date.now()
    const origin = headerValue(req, 'origin')
    // An add-on whose origin cannot be pinned (Firefox) counts as the extension only once paired;
    // before that it may ping and pair. Its answers carry CORS headers either way: it is an add-on,
    // not a web page, and it must be able to read "pair first" when its site access is restricted.
    const addonOrigin = origin !== undefined && !allowedOrigins.has(origin) && pairing?.isPairable(origin) ? origin : undefined
    const corsOrigin = origin !== undefined && (allowedOrigins.has(origin) || addonOrigin !== undefined) ? origin : undefined

    const send = (status: number, body: Reply | null, extra?: Record<string, string>): void => {
      if (res.headersSent || res.writableEnded || res.destroyed) return
      res.statusCode = status
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Vary', 'Origin')
      if (corsOrigin) res.setHeader('Access-Control-Allow-Origin', corsOrigin)
      for (const [k, v] of Object.entries(extra ?? {})) res.setHeader(k, v)
      if (body === null) {
        res.setHeader('Content-Length', '0')
        res.end()
        return
      }
      const json = JSON.stringify(body)
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.setHeader('Content-Length', String(Buffer.byteLength(json)))
      res.end(json)
    }
    const fail = (status: number, code: ApiErrorCode, message: string, extra?: Record<string, string>, more?: Record<string, string>): void => {
      send(status, { ok: false, error: { code, message, ...more } }, extra)
    }
    const reject = (status: number, code: ApiErrorCode, message: string, extra?: Record<string, string>, more?: Record<string, string>): void => {
      logRejection(status, message)
      fail(status, code, message, extra, more)
    }

    // 1. method
    if (req.method !== 'POST' && req.method !== 'OPTIONS') {
      reject(405, 'method-not-allowed', 'Only POST is supported', { Allow: 'POST, OPTIONS' })
      return
    }
    // 2. Host (DNS-rebinding guard)
    const host = (headerValue(req, 'host') ?? '').toLowerCase()
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
      reject(403, 'forbidden', 'Host not allowed')
      return
    }
    // 3. Origin
    if (origin !== undefined && !corsOrigin) {
      reject(403, 'forbidden', 'Origin not allowed')
      return
    }
    // CORS preflight (only ever answered for allow-listed origins and add-ons that may pair)
    if (req.method === 'OPTIONS') {
      if (!corsOrigin) {
        reject(403, 'forbidden', 'Preflight without an allowed Origin')
        return
      }
      if (addonOrigin) {
        // A preflight shows no secret: a paired origin gets every endpoint (the request itself must
        // then show the secret), one that is not paired only ping and pair.
        const asked = endpointOf(req.url)
        if (asked !== 'ping' && asked !== 'pair' && !pairing?.isPaired(addonOrigin)) {
          reject(403, 'not-paired', 'Pair with Yakala first')
          return
        }
      }
      send(204, null, {
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': addonOrigin ? `content-type, ${API_CLIENT_HEADER}, ${API_PAIR_HEADER}` : `content-type, ${API_CLIENT_HEADER}`,
        'Access-Control-Allow-Private-Network': 'true',
        'Access-Control-Max-Age': '600'
      })
      return
    }
    // 4. client header (forces a preflight for any web page → CSRF-proof)
    const client = headerValue(req, API_CLIENT_HEADER)
    if (!client || client.length > MAX_CLIENT_HEADER || CONTROL.test(client)) {
      reject(403, 'forbidden', `Missing ${API_CLIENT_HEADER} header`)
      return
    }
    const clientVersion = /^extension\/([0-9A-Za-z.+-]{1,32})/.exec(client)?.[1]
    const clientInstance = CLIENT_INSTANCE.exec(client)?.[1]
    // 4b. the local key: whoever shows one must show the right one, and never from a browser context
    const presented = headerValue(req, API_TOKEN_HEADER)
    if (presented !== undefined && (origin !== undefined || !sameToken(presented, deps.localToken))) {
      reject(403, 'invalid-key', 'Invalid local key')
      return
    }
    const trusted = presented !== undefined

    const endpoint = endpointOf(req.url)
    if (!endpoint) {
      fail(404, 'not-found', 'Unknown endpoint')
      log.debug('404 unknown endpoint')
      return
    }
    // 4c. an add-on that pairs: a secret it shows must be its own (else it pairs again); without one
    // it may only ping and pair. Compared in constant time, never logged. Its refusals name this
    // Yakala (`store`): the add-on forgets a secret only when the Yakala that gave it says so.
    let addon: From['addon']
    if (addonOrigin && pairing) {
      const secret = headerValue(req, API_PAIR_HEADER)
      const check = secret === undefined ? false : pairing.verify(addonOrigin, secret)
      const who = { store: storeId }
      // The saved pairings cannot be read right now: "pair again" would make the add-on drop a secret
      // that may still count. It keeps it and asks again.
      if (check === 'unknown') {
        reject(503, 'pair-unknown', 'Yakala cannot read its paired browsers right now: try again in a moment', { 'Retry-After': '2' }, who)
        return
      }
      const paired = check === true
      if (secret !== undefined && !paired) {
        reject(403, 'not-paired', 'Not paired with Yakala (any more): pair again', undefined, who)
        return
      }
      if (!paired && endpoint !== 'ping' && endpoint !== 'pair') {
        reject(403, 'not-paired', 'Pair with Yakala first', undefined, who)
        return
      }
      addon = { origin: addonOrigin, paired }
    }
    const family = addon ? 'gecko' : corsOrigin !== undefined ? 'chromium' : undefined

    let status = 500
    let targetHost: string | undefined
    try {
      // 5. content type, size, JSON
      if (!isJsonContentType(headerValue(req, 'content-type'))) {
        throw new ApiHttpError(415, 'unsupported-media-type', 'Content-Type must be application/json')
      }
      const raw = await readBody(req)
      let body: unknown
      try {
        body = JSON.parse(raw.length ? utf8.decode(raw) : '{}')
      } catch {
        throw new ApiHttpError(400, 'bad-request', 'Body is not valid UTF-8 JSON')
      }
      if (!isObj(body)) throw new ApiHttpError(400, 'bad-request', 'Body must be a JSON object')
      // A test script or another local tool must never make the guide say "Eklenti bağlandı", nor
      // an add-on that is not paired.
      const fromExtension = addon ? addon.paired : corsOrigin !== undefined || clientVersion !== undefined
      if (endpoint !== 'ping' && endpoint !== 'pair') {
        if (fromExtension) seen({ version: clientVersion }, { instance: clientInstance, origin: addon?.origin, family })
      }
      // 6. per-endpoint validation + dispatch
      // Until the saved list is loaded the app cannot tell what is already downloaded or known.
      if (endpoint !== 'ping' && endpoint !== 'pair' && deps.ready) await deps.ready
      const from: From = { fromExtension, local: trusted && !fromExtension, assistant: !fromExtension && /^mcp\//i.test(client), instance: clientInstance, family, clientVersion }
      if (addon) from.addon = addon
      const { reply, host: h } = await handlers[endpoint](body, from, port)
      targetHost = h
      status = 200
      send(200, reply)
    } catch (e) {
      if (e instanceof ApiHttpError) {
        status = e.status
        fail(e.status, e.code, e.message, e.hangUp || e.headers ? { ...e.headers, ...(e.hangUp ? { Connection: 'close' } : {}) } : undefined)
      } else {
        status = 500
        log.error(`${endpoint} failed:`, errorMessage(e))
        fail(500, 'internal', 'Internal error')
      }
    } finally {
      const line = `${endpoint} ${status}${targetHost ? ` ${targetHost}` : ''} ${Date.now() - started} ms`
      if (status >= 500) log.warn(line)
      else if (endpoint === 'ping' || endpoint === 'status' || endpoint === 'items' || endpoint === 'pair') log.debug(line)
      else log.info(line)
    }
  }

  /* -------------------------------- bind -------------------------------- */

  let lastError: unknown
  for (const port of ports) {
    const server = createServer({ requestTimeout: 30_000, headersTimeout: 10_000, keepAliveTimeout: 5_000 }, (req, res) => {
      handle(req, res, port).catch((e) => {
        log.error('unhandled API error:', errorMessage(e))
        if (!res.headersSent) {
          res.statusCode = 500
          res.end()
        }
      })
    })
    server.on('clientError', (err: NodeJS.ErrnoException, socket) => {
      if (err.code !== 'ECONNRESET' && socket.writable && !socket.writableEnded) {
        socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      } else {
        socket.destroy()
      }
    })
    try {
      await listen(server, port)
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      // EACCES: Windows reserves some port ranges (Hyper-V / WinNAT excluded ranges).
      if (code === 'EADDRINUSE' || code === 'EACCES') {
        lastError = e
        log.debug(`port ${port} unavailable (${code})`)
        continue
      }
      throw e
    }
    server.on('error', (e) => log.error('API server error:', errorMessage(e)))

    let closing: Promise<void> | undefined
    const api: ApiServer = {
      port,
      close: () =>
        (closing ??= new Promise<void>((resolve) => {
          server.close(() => resolve())
          server.closeAllConnections()
        }))
    }
    return api
  }
  throw new Error(
    `No free port for the local API in ${ports[0]}–${ports[ports.length - 1]}` +
      (lastError ? ` (${errorMessage(lastError)})` : '')
  )
}

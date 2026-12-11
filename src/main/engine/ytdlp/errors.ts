/**
 * yt-dlp stderr → ErrorCode + short English message. Pure.
 *
 * Rules are ordered from specific to generic; the last `ERROR:` line is matched first (it is
 * the cause), then the whole stderr tail (warnings often carry the real reason, e.g. a 403
 * before "Requested format is not available").
 */
import type { ErrorCode } from '../../../shared/types'

export interface MappedError {
  code: ErrorCode
  message: string
}

interface Rule {
  re: RegExp
  code: ErrorCode
  message: string
}

const RULES: Rule[] = [
  // resources/plugins/yakala
  { re: /\[YakalaCheck\]/, code: 'unsupported', message: 'A list that names other files came instead of the video' },
  { re: /DRM[ -]?protected|\bhas_drm\b|Widevine|PlayReady|FairPlay|encrypted with DRM/i, code: 'drm', message: 'This video is DRM protected' },
  { re: /Sign in to confirm (?:your|you['’]re) age|age[- ]restricted|confirm your age|inappropriate for some users|age-gated/i, code: 'age-restricted', message: 'This video is age-restricted; sign-in required' },
  { re: /anti-bot challenge/i, code: 'browser-check', message: 'The site wants to check the browser first' },
  { re: /confirm you['’]re not a bot|not a robot|captcha|unusual traffic/i, code: 'rate-limited', message: 'The site asks to confirm you are not a bot' },
  { re: /rate[- ]?limit reached or login required/i, code: 'login-required', message: 'Login required (or the site rate-limited us)' },
  { re: /not (?:made )?available in your (?:country|region|location)|geo[- ]?restrict|blocked in your (?:country|region)|from your (?:country|location)|in your territory|geoblock|not available from your location|The uploader has not made this video available|IP address is blocked|blocked from accessing|HTTP Error 451/i, code: 'geo-blocked', message: 'Not available in your country' },
  { re: /members[- ]only|Join this channel|available to this channel['’]s members|exclusive to members|Premium members|requires a (?:YouTube )?Premium|only available (?:to|for) (?:subscribers|premium)|subscriber[_ -]only|premium_only/i, code: 'private', message: 'Members-only content' },
  { re: /Private video|This video is private|video is set to private|private account|This account is private|is a private/i, code: 'private', message: 'This video is private' },
  { re: /This content isn['’]t available|content is not available|isn['’]t available right now|This content is no longer available/i, code: 'private', message: 'This content is not available (private or removed)' },
  { re: /protected by a password|--video-password|password[- ]protected/i, code: 'private', message: 'This video is password protected' },
  // Facebook leaves the video data out of the page for logged-out visitors; yt-dlp then only reports
  // that it "cannot parse data". With the browser's session (extension) the same link works.
  { re: /\[facebook(?::[\w-]+)?\][^\n]*Cannot parse data/i, code: 'login-required', message: 'Facebook shows this video only to logged-in viewers' },
  // Embed-only / domain-restricted players: the page that embeds the video (→ browser extension) can play it.
  { re: /embed-only video|because of its privacy settings|cannot be played here|only be (?:played|embedded) on/i, code: 'login-required', message: 'This video only plays on the page that embeds it' },
  { re: /This live event will begin|Premieres in|will begin in|live event has ended|is_upcoming|Waiting for (?:scheduled )?stream|This live stream recording is not available|live stream is offline|stream is (?:not live|offline)|is not currently live/i, code: 'live', message: 'Live or upcoming stream is not downloadable right now' },
  { re: /No space left on device|\[Errno 28\]|ENOSPC|not enough space on the disk|disk (?:is )?full|WinError 112/i, code: 'disk-full', message: 'Not enough disk space' },
  { re: /Permission denied|\[Errno 13\]|EACCES|EPERM|EBUSY|Access is denied|WinError 5\b|being used by another process|WinError 32\b|Read-only file system|\[Errno 30\]/i, code: 'permission', message: 'Cannot write to the download folder' },
  { re: /ffmpeg (?:is )?not (?:found|installed)|ffprobe (?:is )?not (?:found|installed)|requested merging of multiple formats but ffmpeg is not installed|ffmpeg-location .* does not exist/i, code: 'engine-missing', message: 'ffmpeg is missing' },
  { re: /login required|requires? (?:a )?log ?in|log in to|sign in to (?:view|watch|see)|Use --cookies|--cookies-from-browser|account credentials|logged[- ]in|only available for registered users|needs authentication|authentication required|HTTP Error 401|401: Unauthorized|This video is only available to/i, code: 'login-required', message: 'Login required' },
  { re: /HTTP Error 429|429: Too Many Requests|Too Many Requests|rate[- ]limit/i, code: 'rate-limited', message: 'Too many requests; try again later' },
  { re: /HTTP Error 403|403: Forbidden|\bForbidden\b/i, code: 'login-required', message: 'Access denied by the site (HTTP 403)' },
  { re: /HTTP Error 404|404: Not Found|HTTP Error 410|410: Gone|Video unavailable|This video is unavailable|video (?:has been|was) removed|has been (?:removed|deleted)|no longer available|does not exist|Unable to (?:find|extract) video|video not found|(?<!fragment \d+ )Not Found\b|terminated|account (?:has been )?(?:suspended|deleted)/i, code: 'not-found', message: 'Video not found or removed' },
  { re: /Unsupported URL|No video formats found|no suitable (?:formats|InfoExtractor)|Unable to extract|There's no video in this|No video could be found|does not contain (?:a )?video|No media found|Unable to recognize/i, code: 'unsupported', message: 'No downloadable video found' },
  { re: /Requested format is not available/i, code: 'unsupported', message: 'Requested quality is not available' },
  { re: /is not a valid URL|Invalid URL/i, code: 'invalid-url', message: 'Invalid URL' },
  { re: /HTTP Error 5\d\d|5\d\d: (?:Internal Server Error|Bad Gateway|Service Unavailable|Gateway Time-?out)/i, code: 'network', message: 'The site had a server error; try again' },
  { re: /getaddrinfo|Name or service not known|nodename nor servname|Failed to resolve|Temporary failure in name resolution|No address associated|timed? ?out|Read timed out|Connection (?:reset|refused|aborted)|Network is unreachable|No route to host|Remote end closed|RemoteDisconnected|IncompleteRead|ECONNRESET|ETIMEDOUT|ECONNREFUSED|EHOSTUNREACH|WinError 100(?:5[34]|60|61)|WinError 11001|\[Errno 1100[1-4]\]|SSL: |CERTIFICATE_VERIFY_FAILED|Unable to download (?:webpage|API page|JSON metadata)|giving up after \d+ retries|got 0 bytes|Did not get any data blocks|fragment \d+ not found|unable to download video data/i, code: 'network', message: 'Network problem; check your connection' }
]

const ERROR_LINE = /^(?:\[[^\]]*\]\s*)?ERROR:\s*/i

/** "ERROR: [youtube] abc: Private video. Sign in…" → "Private video. Sign in…" */
export function cleanErrorLine(line: string): string {
  return line
    .replace(ERROR_LINE, '')
    .replace(/^\[[\w:.-]+\]\s*/, '')
    .replace(/^[\w-]{1,64}:\s+(?=[A-Z])/, '')
    .trim()
}

function matchRules(text: string): MappedError | undefined {
  for (const r of RULES) if (r.re.test(text)) return { code: r.code, message: r.message }
  return undefined
}

/** ERROR lines that only describe the symptom ("nothing to download"), not the cause. */
const SYMPTOM = /No video formats found|Requested format is not available/i
/** yt-dlp's last word about a piece it did not get: why stands in the ERROR lines before it. */
const NO_PIECE = /fragment \d+ not found/i
/** Causes worth surfacing over such a symptom (a 404 thumbnail or a flaky fragment are not). */
const CAUSES: ReadonlySet<ErrorCode> = new Set(['drm', 'age-restricted', 'browser-check', 'rate-limited', 'login-required', 'geo-blocked', 'private', 'live'])

/**
 * Maps the stderr tail of a failed yt-dlp run. `exitCode` is only used to tell "no error output"
 * apart from crashes.
 */
export function mapYtDlpError(stderr: readonly string[] | string, exitCode?: number | null): MappedError {
  const lines = (typeof stderr === 'string' ? stderr.split(/\r?\n/) : [...stderr]).map((l) => l.trim()).filter(Boolean)
  // "ERROR: \r[download] Got error: …" came as two lines (lines.ts).
  const errors = lines.filter((l, i) => /\bERROR:/.test(l) || lines[i - 1]?.endsWith('ERROR:'))
  const lastError = errors[errors.length - 1]
  if (lastError) {
    const why = NO_PIECE.test(lastError) ? matchRules(errors.filter((l) => !NO_PIECE.test(l)).join('\n')) : undefined
    if (why) return why
    const hit = matchRules(lastError)
    if (hit && SYMPTOM.test(lastError)) {
      // e.g. "WARNING: … HTTP Error 401" then "ERROR: … No video formats found": the warning is the cause.
      const cause = matchRules(lines.filter((l) => l !== lastError).join('\n'))
      if (cause && CAUSES.has(cause.code)) return cause
    }
    if (hit) return hit
  }
  const all = lines.join('\n')
  const hit = matchRules(all)
  if (hit) return hit
  if (lastError) {
    const msg = cleanErrorLine(lastError).slice(0, 200)
    return { code: 'unknown', message: msg || 'yt-dlp failed' }
  }
  if (exitCode == null) return { code: 'unknown', message: 'yt-dlp was terminated' }
  return { code: 'unknown', message: `yt-dlp exited with code ${exitCode}` }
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
 * Why a run for a part of a video failed. About a piece it did not get, yt-dlp's last word is "fragment 3 not found,
 * unable to continue", which the rules above take for the network, as they do "Giving up after 3 retries". But a status
 * is the site's answer: another way of asking may help, waiting does not.
 */
export function mapPartError(stderr: readonly string[], exitCode?: number | null): MappedError {
  const errors = errorLines(stderr)
  const why = errors.filter((l) => !/fragment \d+ not found/i.test(l))
  const e = mapYtDlpError(errors.length ? why : stderr, exitCode)
  // 408: the server waited too long for us.
  const status = /HTTP Error (4(?!08)\d\d)/.exec(why.join('\n'))?.[1]
  return e.code === 'network' && status ? { code: 'unknown', message: `The site refused it (HTTP ${status})` } : e
}

/** Failures of this computer, not of the way a run fetched: no other way of fetching fixes them. */
export const LOCAL_FAILURES: ReadonlySet<ErrorCode> = new Set<ErrorCode>(['disk-full', 'permission', 'engine-missing'])

/** Removes query strings (signatures, tokens) from URLs before showing / logging stderr. */
export function redactUrls(text: string): string {
  return text.replace(/(https?:\/\/[^\s?#"'<>]+)[?#][^\s"'<>]*/gi, '$1?…')
}

/** stderr tail → detail string for AppError.detail (last lines, URLs redacted). */
export function errorDetail(stderr: readonly string[], maxLines = 12): string | undefined {
  const lines = stderr.filter((l) => l.trim() && !/^YKP{1,2} /.test(l))
  if (!lines.length) return undefined
  return redactUrls(lines.slice(-maxLines).join('\n')).slice(0, 4000)
}

/** Known DRM-only streaming services: when yt-dlp cannot handle them, say "DRM" instead of "unsupported". */
const DRM_HOSTS = [
  'netflix.com',
  'disneyplus.com',
  'primevideo.com',
  'hbomax.com',
  'max.com',
  'tv.apple.com',
  'music.apple.com',
  'spotify.com',
  'open.spotify.com',
  'deezer.com',
  'tidal.com',
  'blutv.com',
  'exxen.com',
  'gain.tv',
  'tod.tv',
  'todtv.com.tr',
  'dsmartgo.com.tr',
  'tivibu.com.tr',
  'paramountplus.com',
  'peacocktv.com',
  'hulu.com',
  'crunchyroll.com',
  'mubi.com'
]

export function isDrmHost(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase()
    if (/(^|\.)amazon\.[a-z.]+$/.test(host) && /\/(gp\/video|video\/detail)/.test(new URL(url).pathname)) return true
    return DRM_HOSTS.some((d) => host === d || host.endsWith('.' + d))
  } catch {
    return false
  }
}

/** Key systems in an HLS/DASH manifest that mean DRM (standard HLS AES-128 is NOT DRM). */
export function manifestHasDrm(text: string): boolean {
  return (
    /urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed/i.test(text) || // Widevine
    /urn:uuid:9a04f079-9840-4286-ab92-e65be0885f95/i.test(text) || // PlayReady
    /urn:uuid:94ce86fb-07ff-4f43-adb8-93d2fa968ca2/i.test(text) || // FairPlay
    /com\.apple\.streamingkeydelivery/i.test(text) ||
    /com\.widevine\.alpha|com\.microsoft\.playready/i.test(text) ||
    /#EXT-X-(?:SESSION-)?KEY:[^\n]*METHOD=SAMPLE-AES(?:-CTR)?[^\n]*KEYFORMAT="(?!identity)/i.test(text)
  )
}

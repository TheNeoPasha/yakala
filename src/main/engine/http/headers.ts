/**
 * Request headers for the HTTP file engine: browser-like defaults, sanitized user headers
 * and a Cookie header built from the extension's cookie records (RFC 6265 matching).
 */
import { isIP } from 'node:net'
import type { CookieRecord } from '../../../shared/types'

/** Reduced UA string of a current desktop Chrome on Windows (Chrome 157, Nov 2026). */
export const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36'

/** Headers we control ourselves or that must never be forwarded. */
const DROPPED = new Set([
  'host',
  'connection',
  'keep-alive',
  'proxy-connection',
  'proxy-authorization',
  'transfer-encoding',
  'te',
  'trailer',
  'upgrade',
  'content-length',
  'content-type',
  'expect',
  'range',
  'if-range',
  'accept-encoding',
  'http2-settings'
])

const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/
// CR, LF, NUL and other controls would allow header injection.
// eslint-disable-next-line no-control-regex
const BAD_VALUE = /[\u0000-\u0008\u000a-\u001f\u007f]/

export function isValidHeader(name: string, value: string): boolean {
  return TOKEN.test(name) && name.length <= 256 && value.length <= 16 * 1024 && !BAD_VALUE.test(value)
}

/**
 * Header values go on the wire as latin1 bytes. Like Chrome, send non-ASCII text as its
 * UTF-8 bytes (the extension hands us decoded strings, e.g. cookie values with "ç").
 */
export function toWireValue(value: string): string {
  // eslint-disable-next-line no-control-regex
  return /[^\u0000-\u007f]/.test(value) ? Buffer.from(value, 'utf8').toString('latin1') : value
}

/**
 * Lower-cased, validated headers for every request of a download.
 * `referer` is used when the caller did not pass a Referer header.
 */
export function buildBaseHeaders(user: Record<string, string> | undefined, referer?: string): Record<string, string> {
  const out: Record<string, string> = {
    'user-agent': DEFAULT_USER_AGENT,
    accept: '*/*',
    'accept-language': 'tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7'
  }
  if (user) {
    let count = 0
    for (const [rawName, rawValue] of Object.entries(user)) {
      if (typeof rawValue !== 'string') continue
      const name = rawName.trim().toLowerCase()
      const value = rawValue.trim()
      if (!name || DROPPED.has(name) || !isValidHeader(name, value)) continue
      out[name] = toWireValue(value)
      if (++count >= 64) break
    }
  }
  if (!out.referer && referer && /^https?:\/\//i.test(referer) && isValidHeader('referer', referer))
    out.referer = toWireValue(referer)
  // Identity encoding: byte ranges must address the stored bytes, never a gzip stream.
  out['accept-encoding'] = 'identity'
  return out
}

function domainMatches(host: string, cookie: CookieRecord): boolean {
  const raw = (cookie.domain || '').trim().toLowerCase()
  if (!raw) return false
  const domain = raw.replace(/^\./, '')
  if (!domain) return false
  if (host === domain) return true
  // Host-only cookies and IP addresses require an exact match.
  if (cookie.hostOnly === true || isIP(host) !== 0) return false
  return host.endsWith(`.${domain}`)
}

function pathMatches(requestPath: string, cookiePath: string): boolean {
  const cp = cookiePath && cookiePath.startsWith('/') ? cookiePath : '/'
  if (requestPath === cp) return true
  if (!requestPath.startsWith(cp)) return false
  return cp.endsWith('/') || requestPath.charAt(cp.length) === '/'
}

// RFC 6265 cookie-octets are stricter; we only refuse what could break the header.
// eslint-disable-next-line no-control-regex
const BAD_COOKIE = /[;\u0000-\u001f\u007f]/

/** `Cookie` header value for `url` from the records that match it (or undefined). */
export function cookieHeaderFor(url: URL, cookies: readonly CookieRecord[] | undefined, nowMs = Date.now()): string | undefined {
  if (!cookies || cookies.length === 0) return undefined
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  const secure = url.protocol === 'https:'
  const path = url.pathname || '/'
  const matched: CookieRecord[] = []
  for (const c of cookies) {
    if (!c || typeof c.name !== 'string' || typeof c.value !== 'string') continue
    if (!c.name || BAD_COOKIE.test(c.name) || /[=\s]/.test(c.name) || BAD_COOKIE.test(c.value)) continue
    if (typeof c.expirationDate === 'number' && c.expirationDate * 1000 <= nowMs) continue
    if (c.secure && !secure) continue
    if (!domainMatches(host, c)) continue
    if (!pathMatches(path, typeof c.path === 'string' ? c.path : '/')) continue
    matched.push(c)
  }
  if (matched.length === 0) return undefined
  // RFC 6265 §5.4: longer paths first.
  matched.sort((a, b) => (b.path?.length ?? 0) - (a.path?.length ?? 0))
  return matched.map((c) => `${toWireValue(c.name)}=${toWireValue(c.value)}`).join('; ')
}

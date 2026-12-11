/**
 * Request headers from the browser (Referer, User-Agent, Origin …) → `--add-headers Name:Value`.
 * Hop-by-hop / transport headers are dropped: yt-dlp manages them itself, and e.g. a copied
 * Accept-Encoding or Range would corrupt downloads. Cookies travel via the cookie file only, which is
 * matched against every host. --add-headers is not: yt-dlp sends those headers to every host a page
 * leads to, so a password or token (Authorization) is never among them.
 */

const DROP = new Set([
  'authorization',
  'host',
  'connection',
  'keep-alive',
  'proxy-connection',
  'proxy-authorization',
  'proxy-authenticate',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'content-length',
  'content-type',
  'content-encoding',
  'cookie',
  'cookie2',
  'set-cookie',
  'accept-encoding',
  'range',
  'if-range',
  'if-none-match',
  'if-modified-since',
  'if-match',
  'if-unmodified-since',
  'expect',
  'http2-settings',
  'priority'
])

const TOKEN = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,128}$/
const MAX_HEADERS = 40
const MAX_VALUE = 8192

const CANONICAL: Record<string, string> = {
  referer: 'Referer',
  'user-agent': 'User-Agent',
  origin: 'Origin',
  accept: 'Accept',
  'accept-language': 'Accept-Language'
}

function canonicalName(name: string): string {
  const lower = name.toLowerCase()
  return CANONICAL[lower] ?? lower.replace(/(^|-)([a-z])/g, (_m, p: string, c: string) => p + c.toUpperCase())
}

/** Cleans and de-duplicates (case-insensitively, last wins) a header map. */
export function sanitizeHeaders(headers: Record<string, string> | undefined | null): Array<[string, string]> {
  if (!headers || typeof headers !== 'object') return []
  const out = new Map<string, [string, string]>()
  for (const [rawName, rawValue] of Object.entries(headers)) {
    if (typeof rawName !== 'string' || typeof rawValue !== 'string') continue
    const name = rawName.trim()
    if (!TOKEN.test(name)) continue // also rejects HTTP/2 pseudo headers (":authority")
    const lower = name.toLowerCase()
    if (DROP.has(lower) || lower.startsWith('proxy-') || lower.startsWith('sec-websocket')) continue
    let value = rawValue.replace(/[\r\n\0]/g, ' ').trim()
    // A browser never sends what is behind the #; the extension takes the tab's address as it is.
    if (lower === 'referer') value = value.replace(/#.*$/, '')
    if (!value || value.length > MAX_VALUE) continue
    out.set(lower, [canonicalName(name), value])
    if (out.size >= MAX_HEADERS) break
  }
  return [...out.values()]
}

export function headerArgs(headers: Array<[string, string]>): string[] {
  const args: string[] = []
  for (const [n, v] of headers) args.push('--add-headers', `${n}:${v}`)
  return args
}

/** Adds `Referer: pageUrl` for sniffed / generic streams when the caller did not send one. */
export function withReferer(
  headers: Array<[string, string]>,
  pageUrl: string | undefined,
  targetUrl: string
): Array<[string, string]> {
  if (!pageUrl || headers.some(([n]) => n.toLowerCase() === 'referer')) return headers
  let referer: string
  try {
    const page = new URL(pageUrl)
    if (page.protocol !== 'http:' && page.protocol !== 'https:') return headers
    // As a browser sends it: never what is behind the # (where a row of a post says which of its videos it is, playlist.ts).
    page.hash = ''
    referer = page.toString()
    const target = new URL(targetUrl)
    target.hash = ''
    if (referer === target.toString()) return headers
  } catch {
    return headers
  }
  return [...headers, ['Referer', referer]]
}

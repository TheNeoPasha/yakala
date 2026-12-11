/**
 * Network layer of the HTTP file engine: dispatchers (direct / proxy), GET with manual
 * redirect following (cookies re-matched per hop), response header helpers and error
 * classification.
 */
import { Readable } from 'node:stream'
import { Agent, ProxyAgent, request, type Dispatcher } from 'undici'
import type { CookieRecord, ErrorCode } from '../../../shared/types'
import { EngineError } from '../../contracts'
import { cookieHeaderFor, headersFor } from './headers'
import { repairLatin1 } from './filename'

export type ResponseHeaders = Dispatcher.ResponseData['headers']

const AGENT_OPTIONS = {
  // One TCP connection per segment is the whole point: HTTP/2 would multiplex them onto one.
  allowH2: false,
  connectTimeout: 15_000,
  keepAliveTimeout: 10_000,
  headersTimeout: 30_000,
  bodyTimeout: 60_000
} as const

/** Caches one undici dispatcher per proxy setting. */
export class Dispatchers {
  private readonly map = new Map<string, Dispatcher>()

  get(proxy: string | undefined): Dispatcher {
    const key = (proxy ?? '').trim()
    const hit = this.map.get(key)
    if (hit) return hit
    const d = key ? this.createProxy(key) : new Agent(AGENT_OPTIONS)
    this.map.set(key, d)
    return d
  }

  private createProxy(uri: string): Dispatcher {
    let u: URL
    try {
      u = new URL(uri)
    } catch {
      throw new EngineError('network', 'The proxy setting is not a valid URL')
    }
    if (u.protocol === 'socks4:' || u.protocol === 'socks4a:')
      throw new EngineError('unsupported', 'SOCKS4 proxies are not supported for direct file downloads (use HTTP or SOCKS5)')
    if (u.protocol !== 'http:' && u.protocol !== 'https:' && u.protocol !== 'socks5:' && u.protocol !== 'socks:')
      throw new EngineError('network', `Unsupported proxy protocol ${u.protocol}`)
    return new ProxyAgent({ uri, ...AGENT_OPTIONS })
  }

  async close(): Promise<void> {
    const all = [...this.map.values()]
    this.map.clear()
    await Promise.allSettled(all.map((d) => d.destroy()))
  }
}

export interface GetOptions {
  dispatcher: Dispatcher
  headers: Record<string, string>
  cookies?: readonly CookieRecord[]
  range?: string
  ifRange?: string
  signal: AbortSignal
  maxRedirects?: number
  headersTimeout?: number
  bodyTimeout?: number
}

export interface GetResult {
  statusCode: number
  headers: ResponseHeaders
  body: Readable
  /** URL after redirects. */
  url: string
  /**
   * The base headers as they were sent to `url`: what was meant for the first host only is gone after a
   * redirect to another one. Requests that go to `url` directly later must use these, never the originals.
   */
  sent: Record<string, string>
}

const REDIRECTS = new Set([301, 302, 303, 307, 308])

export function header(headers: ResponseHeaders, name: string): string | undefined {
  const v = headers[name]
  if (Array.isArray(v)) return v[0]
  return typeof v === 'string' ? v : undefined
}

const swallow = (): void => {}

/**
 * Discards a response body without throwing. Undici turns destroy() of an unfinished body
 * into an 'error' event (RequestAbortedError) — without a listener that would crash the process.
 */
export function discardBody(body: Readable): void {
  try {
    body.on('error', swallow)
    if (!body.destroyed) body.destroy()
  } catch {
    /* already gone */
  }
}

/**
 * The first bytes of a body, within `ms` (and up to the chunk `until` is found in); the rest is discarded.
 * For explaining an answer, never for the file.
 */
export async function readHead(res: { body: Readable }, max: number, ms = 3000, until?: RegExp): Promise<Buffer> {
  const chunks: Buffer[] = []
  let n = 0
  const timer = setTimeout(() => discardBody(res.body), ms)
  try {
    for await (const chunk of res.body as AsyncIterable<Buffer>) {
      chunks.push(chunk)
      n += chunk.length
      if (n >= max || until?.test(chunk.toString('latin1'))) break
    }
  } catch {
    /* whatever we got is enough */
  } finally {
    clearTimeout(timer)
  }
  discardBody(res.body)
  return Buffer.concat(chunks).subarray(0, max)
}

/**
 * The first bytes of a body, `max` of them or all there are; no more are waited for once `until` is found in
 * them. Unlike with readHead they stay in the body: the answer can still become the file.
 */
export async function peek(res: GetResult, max: number, until: RegExp): Promise<Buffer> {
  let head = Buffer.alloc(0)
  for await (const chunk of res.body.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    head = Buffer.concat([head, chunk])
    if (head.length < max && !until.test(chunk.toString('latin1'))) continue
    res.body.unshift(head)
    return head.subarray(0, max)
  }
  res.body = Readable.from([head])
  return head
}

/** GET that follows up to `maxRedirects` redirects itself, so cookies and headers can be re-scoped per hop. */
export async function httpGet(url: string, o: GetOptions): Promise<GetResult> {
  let current = new URL(url)
  let base = o.headers
  const max = o.maxRedirects ?? 10
  for (let hop = 0; ; hop++) {
    const headers: Record<string, string> = { ...base }
    const cookie = cookieHeaderFor(current, o.cookies)
    if (cookie) headers['cookie'] = cookie
    if (o.range) headers['range'] = o.range
    if (o.ifRange) headers['if-range'] = o.ifRange
    const res = await request(current, {
      dispatcher: o.dispatcher,
      method: 'GET',
      headers,
      signal: o.signal,
      headersTimeout: o.headersTimeout,
      bodyTimeout: o.bodyTimeout
    })
    const location = header(res.headers, 'location')
    if (REDIRECTS.has(res.statusCode) && location) {
      discardBody(res.body)
      if (hop >= max) throw new EngineError('network', `Too many redirects (more than ${max})`)
      let next: URL
      try {
        next = new URL(repairLatin1(location.trim()), current)
      } catch {
        throw new EngineError('network', 'The server sent an invalid redirect')
      }
      if (next.protocol !== 'http:' && next.protocol !== 'https:')
        throw new EngineError('unsupported', `Redirect to an unsupported protocol (${next.protocol})`)
      base = headersFor(next, current, base)
      current = next
      continue
    }
    return { statusCode: res.statusCode, headers: res.headers, body: res.body, url: current.href, sent: base }
  }
}

/* ------------------------------------------------------------------------------------ */
/* Header parsing                                                                         */
/* ------------------------------------------------------------------------------------ */

export interface ContentRange {
  start: number
  end: number
  /** undefined for `bytes a-b/*` */
  total?: number
}

/** `bytes a-b/total` (also `bytes a-b/*`). `bytes * /total` returns {start:-1,end:-1,total}. */
export function parseContentRange(value: string | undefined): ContentRange | undefined {
  if (!value) return undefined
  const v = value.trim()
  let m = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(v)
  if (m) {
    const start = Number(m[1])
    const end = Number(m[2])
    const total = m[3] === '*' ? undefined : Number(m[3])
    if (end < start || (total !== undefined && end >= total)) return undefined
    return { start, end, total }
  }
  m = /^bytes\s+\*\/(\d+)$/i.exec(v)
  if (m) return { start: -1, end: -1, total: Number(m[1]) }
  return undefined
}

/**
 * How many bytes of a 206 come before `from` (at most `max`); undefined: it does not bring that byte, or is not what
 * it says. Scripts exist that send the whole file, or another piece of it, under the range they were asked for:
 * the length of the answer gives them away.
 */
export function bytesBefore(headers: ResponseHeaders, from: number, max: number): number | undefined {
  const cr = parseContentRange(header(headers, 'content-range'))
  if (!cr || cr.start < 0 || cr.start > from || cr.end < from || from - cr.start > max) return undefined
  const says = cr.end - cr.start + 1
  const length = parseContentLength(header(headers, 'content-length')) ?? says
  return length > says || (length < says && cr.start < from) ? undefined : from - cr.start
}

export function parseContentLength(value: string | undefined): number | undefined {
  if (!value || !/^\s*\d+\s*$/.test(value)) return undefined
  const n = Number(value)
  return Number.isSafeInteger(n) ? n : undefined
}

/** Retry-After in ms (delta-seconds or HTTP-date); undefined when absent/invalid. */
export function parseRetryAfter(value: string | undefined, nowMs = Date.now()): number | undefined {
  if (!value) return undefined
  const v = value.trim()
  if (/^\d+$/.test(v)) return Number(v) * 1000
  const t = Date.parse(v)
  if (Number.isNaN(t)) return undefined
  return Math.max(0, t - nowMs)
}

/** A strong ETag usable in If-Range (weak validators are not allowed there). */
export function strongEtag(etag: string | undefined): string | undefined {
  if (!etag) return undefined
  const v = etag.trim()
  return v && !/^W\//i.test(v) ? v : undefined
}

/* ------------------------------------------------------------------------------------ */
/* Errors                                                                                 */
/* ------------------------------------------------------------------------------------ */

/** An HTTP status that ended a request. */
export class HttpStatusError extends Error {
  readonly status: number
  readonly retryAfterMs?: number
  /** What the answer was about, when it said more than its status (links.ts): never worth a retry. */
  readonly refusal?: { code: ErrorCode; message: string }
  constructor(status: number, retryAfterMs?: number, refusal?: { code: ErrorCode; message: string }) {
    super(`HTTP ${status}`)
    this.name = 'HttpStatusError'
    this.status = status
    this.retryAfterMs = retryAfterMs
    if (refusal) this.refusal = refusal
  }
}

export interface Classified {
  code: ErrorCode
  retryable: boolean
  message: string
  retryAfterMs?: number
  /** Too many connections / slow down: on a secondary connection, give up the connection, not the download. */
  connectionLimit?: boolean
}

export function classifyStatus(status: number, retryAfterMs?: number): Classified {
  const message = `The server answered HTTP ${status}`
  if (status === 401) return { code: 'login-required', retryable: false, message }
  if (status === 403) return { code: 'login-required', retryable: false, message, connectionLimit: true }
  if (status === 404 || status === 410) return { code: 'not-found', retryable: false, message }
  if (status === 407) return { code: 'network', retryable: false, message: 'The proxy requires authentication (HTTP 407)' }
  if (status === 451) return { code: 'geo-blocked', retryable: false, message }
  if (status === 429) return { code: 'rate-limited', retryable: true, message, retryAfterMs, connectionLimit: true }
  if (status === 408 || status === 425) return { code: 'network', retryable: true, message, retryAfterMs }
  if (status === 503) return { code: 'network', retryable: true, message, retryAfterMs, connectionLimit: true }
  if (status >= 500) return { code: 'network', retryable: status !== 501 && status !== 505, message, retryAfterMs }
  return { code: 'unknown', retryable: false, message }
}

const RETRYABLE_NET = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'ETIMEDOUT',
  'EPIPE',
  'EHOSTUNREACH',
  'EHOSTDOWN',
  'ENETUNREACH',
  'ENETDOWN',
  'ENETRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EAI_FAIL',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
  'UND_ERR_CLOSED',
  'UND_ERR_DESTROYED',
  'UND_ERR_RES_CONTENT_LENGTH_MISMATCH',
  'UND_ERR_PRX_CONN',
  'ERR_STREAM_PREMATURE_CLOSE'
])

function errCode(e: unknown): string {
  if (typeof e !== 'object' || e === null) return ''
  const code = (e as { code?: unknown }).code
  if (typeof code === 'string') return code
  const cause = (e as { cause?: unknown }).cause
  return cause && cause !== e ? errCode(cause) : ''
}

export function classifyError(e: unknown): Classified {
  if (e instanceof HttpStatusError)
    return e.refusal ? { code: e.refusal.code, retryable: false, message: `${e.refusal.message} (HTTP ${e.status})` } : classifyStatus(e.status, e.retryAfterMs)
  // Our own EngineErrors are deliberate decisions (too many redirects, disk full …): never retried.
  if (EngineError.is(e)) return { code: e.code, retryable: false, message: e.message }
  const code = errCode(e)
  const message = e instanceof Error ? e.message : String(e)
  if (RETRYABLE_NET.has(code)) return { code: 'network', retryable: true, message: message || code }
  if (/^(CERT_|ERR_TLS_|ERR_SSL_)|SELF_SIGNED|UNABLE_TO_VERIFY|DEPTH_ZERO/.test(code))
    return { code: 'network', retryable: false, message: `TLS certificate problem: ${message}` }
  if (code === 'UND_ERR_INVALID_ARG' || e instanceof TypeError) return { code: 'unknown', retryable: false, message }
  if (/socket|network|timeout|other side closed|terminated/i.test(message)) return { code: 'network', retryable: true, message }
  return { code: 'unknown', retryable: true, message: message || 'Unknown network error' }
}

export function toEngineError(e: unknown): EngineError {
  if (EngineError.is(e)) return e
  const c = classifyError(e)
  // The server's Retry-After travels on, so the manager's automatic retry waits at least that long.
  return new EngineError(c.code, c.message, e instanceof Error && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : undefined, c.retryAfterMs)
}

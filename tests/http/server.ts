/**
 * Local HTTP server for the file-engine tests: byte ranges, per-connection throttling,
 * ETags, fault injection, redirects, HTML / manifests, and request statistics.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createHash, randomBytes } from 'node:crypto'
import type { AddressInfo } from 'node:net'

export interface TestFile {
  data: Buffer
  contentType?: string
  disposition?: string
  etag?: string
  lastModified?: string
  /** Honour Range requests (default true). */
  ranges?: boolean
  /** Send `Accept-Ranges: bytes` (default = ranges). */
  advertiseRanges?: boolean
  /** Bytes/s per connection; a function can vary it by the requested start offset. */
  throttle?: number | ((start: number) => number)
  /** No Content-Length (chunked transfer). */
  chunked?: boolean
  /** Fail requests with this status while the predicate says so (n = 1-based request count for this path). */
  failWhen?: (n: number, range: string | undefined) => number | undefined
  /** Extra headers on failed responses (e.g. Retry-After). */
  failHeaders?: Record<string, string>
  /** Answer 503 while this many requests for the path are already being served. */
  limitConnections?: number
  /** Status for requests over `limitConnections` (default 503). */
  limitStatus?: number
  /** Delay the response headers of the n-th accepted request (it counts as busy meanwhile). */
  headerDelayMs?: (n: number) => number | undefined
  /** Return false to ignore the Range header of a request starting at `start` (→ 200 full body). */
  honourRange?: (start: number) => boolean
}

export interface RequestLog {
  path: string
  range?: string
  ifRange?: string
  cookie?: string
  userAgent?: string
  referer?: string
  status: number
}

export interface TestServer {
  url: string
  files: Map<string, TestFile>
  /** Custom handlers by path (checked before files). */
  routes: Map<string, (req: IncomingMessage, res: ServerResponse) => void>
  log: RequestLog[]
  /** Max simultaneous open requests seen for file paths. */
  maxConcurrent: number
  bytesSent: number
  reset(): void
  close(): Promise<void>
}

export const sha256 = (b: Buffer): string => createHash('sha256').update(b).digest('hex')
export const randomData = (size: number): Buffer => randomBytes(size)

function parseRange(header: string | undefined, size: number): { start: number; end: number } | 'invalid' | undefined {
  if (!header) return undefined
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m) return 'invalid'
  let start: number
  let end: number
  if (m[1] === '') {
    const suffix = Number(m[2])
    start = Math.max(0, size - suffix)
    end = size - 1
  } else {
    start = Number(m[1])
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1)
  }
  if (start >= size || start > end) return 'invalid'
  return { start, end }
}

async function sendBody(res: ServerResponse, data: Buffer, bps: number | undefined, onBytes: (n: number) => void): Promise<void> {
  const chunk = 16 * 1024
  let off = 0
  const t0 = performance.now()
  while (off < data.length) {
    if (res.destroyed || res.writableEnded) return
    const piece = data.subarray(off, Math.min(data.length, off + chunk))
    off += piece.length
    const ok = res.write(piece)
    onBytes(piece.length)
    if (!ok) await new Promise<void>((r) => {
      const done = (): void => {
        res.off('drain', done)
        res.off('close', done)
        r()
      }
      res.on('drain', done)
      res.on('close', done)
    })
    if (bps && bps > 0) {
      const due = t0 + (off / bps) * 1000
      const wait = due - performance.now()
      if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    }
  }
  if (!res.destroyed) res.end()
}

export async function startTestServer(): Promise<TestServer> {
  const files = new Map<string, TestFile>()
  const routes = new Map<string, (req: IncomingMessage, res: ServerResponse) => void>()
  const counts = new Map<string, number>()
  const perPath = new Map<string, number>()
  const state = { log: [] as RequestLog[], concurrent: 0, maxConcurrent: 0, bytesSent: 0 }

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const path = decodeURIComponent(url.pathname)
    const entry: RequestLog = {
      path,
      range: req.headers.range,
      ifRange: req.headers['if-range'] as string | undefined,
      cookie: req.headers.cookie,
      userAgent: req.headers['user-agent'],
      referer: req.headers.referer,
      status: 0
    }
    state.log.push(entry)
    const route = routes.get(path)
    if (route) {
      res.on('finish', () => (entry.status = res.statusCode))
      route(req, res)
      return
    }
    const file = files.get(path)
    if (!file) {
      entry.status = 404
      res.writeHead(404, { 'content-type': 'text/plain' }).end('not found')
      return
    }
    const n = (counts.get(path) ?? 0) + 1
    counts.set(path, n)
    const failStatus = file.failWhen?.(n, req.headers.range)
    if (failStatus) {
      entry.status = failStatus
      res.writeHead(failStatus, { 'content-type': 'text/plain', ...(file.failHeaders ?? {}) }).end('try later')
      return
    }
    const busy = perPath.get(path) ?? 0
    if (file.limitConnections !== undefined && busy >= file.limitConnections) {
      entry.status = file.limitStatus ?? 503
      res.writeHead(entry.status, { 'content-type': 'text/plain' }).end('too many connections')
      return
    }

    state.concurrent++
    state.maxConcurrent = Math.max(state.maxConcurrent, state.concurrent)
    perPath.set(path, busy + 1)
    let counted = true
    const release = (): void => {
      if (!counted) return
      counted = false
      state.concurrent--
      perPath.set(path, (perPath.get(path) ?? 1) - 1)
    }
    res.on('close', release)
    res.on('finish', release)

    const data = file.data
    const size = data.length
    const ranges = file.ranges !== false
    const headers: Record<string, string> = { 'content-type': file.contentType ?? 'application/octet-stream' }
    if (file.advertiseRanges ?? ranges) headers['accept-ranges'] = 'bytes'
    if (file.etag) headers['etag'] = file.etag
    if (file.lastModified) headers['last-modified'] = file.lastModified
    if (file.disposition) headers['content-disposition'] = file.disposition

    let start = 0
    let end = size - 1
    let status = 200
    const rangeHeader = ranges ? req.headers.range : undefined
    let useRange = !!rangeHeader
    if (useRange && req.headers['if-range']) {
      const v = req.headers['if-range'] as string
      if (v !== file.etag && v !== file.lastModified) useRange = false
    }
    if (useRange && file.honourRange) {
      const r = parseRange(rangeHeader, size)
      if (r && r !== 'invalid' && !file.honourRange(r.start)) useRange = false
    }
    if (useRange) {
      const r = parseRange(rangeHeader, size)
      if (r === 'invalid') {
        entry.status = 416
        release()
        res.writeHead(416, { 'content-range': `bytes */${size}` }).end()
        return
      }
      if (r) {
        start = r.start
        end = r.end
        status = 206
        headers['content-range'] = `bytes ${start}-${end}/${size}`
      }
    }
    const body = size === 0 ? Buffer.alloc(0) : data.subarray(start, end + 1)
    if (!file.chunked) headers['content-length'] = String(body.length)
    entry.status = status
    const send = (): void => {
      if (res.destroyed) return
      res.writeHead(status, headers)
      const bps = typeof file.throttle === 'function' ? file.throttle(start) : file.throttle
      void sendBody(res, body, bps, (b) => (state.bytesSent += b))
    }
    const delay = file.headerDelayMs?.(n)
    if (delay && delay > 0) setTimeout(send, delay)
    else send()
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  return {
    url: `http://127.0.0.1:${port}`,
    files,
    routes,
    get log() {
      return state.log
    },
    get maxConcurrent() {
      return state.maxConcurrent
    },
    get bytesSent() {
      return state.bytesSent
    },
    reset() {
      state.log = []
      state.maxConcurrent = state.concurrent
      state.bytesSent = 0
      counts.clear()
    },
    close() {
      return new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      })
    }
  }
}

/**
 * A file server whose every answer the test decides: for links that work once, run out, answer with a web
 * page, or lie. (server.ts serves files that behave; its knobs are about limits and throttling.)
 */
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface Ask {
  /** 1 for the first request of this server. */
  n: number
  /** ms since the first request. */
  t: number
  path: string
  query: URLSearchParams
  range?: string
  /** First byte asked for (0 without a Range). */
  start: number
  headers: IncomingHttpHeaders
}

export interface Answer {
  /** Anything but a file: this status with this body. */
  status?: number
  body?: string
  headers?: Record<string, string>
  /** The file itself, by default as a well-behaved server sends it. */
  data?: Buffer
  type?: string
  /** false: the whole file whatever is asked for, and no Accept-Ranges. */
  ranges?: boolean
  /** ETag / Last-Modified (default: neither). */
  validators?: Record<string, string>
  /** Bytes per second of this answer (default: as fast as it goes). */
  rate?: number
  /** Break the connection after this many bytes. */
  cut?: number
  /** Never answer. */
  hang?: boolean
  /** Send no more after this many bytes, and keep the connection. */
  stall?: number
  /** ms until the answer begins. */
  delay?: number
  /** At most this many bytes of the range that was asked for, as servers do that cap them. */
  short?: number
  /** This piece, whatever was asked for. */
  piece?: [start: number, end: number]
  /** Say this Content-Range instead of the true one ('' for none). */
  contentRange?: (start: number, end: number, total: number) => string
}

export interface OddServer {
  url: string
  origin: string
  asks: Ask[]
  /** How many answers (to such requests) are being sent right now. */
  open(which?: (q: Ask) => boolean): number
  close(): Promise<void>
}

/** `decide` is asked for every request; `{}` means "send the file". */
export async function serve(data: Buffer, decide: (q: Ask) => Answer): Promise<OddServer> {
  const asks: Ask[] = []
  const sending = new Set<Ask>()
  let t0 = 0

  const answer = (ask: Ask, req: IncomingMessage, res: ServerResponse, a: Answer): void => {
    if (res.destroyed) return
    if (a.status !== undefined) {
      const body = a.body ?? ''
      res.writeHead(a.status, { 'content-type': a.type ?? 'text/html; charset=utf-8', 'content-length': String(Buffer.byteLength(body)), ...a.headers }).end(body)
      return
    }
    const file = a.data ?? data
    const v = a.validators ?? {}
    const m = /^bytes=(\d+)-(\d*)$/.exec(a.piece ? `bytes=${a.piece[0]}-${a.piece[1]}` : (req.headers.range ?? ''))
    const ifRange = req.headers['if-range']
    const part = a.ranges !== false && m && (ifRange === undefined || ifRange === v['etag'] || ifRange === v['last-modified'])
    if (part && Number(m[1]) >= file.length) {
      res.writeHead(416, { 'content-type': 'text/html', 'content-range': `bytes */${file.length}` }).end('<html><body>416</body></html>')
      return
    }
    const start = part ? Number(m[1]) : 0
    let end = part && m[2] ? Math.min(Number(m[2]), file.length - 1) : file.length - 1
    if (part && a.short) end = Math.min(end, start + a.short - 1)
    const range = (a.contentRange ?? ((s, e, all) => `bytes ${s}-${e}/${all}`))(start, end, file.length)
    res.writeHead(part ? 206 : 200, {
      'content-type': a.type ?? 'video/mp4',
      ...(a.ranges === false ? {} : { 'accept-ranges': 'bytes' }),
      ...(part && range ? { 'content-range': range } : {}),
      'content-length': String(end - start + 1),
      ...v,
      ...a.headers
    })
    sending.add(ask)
    res.on('close', () => sending.delete(ask))
    let pos = start
    const step = a.rate ? Math.max(4096, Math.floor(a.rate / 100)) : 256 * 1024
    const send = (): void => {
      for (;;) {
        if (res.destroyed) return
        if (pos > end) return void res.end()
        if (a.cut !== undefined && pos - start >= a.cut) return void res.destroy()
        if (a.stall !== undefined && pos - start >= a.stall) return
        const ok = res.write(file.subarray(pos, Math.min(end + 1, pos + step)))
        pos += step
        if (a.rate) return void setTimeout(send, 10)
        if (!ok) return void res.once('drain', send)
      }
    }
    send()
  }

  const server = createServer((req, res) => {
    t0 ||= Date.now()
    const u = new URL(req.url ?? '/', 'http://x')
    const range = req.headers.range
    const start = Number(/^bytes=(\d+)-/.exec(range ?? '')?.[1] ?? 0)
    const ask: Ask = { n: asks.length + 1, t: Date.now() - t0, path: u.pathname, query: u.searchParams, range, start, headers: req.headers }
    asks.push(ask)
    const a = decide(ask)
    if (a.hang) return
    if (a.delay) setTimeout(() => answer(ask, req, res, a), a.delay)
    else answer(ask, req, res, a)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    url: `${origin}/film.mp4`,
    origin,
    asks,
    open: (which = () => true) => [...sending].filter(which).length,
    close: () =>
      new Promise((r) => {
        server.closeAllConnections()
        server.close(() => r())
      })
  }
}

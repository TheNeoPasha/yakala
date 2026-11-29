/**
 * Minimal proxies for tests: an HTTP forward proxy (absolute-form + CONNECT) and a SOCKS5
 * server (no auth, CONNECT only).
 */
import { createServer, request as httpRequest } from 'node:http'
import { connect, createServer as createNetServer, type AddressInfo, type Socket } from 'node:net'

export interface TestProxy {
  url: string
  requests: number
  authHeaders: (string | undefined)[]
  close(): Promise<void>
}

export async function startHttpProxy(): Promise<TestProxy> {
  const state = { requests: 0, auth: [] as (string | undefined)[] }
  const sockets = new Set<Socket>()
  const server = createServer((req, res) => {
    state.requests++
    state.auth.push(req.headers['proxy-authorization'] as string | undefined)
    const target = new URL(req.url ?? '')
    const headers = { ...req.headers }
    delete headers['proxy-authorization']
    delete headers['proxy-connection']
    const up = httpRequest(
      { host: target.hostname, port: target.port, path: `${target.pathname}${target.search}`, method: req.method, headers },
      (upRes) => {
        res.writeHead(upRes.statusCode ?? 502, upRes.headers)
        upRes.pipe(res)
      }
    )
    up.on('error', () => res.destroy())
    // Not req 'close': Node emits it as soon as a bodiless request has been read.
    res.on('close', () => {
      if (!res.writableFinished) up.destroy()
    })
    req.pipe(up)
  })
  server.on('connect', (req, client: Socket, head) => {
    state.requests++
    state.auth.push(req.headers['proxy-authorization'] as string | undefined)
    const [host, port] = (req.url ?? '').split(':')
    const up = connect(Number(port), host, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head.length) up.write(head)
      up.pipe(client)
      client.pipe(up)
    })
    up.on('error', () => client.destroy())
    client.on('error', () => up.destroy())
  })
  server.on('connection', (s) => {
    sockets.add(s)
    s.on('close', () => sockets.delete(s))
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  return {
    url: `http://127.0.0.1:${port}`,
    get requests() {
      return state.requests
    },
    get authHeaders() {
      return state.auth
    },
    close: () =>
      new Promise<void>((r) => {
        for (const s of sockets) s.destroy()
        server.close(() => r())
      })
  }
}

export async function startSocks5(): Promise<TestProxy> {
  const state = { requests: 0 }
  const sockets = new Set<Socket>()
  const server = createNetServer((client) => {
    sockets.add(client)
    client.on('close', () => sockets.delete(client))
    client.on('error', () => client.destroy())
    let stage = 0
    let buf = Buffer.alloc(0)
    const onData = (chunk: Buffer): void => {
      buf = Buffer.concat([buf, chunk])
      if (stage === 0) {
        if (buf.length < 2 || buf.length < 2 + buf[1]) return
        buf = buf.subarray(2 + buf[1])
        client.write(Buffer.from([5, 0])) // no authentication
        stage = 1
      }
      if (stage === 1) {
        if (buf.length < 5) return
        const atyp = buf[3]
        let host: string
        let off: number
        if (atyp === 1) {
          if (buf.length < 10) return
          host = `${buf[4]}.${buf[5]}.${buf[6]}.${buf[7]}`
          off = 8
        } else if (atyp === 3) {
          const len = buf[4]
          if (buf.length < 5 + len + 2) return
          host = buf.subarray(5, 5 + len).toString()
          off = 5 + len
        } else {
          client.destroy()
          return
        }
        const port = buf.readUInt16BE(off)
        const rest = buf.subarray(off + 2)
        stage = 2
        client.off('data', onData)
        state.requests++
        const up = connect(port, host, () => {
          client.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]))
          if (rest.length) up.write(rest)
          up.pipe(client)
          client.pipe(up)
        })
        up.on('error', () => client.destroy())
        client.on('close', () => up.destroy())
      }
    }
    client.on('data', onData)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  return {
    url: `socks5://127.0.0.1:${port}`,
    get requests() {
      return state.requests
    },
    authHeaders: [],
    close: () =>
      new Promise<void>((r) => {
        for (const s of sockets) s.destroy()
        server.close(() => r())
      })
  }
}

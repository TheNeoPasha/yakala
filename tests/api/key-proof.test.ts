/**
 * The proof of the local key that the MCP bridge asks for before it shows the key: a ping with a
 * nonce is answered with an HMAC, keyed with the key, of the port the app listens on and the nonce
 * (keyProof in src/main/core/api-server.ts, proofOf in mcp/yakala-mcp.mjs). The bridge checks it
 * against the port it asked. A listener on another port that hands the bridge's ping on to this
 * user's Yakala (say another Windows user's program that took a lower port first) gets back a proof
 * for Yakala's port, which is no proof for its own: it never sees the key.
 * Real API server, real bridge, a relay in between; nothing runs on 47821–47830.
 */
import { createHmac } from 'node:crypto'
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, test } from 'vitest'
import { EXTENSION_ORIGINS } from '../../src/shared/constants'
import type { ApiServer } from '../../src/main/contracts'
import { keyProof, startApiServer } from '../../src/main/core/api-server'
// Plain JavaScript on purpose (it ships as it is and runs without a build step).
// @ts-expect-error no type declarations
import { createBridge, proofOf } from '../../mcp/yakala-mcp.mjs'
import { fakeManager, fakeSettings, freePortWindow, makeItem, raw, recordingLogger, type FakeManager } from './helpers'

const KEY = '5eed1e55'.repeat(8)
const NONCE = 'ab'.repeat(16)

const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c()
})

async function bootApp(port: number): Promise<{ server: ApiServer; manager: FakeManager }> {
  const manager = fakeManager()
  const server = await startApiServer({
    manager,
    settings: fakeSettings({ apiPort: port }),
    log: recordingLogger(),
    appVersion: '1.0.5',
    allowedOrigins: [...EXTENSION_ORIGINS],
    localToken: KEY,
    emitIntent: () => {},
    onExtensionSeen: () => {}
  })
  cleanups.push(() => server.close())
  return { server, manager }
}

interface Relay {
  port: number
  /** Every request it passed on: the endpoint, and whether it carried the local key. */
  seen: Array<{ path: string; key: boolean }>
}

/** Listens on `port` and passes every request on to `target`, Host rewritten so that the app takes it. */
async function relay(port: number, target: number): Promise<Relay> {
  const seen: Relay['seen'] = []
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      seen.push({ path: req.url ?? '', key: req.headers['x-yakala-token'] !== undefined })
      const out = request({ host: '127.0.0.1', port: target, method: req.method, path: req.url, headers: { ...req.headers, host: `127.0.0.1:${target}` } }, (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers)
        answer.pipe(res)
      })
      out.on('error', () => res.destroy())
      out.end(Buffer.concat(chunks))
    })
  })
  await new Promise<void>((done) => server.listen(port, '127.0.0.1', done))
  cleanups.push(
    () =>
      new Promise<void>((done) => {
        server.close(() => done())
        server.closeAllConnections()
      })
  )
  return { port: (server.address() as AddressInfo).port, seen }
}

interface ToolAnswer {
  isError: boolean
  data?: Record<string, unknown>
  text: string
}

interface Rpc {
  id?: number
  result?: { isError: boolean; content: Array<{ text: string }> }
}

/** The bridge in process, looking for Yakala on `ports`, with this user's key. */
function bridgeOn(ports: number[]): (name: string, args: Record<string, unknown>) => Promise<ToolAnswer> {
  const waiting = new Map<number, (m: Rpc) => void>()
  let next = 0
  const bridge = createBridge({
    send: (m: Rpc) => {
      if (typeof m.id === 'number') waiting.get(m.id)?.(m)
    },
    ports,
    start: () => false,
    startTimeoutMs: 1_000,
    keys: () => [KEY],
    pingMs: 500
  })
  return async (name, args) => {
    const id = ++next
    const reply = new Promise<Rpc>((done) => waiting.set(id, done))
    bridge.handle({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } })
    const result = (await reply).result!
    const text = result.content[0].text
    return { isError: result.isError, text, data: result.isError ? undefined : (JSON.parse(text) as Record<string, unknown>) }
  }
}

/** A ping the way the bridge sends it: no Origin, its client header, a nonce (null: none). */
async function ping(port: number, nonce: string | number | null = NONCE): Promise<{ status: number; proof?: string }> {
  const res = await raw(port, {
    path: '/v1/ping',
    body: JSON.stringify(nonce === null ? {} : { nonce }),
    headers: { Host: `127.0.0.1:${port}`, 'Content-Type': 'application/json', 'X-Yakala-Client': 'mcp/1.3.0' }
  })
  return { status: res.status, proof: (res.json() as { proof?: string }).proof }
}

describe('the proof of the local key', () => {
  test('an HMAC of the port and the nonce: the bridge computes the same, and a proof for one port is none for another', () => {
    expect(keyProof(KEY, 47821, NONCE)).toBe(createHmac('sha256', KEY).update(`yakala-key-proof:47821:${NONCE}`).digest('hex'))
    expect(proofOf(KEY, 47821, NONCE)).toBe(keyProof(KEY, 47821, NONCE))
    expect(keyProof(KEY, 47822, NONCE)).not.toBe(keyProof(KEY, 47821, NONCE))
    expect(keyProof('0'.repeat(64), 47821, NONCE)).not.toBe(keyProof(KEY, 47821, NONCE))
    // The form without the port (1.0.4) is not what the app answers any more.
    expect(keyProof(KEY, 47821, NONCE)).not.toBe(createHmac('sha256', KEY).update(`yakala-key-proof:${NONCE}`).digest('hex'))
  })

  test('ping proves the key for the port the app listens on, and for no other', async () => {
    const { server } = await bootApp(await freePortWindow())
    const answer = await ping(server.port)
    expect(answer).toEqual({ status: 200, proof: keyProof(KEY, server.port, NONCE) })
    expect(answer.proof).not.toBe(keyProof(KEY, server.port + 1, NONCE))
    expect(answer.proof).not.toBe(keyProof(KEY, server.port - 1, NONCE))
    // no nonce, no proof; a nonce that is not one: 400
    expect(await ping(server.port, null)).toEqual({ status: 200, proof: undefined })
    for (const bad of ['short', 'x'.repeat(40), 42]) expect((await ping(server.port, bad)).status, String(bad)).toBe(400)
  })

  test('a listener on a lower port that passes the ping on never gets the key: the bridge talks to Yakala itself', async () => {
    const base = await freePortWindow()
    const { server, manager } = await bootApp(base + 1)
    manager.items.push({ ...makeItem({ url: 'https://example.com/v', source: 'api' }, 'a', 'completed'), filePath: 'C:\\Users\\test\\Downloads\\Yakala\\Video.mp4' })
    const middle = await relay(base, server.port)
    // What the relay can show: the app's proof for the app's own port, not for the relay's.
    const relayed = await ping(middle.port)
    expect(relayed.proof).toBe(keyProof(KEY, server.port, NONCE))
    expect(relayed.proof).not.toBe(keyProof(KEY, middle.port, NONCE))
    middle.seen.length = 0

    const call = bridgeOn([middle.port, server.port])
    const res = await call('status', { ids: ['a'] })
    expect(res.isError, res.text).toBe(false)
    expect(res.data).toMatchObject({ downloads: [{ id: 'a', status: 'completed' }] })
    // The relay was asked (it holds the lower port, as in the attack) …
    expect(middle.seen.some((s) => s.path === '/v1/ping')).toBe(true)
    // … but it never saw the key: everything with the key went to Yakala's own port.
    expect(middle.seen.filter((s) => s.key)).toEqual([])
    expect(middle.seen.every((s) => s.path === '/v1/ping')).toBe(true)
  })

  test('when only such a listener answers, the bridge finds no Yakala of this user and shows the key to no one', async () => {
    const base = await freePortWindow()
    const { server } = await bootApp(base + 1)
    const middle = await relay(base, server.port)
    const call = bridgeOn([middle.port])
    const res = await call('status', {})
    expect(res.isError).toBe(false)
    expect(res.data).toMatchObject({ downloads: [], note: expect.stringMatching(/^Yakala is not running in this Windows account/) })
    expect(middle.seen.length).toBeGreaterThan(0)
    expect(middle.seen.filter((s) => s.key)).toEqual([])
  })
})

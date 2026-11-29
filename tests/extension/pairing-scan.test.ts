/**
 * Where a paired Firefox add-on shows its pairing secret (extension/lib/api.js), against real API
 * servers with real pairing stores (src/main/core/api-server.ts, src/main/core/pairing.ts):
 *  - two Windows users run Yakala, and the other user's answers first: its "not paired" does not
 *    make the add-on forget its secret; the add-on finds its own Yakala and keeps talking to it;
 *  - only when no Yakala that answers knows the secret any more is it dropped ("Yeniden bağlan");
 *  - its own Yakala cannot read its paired browsers for a moment: the secret is kept.
 * The add-on here holds no id of the Yakala that paired it (paired before Yakala named itself): the
 * old rule. tests/extension/pairing-identity.test.ts has the add-on that knows it.
 * api.js runs in Node with chrome.* stubbed; its requests get the add-on's Origin, as Firefox sends
 * it. Every port is a private one, never 47821–47830.
 */
import { closeSync, constants, mkdtempSync, openSync, rmSync } from 'node:fs'
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { EXTENSION_ORIGINS } from '../../src/shared/constants'
import type { ApiServer } from '../../src/main/contracts'
import { startApiServer } from '../../src/main/core/api-server'
import { createPairing, type Pairing } from '../../src/main/core/pairing'
import { fakeManager, fakeSettings, freePortWindow, recordingLogger } from '../api/helpers'

const ORIGIN = 'moz-extension://0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e'
/** Windows only: opened like this, nobody else may read the file (FILE_SHARE none). */
const EXCLUSIVE = 0x10000000

interface ApiModule {
  discover(o?: { fresh?: boolean }): Promise<{ port: number; info: { paired?: boolean; app?: string } }>
  call(endpoint: string, body: unknown): Promise<Record<string, unknown>>
  status(): Promise<{ connected: boolean; port?: number; paired?: boolean; code?: string }>
  pairingLost(): Promise<boolean>
}

interface Store {
  data: Record<string, unknown>
  get(keys?: string | string[] | Record<string, unknown> | null): Promise<Record<string, unknown>>
  set(items: Record<string, unknown>): Promise<void>
  remove(keys: string | string[]): Promise<void>
}

function store(): Store {
  const data: Record<string, unknown> = {}
  return {
    data,
    async get(keys) {
      const names = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys ?? data)
      const out: Record<string, unknown> = {}
      for (const k of names) if (k in data) out[k] = data[k]
      return out
    },
    async set(items) {
      Object.assign(data, items)
    },
    async remove(keys) {
      for (const k of [keys].flat()) delete data[k]
    }
  }
}

interface Relay {
  port: number
  /** What it passed on: the endpoint, and whether the pairing secret was in it. */
  seen: Array<{ path: string; secret: boolean }>
}

const g = globalThis as unknown as { chrome?: unknown; browser?: unknown; fetch: typeof fetch }
const realFetch = globalThis.fetch
const cleanups: Array<() => Promise<void> | void> = []
let local: Store
let session: Store

beforeEach(() => {
  local = store()
  session = store()
  g.chrome = {
    runtime: { getManifest: () => ({ version: '1.1.0' }), id: 'test', getPlatformInfo: async () => ({}) },
    storage: { local, session },
    tabs: { query: async () => [] }
  }
  // Firefox's background: runtime.getBrowserInfo names the browser.
  g.browser = { runtime: { getBrowserInfo: async () => ({ name: 'Firefox', version: '161.0' }) } }
  g.fetch = ((url: string, init?: RequestInit) => realFetch(url, { ...init, headers: { ...(init?.headers as Record<string, string>), Origin: ORIGIN } })) as typeof fetch
})

afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c()
  g.fetch = realFetch
  delete g.chrome
  delete g.browser
})

/** api.js afresh: a browser that just started (nothing in storage.session). */
async function addon(): Promise<ApiModule> {
  vi.resetModules()
  return (await import('../../extension/lib/api.js' as string)) as ApiModule
}

/** A Yakala of one Windows user: a real API server with its own local key and paired-browsers.json. */
async function yakala(port: number, pairing?: Pairing, localToken = 'f00d'.repeat(16)): Promise<{ server: ApiServer; pairing: Pairing }> {
  let p = pairing
  if (!p) {
    const dir = mkdtempSync(join(tmpdir(), 'yakala-pair-scan-'))
    p = createPairing({ filePath: join(dir, 'paired-browsers.json') })
    const made = p
    cleanups.push(() => {
      made.dispose()
      rmSync(dir, { recursive: true, force: true })
    })
  }
  const server = await startApiServer({
    manager: fakeManager(),
    settings: fakeSettings({ apiPort: port, language: 'tr' }),
    log: recordingLogger(),
    appVersion: '1.0.5',
    allowedOrigins: [...EXTENSION_ORIGINS],
    localToken,
    emitIntent: () => {},
    onExtensionSeen: () => {},
    pairing: p
  })
  cleanups.push(() => server.close())
  return { server, pairing: p }
}

/**
 * The port the add-on sees for a Yakala: passes everything on (Host rewritten) after `delayMs`, and
 * writes down what it saw. A delay makes the other user's Yakala answer the scan first.
 */
async function front(port: number, target: number, delayMs = 0): Promise<Relay> {
  const seen: Relay['seen'] = []
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      seen.push({ path: req.url ?? '', secret: req.headers['x-yakala-pair'] !== undefined })
      setTimeout(() => {
        const out = request({ host: '127.0.0.1', port: target, method: req.method, path: req.url, headers: { ...req.headers, host: `127.0.0.1:${target}` } }, (answer) => {
          res.writeHead(answer.statusCode ?? 502, answer.headers)
          answer.pipe(res)
        })
        out.on('error', () => res.destroy())
        out.end(Buffer.concat(chunks))
      }, delayMs)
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

/** Pairs ORIGIN with this pairing store the way the person does it, and gives the add-on the secret. */
async function pairWith(pairing: Pairing): Promise<string> {
  const start = pairing.request(ORIGIN, { code: 'K7Q-2M9', browser: 'Firefox 161', version: '1.1.0' })
  if (!start.ok) throw new Error(start.reason)
  pairing.decide(start.id, true)
  const answer = await pairing.poll(ORIGIN, start.id, 0)
  if (answer.status !== 'approved') throw new Error(answer.status)
  local.data.pairSecret = answer.secret
  return answer.secret
}

/**
 * Two Windows users run Yakala: the other user's (B) holds the lower port and answers at once,
 * this user's (A) a little later. The add-on scans the two ports the users' Yakalas are seen on.
 */
async function twoUsers(): Promise<{ other: Relay; own: Relay; mine: Pairing; secret: string }> {
  const base = await freePortWindow()
  // two Windows users never share a local key
  const b = await yakala(base + 2, undefined, 'b0b0'.repeat(16))
  const a = await yakala(base + 3, undefined, 'a0a0'.repeat(16))
  const other = await front(base, b.server.port)
  const own = await front(base + 1, a.server.port, 150)
  local.data.apiPortsOverride = [other.port, own.port]
  const secret = await pairWith(a.pairing)
  return { other, own, mine: a.pairing, secret }
}

describe('a paired add-on on a computer where two Windows users run Yakala', () => {
  test('the other user’s Yakala answers first and does not know it: the secret is kept, and its own Yakala is used', async () => {
    const { other, own, secret } = await twoUsers()
    const api = await addon()
    const found = await api.discover()
    expect(found.port).toBe(own.port)
    expect(found.info.paired).toBe(true)
    expect(local.data.pairSecret).toBe(secret)
    expect(local.data.pairLost).toBeUndefined()
    expect(await api.pairingLost()).toBe(false)
    // the other user's Yakala answered first and saw the secret once; its own Yakala accepted it
    expect(other.seen.filter((s) => s.secret)).toHaveLength(1)
    expect(own.seen.filter((s) => s.secret).length).toBeGreaterThanOrEqual(1)
    // what comes next goes to its own Yakala
    expect(await api.call('status', {})).toMatchObject({ ok: true })
    expect(own.seen.at(-1)).toEqual({ path: '/v1/status', secret: true })
    expect(other.seen.some((s) => s.path !== '/v1/ping')).toBe(false)
    expect(await api.status()).toMatchObject({ connected: true, port: own.port, paired: true })
  })

  test('the port remembered from before is the other user’s now: looked for again, nothing dropped', async () => {
    const { other, own, secret } = await twoUsers()
    session.data.apiPort = other.port
    const api = await addon()
    const found = await api.discover()
    expect(found).toMatchObject({ port: own.port, info: { paired: true } })
    expect(local.data.pairSecret).toBe(secret)
    expect(session.data.apiPort).toBe(own.port)
    // shown to the other user's Yakala once only, on the port that was remembered
    expect(other.seen.filter((s) => s.secret)).toHaveLength(1)
  })

  test('no Yakala that answers knows it any more (Bağlantıyı kaldır): only then is it dropped', async () => {
    const { other, own, mine } = await twoUsers()
    mine.unpair(ORIGIN)
    const api = await addon()
    const found = await api.discover()
    expect(found.info.paired).toBe(false)
    expect(local.data.pairSecret).toBeUndefined()
    expect(local.data.pairLost).toBe(true)
    expect(await api.pairingLost()).toBe(true)
    // each of them saw it once
    expect(other.seen.filter((s) => s.secret)).toHaveLength(1)
    expect(own.seen.filter((s) => s.secret)).toHaveLength(1)
  })

  test('a call that its Yakala refuses (the pairing was removed meanwhile): looked for again before anything is dropped', async () => {
    const { own, mine } = await twoUsers()
    const api = await addon()
    expect((await api.discover()).port).toBe(own.port)
    mine.unpair(ORIGIN)
    await expect(api.call('status', {})).rejects.toMatchObject({ code: 'pair-required' })
    expect(local.data.pairSecret).toBeUndefined()
    expect(local.data.pairLost).toBe(true)
    expect(await api.status()).toMatchObject({ connected: true, paired: false })
  })
})

describe.runIf(process.platform === 'win32')('its own Yakala cannot read its paired browsers for a moment', () => {
  test('the secret is kept, and works again once the file can be read', async () => {
    const base = await freePortWindow()
    const dir = mkdtempSync(join(tmpdir(), 'yakala-pair-scan-locked-'))
    const file = join(dir, 'paired-browsers.json')
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    // paired before; then another program holds the file while Yakala starts
    const before = createPairing({ filePath: file })
    const secret = await pairWith(before)
    before.dispose()
    const fd = openSync(file, constants.O_RDONLY | EXCLUSIVE)
    let open = true
    cleanups.push(() => {
      if (open) closeSync(fd)
    })
    const locked = createPairing({ filePath: file })
    cleanups.push(() => locked.dispose())
    const a = await yakala(base + 1, locked)
    const own = await front(base, a.server.port)
    local.data.apiPortsOverride = [own.port]
    const api = await addon()
    // Yakala cannot tell now: not "pair again", so the add-on keeps its secret.
    await expect(api.discover()).rejects.toMatchObject({ code: 'app-offline' })
    expect(local.data.pairSecret).toBe(secret)
    expect(local.data.pairLost).toBeUndefined()
    closeSync(fd)
    open = false
    // read again at its next use (at most once a second)
    await new Promise((done) => setTimeout(done, 1_100))
    const found = await api.discover({ fresh: true })
    expect(found).toMatchObject({ port: own.port, info: { paired: true } })
    expect(local.data.pairSecret).toBe(secret)
  })
})

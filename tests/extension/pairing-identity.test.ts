/**
 * A paired Firefox add-on knows the Yakala that gave its secret by that Yakala's id (`store`, made
 * from its local key: src/main/core/api-server.ts pairingStoreId), so the secret is dropped only when
 * that Yakala says "not paired" (extension/lib/api.js). On a computer where two Windows users run
 * Yakala:
 *  - this user's Yakala is closed, starting, or slow, and only the other user's answers: the secret
 *    is kept, the other Yakala is never kept as the connection nor paired with, and once this user's
 *    Yakala runs again the add-on simply goes on with it;
 *  - this user's Yakala removed the pairing, or lost its pairings: dropped, and pairing again goes to
 *    that Yakala;
 *  - its data was reset (a new key): after "Yakala'yı başlat" and its wait, the old rule decides and
 *    the add-on pairs again;
 *  - an add-on paired before Yakala named itself learns the id from the Yakala that accepts its secret;
 *  - right after Yakala answered a pairing request, the add-on asks once more after the short hold.
 * Real api.js and pairing.js (chrome.* stubbed, Firefox's Origin on every request), real API servers
 * with real pairing stores in temporary folders, on private ports (never 47821–47830).
 */
import { closeSync, constants, mkdtempSync, openSync, rmSync } from 'node:fs'
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { EXTENSION_ORIGINS } from '../../src/shared/constants'
import type { ApiServer } from '../../src/main/contracts'
import { pairingStoreId, startApiServer } from '../../src/main/core/api-server'
import { createPairing, type Pairing } from '../../src/main/core/pairing'
import { fakeManager, fakeSettings, freePortWindow, recordingLogger } from '../api/helpers'

const ORIGIN = 'moz-extension://0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e'
const OTHER_ADDON = 'moz-extension://11111111-2222-4333-8444-555555555555'
/** This Windows user's local key, the other user's, and a new one after this user's data was reset. */
const KEY_A = 'a1'.repeat(32)
const KEY_B = 'b2'.repeat(32)
const KEY_RESET = 'c3'.repeat(32)
/** Windows only: opened like this, nobody else may read the file (FILE_SHARE none). */
const EXCLUSIVE = 0x10000000

interface ApiModule {
  discover(o?: { fresh?: boolean }): Promise<{ port: number; info: { paired?: boolean } }>
  call(endpoint: string, body: unknown): Promise<Record<string, unknown>>
  status(): Promise<{ connected: boolean; port?: number; paired?: boolean; code?: string }>
  pair(body: unknown): Promise<{ status: string }>
  launch(tabId?: number, o?: { waitMs?: number }): Promise<{ port: number; info: { paired?: boolean } }>
}
interface PairingModule {
  start(): Promise<{ status: string; code?: string }>
  getState(): Promise<{ status: string; code?: string }>
  statusOfError(e: unknown): string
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
    // no active tab: launch() opens nothing, the user starts Yakala by hand
    tabs: { query: async () => [], get: async () => null, update: async () => ({}) }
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

/** api.js (and pairing.js on top of it) afresh: a browser that just started. */
async function addon(): Promise<{ api: ApiModule; pairing: PairingModule }> {
  vi.resetModules()
  const api = (await import('../../extension/lib/api.js' as string)) as ApiModule
  const pairing = (await import('../../extension/lib/pairing.js' as string)) as PairingModule
  return { api, pairing }
}

const tempFile = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'yakala-pair-identity-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return join(dir, 'paired-browsers.json')
}

/** A Windows user's Yakala: a real API server with its own key and its own paired-browsers.json. */
interface Yakala {
  port: number
  key: string
  file: string
  pairing: Pairing
  close(): Promise<void>
}

async function yakala(port: number, key: string, file = tempFile()): Promise<Yakala> {
  const pairing = createPairing({ filePath: file })
  const server: ApiServer = await startApiServer({
    manager: fakeManager(),
    settings: fakeSettings({ apiPort: port, language: 'tr' }),
    log: recordingLogger(),
    appVersion: '1.0.5',
    allowedOrigins: [...EXTENSION_ORIGINS],
    localToken: key,
    emitIntent: () => {},
    onExtensionSeen: () => {},
    pairing
  })
  let open = true
  const close = async (): Promise<void> => {
    if (!open) return
    open = false
    await server.close()
    pairing.dispose()
  }
  cleanups.push(close)
  return { port: server.port, key, file, pairing, close }
}

interface Relay {
  port: number
  /** What it passed on: the endpoint, and whether the pairing secret was in it. */
  seen: Array<{ path: string; secret: boolean }>
}

/** The port the add-on sees for a Yakala: passes everything on after `delayMs` and writes down what it saw. */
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

/** Pairs ORIGIN with this Yakala the way the person does it; the add-on holds what it then holds. */
async function pairWith(y: Yakala, { withId = true } = {}): Promise<string> {
  const start = y.pairing.request(ORIGIN, { code: 'K7Q-2M9', browser: 'Firefox 161', version: '1.1.0' })
  if (!start.ok) throw new Error(start.reason)
  y.pairing.decide(start.id, true)
  const answer = await y.pairing.poll(ORIGIN, start.id, 0)
  if (answer.status !== 'approved') throw new Error(answer.status)
  local.data.pairSecret = answer.secret
  if (withId) local.data.pairStore = pairingStoreId(y.key)
  return answer.secret
}

const secretsSeen = (r: Relay): number => r.seen.filter((s) => s.secret).length

/** "Bağlan": the pairing state once the request waits in Yakala (right after a decision it is asked a moment later). */
async function requestPairing(pairing: PairingModule): Promise<{ status: string; code?: string }> {
  const started = await pairing.start()
  if (started.status !== 'requesting') return started
  await vi.waitFor(async () => expect((await pairing.getState()).status).not.toBe('requesting'), { timeout: 10_000, interval: 100 })
  return pairing.getState()
}

/**
 * Two Windows users: the other user's Yakala (B) holds the lower port and answers at once; this
 * user's (A) `delayMs` later. The add-on, paired with A, scans the two ports they are seen on.
 */
async function twoUsers({ delayMs = 150, withId = true } = {}): Promise<{ a: Yakala; b: Yakala; own: Relay; other: Relay; secret: string }> {
  const base = await freePortWindow()
  const b = await yakala(base + 5, KEY_B)
  const a = await yakala(base + 6, KEY_A)
  const other = await front(base, b.port)
  const own = await front(base + 1, a.port, delayMs)
  local.data.apiPortsOverride = [other.port, own.port]
  const secret = await pairWith(a, { withId })
  return { a, b, own, other, secret }
}

describe('the id of the Yakala that gave the secret', () => {
  test('pairing through the add-on keeps the id of the Yakala that approved it', async () => {
    const base = await freePortWindow()
    const a = await yakala(base, KEY_A)
    local.data.apiPortsOverride = [a.port]
    const { api, pairing } = await addon()
    const started = await pairing.start()
    expect(started.status).toBe('pending')
    const waiting = a.pairing.pending()
    expect(waiting?.code).toBe(started.code)
    a.pairing.decide(waiting?.id ?? '', true)
    await vi.waitFor(async () => expect((await pairing.getState()).status).toBe('paired'), { timeout: 10_000, interval: 50 })
    expect(local.data.pairSecret).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(local.data.pairStore).toBe(pairingStoreId(KEY_A))
    expect(await api.status()).toMatchObject({ connected: true, port: a.port, paired: true })
  })

  test('different for every Windows user, the same for one, and nothing of the key in it', () => {
    expect(pairingStoreId(KEY_A)).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(pairingStoreId(KEY_A)).toBe(pairingStoreId(KEY_A))
    expect(pairingStoreId(KEY_A)).not.toBe(pairingStoreId(KEY_B))
    expect(KEY_A).not.toContain(pairingStoreId(KEY_A))
  })

  test('an add-on paired before Yakala named itself learns the id from the Yakala that accepts its secret', async () => {
    const { own, secret } = await twoUsers({ withId: false })
    expect(local.data.pairStore).toBeUndefined()
    const { api } = await addon()
    expect(await api.discover()).toMatchObject({ port: own.port, info: { paired: true } })
    expect(local.data.pairStore).toBe(pairingStoreId(KEY_A))
    expect(local.data.pairSecret).toBe(secret)
  })
})

describe('this user’s Yakala is not there, the other user’s is', () => {
  test('closed: the secret is kept, the other Yakala is neither used nor paired with; once its own runs again it is used', async () => {
    const { a, b, own, other, secret } = await twoUsers()
    // The add-on talked to its own Yakala last; then that one was closed.
    session.data.apiPort = own.port
    await a.close()
    const { api } = await addon()
    expect(await api.status()).toEqual({ connected: false, code: 'app-offline' })
    expect(local.data.pairSecret).toBe(secret)
    expect(local.data.pairLost).toBeUndefined()
    expect(local.data.pairStore).toBe(pairingStoreId(KEY_A))
    // the other user's Yakala is not kept as the connection
    expect(session.data.apiPort).toBeUndefined()
    // no "Yeniden bağlan", and a pairing request would not go there either
    await expect(api.pair({ code: 'ABC-DEF' })).rejects.toMatchObject({ code: 'app-offline' })
    expect(b.pairing.pending()).toBeNull()
    await expect(api.call('status', {})).rejects.toMatchObject({ code: 'app-offline' })
    expect(other.seen.some((s) => s.path !== '/v1/ping')).toBe(false)
    // This user starts Yakala again: the same data, so the same pairing.
    await yakala(a.port, KEY_A, a.file)
    expect(await api.status()).toMatchObject({ connected: true, port: own.port, paired: true })
    expect(local.data.pairSecret).toBe(secret)
    expect(await api.call('status', {})).toMatchObject({ ok: true })
    expect(own.seen.at(-1)).toEqual({ path: '/v1/status', secret: true })
  })

  test('the browser starts before its own Yakala listens (sign-in): the first look keeps the secret', async () => {
    const { a, secret } = await twoUsers()
    await a.close()
    const { api } = await addon()
    // runtime.onStartup: a fresh look, silent when it fails
    await expect(api.discover({ fresh: true })).rejects.toMatchObject({ code: 'app-offline' })
    expect(local.data.pairSecret).toBe(secret)
    expect(local.data.pairLost).toBeUndefined()
  })

  test('its own Yakala answers the scan late (busy): the secret is kept, with and without the id', async () => {
    // later than the scan's 0.8 s
    const { secret } = await twoUsers({ delayMs: 1_000 })
    for (const withId of [true, false]) {
      if (!withId) delete local.data.pairStore
      const { api } = await addon()
      expect(await api.status(), String(withId)).toEqual({ connected: false, code: 'app-offline' })
      expect(local.data.pairSecret, String(withId)).toBe(secret)
      expect(local.data.pairLost, String(withId)).toBeUndefined()
    }
  })

  test('"Yakala’yı başlat" while it is closed: waits for its own Yakala, not for the other one that answers at once', async () => {
    const { a, own, secret } = await twoUsers()
    await a.close()
    const { api } = await addon()
    // this user's Yakala comes up a moment after yakala://open
    setTimeout(() => void yakala(a.port, KEY_A, a.file), 1_500)
    const t0 = Date.now()
    const found = await api.launch(undefined, { waitMs: 15_000 })
    expect(Date.now() - t0).toBeGreaterThanOrEqual(1_400)
    expect(found).toMatchObject({ port: own.port, info: { paired: true } })
    expect(local.data.pairSecret).toBe(secret)
  })

  test('the remembered port is the other user’s now: it is not kept, and its own Yakala is found', async () => {
    const { own, other, secret } = await twoUsers()
    session.data.apiPort = other.port
    const { api } = await addon()
    expect(await api.discover()).toMatchObject({ port: own.port, info: { paired: true } })
    expect(session.data.apiPort).toBe(own.port)
    expect(local.data.pairSecret).toBe(secret)
    // shown to the other user's Yakala once, on the port that was remembered, not again after the scan
    expect(secretsSeen(other)).toBe(1)
  })
})

describe('this user’s Yakala does not know the add-on any more', () => {
  test('Bağlantıyı kaldır there: the secret is dropped at once, and pairing again goes to that Yakala, not to the faster one', async () => {
    const { a, b, own, other } = await twoUsers()
    a.pairing.unpair(ORIGIN)
    const { api, pairing } = await addon()
    expect(await api.status()).toMatchObject({ connected: true, port: own.port, paired: false })
    expect(local.data.pairSecret).toBeUndefined()
    expect(local.data.pairLost).toBe(true)
    // the id stays: it tells where to pair again
    expect(local.data.pairStore).toBe(pairingStoreId(KEY_A))
    // its own Yakala answered, so only that one saw the secret
    expect(secretsSeen(other)).toBe(0)
    expect(secretsSeen(own)).toBe(1)
    // "Yeniden bağlan" (asked once more after the hold that the approval a moment ago began)
    const first = await requestPairing(pairing)
    expect(first.status).toBe('pending')
    expect(a.pairing.pending()?.code).toBe(first.code)
    expect(b.pairing.pending()).toBeNull()
    // after a browser restart (storage.session is gone) the same: a new code replaces the request
    for (const k of Object.keys(session.data)) delete session.data[k]
    const again = await addon()
    const second = await requestPairing(again.pairing)
    expect(second.status).toBe('pending')
    expect(second.code).not.toBe(first.code)
    expect(a.pairing.pending()?.code).toBe(second.code)
    expect(b.pairing.pending()).toBeNull()
  })

  test('its pairings were lost (the same key, a new paired-browsers.json): its "not paired" counts', async () => {
    const { a, own } = await twoUsers()
    await a.close()
    await yakala(a.port, KEY_A)
    const { api } = await addon()
    expect(await api.status()).toMatchObject({ connected: true, port: own.port, paired: false })
    expect(local.data.pairSecret).toBeUndefined()
    expect(local.data.pairLost).toBe(true)
  })

  test('its data was reset (a new key): kept at first; after "Yakala’yı başlat" and its wait the old rule decides, and the add-on pairs again', async () => {
    const base = await freePortWindow()
    const a = await yakala(base, KEY_A)
    local.data.apiPortsOverride = [a.port]
    await pairWith(a)
    await a.close()
    const reset = await yakala(a.port, KEY_RESET)
    const { api } = await addon()
    // The Yakala that answers is not the one that paired the add-on: no "pair again" yet (it may be another user's).
    expect(await api.status()).toEqual({ connected: false, code: 'app-offline' })
    expect(local.data.pairSecret).toBeDefined()
    // The user starts Yakala and waits; still only that one answers.
    const found = await api.launch(undefined, { waitMs: 1_500 })
    expect(found).toMatchObject({ port: reset.port, info: { paired: false } })
    expect(local.data.pairSecret).toBeUndefined()
    expect(local.data.pairStore).toBeUndefined()
    expect(local.data.pairLost).toBe(true)
    expect(await api.status()).toMatchObject({ connected: true, port: reset.port, paired: false })
    expect((await api.pair({ code: 'ABC-DEF' })).status).toBe('pending')
    expect(reset.pairing.pending()?.code).toBe('ABC-DEF')
  })
})

describe('right after Yakala answered a pairing request', () => {
  test('the add-on asks once more after the short hold, instead of saying another request waits', async () => {
    const base = await freePortWindow()
    const a = await yakala(base, KEY_A)
    local.data.apiPortsOverride = [a.port]
    // another add-on's request, just refused in the window
    const stray = a.pairing.request(OTHER_ADDON, { code: 'ZZZ-ZZZ' })
    if (!stray.ok) throw new Error(stray.reason)
    a.pairing.decide(stray.id, false)
    const { pairing } = await addon()
    const t0 = Date.now()
    // the views show "Yakala'ya soruluyor…" meanwhile, not "another browser's request is waiting"
    expect((await pairing.start()).status).toBe('requesting')
    expect(a.pairing.pending()).toBeNull()
    const started = await requestPairing(pairing)
    expect(started.status).toBe('pending')
    expect(Date.now() - t0).toBeGreaterThanOrEqual(2_000)
    expect(a.pairing.pending()?.code).toBe(started.code)
    // a hold that is still on after that has its own words, not "another browser's request waits"
    expect(pairing.statusOfError({ code: 'pair-hold' })).toBe('hold')
    expect(pairing.statusOfError({ code: 'pair-busy' })).toBe('busy')
  })
})

describe.runIf(process.platform === 'win32')('this user’s Yakala cannot read its paired browsers for a moment', () => {
  test('the add-on says so ("pair-unknown"), not "Yakala is not running" nor "too many videos", and keeps its secret', async () => {
    const base = await freePortWindow()
    const file = tempFile()
    const before = await yakala(base, KEY_A, file)
    const secret = await pairWith(before)
    await before.close()
    const fd = openSync(file, constants.O_RDONLY | EXCLUSIVE)
    let open = true
    cleanups.push(() => {
      if (open) closeSync(fd)
    })
    const a = await yakala(base, KEY_A, file)
    local.data.apiPortsOverride = [a.port]
    const { api } = await addon()
    expect(await api.status()).toEqual({ connected: false, code: 'pair-unknown' })
    await expect(api.call('probe', { request: { url: 'https://a.example/v' } })).rejects.toMatchObject({ code: 'pair-unknown' })
    await expect(api.launch(undefined, { waitMs: 5_000 })).rejects.toMatchObject({ code: 'pair-unknown' })
    expect(local.data.pairSecret).toBe(secret)
    expect(local.data.pairLost).toBeUndefined()
    closeSync(fd)
    open = false
    await new Promise((done) => setTimeout(done, 1_100))
    expect(await api.status()).toMatchObject({ connected: true, port: a.port, paired: true })
  })
})

/**
 * Origins the API trusts: the pinned Chromium extension as before, and add-ons whose origin
 * cannot be pinned (Firefox: moz-extension://<random uuid>) only once paired. An unpaired one may
 * ping (and learns only that it has to pair) and pair; everything else is 403 'not-paired', which
 * the add-on shows as "Yakala'ya bağlan", never as "Yakala çalışmıyor". A paired one that shows its
 * secret is the extension, CORS answers included; a wrong secret is refused on every endpoint.
 * Real startApiServer + real core/pairing.ts (its file in a temporary folder).
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { EXTENSION_ORIGINS } from '../../src/shared/constants'
import type { ExtensionSeen, ApiServer } from '../../src/main/contracts'
import { startApiServer } from '../../src/main/core/api-server'
import { createPairing, type Pairing } from '../../src/main/core/pairing'
import { fakeManager, fakeSettings, freePortWindow, raw, recordingLogger, type FakeManager, type RawRequestOptions, type RecordingLogger } from './helpers'

const CHROME = EXTENSION_ORIGINS[0]
const FIREFOX = 'moz-extension://0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e'
const OTHER_ADDON = 'moz-extension://11111111-2222-4333-8444-555555555555'
const KEY = '7e57'.repeat(16)
const INSTANCE = 'Zx9-aBcDeFgHiJkLmNoPqR'

let server: ApiServer
let manager: FakeManager
let log: RecordingLogger
let pairing: Pairing
let seen: ExtensionSeen[]
let dir: string

async function boot(withPairing = true): Promise<void> {
  dir = mkdtempSync(join(tmpdir(), 'yakala-api-pair-'))
  manager = fakeManager()
  log = recordingLogger()
  seen = []
  pairing = createPairing({ filePath: join(dir, 'paired-browsers.json'), log: log.child('pairing') })
  server = await startApiServer({
    manager,
    settings: fakeSettings({ apiPort: await freePortWindow(), language: 'tr', defaultQuality: 'best' }),
    log,
    appVersion: '1.2.3',
    allowedOrigins: [...EXTENSION_ORIGINS],
    localToken: KEY,
    emitIntent: () => {},
    onExtensionSeen: (s) => seen.push(s),
    ...(withPairing ? { pairing } : {})
  })
}

afterEach(async () => {
  await server?.close()
  pairing?.dispose()
  rmSync(dir, { recursive: true, force: true })
})

/** A request as the add-on sends it (its client header carries its install id since 1.1). */
function call(endpoint: string, body: unknown, opts: RawRequestOptions & { origin?: string; secret?: string } = {}): ReturnType<typeof raw> {
  const headers: Record<string, string> = {
    Host: `127.0.0.1:${server.port}`,
    Origin: opts.origin ?? FIREFOX,
    'Content-Type': 'application/json',
    'X-Yakala-Client': `extension/1.1.0 (${INSTANCE})`
  }
  if (opts.secret !== undefined) headers['X-Yakala-Pair'] = opts.secret
  return raw(server.port, { path: `/v1/${endpoint}`, body: JSON.stringify(body), ...opts, headers: { ...headers, ...opts.headers } })
}

function preflight(endpoint: string, origin = FIREFOX): ReturnType<typeof raw> {
  return raw(server.port, {
    method: 'OPTIONS',
    path: `/v1/${endpoint}`,
    headers: {
      Host: `127.0.0.1:${server.port}`,
      Origin: origin,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type,x-yakala-client,x-yakala-pair'
    }
  })
}

const EXT = { version: '1.1.0', browser: 'Firefox 161', instance: INSTANCE }

/** The add-on asks over HTTP, the person clicks Bağla, the add-on fetches its secret. */
async function pairOverHttp(origin = FIREFOX): Promise<string> {
  const start = await call('pair', { ext: EXT, code: 'K7Q-2M9' }, { origin })
  expect(start.status).toBe(200)
  const { request, status } = start.json() as { request: string; status: string }
  expect(status).toBe('pending')
  expect(pairing.decide(request, true)).not.toBeNull()
  const answer = await call('pair', { request }, { origin })
  expect(answer.status).toBe(200)
  const body = answer.json() as { status: string; secret: string }
  expect(body.status).toBe('approved')
  return body.secret
}

describe('an add-on that is not paired (Firefox)', () => {
  beforeEach(() => boot())

  test('ping: Yakala runs and it has to pair — nothing else, and it is not "the extension"', async () => {
    const res = await call('ping', { ext: EXT, nonce: 'ab'.repeat(16) })
    expect(res.status).toBe(200)
    expect(res.json()).toEqual({ ok: true, app: 'yakala', apiVersion: 'v1', language: 'tr', paired: false })
    // CORS: it is an add-on, it may read the answer even when its site access is restricted
    expect(res.headers['access-control-allow-origin']).toBe(FIREFOX)
    expect(seen).toEqual([])
  })

  test('every other endpoint: 403 not-paired (readable by the add-on), and nothing reaches the manager', async () => {
    for (const [endpoint, body] of [
      ['probe', { request: { url: 'https://a.example/v' } }],
      ['download', { request: { url: 'https://a.example/v', qualityId: 'best' } }],
      ['open', {}],
      ['status', {}],
      ['items', { ids: ['x'] }]
    ] as const) {
      const res = await call(endpoint, body)
      expect(res.status, endpoint).toBe(403)
      expect(res.json(), endpoint).toMatchObject({ ok: false, error: { code: 'not-paired' } })
      expect(res.headers['access-control-allow-origin'], endpoint).toBe(FIREFOX)
    }
    expect(manager.probeCalls).toEqual([])
    expect(manager.addCalls).toEqual([])
    expect(seen).toEqual([])
  })

  test('preflights: only for ping and pair, with the pairing header allowed', async () => {
    for (const endpoint of ['ping', 'pair']) {
      const res = await preflight(endpoint)
      expect(res.status, endpoint).toBe(204)
      expect(res.headers['access-control-allow-origin']).toBe(FIREFOX)
      expect(res.headers['access-control-allow-headers']).toBe('content-type, x-yakala-client, x-yakala-pair')
    }
    const refused = await preflight('download')
    expect(refused.status).toBe(403)
    expect(refused.json()).toMatchObject({ error: { code: 'not-paired' } })
  })

  test('a code that is not one, or a poll without a request id: 400', async () => {
    expect((await call('pair', { ext: EXT, code: 'K0Q-2M9' })).status).toBe(400)
    expect((await call('pair', { ext: EXT })).status).toBe(400)
    expect((await call('pair', { request: 'no spaces allowed' })).status).toBe(400)
    expect(pairing.pending()).toBeNull()
  })

  test('only moz-extension://<uuid> may pair; anything else that looks like it is a foreign origin', async () => {
    for (const origin of [
      'moz-extension://0F1E2D3C-4B5A-4968-8778-695A4B3C2D1E',
      'moz-extension://0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e/',
      'moz-extension://evil.example',
      'moz-extension://0f1e2d3c4b5a49688778695a4b3c2d1e',
      'https://0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e.example'
    ]) {
      const res = await call('ping', { ext: EXT }, { origin })
      expect(res.status, origin).toBe(403)
      expect(res.json(), origin).toMatchObject({ error: { code: 'forbidden' } })
      expect(res.headers['access-control-allow-origin'], origin).toBeUndefined()
      expect((await call('pair', { ext: EXT, code: 'K7Q-2M9' }, { origin })).status, origin).toBe(403)
    }
    expect(pairing.pending()).toBeNull()
  })

  test('pairing is for such add-ons only: not for the pinned extension, nor for a program', async () => {
    const chrome = await call('pair', { ext: EXT, code: 'K7Q-2M9' }, { origin: CHROME })
    expect(chrome.status).toBe(403)
    expect(chrome.json()).toMatchObject({ error: { code: 'forbidden' } })
    const program = await raw(server.port, {
      path: '/v1/pair',
      body: JSON.stringify({ ext: EXT, code: 'K7Q-2M9' }),
      headers: { Host: `127.0.0.1:${server.port}`, 'Content-Type': 'application/json', 'X-Yakala-Client': 'extension/1.1.0' }
    })
    expect(program.status).toBe(403)
    expect(pairing.pending()).toBeNull()
  })
})

describe('pairing over HTTP', () => {
  beforeEach(() => boot())

  test('asking: the request waits for the person, with the add-on’s code and browser', async () => {
    const res = await call('pair', { ext: EXT, code: 'K7Q-2M9' })
    expect(res.status).toBe(200)
    expect(res.json()).toEqual({ ok: true, status: 'pending', request: expect.any(String), expiresIn: expect.any(Number) })
    expect((res.json() as { expiresIn: number }).expiresIn).toBeGreaterThan(110_000)
    expect(pairing.pending()).toMatchObject({ code: 'K7Q-2M9', browser: 'Firefox 161' })
    // the add-on is still not the extension
    expect(seen).toEqual([])
  })

  test('another add-on while one waits: 409 pair-busy; after Reddet the same one waits: 429 pair-denied', async () => {
    const first = await call('pair', { ext: EXT, code: 'K7Q-2M9' })
    const busy = await call('pair', { ext: EXT, code: 'ABC-DEF' }, { origin: OTHER_ADDON })
    expect(busy.status).toBe(409)
    expect(busy.json()).toMatchObject({ error: { code: 'pair-busy' } })
    expect(Number(busy.headers['retry-after'])).toBeGreaterThan(100)
    pairing.decide((first.json() as { request: string }).request, false)
    const denied = await call('pair', { request: (first.json() as { request: string }).request })
    expect(denied.json()).toEqual({ ok: true, status: 'denied' })
    const again = await call('pair', { ext: EXT, code: 'ZZZ-222' })
    expect(again.status).toBe(429)
    expect(again.json()).toMatchObject({ error: { code: 'pair-denied' } })
    expect(Number(again.headers['retry-after'])).toBe(60)
  })

  test('Bağla: the secret comes once; from then on the add-on is the extension', async () => {
    const secret = await pairOverHttp()
    const ping = await call('ping', { ext: EXT }, { secret })
    expect(ping.json()).toEqual({ ok: true, app: 'yakala', version: '1.2.3', apiVersion: 'v1', language: 'tr', defaultQuality: 'best', paired: true })
    expect(seen.at(-1)).toMatchObject({ connected: true, version: '1.1.0', browser: 'Firefox 161', instance: INSTANCE, origin: FIREFOX, paired: true, family: 'gecko' })
    const status = await call('status', {}, { secret })
    expect(status.status).toBe(200)
    expect(status.headers['access-control-allow-origin']).toBe(FIREFOX)
    const download = await call('download', { request: { url: 'https://a.example/v', qualityId: 'best', outputDir: 'C:\\Users\\Kullanici\\Desktop' } }, { secret })
    expect(download.status).toBe(200)
    // exactly what the extension may do: its source, Yakala's folder
    expect(manager.addCalls.at(-1)?.[0]).toMatchObject({ url: 'https://a.example/v', source: 'extension' })
    expect(manager.addCalls.at(-1)?.[0].outputDir).toBeUndefined()
    expect(seen.at(-1)).toMatchObject({ origin: FIREFOX, instance: INSTANCE, browser: 'Firefox 161' })
    // still no file paths for the browser side
    expect((await call('items', { ids: ['x'] }, { secret })).json()).toMatchObject({ error: { code: 'forbidden' } })
  })

  test('CORS for a paired add-on: preflights for every endpoint, the pairing header allowed', async () => {
    await pairOverHttp()
    const res = await preflight('download')
    expect(res.status).toBe(204)
    expect(res.headers).toMatchObject({
      'access-control-allow-origin': FIREFOX,
      'access-control-allow-methods': 'POST, OPTIONS',
      'access-control-allow-headers': 'content-type, x-yakala-client, x-yakala-pair'
    })
  })

  test('a wrong secret is refused on every endpoint (the add-on then pairs again); none means "not paired"', async () => {
    const secret = await pairOverHttp()
    for (const endpoint of ['ping', 'status', 'probe', 'pair']) {
      const res = await call(endpoint, endpoint === 'probe' ? { request: { url: 'https://a.example/v' } } : {}, { secret: `${secret.slice(0, -2)}xx` })
      expect(res.status, endpoint).toBe(403)
      expect(res.json(), endpoint).toMatchObject({ error: { code: 'not-paired' } })
    }
    // without one: Yakala runs, pair again
    expect((await call('ping', {})).json()).toMatchObject({ paired: false })
    expect((await call('status', {})).status).toBe(403)
    // another add-on cannot use it
    expect((await call('status', {}, { origin: OTHER_ADDON, secret })).json()).toMatchObject({ error: { code: 'not-paired' } })
    expect(manager.probeCalls).toEqual([])
  })

  test('Bağlantıyı kaldır: the secret stops working at once', async () => {
    const secret = await pairOverHttp()
    expect((await call('status', {}, { secret })).status).toBe(200)
    pairing.unpair(FIREFOX)
    const res = await call('status', {}, { secret })
    expect(res.status).toBe(403)
    expect(res.json()).toMatchObject({ error: { code: 'not-paired' } })
  })

  test('the pinned Chrome extension needs no pairing, also next to paired add-ons', async () => {
    await pairOverHttp()
    const ping = await call('ping', { ext: { version: '1.1.0', browser: 'Chrome 142', instance: INSTANCE } }, { origin: CHROME })
    expect(ping.json()).toMatchObject({ ok: true, app: 'yakala', version: '1.2.3' })
    expect((ping.json() as { paired?: boolean }).paired).toBeUndefined()
    expect(seen.at(-1)).toMatchObject({ browser: 'Chrome 142', instance: INSTANCE, family: 'chromium' })
    expect(seen.at(-1)?.origin).toBeUndefined()
    expect((await call('status', {}, { origin: CHROME })).status).toBe(200)
  })

  test('the secret and the code are never logged, nor echoed after the one answer', async () => {
    const secret = await pairOverHttp()
    await call('status', {}, { secret })
    const text = log.lines.join('\n')
    expect(text).not.toContain(secret)
    expect(text).not.toContain('K7Q-2M9')
    expect((await call('ping', {}, { secret })).text).not.toContain(secret)
  })
})

describe('without a pairing store (as before)', () => {
  beforeEach(() => boot(false))

  test('a Firefox origin is a foreign one: refused outright, no CORS', async () => {
    const res = await call('ping', { ext: EXT })
    expect(res.status).toBe(403)
    expect(res.json()).toMatchObject({ error: { code: 'forbidden' } })
    expect(res.headers['access-control-allow-origin']).toBeUndefined()
    expect((await preflight('ping')).status).toBe(403)
  })
})

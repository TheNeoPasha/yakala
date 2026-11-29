/**
 * Second round of pairing fixes (src/main/core/pairing.ts, src/main/core/api-server.ts):
 *  - paired-browsers.json that cannot be read is "unknown" for a while only: while another program
 *    holds it (a lock) until it lets go, otherwise (no permission …) for PAIR_UNREADABLE_MS. Then the
 *    store does what settings.ts and store.ts do: it reports the problem, moves the file aside (kept,
 *    never deleted) and carries on without it, so the add-ons are told to pair again;
 *  - a folder with that name, or a file without JSON, is damaged: moved aside, the add-ons pair again;
 *  - the refusals have their own codes and words: 409 pair-hold for the few seconds after Bağla or
 *    Reddet (nothing waits then), 503 pair-unknown while the pairings cannot be read;
 *  - the add-on learns which Yakala answers (`store`): in a ping only when it asks, only as an add-on
 *    that may pair, in the approved secret's answer and in every refusal of a secret.
 * Read and rename failures are made up in node:fs for one file at a time; every file lives in a
 * temporary folder, the time is a clock of the test's own, and every port a private one.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EXTENSION_ORIGINS } from '../../src/shared/constants'
import type { ApiServer, PairingPort, SavedFileProblem, SavedFileProblemKind } from '../../src/main/contracts'
import { pairingStoreId, startApiServer } from '../../src/main/core/api-server'
import { createPairing, PAIR_HOLD_MS, PAIR_UNREADABLE_MS, type Pairing } from '../../src/main/core/pairing'
import { fakeManager, fakeSettings, freePortWindow, raw, recordingLogger } from '../api/helpers'

/** Made-up failures of node:fs, by path: a read that fails with this code, a rename of this path that does. */
const faults = vi.hoisted(() => ({ read: new Map<string, string>(), rename: new Map<string, string>() }))

vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  const failure = (code: string, op: string, path: string): Error => Object.assign(new Error(`${code}: ${op} '${path}'`), { code })
  const readFileSync = (path: unknown, ...rest: unknown[]): unknown => {
    const code = faults.read.get(String(path))
    if (code) throw failure(code, 'open', String(path))
    return (real.readFileSync as (...a: unknown[]) => unknown)(path, ...rest)
  }
  const renameSync = (from: unknown, to: unknown): void => {
    const code = faults.rename.get(String(from))
    if (code) throw failure(code, 'rename', String(from))
    real.renameSync(from as string, to as string)
  }
  return { ...real, readFileSync, renameSync }
})

const A = 'moz-extension://0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e'
const B = 'moz-extension://11111111-2222-4333-8444-555555555555'

let dir: string
let file: string
let clock: number
let log: ReturnType<typeof recordingLogger>
let problems: Array<[SavedFileProblemKind, SavedFileProblem]>
const made: Pairing[] = []

function make(): Pairing {
  const p = createPairing({ filePath: file, log, now: () => clock, onProblem: (kind, detail) => problems.push([kind, detail]) })
  made.push(p)
  return p
}

async function pair(p: Pairing, origin: string, code: string): Promise<string> {
  const start = p.request(origin, { code, browser: 'Firefox 161' })
  if (!start.ok) throw new Error(`refused: ${start.reason}`)
  p.decide(start.id, true)
  const answer = await p.poll(origin, start.id, 0)
  if (answer.status !== 'approved') throw new Error(answer.status)
  return answer.secret
}

/** The copies kept next to the file: `paired-browsers.json.<kind>-<time>`. */
const kept = (kind: 'corrupt' | 'unreadable'): string[] => readdirSync(dir).filter((n) => n.startsWith(`paired-browsers.json.${kind}-`))

/** Problems found while the store was made arrive on a microtask. */
const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 0))

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'yakala-pairing-round2-'))
  file = join(dir, 'paired-browsers.json')
  clock = Date.UTC(2026, 10, 29, 12)
  log = recordingLogger()
  problems = []
})

afterEach(() => {
  faults.read.clear()
  faults.rename.clear()
  for (const p of made.splice(0)) p.dispose()
  rmSync(dir, { recursive: true, force: true })
})

describe('paired-browsers.json that cannot be read for a reason other than a lock', () => {
  it('is "unknown" for a while, then given up: moved aside (kept), reported, and the add-ons are told to pair again', async () => {
    const first = make()
    const secret = await pair(first, A, 'K7Q-2M9')
    first.dispose()
    const before = readFileSync(file, 'utf8')
    // an ACL that denies reading it (a profile copied back from a backup)
    faults.read.set(file, 'EPERM')
    const p = make()
    expect(log.lines.some((l) => /could not read the paired browsers \(EPERM\)/.test(l))).toBe(true)
    expect(p.verify(A, secret)).toBe('unknown')
    // a browser paired meanwhile works in this run
    clock += PAIR_HOLD_MS
    const other = await pair(p, B, 'ABC-DEF')
    clock += PAIR_UNREADABLE_MS - PAIR_HOLD_MS - 1
    expect(p.verify(A, secret)).toBe('unknown')
    expect(problems).toEqual([])
    // The time is up: Yakala carries on without the file, as with its settings and its list.
    clock += 1_001
    expect(p.verify(A, secret)).toBe(false)
    expect(p.verify(B, other)).toBe(true)
    expect(log.lines.some((l) => /could not read the paired browsers for 90 s \(EPERM\)/.test(l))).toBe(true)
    // the unreadable file is kept next to it, never deleted, and a new one holds what this run paired
    const copies = kept('unreadable')
    expect(copies).toHaveLength(1)
    faults.read.clear()
    expect(readFileSync(join(dir, copies[0]), 'utf8')).toBe(before)
    expect((JSON.parse(readFileSync(file, 'utf8')) as { browsers: Array<{ origin: string }> }).browsers.map((b) => b.origin)).toEqual([B])
    expect(problems).toEqual([['moved-aside', { file, backup: join(dir, copies[0]) }]])
    // Settings › Bağlantılar lists what counts now
    expect(p.list().map((b) => b.origin)).toEqual([B])
    // a restart finds the new file
    p.dispose()
    const again = make()
    expect(again.verify(B, other)).toBe(true)
    expect(again.verify(A, secret)).toBe(false)
    expect(log.lines.join('\n')).not.toContain(secret)
  })

  it('EACCES the same; and a file that cannot be moved aside either stays as it is, reported as not opened', async () => {
    const first = make()
    const secret = await pair(first, A, 'K7Q-2M9')
    first.dispose()
    const before = readFileSync(file, 'utf8')
    faults.read.set(file, 'EACCES')
    faults.rename.set(file, 'EACCES')
    const p = make()
    expect(p.verify(A, secret)).toBe('unknown')
    clock += PAIR_UNREADABLE_MS
    expect(p.verify(A, secret)).toBe(false)
    await settle()
    expect(problems).toEqual([['unreadable', { file, code: 'EACCES' }]])
    expect(kept('unreadable')).toEqual([])
    faults.read.clear()
    expect(readFileSync(file, 'utf8')).toBe(before)
    // a pairing now works in this run; it is saved once the old file can be moved aside
    clock += PAIR_HOLD_MS
    const other = await pair(p, B, 'ABC-DEF')
    expect(readFileSync(file, 'utf8')).toBe(before)
    faults.rename.clear()
    clock += 3_600_000
    p.verify(B, other)
    expect(kept('unreadable')).toHaveLength(1)
    expect((JSON.parse(readFileSync(file, 'utf8')) as { browsers: Array<{ origin: string }> }).browsers.map((b) => b.origin)).toEqual([B])
  })

  it('a read that works again before the time is up: the file counts as it is, nothing is moved', async () => {
    const first = make()
    const secret = await pair(first, A, 'K7Q-2M9')
    first.dispose()
    faults.read.set(file, 'EPERM')
    const p = make()
    expect(p.verify(A, secret)).toBe('unknown')
    clock += PAIR_UNREADABLE_MS / 2
    faults.read.clear()
    expect(p.verify(A, secret)).toBe(true)
    clock += PAIR_UNREADABLE_MS
    expect(p.verify(A, secret)).toBe(true)
    expect(kept('unreadable')).toEqual([])
    expect(problems).toEqual([])
  })

  it('a lock (another program holds the file) is waited for however long it lasts', async () => {
    const first = make()
    const secret = await pair(first, A, 'K7Q-2M9')
    first.dispose()
    faults.read.set(file, 'EBUSY')
    const p = make()
    for (const later of [PAIR_UNREADABLE_MS, 3_600_000, 3 * 24 * 3_600_000]) {
      clock += later
      expect(p.verify(A, secret)).toBe('unknown')
    }
    expect(kept('unreadable')).toEqual([])
    faults.read.clear()
    clock += 1_000
    expect(p.verify(A, secret)).toBe(true)
  })
})

describe('a damaged paired-browsers.json', () => {
  it('a folder of that name is no pairing at all: moved aside, reported, and the next pairing is saved', async () => {
    mkdirSync(file)
    writeFileSync(join(file, 'inside.txt'), 'x')
    const p = make()
    expect(p.verify(A, 'x'.repeat(43))).toBe(false)
    expect(p.list()).toEqual([])
    const copies = kept('corrupt')
    expect(copies).toHaveLength(1)
    expect(statSync(join(dir, copies[0])).isDirectory()).toBe(true)
    expect(readFileSync(join(dir, copies[0], 'inside.txt'), 'utf8')).toBe('x')
    await settle()
    expect(problems).toEqual([['corrupt', { file, backup: join(dir, copies[0]) }]])
    const secret = await pair(p, A, 'K7Q-2M9')
    expect(statSync(file).isFile()).toBe(true)
    p.dispose()
    expect(make().verify(A, secret)).toBe(true)
  })

  it('a file without JSON is kept aside, not written over; one that cannot be moved yet goes before the next save', async () => {
    writeFileSync(file, 'not json')
    const p = make()
    expect(p.list()).toEqual([])
    expect(existsSync(file)).toBe(false)
    expect(kept('corrupt').map((n) => readFileSync(join(dir, n), 'utf8'))).toEqual(['not json'])
    await settle()
    expect(problems).toEqual([['corrupt', { file, backup: join(dir, kept('corrupt')[0]) }]])
    p.dispose()
    // now one that cannot be moved at start
    writeFileSync(file, '{ broken')
    faults.rename.set(file, 'EBUSY')
    problems = []
    const q = make()
    await settle()
    expect(problems).toEqual([['corrupt', expect.objectContaining({ file, code: 'EBUSY' })]])
    faults.rename.clear()
    const secret = await pair(q, A, 'K7Q-2M9')
    expect(kept('corrupt').map((n) => readFileSync(join(dir, n), 'utf8')).sort()).toEqual(['not json', '{ broken'].sort())
    expect(q.verify(A, secret)).toBe(true)
    expect(problems.at(-1)?.[0]).toBe('moved-aside')
  })
})

/* ------------------------------------------------------------------------------------ */
/* Over HTTP                                                                              */
/* ------------------------------------------------------------------------------------ */

const KEY = '7e57'.repeat(16)
const INSTANCE = 'Zx9-aBcDeFgHiJkLmNoPqR'
const EXT = { version: '1.1.0', browser: 'Firefox 161', instance: INSTANCE }
let server: ApiServer | undefined

async function boot(pairing: PairingPort): Promise<ApiServer> {
  server = await startApiServer({
    manager: fakeManager(),
    settings: fakeSettings({ apiPort: await freePortWindow(), language: 'tr', defaultQuality: 'best' }),
    log: recordingLogger(),
    appVersion: '1.2.3',
    allowedOrigins: [...EXTENSION_ORIGINS],
    localToken: KEY,
    emitIntent: () => {},
    onExtensionSeen: () => {},
    pairing
  })
  return server
}

function call(endpoint: string, body: unknown, opts: { origin?: string | null; secret?: string; client?: string } = {}): ReturnType<typeof raw> {
  const s = server as ApiServer
  const headers: Record<string, string> = {
    Host: `127.0.0.1:${s.port}`,
    'Content-Type': 'application/json',
    'X-Yakala-Client': opts.client ?? `extension/1.1.0 (${INSTANCE})`
  }
  if (opts.origin !== null) headers['Origin'] = opts.origin ?? A
  if (opts.secret !== undefined) headers['X-Yakala-Pair'] = opts.secret
  return raw(s.port, { path: `/v1/${endpoint}`, body: JSON.stringify(body), headers })
}

describe('over HTTP', () => {
  afterEach(async () => {
    await server?.close()
    server = undefined
  })

  it('right after Bağla or Reddet: 409 pair-hold with Retry-After, not "another request is waiting"; while one waits: pair-busy', async () => {
    const p = make()
    await boot(p)
    const first = (await call('pair', { ext: EXT, code: 'K7Q-2M9' }, { origin: B })).json() as { request: string }
    // another add-on while that one waits
    const busy = await call('pair', { ext: EXT, code: 'ABC-DEF' })
    expect(busy.status).toBe(409)
    expect(busy.json()).toMatchObject({ error: { code: 'pair-busy' } })
    p.decide(first.request, false)
    const held = await call('pair', { ext: EXT, code: 'ABC-DEF' })
    expect(held.status).toBe(409)
    expect(held.json()).toMatchObject({ ok: false, error: { code: 'pair-hold' } })
    expect((held.json() as { error: { message: string } }).error.message).not.toMatch(/waiting/i)
    expect(Number(held.headers['retry-after'])).toBe(Math.ceil(PAIR_HOLD_MS / 1000))
    expect(p.pending()).toBeNull()
  })

  it('pairings that cannot be read: 503 pair-unknown, naming this Yakala, with Retry-After (not "busy", which is for probes)', async () => {
    const unknown: PairingPort = {
      isPairable: (origin) => origin.startsWith('moz-extension://'),
      isPaired: () => false,
      verify: () => 'unknown',
      request: () => ({ ok: false, reason: 'busy' }),
      poll: async () => ({ status: 'expired' })
    }
    await boot(unknown)
    const res = await call('status', {}, { secret: 'x'.repeat(43) })
    expect(res.status).toBe(503)
    expect(res.json()).toEqual({ ok: false, error: { code: 'pair-unknown', message: expect.any(String), store: pairingStoreId(KEY) } })
    expect(res.headers['retry-after']).toBe('2')
    expect(res.headers['access-control-allow-origin']).toBe(A)
  })

  it('which Yakala answers: in a ping only when an add-on that may pair asks, in the approved answer, in every refusal of a secret', async () => {
    const p = make()
    await boot(p)
    const id = pairingStoreId(KEY)
    // not asked: the answers stay as they were
    expect((await call('ping', { ext: EXT })).json()).toEqual({ ok: true, app: 'yakala', apiVersion: 'v1', language: 'tr', paired: false })
    expect((await call('ping', { ext: EXT, store: true })).json()).toEqual({ ok: true, app: 'yakala', apiVersion: 'v1', language: 'tr', paired: false, store: id })
    expect((await call('ping', { store: 'yes' })).status).toBe(400)
    // pairing: the secret comes with this Yakala's id
    const start = (await call('pair', { ext: EXT, code: 'K7Q-2M9' })).json() as { request: string }
    p.decide(start.request, true)
    const answer = (await call('pair', { request: start.request })).json() as { status: string; secret: string; store: string }
    expect(answer).toEqual({ ok: true, status: 'approved', secret: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/), store: id })
    expect((await call('ping', { ext: EXT, store: true }, { secret: answer.secret })).json()).toMatchObject({ paired: true, store: id })
    // a refusal of a secret names this Yakala: the add-on drops it only when its own Yakala refuses
    const wrong = await call('ping', { ext: EXT, store: true }, { secret: `${answer.secret.slice(0, -2)}xx` })
    expect(wrong.status).toBe(403)
    expect(wrong.json()).toEqual({ ok: false, error: { code: 'not-paired', message: expect.any(String), store: id } })
    expect((await call('status', {}, { origin: B })).json()).toMatchObject({ error: { code: 'not-paired', store: id } })
    // the pinned extension and programs never learn it
    expect((await call('ping', { store: true }, { origin: EXTENSION_ORIGINS[0] })).json()).not.toHaveProperty('store')
    expect((await call('ping', { store: true }, { origin: null, client: 'mcp/1.3.0' })).json()).not.toHaveProperty('store')
    expect((await call('ping', { store: true }, { origin: null })).json()).not.toHaveProperty('store')
  })
})

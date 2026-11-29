/**
 * Pairing of browser add-ons whose origin cannot be pinned (Firefox): src/main/core/pairing.ts.
 * The person approves the add-on's code in Yakala's window; only then does the add-on get a
 * secret, which Yakala keeps as a SHA-256 in paired-browsers.json and compares in constant time.
 * Every file lives in a temporary folder; time and timers are fake.
 */
import * as crypto from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PairRequest } from '../../src/shared/types'
import {
  createPairing,
  loadPairings,
  PAIR_CODE,
  PAIR_DENY_COOLDOWN_MS,
  PAIR_FORGET_MS,
  PAIR_HOLD_MS,
  PAIR_ORIGIN_RATE_MAX,
  PAIR_RATE_WINDOW_MS,
  PAIR_REQUEST_MS,
  type Pairing
} from '../../src/main/core/pairing'
import { recordingLogger } from '../api/helpers'

vi.mock('node:crypto', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:crypto')>()
  return { ...real, timingSafeEqual: vi.fn(real.timingSafeEqual) }
})

const A = 'moz-extension://0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e'
const B = 'moz-extension://11111111-2222-4333-8444-555555555555'
const INSTANCE = 'AbCdEfGhIjKlMnOpQrStUv'

let dir: string
let file: string
let clock: number
let requests: Array<PairRequest | null>
let changes: number
let log: ReturnType<typeof recordingLogger>
const made: Pairing[] = []

function make(): Pairing {
  const p = createPairing({
    filePath: file,
    log,
    now: () => clock,
    onRequest: (r) => requests.push(r),
    onChange: () => void changes++
  })
  made.push(p)
  return p
}

/** Lets the time pass for both the clock and the timers. */
function pass(ms: number): void {
  clock += ms
  vi.advanceTimersByTime(ms)
}

beforeEach(() => {
  vi.useFakeTimers()
  dir = mkdtempSync(join(tmpdir(), 'yakala-pairing-'))
  file = join(dir, 'paired-browsers.json')
  clock = Date.UTC(2026, 10, 28, 12)
  requests = []
  changes = 0
  log = recordingLogger()
})

afterEach(() => {
  for (const p of made.splice(0)) p.dispose()
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

/** Asks, approves and fetches the secret: what a paired add-on holds. */
async function pairOnce(p: Pairing, origin = A, code = 'K7Q-2M9'): Promise<string> {
  const start = p.request(origin, { code, browser: 'Firefox 161', version: '1.1.0', instance: INSTANCE })
  if (!start.ok) throw new Error(`refused: ${start.reason}`)
  expect(p.decide(start.id, true)).toMatchObject({ origin, allowed: true })
  const answer = await p.poll(origin, start.id, 0)
  if (answer.status !== 'approved') throw new Error(`not approved: ${answer.status}`)
  return answer.secret
}

describe('a request', () => {
  it('waits for the person with the add-on’s code, and the window is told', () => {
    const p = make()
    const start = p.request(A, { code: 'K7Q-2M9', browser: 'Firefox 161', version: '1.1.0', instance: INSTANCE })
    expect(start).toEqual({ ok: true, id: expect.stringMatching(/^[A-Za-z0-9_-]{16}$/), expiresAt: clock + PAIR_REQUEST_MS })
    const pending = p.pending()
    expect(pending).toEqual({ id: start.ok ? start.id : '', browser: 'Firefox 161', code: 'K7Q-2M9', expiresAt: clock + PAIR_REQUEST_MS })
    expect(requests).toEqual([pending])
    expect(p.isPaired(A)).toBe(false)
  })

  it('codes are six letters and digits that cannot be confused, in two groups', () => {
    for (const ok of ['K7Q-2M9', 'ABC-XYZ', '234-789']) expect(PAIR_CODE.test(ok), ok).toBe(true)
    for (const bad of ['K7Q2M9', 'k7q-2m9', 'K0Q-2M9', 'KIQ-2M9', 'K7Q-2M1', 'K7Q-2MO', 'K7Q-2M9 ', 'K7Q-2M99']) expect(PAIR_CODE.test(bad), bad).toBe(false)
    // and nothing else ever becomes a request
    const p = make()
    expect(p.request(A, { code: 'K0Q-2M9' }).ok).toBe(false)
    expect(p.request('chrome-extension://ofpkeioflbiakhjbmbpbnlipfndfddgd', { code: 'K7Q-2M9' }).ok).toBe(false)
    expect(p.pending()).toBeNull()
    expect(requests).toEqual([])
  })

  it('only one waits at a time: another add-on is told it is busy', () => {
    const p = make()
    const first = p.request(A, { code: 'K7Q-2M9' })
    expect(first.ok).toBe(true)
    const second = p.request(B, { code: 'ABC-DEF' })
    expect(second).toEqual({ ok: false, reason: 'busy', retryAfterMs: PAIR_REQUEST_MS })
    expect(p.pending()?.code).toBe('K7Q-2M9')
    expect(requests).toHaveLength(1)
  })

  it('the same add-on asking again: the same code is the same request, a new code replaces it', async () => {
    const p = make()
    const first = p.request(A, { code: 'K7Q-2M9' })
    const again = p.request(A, { code: 'K7Q-2M9' })
    expect(again).toEqual(first)
    expect(requests).toHaveLength(1)
    const waiting = p.poll(A, first.ok ? first.id : '', 5_000)
    const replaced = p.request(A, { code: 'ZZZ-222' })
    expect(replaced.ok && first.ok && replaced.id !== first.id).toBe(true)
    // the old one is over at once
    await expect(waiting).resolves.toEqual({ status: 'expired' })
    expect(p.pending()?.code).toBe('ZZZ-222')
  })

  it('is void after two minutes: the dialog is told to close and the add-on hears "expired"', async () => {
    const p = make()
    const start = p.request(A, { code: 'K7Q-2M9' })
    const id = start.ok ? start.id : ''
    pass(PAIR_REQUEST_MS - 1)
    expect(p.pending()).not.toBeNull()
    pass(1)
    expect(p.pending()).toBeNull()
    expect(requests.at(-1)).toBeNull()
    await expect(p.poll(A, id, 0)).resolves.toEqual({ status: 'expired' })
    expect(p.decide(id, true)).toBeNull()
    expect(p.isPaired(A)).toBe(false)
  })

  it('a poll waits for the answer and comes back as soon as there is one', async () => {
    const p = make()
    const start = p.request(A, { code: 'K7Q-2M9' })
    const id = start.ok ? start.id : ''
    const poll = p.poll(A, id, 8_000)
    pass(3_000)
    p.decide(id, true)
    const answer = await poll
    expect(answer).toMatchObject({ status: 'approved', secret: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) })
    // without an answer it says "pending" when its wait is over (the next request comes after the hold)
    pass(PAIR_HOLD_MS)
    const next = p.request(B, { code: 'ABC-DEF' })
    const pending = p.poll(B, next.ok ? next.id : '', 8_000)
    pass(8_000)
    await expect(pending).resolves.toEqual({ status: 'pending' })
    // only a few polls wait at once: the others are answered right away
    const nextId = next.ok ? next.id : ''
    const waiting = Array.from({ length: 6 }, () => p.poll(B, nextId, 8_000))
    const settled: string[] = []
    waiting.forEach((w, i) => void w.then(() => settled.push(String(i))))
    await vi.advanceTimersByTimeAsync(0)
    expect(settled.sort()).toEqual(['4', '5'])
    pass(8_000)
    await Promise.all(waiting)
  })
})

describe('Bağla', () => {
  it('pairs: a 32-byte secret, handed out exactly once, to that origin only', async () => {
    const p = make()
    const start = p.request(A, { code: 'K7Q-2M9', browser: 'Firefox 161', version: '1.1.0', instance: INSTANCE })
    const id = start.ok ? start.id : ''
    // another add-on that learned the id gets nothing
    expect(p.decide(id, true)).toEqual({ origin: A, allowed: true, browser: 'Firefox 161', version: '1.1.0', instance: INSTANCE })
    await expect(p.poll(B, id, 0)).resolves.toEqual({ status: 'expired' })
    const answer = await p.poll(A, id, 0)
    expect(answer.status).toBe('approved')
    const secret = answer.status === 'approved' ? answer.secret : ''
    expect(Buffer.from(secret, 'base64url')).toHaveLength(32)
    await expect(p.poll(A, id, 0)).resolves.toEqual({ status: 'expired' })
    expect(p.isPaired(A)).toBe(true)
    expect(p.isPaired(B)).toBe(false)
    expect(p.pending()).toBeNull()
    expect(requests.at(-1)).toBeNull()
    expect(changes).toBe(1)
  })

  it('the secret is checked in constant time, on equal-length digests', async () => {
    const p = make()
    const secret = await pairOnce(p)
    const tse = vi.mocked(crypto.timingSafeEqual)
    tse.mockClear()
    expect(p.verify(A, secret)).toBe(true)
    expect(tse).toHaveBeenCalledTimes(1)
    const [x, y] = tse.mock.calls[0] as [Buffer, Buffer]
    expect(x).toHaveLength(32)
    expect(y).toHaveLength(32)
    // wrong, empty, too long, someone else's origin: no
    tse.mockClear()
    expect(p.verify(A, `${secret.slice(0, -1)}x`)).toBe(false)
    expect(p.verify(A, 'short')).toBe(false)
    expect(tse).toHaveBeenCalledTimes(2)
    expect(p.verify(A, '')).toBe(false)
    expect(p.verify(A, 'x'.repeat(300))).toBe(false)
    expect(p.verify(B, secret)).toBe(false)
  })

  it('is kept as a SHA-256 in paired-browsers.json (owner-only), never the secret itself', async () => {
    const p = make()
    const secret = await pairOnce(p)
    const text = readFileSync(file, 'utf8')
    expect(text).not.toContain(secret)
    expect(text).not.toContain('K7Q-2M9')
    const saved = JSON.parse(text) as { browsers: Array<Record<string, unknown>> }
    expect(saved.browsers).toEqual([
      { origin: A, secretHash: crypto.createHash('sha256').update(secret).digest('hex'), pairedAt: clock, lastSeen: clock, browser: 'Firefox 161', instance: INSTANCE }
    ])
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o077).toBe(0)
    // the list shows no hash either
    expect(p.list()).toEqual([{ origin: A, browser: 'Firefox 161', instance: INSTANCE, pairedAt: clock, lastSeen: clock }])
  })

  it('survives a restart of Yakala; pairings unused for 90 days are forgotten, also on disk', async () => {
    const first = make()
    const secret = await pairOnce(first)
    first.dispose()
    const again = make()
    expect(again.isPaired(A)).toBe(true)
    expect(again.verify(A, secret)).toBe(true)
    again.dispose()
    clock += PAIR_FORGET_MS + 60_000
    const later = make()
    expect(later.isPaired(A)).toBe(false)
    expect(later.verify(A, secret)).toBe(false)
    expect(readFileSync(file, 'utf8')).not.toContain(A)
  })

  it('a damaged file is no pairing at all', () => {
    for (const content of ['not json', '[]', '{"browsers":"x"}', JSON.stringify({ browsers: [{ origin: 'https://evil.example', secretHash: 'a'.repeat(64), pairedAt: 1, lastSeen: clock }] })]) {
      writeFileSync(file, content)
      const p = make()
      expect(p.list(), content).toEqual([])
      p.dispose()
    }
    expect(loadPairings({ browsers: [{ origin: A, secretHash: 'zz', pairedAt: 1, lastSeen: clock }] }, clock)).toEqual([])
    expect(loadPairings({ browsers: [{ origin: A, secretHash: 'a'.repeat(64), pairedAt: 1, lastSeen: clock }] }, clock)).toHaveLength(1)
  })
})

describe('Reddet, cooldown and rate limit', () => {
  it('Reddet: the add-on hears "denied" and may not ask again for a while; others may', async () => {
    const p = make()
    const start = p.request(A, { code: 'K7Q-2M9' })
    const id = start.ok ? start.id : ''
    expect(p.decide(id, false)).toEqual({ origin: A, allowed: false })
    await expect(p.poll(A, id, 0)).resolves.toEqual({ status: 'denied' })
    expect(p.isPaired(A)).toBe(false)
    expect(p.request(A, { code: 'ABC-DEF' })).toEqual({ ok: false, reason: 'cooldown', retryAfterMs: PAIR_DENY_COOLDOWN_MS })
    // For a moment no one may: a second click must not land on the next add-on's request …
    expect(p.request(B, { code: 'ABC-DEF' })).toEqual({ ok: false, reason: 'hold', retryAfterMs: PAIR_HOLD_MS })
    pass(PAIR_HOLD_MS)
    // … then others may.
    expect(p.request(B, { code: 'ABC-DEF' }).ok).toBe(true)
    expect(p.decide(p.pending()?.id ?? '', false)).not.toBeNull()
    pass(PAIR_DENY_COOLDOWN_MS)
    expect(p.request(A, { code: 'ABC-DEF' }).ok).toBe(true)
    expect(changes).toBe(0)
  })

  it('a few requests per ten minutes from one add-on: it cannot keep popping the window up', () => {
    const p = make()
    const codes = ['AAA-AAA', 'BBB-BBB', 'CCC-CCC', 'DDD-DDD']
    for (let i = 0; i < PAIR_ORIGIN_RATE_MAX; i++) expect(p.request(A, { code: codes[i] }).ok, codes[i]).toBe(true)
    expect(p.request(A, { code: codes[PAIR_ORIGIN_RATE_MAX] })).toEqual({ ok: false, reason: 'rate-limited', retryAfterMs: PAIR_RATE_WINDOW_MS })
    expect(requests.filter(Boolean)).toHaveLength(PAIR_ORIGIN_RATE_MAX)
    pass(PAIR_RATE_WINDOW_MS)
    expect(p.request(A, { code: codes[PAIR_ORIGIN_RATE_MAX] }).ok).toBe(true)
  })
})

describe('Bağlantıyı kaldır', () => {
  it('forgets the pairing: the secret no longer counts, on disk too', async () => {
    const p = make()
    const secret = await pairOnce(p)
    expect(p.unpair(A)).toBe(true)
    expect(p.isPaired(A)).toBe(false)
    expect(p.verify(A, secret)).toBe(false)
    expect(readFileSync(file, 'utf8')).not.toContain(A)
    expect(changes).toBe(2)
    expect(p.unpair(A)).toBe(false)
    // pairing again gives a new secret; the old one stays dead
    pass(PAIR_HOLD_MS)
    const next = await pairOnce(p, A, 'ABC-DEF')
    expect(next).not.toBe(secret)
    expect(p.verify(A, secret)).toBe(false)
    expect(p.verify(A, next)).toBe(true)
  })
})

describe('logs', () => {
  it('say what happened and in which browser, never the code, the secret or the origin', async () => {
    const p = make()
    const secret = await pairOnce(p)
    pass(PAIR_HOLD_MS)
    const denied = p.request(B, { code: 'ABC-DEF', browser: 'Zen 1' })
    p.decide(denied.ok ? denied.id : '', false)
    p.unpair(A)
    const text = log.lines.join('\n')
    expect(text).toContain('pair requested (Firefox 161)')
    expect(text).toContain('pair approved (Firefox 161)')
    expect(text).toContain('pair denied (Zen 1)')
    expect(text).toContain('pair removed (Firefox 161)')
    for (const secretish of [secret, 'K7Q-2M9', 'ABC-DEF', A, B]) expect(text).not.toContain(secretish)
  })
})

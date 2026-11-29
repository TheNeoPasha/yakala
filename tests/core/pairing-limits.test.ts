/**
 * The limits of pairing (src/main/core/pairing.ts), beyond the basics in pairing.test.ts:
 *  - every add-on has a small share of requests and all of them together a larger one, so one add-on
 *    that keeps asking (any Firefox add-on can, even one without permissions) cannot keep the others
 *    from pairing, and a request that is refused never brings the window up;
 *  - right after Bağla or Reddet no new request is taken for a moment ("hold"): a second click meant
 *    for one dialog never answers the next add-on's request;
 *  - paired-browsers.json that another program holds is never taken for "no pairings" and never
 *    written over, and a removal that could not be saved is not reported as done.
 * Fake clock and timers; every file lives in a temporary folder.
 */
import { closeSync, constants, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PairRequest } from '../../src/shared/types'
import {
  createPairing,
  PAIR_DENY_COOLDOWN_MS,
  PAIR_HOLD_MS,
  PAIR_ORIGIN_RATE_MAX,
  PAIR_RATE_MAX,
  PAIR_RATE_WINDOW_MS,
  PAIR_REQUEST_MS,
  type Pairing
} from '../../src/main/core/pairing'
import { recordingLogger } from '../api/helpers'

const X = 'moz-extension://0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e'
const Y = 'moz-extension://11111111-2222-4333-8444-555555555555'
/** A different origin for every number: what a local program that sends any Origin can do. */
const originOf = (i: number): string => `moz-extension://${i.toString(16).padStart(8, '0')}-2222-4333-8444-555555555555`
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
/** A valid code for every number. */
const codeOf = (i: number): string => {
  let s = ''
  for (let n = i, k = 0; k < 6; k++, n = Math.floor(n / 32)) s += ALPHABET[n % 32]
  return `${s.slice(0, 3)}-${s.slice(3)}`
}
/** Windows only: opened like this, nobody else may read or replace the file (FILE_SHARE none). */
const EXCLUSIVE = 0x10000000

let dir: string
let file: string
let clock: number
let requests: Array<PairRequest | null>
let changes: number
let log: ReturnType<typeof recordingLogger>
const made: Pairing[] = []
const held: number[] = []

function make(): Pairing {
  const p = createPairing({ filePath: file, log, now: () => clock, onRequest: (r) => requests.push(r), onChange: () => void changes++ })
  made.push(p)
  return p
}

function pass(ms: number): void {
  clock += ms
  vi.advanceTimersByTime(ms)
}

/** How often the window was brought up (onRequest with a request, not with null). */
const shown = (): number => requests.filter(Boolean).length

async function pair(p: Pairing, origin: string, code: string): Promise<string> {
  const start = p.request(origin, { code, browser: 'Firefox 161' })
  if (!start.ok) throw new Error(`refused: ${start.reason}`)
  p.decide(start.id, true)
  const answer = await p.poll(origin, start.id, 0)
  if (answer.status !== 'approved') throw new Error(answer.status)
  return answer.secret
}

beforeEach(() => {
  vi.useFakeTimers()
  dir = mkdtempSync(join(tmpdir(), 'yakala-pairing-limits-'))
  file = join(dir, 'paired-browsers.json')
  clock = Date.UTC(2026, 10, 28, 12)
  requests = []
  changes = 0
  log = recordingLogger()
})

afterEach(() => {
  for (const fd of held.splice(0)) closeSync(fd)
  for (const p of made.splice(0)) p.dispose()
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

describe('shares of requests', () => {
  it('one add-on that keeps asking uses up only its own share: another one still pairs', async () => {
    const p = make()
    const taken = [0, 1, 2, 3, 4].map((i) => p.request(Y, { code: codeOf(i) }).ok)
    expect(taken).toEqual([true, true, true, false, false])
    expect(PAIR_ORIGIN_RATE_MAX).toBe(3)
    // the person refuses it; after a moment the other add-on is let in, and pairs
    p.decide(p.pending()?.id ?? '', false)
    pass(PAIR_HOLD_MS)
    const secret = await pair(p, X, 'XXX-XXX')
    expect(p.verify(X, secret)).toBe(true)
  })

  /**
   * Y sends a new code again and again (a refused attempt costs it nothing); X tries every 15 seconds.
   * `refuseY`: the person presses Reddet whenever Y's request is the one shown, else ignores it.
   * Before, X was "rate-limited" on all 240 tries of the hour, and the window came up 36 times.
   */
  const anHourOfY = (refuseY: boolean): { xTries: number; shown: number } => {
    const p = make()
    const yCodes = new Set<string>()
    let n = 0
    let xTries = 0
    for (let t = 0; t < 3_600_000; t += 15_000) {
      for (let i = 0; i < 20; i++) {
        const code = codeOf(1000 + n++)
        if (p.request(Y, { code }).ok) yCodes.add(code)
      }
      const waiting = p.pending()
      if (refuseY && waiting && yCodes.has(waiting.code)) {
        p.decide(waiting.id, false)
        pass(PAIR_HOLD_MS)
      }
      xTries++
      const x = p.request(X, { code: 'XXX-XXX' })
      if (x.ok && p.decide(x.id, true)) return { xTries, shown: shown() }
      pass(15_000)
    }
    throw new Error('X never got its request in')
  }

  it('an add-on that asks all the time and is refused every time: the other one gets in at its next try', () => {
    const { xTries, shown: times } = anHourOfY(true)
    expect(xTries).toBe(1)
    expect(times).toBe(PAIR_ORIGIN_RATE_MAX + 1)
  })

  it('an add-on that asks all the time and is ignored: the other one gets in once its request ran out', () => {
    const { xTries, shown: times } = anHourOfY(false)
    // Y's last request runs out after two minutes, and Y has no share left until ten minutes are over.
    expect(xTries).toBeLessThanOrEqual(PAIR_REQUEST_MS / 15_000 + 1)
    expect(times).toBe(PAIR_ORIGIN_RATE_MAX + 1)
  })

  it('all add-ons together: at most a few requests per ten minutes, whatever origins a program sends', () => {
    const p = make()
    let accepted = 0
    for (let i = 0; i < PAIR_RATE_MAX + 5; i++) {
      const r = p.request(originOf(i), { code: codeOf(i) })
      if (!r.ok) {
        expect(r).toEqual({ ok: false, reason: 'rate-limited', retryAfterMs: PAIR_RATE_WINDOW_MS - accepted * PAIR_HOLD_MS })
        continue
      }
      accepted++
      p.decide(r.id, false)
      pass(PAIR_HOLD_MS)
    }
    expect(accepted).toBe(PAIR_RATE_MAX)
    expect(shown()).toBe(PAIR_RATE_MAX)
    // high enough that one add-on's share leaves room for others
    expect(PAIR_RATE_MAX).toBeGreaterThan(2 * PAIR_ORIGIN_RATE_MAX)
    pass(PAIR_RATE_WINDOW_MS)
    expect(p.request(originOf(99), { code: 'ABC-DEF' }).ok).toBe(true)
  })

  it('a request that is refused never brings the window up or notifies', () => {
    const p = make()
    for (let i = 0; i < PAIR_ORIGIN_RATE_MAX; i++) p.request(Y, { code: codeOf(i) })
    expect(shown()).toBe(PAIR_ORIGIN_RATE_MAX)
    const before = requests.length
    // over its share
    expect(p.request(Y, { code: codeOf(50) })).toMatchObject({ ok: false, reason: 'rate-limited' })
    // another add-on while one waits
    expect(p.request(X, { code: 'XXX-XXX' })).toMatchObject({ ok: false, reason: 'busy' })
    // just refused: cooling down
    p.decide(p.pending()?.id ?? '', false)
    const afterDecision = requests.length
    expect(p.request(Y, { code: codeOf(51) })).toMatchObject({ ok: false, reason: 'cooldown', retryAfterMs: PAIR_DENY_COOLDOWN_MS })
    // the moment after a decision
    expect(p.request(X, { code: 'XXX-XXX' })).toMatchObject({ ok: false, reason: 'hold' })
    // the same code again while it waits is the same request: shown once
    pass(PAIR_HOLD_MS)
    const x = p.request(X, { code: 'XXX-XXX' })
    expect(p.request(X, { code: 'XXX-XXX' })).toEqual(x)
    // only the decision (null: the dialog closes) and X's one request reached the window
    expect(requests.length - before).toBe(2)
    expect(requests.slice(afterDecision - 1)).toEqual([null, expect.objectContaining({ code: 'XXX-XXX' })])
  })
})

describe('right after Bağla or Reddet', () => {
  it('no new request for a moment: the next add-on hears "hold" (not "busy": nothing waits) for a few seconds, then it is taken', () => {
    const p = make()
    const first = p.request(X, { code: 'XXX-XXX' })
    expect(p.decide(first.ok ? first.id : '', true)).not.toBeNull()
    expect(p.request(Y, { code: 'YYY-YYY' })).toEqual({ ok: false, reason: 'hold', retryAfterMs: PAIR_HOLD_MS })
    pass(PAIR_HOLD_MS - 1)
    expect(p.request(Y, { code: 'YYY-YYY' })).toEqual({ ok: false, reason: 'hold', retryAfterMs: 1 })
    expect(p.pending()).toBeNull()
    pass(1)
    expect(p.request(Y, { code: 'YYY-YYY' }).ok).toBe(true)
    expect(PAIR_HOLD_MS).toBeGreaterThanOrEqual(2_000)
  })

  it('a request that ran out is no decision: the next one is taken at once', () => {
    const p = make()
    p.request(X, { code: 'XXX-XXX' })
    pass(PAIR_REQUEST_MS)
    expect(p.pending()).toBeNull()
    expect(p.request(Y, { code: 'YYY-YYY' }).ok).toBe(true)
  })

  it('an add-on that asks while another one waits is written down once, without its origin or code', () => {
    const p = make()
    p.request(X, { code: 'XXX-XXX', browser: 'Firefox 161' })
    for (let i = 0; i < 5; i++) p.request(Y, { code: 'YYY-YYY', browser: 'Zen 1' })
    const busy = log.lines.filter((l) => l.includes('pair busy'))
    expect(busy).toEqual(['info [api] pair busy: another add-on asked while one waits (Zen 1)'])
    const text = log.lines.join('\n')
    for (const secretish of [X, Y, 'XXX-XXX', 'YYY-YYY']) expect(text).not.toContain(secretish)
  })
})

describe.runIf(process.platform === 'win32')('paired-browsers.json held by another program', () => {
  /** Opens the file the way antivirus or backup software may: `exclusive` lets nobody else read it either. */
  const hold = (exclusive: boolean): void => void held.push(openSync(file, exclusive ? constants.O_RDONLY | EXCLUSIVE : 'r'))
  const release = (): void => {
    for (const fd of held.splice(0)) closeSync(fd)
  }

  it('at start: not "no pairings" (verify says "unknown"), never written over, read again once it is free', async () => {
    const first = make()
    const secret = await pair(first, X, 'XXX-XXX')
    first.dispose()
    const before = readFileSync(file, 'utf8')
    hold(true)
    const p = make()
    // The add-on must not be told to pair again: the file may still pair it.
    expect(p.verify(X, secret)).toBe('unknown')
    expect(p.verify(X, 'x'.repeat(43))).toBe('unknown')
    expect(log.lines.some((l) => /could not read the paired browsers \(EBUSY\)/.test(l))).toBe(true)
    // A new pairing meanwhile works in this run, but the file is not written over with it alone.
    pass(PAIR_HOLD_MS)
    const other = await pair(p, Y, 'YYY-YYY')
    expect(p.verify(Y, other)).toBe(true)
    release()
    expect(readFileSync(file, 'utf8')).toBe(before)
    // Free again: read once more at the next use; both pairings count, and both are on disk.
    pass(1_000)
    expect(p.verify(X, secret)).toBe(true)
    expect(p.verify(Y, other)).toBe(true)
    expect(p.verify(X, 'x'.repeat(43))).toBe(false)
    const saved = JSON.parse(readFileSync(file, 'utf8')) as { browsers: Array<{ origin: string }> }
    expect(saved.browsers.map((b) => b.origin).sort()).toEqual([X, Y].sort())
    // a restart finds both
    p.dispose()
    const again = make()
    expect(again.verify(X, secret)).toBe(true)
    expect(again.verify(Y, other)).toBe(true)
  })

  it('Bağlantıyı kaldır that cannot be saved is not reported as done: the pairing stays, now and after a restart', async () => {
    const p = make()
    const secret = await pair(p, X, 'XXX-XXX')
    const changesBefore = changes
    // A reader without "delete" sharing: the file cannot be replaced.
    hold(false)
    expect(() => p.unpair(X)).toThrow(/could not be removed/)
    expect(p.verify(X, secret)).toBe(true)
    expect(p.list().map((b) => b.origin)).toEqual([X])
    // the window is told, so it lists the browser again
    expect(changes).toBe(changesBefore + 1)
    expect(log.lines.some((l) => /could not save the paired browsers \(EPERM\)/.test(l))).toBe(true)
    expect(readFileSync(file, 'utf8')).toContain(X)
    release()
    expect(make().verify(X, secret)).toBe(true)
    // once it is free, removing works
    expect(p.unpair(X)).toBe(true)
    expect(p.verify(X, secret)).toBe(false)
    expect(readFileSync(file, 'utf8')).not.toContain(X)
    expect(make().verify(X, secret)).toBe(false)
    expect(log.lines.join('\n')).not.toContain(secret)
  })
})

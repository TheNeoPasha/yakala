/**
 * Being a good client: hosts that refuse extra connections (upload.wikimedia.org answers 429 and
 * then bans the IP for 10 minutes) and servers that ask for a long pause (Retry-After).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createHttpEngineWith } from '../../src/main/engine/http'
import { createRateLimiter } from '../../src/main/core/limiter'
import type { HttpEngine, StartContext } from '../../src/main/contracts'
import { nullLogger } from '../../src/main/util/logger'
import { randomData, sha256, startTestServer, type TestServer } from './server'
import { fileSha, listDir, makeItem, makeTempDir, recorder, removeDir, testSettings } from './helpers'

const MiB = 1024 * 1024

let server: TestServer
let engine: HttpEngine
let base: string
let dir: string

const ctx = (connections = 8): StartContext => ({ settings: testSettings({ connections }), limiter: createRateLimiter(0) })

beforeAll(async () => {
  server = await startTestServer()
  base = await makeTempDir('polite')
})

afterAll(async () => {
  await server.close()
  await removeDir(base)
})

beforeEach(async () => {
  server.reset()
  engine = createHttpEngineWith({ log: nullLogger, tempDir: '' }, { retryDelaysMs: [40, 80, 120, 160, 200, 240], stateIntervalMs: 150 })
  dir = join(base, `t${Math.random().toString(36).slice(2, 8)}`)
  await mkdir(dir, { recursive: true })
})

afterEach(async () => {
  await engine.dispose()
})

describe('connection caps', () => {
  it('remembers that a host refuses extra connections and starts the next download within the cap', async () => {
    const a = randomData(8 * MiB)
    const b = randomData(8 * MiB)
    server.files.set('/media/a.webm', { data: a, limitConnections: 2, throttle: 2 * MiB })
    server.files.set('/media/b.webm', { data: b, limitConnections: 2, throttle: 2 * MiB })
    const first = await engine.start(makeItem(`${server.url}/media/a.webm`, dir), ctx(), recorder().cb).done
    expect(await fileSha(first.filePath)).toBe(sha256(a))
    const refusedFirst = server.log.filter((l) => l.status === 503).length
    expect(refusedFirst).toBeGreaterThan(0)

    server.reset()
    const rec = recorder()
    const second = await engine.start(makeItem(`${server.url}/media/b.webm`, dir), ctx(), rec.cb).done
    expect(await fileSha(second.filePath)).toBe(sha256(b))
    // No refused requests the second time, and still more than one connection.
    expect(server.log.filter((l) => l.status === 503)).toHaveLength(0)
    expect(rec.maxConnections()).toBe(2)
  })

  it('counts a connection the host accepted but answered after the refusals (as under load)', async () => {
    const a = randomData(8 * MiB)
    const b = randomData(8 * MiB)
    // Request 2 is accepted (the host's second slot) but its headers come late: every refusal
    // is handled while only one connection streams.
    server.files.set('/media/slow-a.webm', { data: a, limitConnections: 2, throttle: 2 * MiB, headerDelayMs: (n) => (n === 2 ? 400 : 0) })
    server.files.set('/media/slow-b.webm', { data: b, limitConnections: 2, throttle: 2 * MiB })
    const first = await engine.start(makeItem(`${server.url}/media/slow-a.webm`, dir), ctx(), recorder().cb).done
    expect(await fileSha(first.filePath)).toBe(sha256(a))
    expect(server.log.filter((l) => l.status === 503).length).toBeGreaterThan(0)

    server.reset()
    const rec = recorder()
    const second = await engine.start(makeItem(`${server.url}/media/slow-b.webm`, dir), ctx(), rec.cb).done
    expect(await fileSha(second.filePath)).toBe(sha256(b))
    expect(server.log.filter((l) => l.status === 503)).toHaveLength(0)
    expect(rec.maxConnections()).toBe(2)
  })

  it('a refused extra connection knocks once (no instant retry of the same URL)', async () => {
    const data = randomData(8 * MiB)
    server.files.set('/media/r429.webm', { data, limitConnections: 2, limitStatus: 429, throttle: 2 * MiB })
    const r = await engine.start(makeItem(`${server.url}/media/r429.webm`, dir), ctx(8), recorder().cb).done
    expect(await fileSha(r.filePath)).toBe(sha256(data))
    const refused = server.log.filter((l) => l.status === 429).length
    // 8 wanted, 2 allowed: the 6 extra connections are refused once each (plus, at times, one
    // re-request that races the server's bookkeeping). Retrying each refusal at once against the
    // same URL made it 2 × 6 = 12.
    expect(refused).toBeGreaterThan(0)
    expect(refused).toBeLessThan(12)
  })

  it('does not cap other hosts', async () => {
    const data = randomData(8 * MiB)
    server.files.set('/media/c.webm', { data, limitConnections: 2, throttle: 2 * MiB })
    await engine.start(makeItem(`${server.url}/media/c.webm`, dir), ctx(), recorder().cb).done
    expect(server.log.filter((l) => l.status === 503).length).toBeGreaterThan(0)
    // Another host (a cap is per host:port): no host-name tricks that depend on this machine's DNS.
    const other = await startTestServer()
    try {
      other.files.set('/media/d.webm', { data, throttle: 2 * MiB })
      const rec = recorder()
      await engine.start(makeItem(`${other.url}/media/d.webm`, dir), ctx(4), rec.cb).done
      expect(rec.maxConnections()).toBe(4)
    } finally {
      await other.close()
    }
  })
})

describe('Retry-After', () => {
  it('a long Retry-After fails at once with rate-limited (no silent multi-minute wait)', async () => {
    server.files.set('/media/banned.webm', { data: randomData(MiB), failWhen: () => 429, failHeaders: { 'retry-after': '600' } })
    const t0 = Date.now()
    const task = engine.start(makeItem(`${server.url}/media/banned.webm`, dir), ctx(), recorder().cb)
    const err = await task.done.then(
      () => undefined,
      (e: unknown) => e as { code?: string; message?: string; retryAfterMs?: number }
    )
    expect(Date.now() - t0).toBeLessThan(3000)
    expect(err).toMatchObject({ code: 'rate-limited', retryAfterMs: 600_000 })
    expect(err?.message).toMatch(/10 min/)
    expect(server.log).toHaveLength(1)
    expect(await listDir(dir)).toEqual([])
  })

  it('a short Retry-After that never ends: the final error still carries the wait, so the manager does not knock sooner', async () => {
    server.files.set('/media/busy.webm', { data: randomData(MiB), failWhen: () => 503, failHeaders: { 'retry-after': '1' } })
    const quick = createHttpEngineWith({ log: nullLogger, tempDir: '' }, { retryDelaysMs: [20, 20], stateIntervalMs: 150 })
    try {
      const err = await quick.start(makeItem(`${server.url}/media/busy.webm`, dir), ctx(), recorder().cb).done.then(
        () => undefined,
        (e: unknown) => e as { code?: string; retryAfterMs?: number }
      )
      // 1 + 2 retries, each waited out for the server's 1 s
      expect(server.log).toHaveLength(3)
      expect(err).toMatchObject({ code: 'network', retryAfterMs: 1000 })
    } finally {
      await quick.dispose()
    }
  })

  it('a short Retry-After is still waited out and the download completes', async () => {
    const data = randomData(256 * 1024)
    server.files.set('/media/later.webm', { data, failWhen: (n) => (n === 1 ? 503 : undefined), failHeaders: { 'retry-after': '1' } })
    const t0 = Date.now()
    const r = await engine.start(makeItem(`${server.url}/media/later.webm`, dir), ctx(), recorder().cb).done
    expect(Date.now() - t0).toBeGreaterThanOrEqual(950)
    expect(await fileSha(r.filePath)).toBe(sha256(data))
  })

  it('a long Retry-After in the middle keeps the partial data for a later resume', async () => {
    const data = randomData(6 * MiB)
    let banned = false
    server.files.set('/media/mid.webm', {
      data,
      throttle: 3 * MiB,
      failWhen: () => (banned ? 429 : undefined),
      failHeaders: { 'retry-after': '900' }
    })
    let got = 0
    const rec = recorder((p) => (got = p.downloadedBytes))
    const item = makeItem(`${server.url}/media/mid.webm`, dir)
    const task = engine.start(item, ctx(1), rec.cb)
    // Ban the client once a third of the file is there, and cut the running response.
    while (got < 2 * MiB) await new Promise((r) => setTimeout(r, 10))
    banned = true
    await engine.dispose() // closes the sockets → the connection must reconnect and meets the ban
    const err = await task.done.then(
      () => undefined,
      (e: unknown) => e as { code?: string; retryAfterMs?: number }
    )
    // Disposing pauses the task; the ban is met by the resume below.
    expect(err?.code).toBe('paused')
    engine = createHttpEngineWith({ log: nullLogger, tempDir: '' }, { retryDelaysMs: [40, 80, 120, 160, 200, 240], stateIntervalMs: 150 })
    const state = rec.lastState()
    const resumed = engine.start({ ...item, engineState: state }, ctx(1), recorder().cb)
    const err2 = await resumed.done.then(
      () => undefined,
      (e: unknown) => e as { code?: string; retryAfterMs?: number }
    )
    expect(err2).toMatchObject({ code: 'rate-limited', retryAfterMs: 900_000 })
    expect((await listDir(dir)).some((f) => f.endsWith('.part'))).toBe(true)
    banned = false
    const done = await engine.start({ ...item, engineState: state }, ctx(1), recorder().cb).done
    expect(await fileSha(done.filePath)).toBe(sha256(data))
  })
})

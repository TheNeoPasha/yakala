import { describe, expect, it } from 'vitest'
import { createRateLimiter } from '../../src/main/core/limiter'

const KiB = 1024
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** Consumes `chunk`-sized pieces until `ms` elapsed; returns bytes taken. */
async function consume(take: (n: number) => Promise<void>, chunk: number, ms: number): Promise<number> {
  const end = performance.now() + ms
  let total = 0
  while (performance.now() < end) {
    await take(chunk)
    total += chunk
  }
  return total
}

describe('rate limiter', () => {
  it('is a no-op when unlimited', async () => {
    const l = createRateLimiter()
    expect(l.limit).toBe(0)
    const t0 = performance.now()
    for (let i = 0; i < 1000; i++) await l.take(1024 * 1024)
    expect(performance.now() - t0).toBeLessThan(200)
  })

  it('limits throughput to the configured rate', async () => {
    const l = createRateLimiter(200 * KiB)
    const t0 = performance.now()
    for (let i = 0; i < 25; i++) await l.take(16 * KiB) // 400 KiB
    const s = (performance.now() - t0) / 1000
    expect(s).toBeGreaterThan(2 * 0.75)
    expect(s).toBeLessThan(2 * 1.25)
  })

  it('serves waiters in FIFO order and splits takes larger than the bucket', async () => {
    const l = createRateLimiter(256 * KiB)
    const order: string[] = []
    const t0 = performance.now()
    await Promise.all([
      l.take(128 * KiB).then(() => order.push('a')),
      l.take(128 * KiB).then(() => order.push('b')),
      l.take(128 * KiB).then(() => order.push('c'))
    ])
    expect(order).toEqual(['a', 'b', 'c'])
    const s = (performance.now() - t0) / 1000
    expect(s).toBeGreaterThan(1.5 * 0.75)
    expect(s).toBeLessThan(1.5 * 1.3)
  })

  it('shares the bandwidth fairly between concurrent consumers', async () => {
    const l = createRateLimiter(512 * KiB)
    const [a, b] = await Promise.all([
      consume((n) => l.take(n), 32 * KiB, 1500),
      consume((n) => l.take(n), 32 * KiB, 1500)
    ])
    const ratio = a / b
    expect(ratio).toBeGreaterThan(0.8)
    expect(ratio).toBeLessThan(1.25)
    const rate = (a + b) / 1.5
    expect(rate).toBeGreaterThan(512 * KiB * 0.75)
    expect(rate).toBeLessThan(512 * KiB * 1.3)
  })

  it('rejects on abort without blocking the waiters behind', async () => {
    const l = createRateLimiter(64 * KiB)
    const ac = new AbortController()
    const first = l.take(256 * KiB, ac.signal) // would take ~4 s
    const second = l.take(8 * KiB)
    setTimeout(() => ac.abort(), 50)
    await expect(first).rejects.toMatchObject({ name: 'AbortError' })
    const t0 = performance.now()
    await second
    expect(performance.now() - t0).toBeLessThan(500)
    const done = new AbortController()
    done.abort()
    await expect(l.take(1, done.signal)).rejects.toBeDefined()
    await expect(createRateLimiter(0).take(1, done.signal)).rejects.toBeDefined()
  })

  it('applies setLimit immediately to waiting takers', async () => {
    const l = createRateLimiter(10 * KiB)
    const t0 = performance.now()
    const p = l.take(100 * KiB) // ~10 s at 10 KiB/s
    setTimeout(() => l.setLimit(0), 100)
    await p
    expect(performance.now() - t0).toBeLessThan(500)
    expect(l.limit).toBe(0)

    l.setLimit(8 * KiB)
    const t1 = performance.now()
    const q = l.take(64 * KiB) // ~8 s at 8 KiB/s
    setTimeout(() => l.setLimit(1024 * KiB), 100)
    await q
    expect(performance.now() - t1).toBeLessThan(800)
  })

  it('counts consumers and computes fair shares for external processes', () => {
    const l = createRateLimiter(1000)
    const a = l.acquire()
    expect(l.consumers).toBe(1)
    expect(a.share()).toBe(1000)
    const b = l.acquire()
    expect(l.consumers).toBe(2)
    expect(b.share()).toBe(500)
    b.release()
    b.release() // idempotent
    expect(l.consumers).toBe(1)
    expect(a.share()).toBe(1000)
    l.setLimit(0)
    expect(a.share()).toBe(0)
    a.release()
    expect(l.consumers).toBe(0)
  })

  it('reserves shares handed to external processes so the total stays near the limit', async () => {
    const l = createRateLimiter(400 * KiB)
    const http = l.acquire() // an in-process download using take()
    const ytdlp = l.acquire()
    expect(ytdlp.share()).toBe(200 * KiB) // yt-dlp runs with --limit-rate 200K
    const taken = await consume((n) => l.take(n), 16 * KiB, 1500)
    const rate = taken / 1.5
    expect(rate).toBeGreaterThan(200 * KiB * 0.7)
    expect(rate).toBeLessThan(200 * KiB * 1.35)
    ytdlp.release()
    http.release()
    await sleep(0)
  })
})

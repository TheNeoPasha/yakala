/**
 * Measured speeds: one vs eight connections against a server that throttles each connection
 * (what multi-connection downloading is for), plus raw local throughput of the write path.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createHttpEngine } from '../../src/main/engine/http'
import { createRateLimiter } from '../../src/main/core/limiter'
import type { HttpEngine } from '../../src/main/contracts'
import { nullLogger } from '../../src/main/util/logger'
import { randomData, sha256, startTestServer, type TestServer } from './server'
import { fileSha, makeItem, makeTempDir, recorder, removeDir, testSettings } from './helpers'

const MiB = 1024 * 1024
let server: TestServer
let engine: HttpEngine
let base: string

beforeAll(async () => {
  server = await startTestServer()
  engine = createHttpEngine({ log: nullLogger, tempDir: '' })
  base = await makeTempDir('speed')
})

afterAll(async () => {
  await engine.dispose()
  await server.close()
  await removeDir(base)
})

async function timedDownload(path: string, connections: number, sub: string): Promise<{ seconds: number; sha: string; peak: number }> {
  const dir = join(base, sub)
  await mkdir(dir, { recursive: true })
  const rec = recorder()
  const t0 = performance.now()
  const task = engine.start(makeItem(`${server.url}${path}`, dir), { settings: testSettings({ connections }), limiter: createRateLimiter(0) }, rec.cb)
  const result = await task.done
  const seconds = (performance.now() - t0) / 1000
  return { seconds, sha: await fileSha(result.filePath), peak: rec.maxConnections() }
}

describe('measured speed', () => {
  it('8 connections are much faster than 1 against a per-connection throttled server', async () => {
    const data = randomData(16 * MiB)
    server.files.set('/files/throttled.bin', { data, throttle: 4 * MiB })
    const one = await timedDownload('/files/throttled.bin', 1, 'one')
    const eight = await timedDownload('/files/throttled.bin', 8, 'eight')
    const s1 = 16 / one.seconds
    const s8 = 16 / eight.seconds
    console.log(
      `[speed] 16 MiB, server throttle 4 MiB/s per connection: 1 connection ${one.seconds.toFixed(2)} s (${s1.toFixed(1)} MiB/s), ` +
        `8 connections ${eight.seconds.toFixed(2)} s (${s8.toFixed(1)} MiB/s, peak ${eight.peak} active) → ×${(s8 / s1).toFixed(1)}`
    )
    expect(one.sha).toBe(sha256(data))
    expect(eight.sha).toBe(sha256(data))
    expect(eight.peak).toBeGreaterThanOrEqual(6)
    // Alone about ×6; while the whole suite runs, the CPU rather than the throttle can bound the eight
    // (seen: ×3.97). One connection at a time would be ×1.
    expect(s8 / s1).toBeGreaterThan(3)
  })

  it('local throughput of a 256 MiB file with 8 connections', async () => {
    const data = randomData(256 * MiB)
    server.files.set('/files/fast.bin', { data })
    const r = await timedDownload('/files/fast.bin', 8, 'fast')
    console.log(`[speed] 256 MiB unthrottled over loopback, 8 connections: ${r.seconds.toFixed(2)} s (${(256 / r.seconds).toFixed(0)} MiB/s)`)
    expect(r.sha).toBe(sha256(data))
    expect(256 / r.seconds).toBeGreaterThan(50)
  })
})

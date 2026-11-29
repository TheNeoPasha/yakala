/**
 * Real-server benchmark of the multi-connection engine (informational; internet required):
 *   YAKALA_BENCH=1 npx vitest run tests/http/bench.live.test.ts
 * Optional: YAKALA_BENCH_CONNS="1,4,8", YAKALA_BENCH_ROUNDS=2, YAKALA_BENCH_ONLY=<substring of a name>,
 * YAKALA_BENCH_LOG=1 (engine log on the console).
 * Small files are downloaded completely (time to finish), large ones for a fixed time window
 * (steady-state throughput) so the benchmark does not pull gigabytes from public mirrors.
 * Not upload.wikimedia.org: parallel range requests on large originals get the IP a 429 with
 * Retry-After: 600 ("please contact noc@wikimedia.org to discuss a less disruptive approach").
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { createHttpEngine } from '../../src/main/engine/http'
import { createRateLimiter } from '../../src/main/core/limiter'
import type { DownloadProgress } from '../../src/shared/types'
import type { HttpEngine } from '../../src/main/contracts'
import { createLogger, nullLogger } from '../../src/main/util/logger'
import { makeItem, makeTempDir, recorder, removeDir, testSettings } from './helpers'

const BENCH = process.env.YAKALA_BENCH === '1'
const CONNS = (process.env.YAKALA_BENCH_CONNS ?? '1,4,8').split(',').map(Number).filter((n) => n > 0)
const ROUNDS = Math.max(1, Number(process.env.YAKALA_BENCH_ROUNDS ?? 1))
const ONLY = process.env.YAKALA_BENCH_ONLY

interface Target {
  name: string
  url: string
  /** Stop after this many seconds (large files); undefined = download completely. */
  windowS?: number
}

const TARGETS: Target[] = [
  { name: 'github-2.9MiB', url: 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.10.26/yt-dlp' },
  { name: 'github-5.7MiB', url: 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.10.26/yt-dlp.tar.gz' },
  { name: 'github-23MiB', url: 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.10.26/yt-dlp.exe' },
  { name: 'archive.org-59MiB', url: 'https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4' },
  { name: 'github-151MiB', url: 'https://github.com/electron/electron/releases/download/v45.2.3/electron-v45.2.3-win32-x64.zip', windowS: 8 },
  { name: 'blender-cloudflare-263MiB', url: 'https://download.blender.org/demo/movies/BBB/bbb_sunflower_1080p_30fps_normal.mp4.zip', windowS: 8 },
].filter((t) => !ONLY || t.name.includes(ONLY))

describe.skipIf(!BENCH)('multi-connection benchmark on real servers', () => {
  let engine: HttpEngine
  let dir: string
  const rows: string[] = []

  beforeAll(async () => {
    engine = createHttpEngine({ log: process.env.YAKALA_BENCH_LOG === '1' ? createLogger({ debug: true }) : nullLogger, tempDir: '' })
    dir = await makeTempDir('bench')
  })

  afterAll(async () => {
    await engine.dispose()
    await removeDir(dir)
    console.log(`\n[bench] results (MiB/s)\n${rows.join('\n')}`)
  })

  async function measure(t: Target, connections: number, round: number): Promise<{ mibps: number; ttfbMs: number; peak: number }> {
    let last: DownloadProgress | undefined
    let firstByteAt = 0
    const t0 = performance.now()
    const rec = recorder((p) => {
      last = p
      if (!firstByteAt && p.downloadedBytes > 0) firstByteAt = performance.now()
    })
    const item = makeItem(t.url, join(dir, `${t.name}-${connections}-${round}`))
    const task = engine.start(item, { settings: testSettings({ connections }), limiter: createRateLimiter(0) }, rec.cb)
    let bytes: number
    let elapsed: number
    if (t.windowS) {
      const timer = setTimeout(() => void task.pause(), t.windowS * 1000)
      const done = await task.done.catch(() => undefined)
      clearTimeout(timer)
      elapsed = (performance.now() - t0) / 1000
      bytes = done?.size ?? last?.downloadedBytes ?? 0
      if (!done) await engine.discard({ ...item, engineState: rec.lastState() })
    } else {
      bytes = (await task.done).size
      elapsed = (performance.now() - t0) / 1000
    }
    return { mibps: bytes / 1048576 / elapsed, ttfbMs: firstByteAt ? firstByteAt - t0 : NaN, peak: rec.maxConnections() }
  }

  for (const t of TARGETS) {
    it(`${t.name}: ${CONNS.join(' vs ')} connections`, async () => {
      const results = new Map<number, number[]>()
      for (let round = 0; round < ROUNDS; round++) {
        // Alternate the order so a slowly changing line speed does not favour one setting.
        const order = round % 2 === 0 ? CONNS : [...CONNS].reverse()
        for (const c of order) {
          const r = await measure(t, c, round)
          console.log(`[bench] ${t.name} c=${c} round ${round + 1}: ${r.mibps.toFixed(1)} MiB/s, first byte ${r.ttfbMs.toFixed(0)} ms, peak ${r.peak} connections`)
          results.set(c, [...(results.get(c) ?? []), r.mibps])
        }
      }
      const avg = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length
      rows.push(`${t.name.padEnd(28)} ${CONNS.map((c) => `c=${c}: ${avg(results.get(c)!).toFixed(1).padStart(6)}`).join('  ')}`)
      expect(results.size).toBe(CONNS.length)
    }, 900_000)
  }
})

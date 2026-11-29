/**
 * Live HTTPS checks (internet required): run with YAKALA_LIVE=1.
 * A GitHub release asset exercises real TLS, a redirect to a signed CDN URL, byte ranges
 * and multi-connection — and the release publishes SHA-256 sums to verify against.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { Agent, request } from 'undici'
import { createHttpEngine } from '../../src/main/engine/http'
import { createRateLimiter } from '../../src/main/core/limiter'
import type { HttpEngine } from '../../src/main/contracts'
import { nullLogger } from '../../src/main/util/logger'
import { fileSha, makeItem, makeTempDir, recorder, removeDir, testSettings, waitFor } from './helpers'

const LIVE = process.env.YAKALA_LIVE === '1'
const ASSET = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe'
const SUMS = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS'

describe.skipIf(!LIVE)('live HTTPS downloads', () => {
  let engine: HttpEngine
  let dir: string
  let expected = ''

  // HTTP/1.1 only: undici 8's default dispatcher negotiates HTTP/2 and hangs against github.com.
  const h1 = new Agent({ allowH2: false })

  beforeAll(async () => {
    engine = createHttpEngine({ log: nullLogger, tempDir: '' })
    dir = await makeTempDir('live')
    let url = SUMS
    let text = ''
    for (let i = 0; i < 6; i++) {
      const r = await request(url, { dispatcher: h1 })
      if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) {
        await r.body.dump()
        url = new URL(String(r.headers.location), url).href
        continue
      }
      text = await r.body.text()
      break
    }
    expected = /^([0-9a-f]{64})\s+\*?yt-dlp\.exe$/m.exec(text)?.[1] ?? ''
  })

  afterAll(async () => {
    await engine.dispose()
    await h1.close()
    await removeDir(dir)
  })

  it('probes the asset through the redirect chain', async () => {
    const r = await engine.probe(ASSET)
    console.log(`[live] probe: status ${r.status}, final host ${new URL(r.finalUrl).host}, size ${r.file?.size}, resumable ${r.file?.resumable}, name ${r.file?.filename}`)
    expect(r.isFile).toBe(true)
    expect(r.file?.resumable).toBe(true)
    expect(r.file?.filename).toBe('yt-dlp.exe')
  })

  it('downloads with 8 connections and matches the published SHA-256', async () => {
    expect(expected).toMatch(/^[0-9a-f]{64}$/)
    const rec = recorder()
    const t0 = performance.now()
    const task = engine.start(makeItem(ASSET, join(dir, 'multi')), { settings: testSettings({ connections: 8 }), limiter: createRateLimiter(0) }, rec.cb)
    const result = await task.done
    const s = (performance.now() - t0) / 1000
    console.log(`[live] ${(result.size / 1048576).toFixed(1)} MiB in ${s.toFixed(2)} s (${(result.size / 1048576 / s).toFixed(1)} MiB/s), peak ${rec.maxConnections()} connections`)
    expect(await fileSha(result.filePath)).toBe(expected)
    expect(rec.maxConnections()).toBeGreaterThan(1)
  })

  it('measures 1 vs 8 connections on the real CDN (informational)', async () => {
    const timed = async (connections: number): Promise<number> => {
      const t0 = performance.now()
      const task = engine.start(makeItem(ASSET, join(dir, `c${connections}`)), { settings: testSettings({ connections }), limiter: createRateLimiter(0) }, recorder().cb)
      const r = await task.done
      expect(await fileSha(r.filePath)).toBe(expected)
      return r.size / 1048576 / ((performance.now() - t0) / 1000)
    }
    const one = await timed(1)
    const eight = await timed(8)
    console.log(`[live] CDN speed: 1 connection ${one.toFixed(1)} MiB/s, 8 connections ${eight.toFixed(1)} MiB/s (×${(eight / one).toFixed(1)})`)
  })

  it.skipIf(!process.env.YAKALA_LIVE_BIG)('measures 1 vs 8 connections on YAKALA_LIVE_BIG (informational)', async () => {
    const url = process.env.YAKALA_LIVE_BIG!
    const timed = async (connections: number): Promise<{ speed: number; sha: string }> => {
      const t0 = performance.now()
      const task = engine.start(makeItem(url, join(dir, `big${connections}`)), { settings: testSettings({ connections }), limiter: createRateLimiter(0) }, recorder().cb)
      const r = await task.done
      const speed = r.size / 1048576 / ((performance.now() - t0) / 1000)
      return { speed, sha: await fileSha(r.filePath) }
    }
    const one = await timed(1)
    const eight = await timed(8)
    console.log(`[live] big file: 1 connection ${one.speed.toFixed(1)} MiB/s, 8 connections ${eight.speed.toFixed(1)} MiB/s (×${(eight.speed / one.speed).toFixed(1)})`)
    expect(eight.sha).toBe(one.sha)
  }, 600_000)

  it('pause and resume over HTTPS still match the published SHA-256', async () => {
    let downloaded = 0
    const rec = recorder((p) => (downloaded = p.downloadedBytes))
    const item = makeItem(ASSET, join(dir, 'resume'))
    const ctx = { settings: testSettings({ connections: 4 }), limiter: createRateLimiter(2 * 1048576) }
    const task = engine.start(item, ctx, rec.cb)
    await waitFor(() => downloaded > 2 * 1048576, 60_000)
    await task.pause()
    await expect(task.done).rejects.toMatchObject({ code: 'paused' })
    const resumed = engine.start({ ...item, engineState: rec.lastState() }, { ...ctx, limiter: createRateLimiter(0) }, recorder().cb)
    const result = await resumed.done
    expect(await fileSha(result.filePath)).toBe(expected)
  })
})

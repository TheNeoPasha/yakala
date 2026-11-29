/**
 * Heavy check (YAKALA_HEAVY=1): a 4.5 GiB file — offsets beyond 4 GiB, preallocation of a
 * huge .part (NTFS zero-fill on far writes), dynamic segmentation and pause/resume at scale.
 * The server generates deterministic content on the fly, so nothing is held in memory.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createServer, type Server } from 'node:http'
import { createHash, randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { createHttpEngine } from '../../src/main/engine/http'
import { createRateLimiter } from '../../src/main/core/limiter'
import type { HttpEngine } from '../../src/main/contracts'
import { nullLogger } from '../../src/main/util/logger'
import { makeItem, makeTempDir, recorder, removeDir, testSettings, waitFor } from './helpers'

const HEAVY = process.env.YAKALA_HEAVY === '1'
const SIZE = 4.5 * 1024 ** 3
const BLOCK = 64 * 1024
const seed = randomBytes(BLOCK)

/** Deterministic content: block k = seed XOR k (first 4 bytes), so every block differs. */
function block(k: number): Buffer {
  const b = Buffer.from(seed)
  b.writeUInt32LE((b.readUInt32LE(0) ^ k) >>> 0, 0)
  b.writeUInt32LE((b.readUInt32LE(4) ^ Math.floor(k / 2 ** 32)) >>> 0, 4)
  return b
}

function slice(start: number, end: number): Generator<Buffer> {
  return (function* () {
    let pos = start
    while (pos <= end) {
      const k = Math.floor(pos / BLOCK)
      const off = pos - k * BLOCK
      const len = Math.min(BLOCK - off, end - pos + 1)
      yield block(k).subarray(off, off + len)
      pos += len
    }
  })()
}

async function expectedSha(): Promise<string> {
  const h = createHash('sha256')
  for (const b of slice(0, SIZE - 1)) h.update(b)
  return h.digest('hex')
}

async function fileSha(path: string): Promise<string> {
  const h = createHash('sha256')
  for await (const chunk of createReadStream(path, { highWaterMark: 4 * 1024 * 1024 })) h.update(chunk as Buffer)
  return h.digest('hex')
}

describe.skipIf(!HEAVY)('4.5 GiB download', () => {
  let server: Server
  let url = ''
  let engine: HttpEngine
  let dir = ''

  beforeAll(async () => {
    server = createServer((req, res) => {
      const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '')
      const start = m ? Number(m[1]) : 0
      const end = m && m[2] ? Math.min(Number(m[2]), SIZE - 1) : SIZE - 1
      const headers: Record<string, string> = { 'accept-ranges': 'bytes', 'content-length': String(end - start + 1), etag: '"heavy"' }
      if (m) headers['content-range'] = `bytes ${start}-${end}/${SIZE}`
      res.writeHead(m ? 206 : 200, headers)
      const it = slice(start, end)
      const pump = (): void => {
        for (;;) {
          const n = it.next()
          if (n.done) return void res.end()
          if (!res.write(n.value)) return void res.once('drain', pump)
        }
      }
      res.on('close', () => it.return(undefined))
      pump()
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/big/huge.bin`
    engine = createHttpEngine({ log: nullLogger, tempDir: '' })
    dir = await makeTempDir('heavy')
  })

  afterAll(async () => {
    await engine.dispose()
    server.closeAllConnections()
    await new Promise<void>((r) => server.close(() => r()))
    await removeDir(dir)
  })

  it('downloads, pauses past 4 GiB, resumes and matches the SHA-256', async () => {
    const want = expectedSha()
    let downloaded = 0
    const rec = recorder((p) => (downloaded = p.downloadedBytes))
    const item = makeItem(url, dir)
    const ctx = { settings: testSettings({ connections: 8 }), limiter: createRateLimiter(0) }
    const t0 = performance.now()
    const task = engine.start(item, ctx, rec.cb)
    await waitFor(() => downloaded >= 2.5 * 1024 ** 3, 300_000, 200)
    await task.pause()
    await expect(task.done).rejects.toMatchObject({ code: 'paused' })
    const state = rec.lastState() as { segments: { start: number; end: number; pos: number }[]; downloaded: number }
    expect(state.segments.some((s) => s.pos > 4 * 1024 ** 3)).toBe(true) // offsets past 4 GiB in the state
    const resumed = engine.start({ ...item, engineState: rec.lastState() }, ctx, recorder().cb)
    const result = await resumed.done
    const seconds = (performance.now() - t0) / 1000
    expect(result.size).toBe(SIZE)
    const got = await fileSha(result.filePath)
    console.log(`[heavy] 4.5 GiB with pause/resume in ${seconds.toFixed(1)} s (${(SIZE / 1048576 / seconds).toFixed(0)} MiB/s)`)
    expect(got).toBe(await want)
  }, 900_000)
})

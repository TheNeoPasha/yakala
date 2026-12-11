/**
 * Resuming where the server cannot vouch for the file (no strong ETag, no date), or where the saved state may
 * claim bytes a power cut took (written by 1.0.5): the bytes before every resume point are fetched again and
 * compared. A mismatch starts over under the same name, and says so.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { randomBytes } from 'node:crypto'
import { mkdir, open } from 'node:fs/promises'
import { join } from 'node:path'
import type { DownloadItem, DownloadProgress } from '../../src/shared/types'
import type { HttpEngine } from '../../src/main/contracts'
import { createRateLimiter } from '../../src/main/core/limiter'
import { createHttpEngineWith } from '../../src/main/engine/http'
import * as fsops from '../../src/main/engine/http/fsops'
import { nullLogger } from '../../src/main/util/logger'
import { fileSha, listDir, makeItem, makeTempDir, recorder, removeDir, testSettings } from './helpers'
import { serve, type OddServer } from './serve'
import { sha256 } from './server'

const MiB = 1024 * 1024
const KiB = 1024
const ctx = { settings: testSettings({ connections: 4 }), limiter: createRateLimiter(0) }
let base: string
let engine: HttpEngine
beforeAll(async () => {
  base = await makeTempDir('resume-check')
  engine = createHttpEngineWith({ log: nullLogger, tempDir: '' }, { retryDelaysMs: [20, 50], stateIntervalMs: 30, hostCapMs: 0, progressIntervalMs: 10 })
})
afterAll(async () => {
  await engine.dispose()
  await removeDir(base)
})

interface Paused {
  server: OddServer
  dir: string
  item: DownloadItem
  state: Record<string, unknown> & { segments: { start: number; end: number; pos: number }[]; downloaded: number; partPath: string }
  /** The server's file from now on. */
  serveNow(data: Buffer): void
}

/** An 8 MiB file over 4 connections, paused when about a quarter is there. */
async function paused(name: string, data: Buffer, validators: Record<string, string>): Promise<Paused> {
  let now = data
  const server = await serve(data, () => ({ data: now, rate: 4 * MiB, validators }))
  const dir = join(base, name)
  await mkdir(dir)
  const item = makeItem(server.url, dir)
  const rec = recorder((p) => {
    if (p.downloadedBytes > 2 * MiB) void task.pause()
  })
  const task = engine.start(item, ctx, rec.cb)
  await expect(task.done).rejects.toMatchObject({ code: 'paused' })
  const state = rec.lastState() as Paused['state']
  server.asks.length = 0
  return { server, dir, item, state, serveNow: (d) => (now = d) }
}

/** Goes on from `p`; the finished file's SHA-256 and what was seen on the way. */
async function resumed(p: Paused, state: Record<string, unknown> = p.state) {
  const rec = recorder()
  const r = await engine.start({ ...p.item, engineState: state }, ctx, rec.cb).done
  const out = { sha: await fileSha(r.filePath), asks: [...p.server.asks], restarted: rec.progress.some((x) => x.restarted === true), files: await listDir(p.dir) }
  await p.server.close()
  return out
}
/** How many bytes before each open piece's resume point were asked for again. */
const overlaps = (p: Paused, asks: { start: number }[]): (number | undefined)[] => p.state.segments.map((s) => asks.map((a) => s.pos - a.start).find((d) => d >= 0 && d <= 64 * KiB))

describe('nothing vouches for the file', () => {
  it('the same file: 64 KiB before every resume point are compared, the rest goes on', async () => {
    const data = randomBytes(8 * MiB)
    const p = await paused('same', data, {})
    const r = await resumed(p)
    expect(r.sha).toBe(sha256(data))
    expect(r.restarted).toBe(false)
    expect(p.state.segments.length).toBeGreaterThan(1)
    expect(overlaps(p, r.asks)).toEqual(p.state.segments.map(() => 64 * KiB))
    expect(r.asks.some((a) => a.range === 'bytes=0-')).toBe(false)
  })

  it('a weak ETag is no proof either', async () => {
    const data = randomBytes(8 * MiB)
    const p = await paused('weak', data, { etag: 'W/"1"' })
    const r = await resumed(p)
    expect(r.sha).toBe(sha256(data))
    expect(overlaps(p, r.asks)).toEqual(p.state.segments.map(() => 64 * KiB))
    expect(r.asks.every((a) => a.headers['if-range'] === undefined)).toBe(true)
  })

  it('another file of the same size: from zero, under the same name, and the row says so', async () => {
    const p = await paused('other', randomBytes(8 * MiB), {})
    const data = randomBytes(8 * MiB)
    p.serveNow(data)
    const r = await resumed(p)
    expect(r.sha).toBe(sha256(data))
    expect(r.restarted).toBe(true)
    expect(r.files).toEqual(['film.mp4'])
  })

  it('a file that ends before the resume point now: from zero, and the row says so', async () => {
    const p = await paused('shorter', randomBytes(8 * MiB), {})
    const data = randomBytes(300 * KiB)
    p.serveNow(data)
    const r = await resumed(p)
    expect(r.asks[0].start).toBeGreaterThan(data.length)
    expect(r.sha).toBe(sha256(data))
    expect(r.restarted).toBe(true)
    expect(r.files).toEqual(['film.mp4'])
  })

  it('while it starts over it says 0 %, not 100', async () => {
    const p = await paused('meanwhile', randomBytes(8 * MiB), {})
    p.serveNow(randomBytes(7 * MiB))
    const rec = recorder()
    const meanwhile: DownloadProgress[] = []
    // A drive that takes its time with the new file; the row is refreshed once a second.
    const slow = vi.spyOn(fsops, 'freeSpace').mockImplementation(async () => {
      const n = rec.progress.length
      await new Promise((r) => setTimeout(r, 1200))
      meanwhile.push(...rec.progress.slice(n))
      return undefined
    })
    await engine.start({ ...p.item, engineState: p.state }, ctx, rec.cb).done
    slow.mockRestore()
    await p.server.close()
    expect(meanwhile.length).toBeGreaterThan(0)
    for (const x of meanwhile) expect(x).toMatchObject({ downloadedBytes: 0, totalBytes: 7 * MiB, percent: 0, restarted: true })
  })

  it('every resume point counts: a difference before the last one only is found', async () => {
    const first = randomBytes(8 * MiB)
    const p = await paused('last', first, {})
    const last = p.state.segments[p.state.segments.length - 1]
    const data = Buffer.from(first)
    data[last.pos - 1] ^= 0xff
    p.serveNow(data)
    const r = await resumed(p)
    expect(r.sha).toBe(sha256(data))
    expect(r.restarted).toBe(true)
  })
})

describe('the server vouches', () => {
  const validators = { etag: '"1"', 'last-modified': 'Tue, 01 Dec 2026 10:00:00 GMT' }

  it('a state of this version is trusted: no byte is fetched twice', async () => {
    const data = randomBytes(8 * MiB)
    const p = await paused('durable', data, validators)
    expect(p.state.durable).toBe(true)
    const r = await resumed(p)
    expect(r.sha).toBe(sha256(data))
    expect(r.asks[0].headers['if-range']).toBe('"1"')
    expect(overlaps(p, r.asks)).toEqual(p.state.segments.map(() => 0))
  })

  it('a state of 1.0.5 whose last bytes never reached the disk: found by the overlap, from zero', async () => {
    const data = randomBytes(8 * MiB)
    const p = await paused('old', data, validators)
    const { durable: _, ...old } = p.state
    const fh = await open(p.state.partPath, 'r+')
    const s = p.state.segments[0]
    await fh.write(Buffer.alloc(20 * KiB), 0, 20 * KiB, s.pos - 20 * KiB)
    await fh.close()
    const r = await resumed(p, old)
    expect(r.sha).toBe(sha256(data))
    expect(r.restarted).toBe(true)
  })

  it('a state of 1.0.5 that is fine: compared once, then a state of this version', async () => {
    const data = randomBytes(8 * MiB)
    const p = await paused('old-fine', data, validators)
    const { durable: _, ...old } = p.state
    const rec = recorder()
    const r = await engine.start({ ...p.item, engineState: old }, ctx, rec.cb).done
    expect(await fileSha(r.filePath)).toBe(sha256(data))
    expect(rec.states[0].durable, 'while it is being compared').toBeUndefined()
    expect(rec.lastState()!.durable).toBe(true)
    expect(rec.progress.some((x) => x.restarted)).toBe(false)
    await p.server.close()
  })

  it('another ETag and date: from zero over the answer that came', async () => {
    const p = await paused('changed', randomBytes(8 * MiB), validators)
    const data = randomBytes(8 * MiB)
    p.serveNow(data)
    validators.etag = '"2"'
    validators['last-modified'] = 'Wed, 02 Dec 2026 10:00:00 GMT'
    const r = await resumed(p)
    expect(r.sha).toBe(sha256(data))
    expect(r.restarted).toBe(true)
    expect(r.files).toEqual(['film.mp4'])
  })
})

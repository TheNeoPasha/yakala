/**
 * A power cut, in the worst case: every byte whose flush had not ended is zeros afterwards, and the download
 * goes on from the state that was handed out last. The finished file must be the server's, byte for byte.
 * The real engine, with the file handles watched; the "cut" is made while it runs, at a random moment.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { copyFile, mkdir, open, readFile, stat, writeFile, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import type { Engine } from '../../src/main/contracts'
import { createRateLimiter } from '../../src/main/core/limiter'
import { createHttpEngineWith } from '../../src/main/engine/http'
import { nullLogger } from '../../src/main/util/logger'
import { makeHarness, type Harness } from '../core/fakes'
import { makeItem, makeTempDir, recorder, removeDir, testSettings, waitFor } from './helpers'
import { serve } from './serve'

const MiB = 1024 * 1024
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')
let base: string

/** What was written, and whether a flush that began after it has ended. */
interface Write {
  at: number
  len: number
  safe: boolean
}
let writes: Write[] | undefined
type WriteAt = (this: FileHandle, buf: Buffer, off: number, len: number, at: number) => Promise<{ bytesWritten: number }>
let proto: { write: WriteAt; datasync(this: FileHandle): Promise<void> }
let real: typeof proto

beforeAll(async () => {
  base = await makeTempDir('powercut')
  const fh = await open(join(base, 'x'), 'w')
  proto = Object.getPrototypeOf(fh) as typeof proto // (one shared by every file handle of this process)
  real = { write: proto.write, datasync: proto.datasync }
  await fh.close()
  proto.write = async function (buf, off, len, at) {
    const r = await real.write.call(this, buf, off, len, at)
    writes?.push({ at, len: r.bytesWritten, safe: false })
    return r
  }
  proto.datasync = async function () {
    const before = writes?.filter((w) => !w.safe) ?? []
    await real.datasync.call(this)
    for (const w of before) w.safe = true
  }
})
afterAll(async () => {
  proto.write = real.write
  proto.datasync = real.datasync
  await removeDir(base)
})

/** A copy of the part as a disk would have it after the cut. */
async function afterTheCut(part: string, to: string, lost: readonly Write[]): Promise<void> {
  await copyFile(part, to)
  const fh = await open(to, 'r+')
  for (const w of lost) await real.write.call(fh, Buffer.alloc(w.len), 0, w.len, w.at)
  await fh.close()
}

async function round(n: number, validators: Record<string, string>): Promise<void> {
  const data = randomBytes(16 * MiB)
  const server = await serve(data, () => ({ rate: 12 * MiB, validators }))
  const dir = join(base, `r${n}`)
  await mkdir(dir)
  const tuning = { retryDelaysMs: [20, 50], stateIntervalMs: 40, hostCapMs: 0, sparseMinBytes: 4 * MiB }
  const ctx = { settings: testSettings({ connections: 8 }), limiter: createRateLimiter(0) }
  const engine = createHttpEngineWith({ log: nullLogger, tempDir: '' }, tuning)
  try {
    writes = []
    const rec = recorder()
    const item = makeItem(server.url, dir)
    const task = engine.start(item, ctx, rec.cb)
    const part = join(dir, 'film.mp4.part')
    // The moment of the cut: what had been handed out by then, and what had reached the disk by then.
    await waitFor(() => rec.states.some((s) => Number(s.downloaded) > 0))
    await new Promise((r) => setTimeout(r, Math.random() * 120))
    const state = rec.lastState()
    const lost = writes.filter((w) => !w.safe)
    const cut = join(base, `cut${n}`)
    await mkdir(cut)
    await afterTheCut(part, join(cut, 'film.mp4.part'), lost)
    writes = undefined
    await task.cancel()
    expect(Number(state!.downloaded)).toBeGreaterThan(0)
    // Every byte the state claims must be right on the cut disk.
    const half = await readFile(join(cut, 'film.mp4.part'))
    const open_ = state!.segments as { start: number; end: number; pos: number }[]
    let pos = 0
    for (const s of [...open_, { start: data.length, end: data.length, pos: data.length }]) {
      // [pos, s.pos) is claimed (between two open pieces everything is finished).
      expect(half.subarray(pos, s.pos).equals(data.subarray(pos, s.pos)), `claimed ${pos}-${s.pos}`).toBe(true)
      pos = s.end + 1
    }
    // And the download that goes on from there ends as the server's file.
    const moved = { ...state!, partPath: join(cut, 'film.mp4.part'), finalPath: join(cut, 'film.mp4') }
    const again = recorder()
    const r = await engine.start(makeItem(server.url, cut, {}, { engineState: moved }), ctx, again.cb).done
    expect(sha(await readFile(r.filePath))).toBe(sha(data))
    expect((await stat(r.filePath)).size).toBe(data.length)
  } finally {
    writes = undefined
    await engine.dispose()
    await server.close()
  }
}

describe('a power cut while a file downloads', () => {
  it.each([1, 2, 3, 4, 5])('with ETag and date, cut %i', (n) => round(n, { etag: `"${n}"`, 'last-modified': 'Tue, 01 Dec 2026 10:00:00 GMT' }))
  it.each([11, 12, 13, 14, 15])('without either, cut %i', (n) => round(n, {}))

  it.each([1, 2, 3])('through the whole app: the list and the part as they are on the disk at that moment, cut %i', async (n) => {
    const data = randomBytes(16 * MiB)
    // Slow enough (of each connection) that the cut comes before the end on a busy computer too.
    let rate: number | undefined = MiB / 2
    const server = await serve(data, () => ({ rate }))
    const dir = join(base, `app${n}`)
    await mkdir(dir)
    const app = (storePath?: string): Promise<Harness> => {
      const http = createHttpEngineWith({ log: nullLogger, tempDir: '' }, { retryDelaysMs: [20, 50], stateIntervalMs: 40, hostCapMs: 0, sparseMinBytes: 4 * MiB })
      const ready = { state: 'ready' as const, components: [] }
      const engine: Engine = {
        init: async () => ready,
        getStatus: () => ready,
        update: async () => ready,
        probe: async () => ({ type: 'error', error: { code: 'unsupported', message: '' } }),
        start: (i, c, cb) => http.start(i, c, cb),
        discard: (i) => http.discard(i),
        dispose: () => http.dispose()
      }
      return makeHarness(dir, { engine, storePath, settings: { downloadDir: join(dir, 'dl'), connections: 8 } })
    }
    writes = []
    const before = await app()
    const [{ id }] = await before.manager.add([{ url: server.url, kind: 'file', source: 'app' }])
    type Saved = { items: { engineState?: { downloaded: number; partPath: string } }[] }
    const saved = (): Saved['items'][number]['engineState'] => {
      try {
        return (JSON.parse(readFileSync(before.storePath, 'utf8')) as Saved).items[0].engineState
      } catch {
        return undefined
      }
    }
    await waitFor(() => (saved()?.downloaded ?? 0) > 0)
    await new Promise((r) => setTimeout(r, Math.random() * 150))
    const list = readFileSync(before.storePath)
    const { partPath, downloaded } = saved()!
    const lost = writes.filter((w) => !w.safe)
    const cut = join(dir, 'cut.part')
    await afterTheCut(partPath, cut, lost)
    writes = undefined
    rate = undefined
    // What that app did after the cut never happened.
    await before.manager.dispose()
    await copyFile(cut, partPath)
    await writeFile(before.storePath, list)
    const after = await app(before.storePath)
    expect(after.manager.get(id)).toMatchObject({ status: 'paused' })
    await after.manager.resume([id])
    await waitFor(() => after.events.completed.length === 1 || after.events.failed.length === 1)
    const done = after.manager.get(id)!
    expect(done.status).toBe('completed')
    expect(sha(await readFile(done.filePath!))).toBe(sha(data))
    expect(downloaded).toBeGreaterThan(0)
    await after.manager.dispose()
    await server.close()
  })

  it('a restart from zero: the saved state stops claiming the old bytes before they are overwritten', async () => {
    const first = randomBytes(8 * MiB)
    const second = randomBytes(8 * MiB)
    let now = first
    const server = await serve(first, () => ({ data: now, rate: 8 * MiB, validators: { etag: now === first ? '"1"' : '"2"' } }))
    const dir = join(base, 'restart')
    await mkdir(dir)
    const engine = createHttpEngineWith({ log: nullLogger, tempDir: '' }, { retryDelaysMs: [20], stateIntervalMs: 30, hostCapMs: 0 })
    const ctx = { settings: testSettings({ connections: 4 }), limiter: createRateLimiter(0) }
    const rec = recorder()
    const item = makeItem(server.url, dir)
    const task = engine.start(item, ctx, rec.cb)
    await waitFor(() => rec.progress.some((p) => p.downloadedBytes > MiB))
    await task.pause()
    const paused = rec.lastState()!
    expect(Number(paused.downloaded)).toBeGreaterThan(0)
    now = second
    // What is on the disk when the list is asked to save itself.
    const saved: { claims: number; stillOld: boolean }[] = []
    const again = recorder()
    const part = join(dir, 'film.mp4.part')
    const cb = {
      ...again.cb,
      saveNow: async () => {
        const s = again.lastState()!
        const head = (await readFile(part)).subarray(0, 4096)
        saved.push({ claims: Number(s.downloaded), stillOld: s.resumable === false && head.length === 4096 && (head.equals(first.subarray(0, 4096)) || head.every((b) => b === 0)) })
      }
    }
    const r = await engine.start({ ...item, engineState: paused }, ctx, cb).done
    expect(sha(await readFile(r.filePath))).toBe(sha(second))
    expect(saved).toEqual([{ claims: 0, stillOld: true }])
    await engine.dispose()
    await server.close()
  })
})

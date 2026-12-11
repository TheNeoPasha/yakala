/**
 * Large files are written as sparse files (sparse.ts): Windows writes no zeros up to the far segments. The flag
 * is there while the file grows and while it is paused, and gone on the finished file. Windows only; skipped
 * where fsutil refuses (no NTFS, a policy).
 */
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdir, open, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { HttpEngine } from '../../src/main/contracts'
import { createRateLimiter } from '../../src/main/core/limiter'
import { createHttpEngineWith, DEFAULT_HTTP_TUNING } from '../../src/main/engine/http'
import * as fsops from '../../src/main/engine/http/fsops'
import { clearSparse, markSparse, SPARSE_PARTS } from '../../src/main/engine/http/sparse'
import { nullLogger } from '../../src/main/util/logger'
import { system32 } from '../../src/main/util/system32'
import { fileSha, makeItem, makeTempDir, recorder, removeDir, testSettings, waitFor } from './helpers'
import { serve } from './serve'
import { sha256 } from './server'

const MiB = 1024 * 1024
const TUNING = { retryDelaysMs: [20], stateIntervalMs: 30, hostCapMs: 0, sparseMinBytes: 4 * MiB }
const ctx = { settings: testSettings({ connections: 4 }), limiter: createRateLimiter(0) }
/** FILE_ATTRIBUTE_SPARSE_FILE. (fsutil's own answer is a sentence in the language of Windows.) */
function isSparse(path: string): boolean {
  const ps = system32(join('WindowsPowerShell', 'v1.0', 'powershell.exe'))
  const ask = '[int](Get-Item -LiteralPath $env:YK_FILE).Attributes -band 0x200'
  return Number(execFileSync(ps, ['-NoProfile', '-Command', ask], { encoding: 'utf8', windowsHide: true, env: { ...process.env, YK_FILE: path } })) === 0x200
}
let base: string
let engine: HttpEngine
let works = false

beforeAll(async () => {
  base = await makeTempDir('sparse')
  engine = createHttpEngineWith({ log: nullLogger, tempDir: '' }, TUNING)
  const probe = join(base, 'probe.bin')
  await writeFile(probe, 'x')
  works = await markSparse(probe)
})
afterEach(() => {
  vi.restoreAllMocks()
})
afterAll(async () => {
  await engine.dispose()
  await removeDir(base)
})

describe.skipIf(process.platform !== 'win32')('sparse .part files', () => {
  it('marks and clears; a marked file takes only what is written', async ({ skip }) => {
    if (!works) skip()
    const p = join(base, 'holes.bin')
    await writeFile(p, '')
    expect(await markSparse(p)).toBe(true)
    expect(isSparse(p)).toBe(true)
    const fh = await open(p, 'r+')
    await fh.truncate(64 * MiB)
    await fh.write(Buffer.alloc(65_536, 1), 0, 65_536, 40 * MiB)
    await fh.datasync()
    const st = await fh.stat()
    await fh.close()
    expect(st.size).toBe(64 * MiB)
    expect(st.blocks * 512).toBeLessThan(MiB)
    expect(await clearSparse(p)).toBe(true)
    expect(isSparse(p)).toBe(false)
  })

  it('a network path is never asked about', async () => {
    expect(await markSparse('\\\\127.0.0.1\\none\\x.part')).toBe(false)
  })

  it('a download: sparse while it runs and while it is paused, an ordinary file in the end', async ({ skip }) => {
    if (!works) skip()
    const data = randomBytes(16 * MiB)
    const server = await serve(data, () => ({ rate: 4 * MiB, validators: { etag: '"1"' } }))
    const dir = join(base, 'life')
    await mkdir(dir)
    const part = join(dir, 'film.mp4.part')
    const item = makeItem(server.url, dir)
    const rec = recorder((p) => {
      if (p.downloadedBytes > 3 * MiB) void task.pause()
    })
    const task = engine.start(item, ctx, rec.cb)
    await expect(task.done).rejects.toMatchObject({ code: 'paused' })
    expect(rec.lastState()!.sparse).toBe(true)
    expect(isSparse(part)).toBe(true)
    const paused = await stat(part)
    expect(paused.size).toBe(16 * MiB)
    expect(paused.blocks * 512, 'no zeros were written up to the far pieces').toBeLessThan(10 * MiB)
    const r = await engine.start({ ...item, engineState: rec.lastState() }, ctx, recorder().cb).done
    expect(await fileSha(r.filePath)).toBe(sha256(data))
    expect(isSparse(r.filePath)).toBe(false)
    expect((await stat(r.filePath)).blocks * 512).toBeGreaterThanOrEqual(16 * MiB)
    await server.close()
  })

  it('one constant leaves them out: what was begun as a sparse file still ends as an ordinary one', async ({ skip }) => {
    expect(DEFAULT_HTTP_TUNING.sparseMinBytes).toBe(SPARSE_PARTS ? 256 * MiB : Infinity)
    if (!works) skip()
    const data = randomBytes(8 * MiB)
    const server = await serve(data, () => ({ rate: 4 * MiB, validators: { etag: '"1"' } }))
    const dir = join(base, 'left-out')
    await mkdir(dir)
    const item = makeItem(server.url, dir)
    const rec = recorder((p) => {
      if (p.downloadedBytes > MiB) void task.pause()
    })
    const task = engine.start(item, ctx, rec.cb)
    await expect(task.done).rejects.toMatchObject({ code: 'paused' })
    expect(rec.lastState()!.sparse).toBe(true)
    const without = createHttpEngineWith({ log: nullLogger, tempDir: '' }, { ...TUNING, sparseMinBytes: Infinity })
    const r = await without.start({ ...item, engineState: rec.lastState() }, ctx, recorder().cb).done
    expect(await fileSha(r.filePath)).toBe(sha256(data))
    expect(isSparse(r.filePath)).toBe(false)
    const plain = recorder()
    await without.start(makeItem(server.url, dir), ctx, plain.cb).done
    expect(plain.states.every((s) => s.sparse === undefined)).toBe(true)
    await without.dispose()
    await server.close()
  })

  it('below sparseMinBytes, and with one connection, nothing changes', async () => {
    const data = randomBytes(5 * MiB)
    const server = await serve(data, (q) => (q.path === '/small.mp4' ? { data: data.subarray(0, 3 * MiB) } : {}))
    for (const [path, connections] of [['/small.mp4', 4], ['/film.mp4', 1]] as const) {
      const dir = join(base, `plain${connections}`)
      await mkdir(dir)
      const rec = recorder()
      await engine.start(makeItem(`${server.origin}${path}`, dir), { ...ctx, settings: testSettings({ connections }) }, rec.cb).done
      expect(rec.states.length).toBeGreaterThan(0)
      expect(rec.states.every((s) => s.sparse === undefined)).toBe(true)
    }
    await server.close()
  })

  it('what a running sparse download still needs is spoken for', async ({ skip }) => {
    if (!works) skip()
    const server = await serve(randomBytes(8 * MiB), () => ({ rate: MiB }))
    const dir = join(base, 'space')
    await mkdir(dir)
    // Room for one and a half of them (and the 16 MiB the engine leaves free).
    vi.spyOn(fsops, 'freeSpace').mockResolvedValue(16 * MiB + 12 * MiB)
    const first = recorder()
    const a = engine.start(makeItem(server.url, dir), ctx, first.cb)
    a.done.catch(() => {})
    await waitFor(() => first.progress.some((p) => p.downloadedBytes > 0))
    await expect(engine.start(makeItem(server.url, dir), ctx, recorder().cb).done).rejects.toMatchObject({ code: 'disk-full' })
    await a.cancel()
    // It is over: its room is free again.
    const second = recorder()
    const b = engine.start(makeItem(server.url, dir), ctx, second.cb)
    b.done.catch(() => {})
    await waitFor(() => second.progress.some((p) => p.downloadedBytes > 0))
    await b.cancel()
    await server.close()
  })

  it('… and after it started over with a smaller file, only what that one needs', async ({ skip }) => {
    if (!works) skip()
    let data = randomBytes(16 * MiB)
    const server = await serve(data, (q) => (q.path === '/film.mp4' ? { data, rate: MiB } : {}))
    const dir = join(base, 'smaller')
    await mkdir(dir)
    const item = makeItem(server.url, dir)
    const before = recorder((p) => {
      if (p.downloadedBytes > MiB) void task.pause()
    })
    const task = engine.start(item, ctx, before.cb)
    await expect(task.done).rejects.toMatchObject({ code: 'paused' })
    expect(before.lastState()).toMatchObject({ sparse: true, size: 16 * MiB })

    data = randomBytes(3 * MiB)
    // Room for both of them, though not if the first one still held its 16 MiB.
    vi.spyOn(fsops, 'freeSpace').mockResolvedValue(16 * MiB + 20 * MiB)
    const again = recorder()
    const a = engine.start({ ...item, engineState: before.lastState() }, ctx, again.cb)
    await waitFor(() => again.progress.some((p) => p.totalBytes === 3 * MiB && p.downloadedBytes > 0))
    await engine.start(makeItem(`${server.origin}/other.mp4`, dir), ctx, recorder().cb).done
    const r = await a.done
    expect(await fileSha(r.filePath)).toBe(sha256(data))
    expect(isSparse(r.filePath)).toBe(false)
    await server.close()
  })
})

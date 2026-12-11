/**
 * Every file handle of a download is closed when it ends, also the one the checkpoints flush on, and also when
 * Windows takes its time to open that (a virus scanner, a disk that has to wake up): else the file stays in use
 * for as long as Yakala runs.
 */
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { randomBytes } from 'node:crypto'
import type { EventEmitter } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createRateLimiter } from '../../src/main/core/limiter'
import { createHttpEngineWith } from '../../src/main/engine/http'
import { nullLogger } from '../../src/main/util/logger'
import { listDir, makeItem, makeTempDir, recorder, removeDir, testSettings, waitFor } from './helpers'
import { serve } from './serve'

const MiB = 1024 * 1024

const files = vi.hoisted(() => ({ open: 0, asked: false, gate: Promise.resolve() }))
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  return {
    ...fs,
    open: async (...args: Parameters<typeof fs.open>) => {
      // Only the checkpoints open an existing file of a new download.
      if (args[1] === 'r+') {
        files.asked = true
        await files.gate
      }
      const fh = await fs.open(...args)
      files.open++
      ;(fh as unknown as EventEmitter).on('close', () => files.open--)
      return fh
    }
  }
})

let base: string
beforeAll(async () => {
  base = await makeTempDir('handles')
})
afterAll(async () => {
  await removeDir(base)
})
beforeEach(() => {
  files.asked = false
})

let seq = 0
it.each([
  ['finishes', false],
  ['is paused', false],
  ['is canceled', false],
  ['fails', false],
  ['finishes', true],
  ['is paused', true],
  ['is canceled', true],
  ['fails', true]
] as const)('a download %s (the second handle takes long: %s)', async (end, slow) => {
  let opened = (): void => {}
  files.gate = slow ? new Promise((r) => (opened = r)) : Promise.resolve()
  const server = await serve(randomBytes(4 * MiB), (q) => (end !== 'fails' ? { rate: 8 * MiB } : q.n <= 2 ? { cut: MiB } : { status: 404 }))
  const engine = createHttpEngineWith({ log: nullLogger, tempDir: '' }, { stateIntervalMs: 2, lastFlushMs: 50, retryDelaysMs: [100] })
  const dir = join(base, `d${++seq}`)
  await mkdir(dir)
  const task = engine.start(makeItem(server.url, dir), { settings: testSettings({ connections: 2 }), limiter: createRateLimiter(0) }, recorder().cb)
  await waitFor(() => files.asked, 5000)
  if (end === 'is paused') await task.pause()
  if (end === 'is canceled') await task.cancel()
  const code = await task.done.then(
    () => 'done',
    (e: { code: string }) => e.code
  )
  expect(code).toBe({ finishes: 'done', 'is paused': 'paused', 'is canceled': 'canceled', fails: 'link-expired' }[end])
  opened()
  await waitFor(() => files.open === 0, 2000)
  expect(await listDir(dir)).toEqual(end === 'finishes' ? ['film.mp4'] : end === 'is canceled' ? [] : ['film.mp4.part'])
  await engine.dispose()
  await server.close()
})

/**
 * What a crash (the app killed, no pause and no failure to report state) leaves for the next run:
 * the .part on disk and the last engine state the task reported while it ran.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createHttpEngineWith } from '../../src/main/engine/http'
import { createRateLimiter } from '../../src/main/core/limiter'
import type { HttpEngine, StartContext } from '../../src/main/contracts'
import { nullLogger } from '../../src/main/util/logger'
import { randomData, sha256, startTestServer, type TestServer } from './server'
import { fileSha, listDir, makeItem, makeTempDir, recorder, removeDir, testSettings, waitFor } from './helpers'

const MiB = 1024 * 1024

let server: TestServer
let engine: HttpEngine
let base: string

const ctx = (): StartContext => ({ settings: testSettings({ connections: 8 }), limiter: createRateLimiter(0) })

beforeAll(async () => {
  server = await startTestServer()
  engine = createHttpEngineWith({ log: nullLogger, tempDir: '' }, { retryDelaysMs: [40, 80, 120], stateIntervalMs: 150, hostCapMs: 0 })
  base = await makeTempDir('crash')
})

afterAll(async () => {
  await engine.dispose()
  await server.close()
  await removeDir(base)
})

describe('restart after a crash', () => {
  it('a single-connection download (no byte ranges) reports its .part while it runs; the next run reuses it and keeps the name', async () => {
    const dir = join(base, 'single')
    await mkdir(dir, { recursive: true })
    const data = randomData(3 * MiB)
    server.files.set('/files/norange.bin', { data, ranges: false, throttle: 2 * MiB })
    const item = makeItem(`${server.url}/files/norange.bin`, dir)
    let downloaded = 0
    const rec = recorder((p) => (downloaded = p.downloadedBytes))
    const task = engine.start(item, ctx(), rec.cb)
    await waitFor(() => downloaded >= 512 * 1024)
    // What the app would have saved if it were killed right now.
    const saved = rec.lastState()
    expect(saved, 'engine state reported before any pause').toMatchObject({
      partPath: join(dir, 'norange.bin.part'),
      finalPath: join(dir, 'norange.bin'),
      resumable: false
    })
    // Stop the transfer the way a crash would leave it: the .part stays (the pause's own report is not used).
    await task.pause()
    await task.done.catch(() => undefined)
    expect(await listDir(dir)).toEqual(['norange.bin.part'])

    const again = engine.start({ ...item, engineState: saved }, ctx(), recorder().cb)
    const result = await again.done
    expect(result.filePath).toBe(join(dir, 'norange.bin'))
    expect(await fileSha(result.filePath)).toBe(sha256(data))
    expect(await listDir(dir)).toEqual(['norange.bin'])
  })
})

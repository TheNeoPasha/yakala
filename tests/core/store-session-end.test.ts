/**
 * Windows session end while an async save is stuck in its rename retry (antivirus / indexer lock
 * on the fresh temp file → EPERM): the synchronous save must stay the last word on disk.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdir, readFile, readdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { DownloadItem, DownloadStatus } from '../../src/shared/types'
import { nullLogger } from '../../src/main/util/logger'

/** Rename calls for temp files that should fail once with EPERM (then behave normally). */
const lockOnce = new Set<string>()
let lockedHit: (() => void) | undefined

vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...real,
    rename: async (from: string, to: string): Promise<void> => {
      const k = String(to)
      if (lockOnce.has(k)) {
        lockOnce.delete(k)
        lockedHit?.()
        throw Object.assign(new Error(`EPERM: operation not permitted, rename '${from}' -> '${to}'`), { code: 'EPERM' })
      }
      return real.rename(from, to)
    }
  }
})

const { createDownloadStore } = await import('../../src/main/core/store')

const root = resolve(__dirname, '..', '..', 'test-output', `core-store-se-${randomBytes(3).toString('hex')}`)
let dir: string
let file: string

beforeEach(async () => {
  dir = join(root, randomBytes(3).toString('hex'))
  await mkdir(dir, { recursive: true })
  file = join(dir, 'downloads.json')
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

function item(id: string, status: DownloadStatus, downloadedBytes: number): DownloadItem {
  return {
    id,
    kind: 'file',
    status,
    request: { url: `https://example.com/${id}.zip`, source: 'app', kind: 'file', qualityId: 'file' },
    title: `Dosya ${id} — çğıöşü 🎬`,
    outputDir: 'C:\\Users\\test\\Downloads\\Yakala',
    progress: { downloadedBytes, totalBytes: 1000 },
    engineState: { engine: 'http', v: 1, downloaded: downloadedBytes },
    createdAt: 1000,
    updatedAt: 2000
  }
}

describe('session end during a stuck async save', () => {
  it('a rename retry of the older async write never lands over the synchronous save', async () => {
    const entries = [{ item: item('a', 'downloading', 100), rev: 1 }]
    const store = createDownloadStore({ filePath: file, log: nullLogger, entries: () => entries, debounceMs: 0, progressDebounceMs: 0 })

    // 1) an async save serializes "100 bytes" and its rename hits a lock
    lockOnce.add(file)
    const hit = new Promise<void>((r) => (lockedHit = r))
    store.markDirty(true)
    await hit

    // 2) meanwhile Windows ends the session: newer state, written synchronously
    entries[0] = { item: item('a', 'paused', 700), rev: 2 }
    store.markDirty(true)
    store.flushSync()
    const atSessionEnd = JSON.parse(await readFile(file, 'utf8'))
    expect(atSessionEnd.items[0]).toMatchObject({ status: 'paused', progress: { downloadedBytes: 700 } })

    // 3) the stuck write's retry (25 ms later) must not bring the old state back
    await sleep(300)
    await store.flush()
    const after = JSON.parse(await readFile(file, 'utf8'))
    expect(after.items[0]).toMatchObject({ status: 'paused', progress: { downloadedBytes: 700 }, title: 'Dosya a — çğıöşü 🎬' })
    // and no temp files are left behind
    expect((await readdir(dir)).filter((n) => n.endsWith('.tmp'))).toEqual([])
    await store.close()
  })

  it('the store stays usable after the session-end save (a cancelled shutdown keeps saving)', async () => {
    const entries = [{ item: item('b', 'downloading', 10), rev: 1 }]
    const store = createDownloadStore({ filePath: file, log: nullLogger, entries: () => entries, debounceMs: 0, progressDebounceMs: 0 })
    store.markDirty(true)
    store.flushSync()
    entries[0] = { item: item('b', 'completed', 1000), rev: 2 }
    store.markDirty(true)
    await sleep(50)
    await store.flush()
    expect(JSON.parse(await readFile(file, 'utf8')).items[0]).toMatchObject({ status: 'completed' })
    await store.close()
  })
})

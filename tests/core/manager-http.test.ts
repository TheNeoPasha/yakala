/**
 * Manager + the real HTTP file engine + a local server: the full path a direct-file
 * download takes, including pause → app restart → resume.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdir, readFile, readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { createHttpEngineWith } from '../../src/main/engine/http'
import type { DownloadTask, Engine, HttpEngine, StartContext, TaskCallbacks } from '../../src/main/contracts'
import { EngineError } from '../../src/main/contracts'
import { nullLogger } from '../../src/main/util/logger'
import type { DownloadItem, EngineStatus, ProbeRequest, ProbeResult } from '../../src/shared/types'
import { randomData, sha256, startTestServer, type TestServer } from '../http/server'
import { makeHarness, makeTempDir, removeDir, sleep, waitFor, type Harness } from './fakes'

/** Minimal engine facade: direct files only (the real facade also routes media to yt-dlp). */
class FileOnlyEngine implements Engine {
  constructor(readonly http: HttpEngine) {}
  async init(): Promise<EngineStatus> {
    return this.getStatus()
  }
  getStatus(): EngineStatus {
    return { state: 'ready', components: [] }
  }
  async update(): Promise<EngineStatus> {
    return this.getStatus()
  }
  async probe(req: ProbeRequest): Promise<ProbeResult> {
    try {
      const r = await this.http.probe(req.url, { headers: req.headers, cookies: req.cookies })
      if (r.isFile && r.file) return { type: 'file', file: r.file }
      return { type: 'error', error: { code: 'unsupported', message: 'not a direct file' } }
    } catch (e) {
      return { type: 'error', error: EngineError.is(e) ? e.toAppError() : { code: 'unknown', message: String(e) } }
    }
  }
  start(item: DownloadItem, ctx: StartContext, cb: TaskCallbacks): DownloadTask {
    return this.http.start(item, ctx, cb)
  }
  discard(item: DownloadItem): Promise<void> {
    return this.http.discard(item)
  }
  dispose(): Promise<void> {
    return this.http.dispose()
  }
}

const MiB = 1024 * 1024
let server: TestServer
let base: string

const newEngine = (): FileOnlyEngine =>
  new FileOnlyEngine(createHttpEngineWith({ log: nullLogger, tempDir: '' }, { retryDelaysMs: [40, 80, 120], stateIntervalMs: 100 }))

async function harnessIn(dir: string, engine: FileOnlyEngine, settings = {}): Promise<Harness> {
  return makeHarness(dir, {
    engine,
    storePath: join(dir, 'downloads.json'),
    settings: { connections: 4, ...settings }
  })
}

beforeAll(async () => {
  server = await startTestServer()
  base = await makeTempDir('manager-http')
})

afterAll(async () => {
  await server.close()
  await removeDir(base)
})

describe('manager with the HTTP engine', () => {
  it('probes a pasted link, downloads it with several connections and completes', async () => {
    const dir = join(base, randomBytes(3).toString('hex'))
    await mkdir(dir, { recursive: true })
    const data = randomData(6 * MiB)
    server.files.set('/dl/song', {
      data,
      contentType: 'audio/mpeg',
      throttle: 4 * MiB,
      disposition: "attachment; filename*=UTF-8''%C5%9Eark%C4%B1%20%C4%9F%C3%BC%C5%9F.mp3"
    })
    const engine = newEngine()
    const h = await harnessIn(dir, engine)
    try {
      const [item] = await h.manager.add([{ url: `${server.url}/dl/song`, source: 'clipboard' }])
      await waitFor(() => h.manager.get(item.id)?.status === 'completed', 15_000)
      const done = h.manager.get(item.id)!
      expect(done).toMatchObject({ kind: 'file', title: 'Şarkı ğüş.mp3', ext: 'mp3', progress: { percent: 100, downloadedBytes: data.length } })
      expect(done.filePath).toBe(join(h.settings.get().downloadDir, 'Şarkı ğüş.mp3'))
      expect(sha256(await readFile(done.filePath!))).toBe(sha256(data))
      expect(h.statuses.get(item.id)).toEqual(['probing', 'downloading', 'completed'])
      expect(h.events.completed).toEqual([item.id])
    } finally {
      await h.manager.dispose()
      await engine.dispose()
    }
  })

  it('survives an app restart in the middle of a download (pause → dispose → init → resume)', async () => {
    const dir = join(base, randomBytes(3).toString('hex'))
    await mkdir(dir, { recursive: true })
    const data = randomData(10 * MiB)
    server.files.set('/files/film.mkv', { data, throttle: 2 * MiB, etag: '"film-1"', contentType: 'video/x-matroska' })

    const engine1 = newEngine()
    const h1 = await harnessIn(dir, engine1)
    const cookies = [{ name: 'sid', value: 'SECRET-SESSION', domain: '127.0.0.1', path: '/', secure: false, httpOnly: true }]
    const [item] = await h1.manager.add([{ url: `${server.url}/files/film.mkv`, kind: 'file', source: 'extension', cookies }])
    await waitFor(() => (h1.manager.get(item.id)?.progress.downloadedBytes ?? 0) >= 3 * MiB, 15_000)
    // App quits: dispose pauses the running download and flushes the store.
    await h1.manager.dispose()
    await engine1.dispose()
    const saved = await readFile(join(dir, 'downloads.json'), 'utf8')
    expect(saved).not.toContain('SECRET-SESSION')
    const savedItem = (JSON.parse(saved) as { items: DownloadItem[] }).items.find((i) => i.id === item.id)!
    expect(savedItem.status).toBe('paused')
    const state = savedItem.engineState as { partPath: string; downloaded: number; segments: unknown[] }
    expect(state.downloaded).toBeGreaterThanOrEqual(2 * MiB)
    expect(existsSync(state.partPath)).toBe(true)

    // Next app start.
    server.reset()
    const engine2 = newEngine()
    const h2 = await harnessIn(dir, engine2)
    try {
      const restored = h2.manager.get(item.id)!
      expect(restored.status).toBe('paused')
      expect(restored.progress.downloadedBytes).toBeGreaterThanOrEqual(2 * MiB)
      await h2.manager.resume([item.id])
      await waitFor(() => h2.manager.get(item.id)?.status === 'completed', 20_000)
      const done = h2.manager.get(item.id)!
      expect(done.filePath).toBe(join(h2.settings.get().downloadDir, 'film.mkv'))
      expect(sha256(await readFile(done.filePath!))).toBe(sha256(data))
      // It continued instead of starting over.
      expect(server.log[0].ifRange).toBe('"film-1"')
      expect(server.log.every((l) => l.range && !l.range.startsWith('bytes=0-'))).toBe(true)
      expect(server.bytesSent).toBeLessThan(data.length - state.downloaded + 2 * MiB)
      expect((await readdir(h2.settings.get().downloadDir)).sort()).toEqual(['film.mkv'])
    } finally {
      await h2.manager.dispose()
      await engine2.dispose()
    }
  })

  it('cancel and remove clean up partial and finished files', async () => {
    const dir = join(base, randomBytes(3).toString('hex'))
    await mkdir(dir, { recursive: true })
    server.files.set('/files/c1.bin', { data: randomData(8 * MiB), throttle: 2 * MiB })
    server.files.set('/files/c2.bin', { data: randomData(256 * 1024) })
    const engine = newEngine()
    const h = await harnessIn(dir, engine)
    try {
      const out = h.settings.get().downloadDir
      const [a, b] = await h.manager.add([
        { url: `${server.url}/files/c1.bin`, kind: 'file', source: 'app' },
        { url: `${server.url}/files/c2.bin`, kind: 'file', source: 'app' }
      ])
      await waitFor(() => h.manager.get(b.id)?.status === 'completed' && (h.manager.get(a.id)?.progress.downloadedBytes ?? 0) > 0, 15_000)
      await h.manager.cancel([a.id])
      expect(h.manager.get(a.id)?.status).toBe('canceled')
      expect(await readdir(out)).toEqual(['c2.bin'])
      await h.manager.remove([b.id], { deleteFiles: true })
      await sleep(20)
      expect(await readdir(out)).toEqual([])
    } finally {
      await h.manager.dispose()
      await engine.dispose()
    }
  })

  it('applies the speed limit from settings (±30 %)', async () => {
    const dir = join(base, randomBytes(3).toString('hex'))
    await mkdir(dir, { recursive: true })
    const data = randomData(2 * MiB)
    server.files.set('/files/slow.bin', { data })
    const engine = newEngine()
    const h = await harnessIn(dir, engine, { speedLimitKBps: 1024 })
    try {
      const t0 = Date.now()
      const [a] = await h.manager.add([{ url: `${server.url}/files/slow.bin`, kind: 'file', source: 'app' }])
      await waitFor(() => h.manager.get(a.id)?.status === 'completed', 15_000)
      const seconds = (Date.now() - t0) / 1000
      expect(seconds).toBeGreaterThan(2 * 0.7)
      expect(seconds).toBeLessThan(2 * 1.3)
      expect(sha256(await readFile(h.manager.get(a.id)!.filePath!))).toBe(sha256(data))
    } finally {
      await h.manager.dispose()
      await engine.dispose()
    }
  })
})

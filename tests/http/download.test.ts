import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createHttpEngineWith } from '../../src/main/engine/http'
import { createRateLimiter } from '../../src/main/core/limiter'
import type { HttpEngine, RateLimiter, StartContext } from '../../src/main/contracts'
import { nullLogger } from '../../src/main/util/logger'
import type { DownloadItem } from '../../src/shared/types'
import { randomData, sha256, startTestServer, type TestServer } from './server'
import { fileSha, listDir, makeItem, makeTempDir, recorder, removeDir, testSettings, waitFor, type Recorder } from './helpers'

const MiB = 1024 * 1024

let server: TestServer
let engine: HttpEngine
let base: string
let dir: string
let limiter: RateLimiter

const ctx = (over: Partial<StartContext> = {}): StartContext => ({
  settings: testSettings({ connections: 8 }),
  limiter,
  ...over
})

async function run(item: DownloadItem, rec: Recorder = recorder(), c: StartContext = ctx()) {
  const task = engine.start(item, c, rec.cb)
  const result = await task.done
  return { result, rec }
}

beforeAll(async () => {
  server = await startTestServer()
  engine = createHttpEngineWith(
    { log: nullLogger, tempDir: '' },
    // One server for every test: a cap learnt in one test must not shape the next (see politeness.test.ts).
    { retryDelaysMs: [40, 80, 120, 160, 200, 240], stateIntervalMs: 150, hostCapMs: 0 }
  )
  base = await makeTempDir('download')
})

afterAll(async () => {
  await engine.dispose()
  await server.close()
  await removeDir(base)
})

beforeEach(async () => {
  server.reset()
  limiter = createRateLimiter(0)
  dir = join(base, `t${Math.random().toString(36).slice(2, 8)}`)
  await mkdir(dir, { recursive: true })
})

describe('HTTP file downloads', () => {
  it('downloads over several connections and the SHA-256 matches', async () => {
    const data = randomData(16 * MiB)
    server.files.set('/files/big.bin', { data, throttle: 6 * MiB, etag: '"big"' })
    const item = makeItem(`${server.url}/files/big.bin`, dir)
    const { result, rec } = await run(item)
    expect(result.filePath).toBe(join(dir, 'big.bin'))
    expect(result.size).toBe(data.length)
    expect(await fileSha(result.filePath)).toBe(sha256(data))
    expect(server.maxConcurrent).toBeGreaterThan(1)
    expect(rec.maxConnections()).toBeGreaterThan(1)
    expect(rec.statuses).toEqual(['downloading'])
    expect(rec.metas[0]).toMatchObject({ filePath: join(dir, 'big.bin'), ext: 'bin', title: 'big.bin' })
    const last = rec.progress[rec.progress.length - 1]
    expect(last).toMatchObject({ downloadedBytes: data.length, totalBytes: data.length, percent: 100, stage: 'file' })
    expect(rec.progress.some((p) => (p.speed ?? 0) > 0)).toBe(true)
    expect(await listDir(dir)).toEqual(['big.bin'])
  })

  it('dynamic segmentation: idle connections take over the slow one’s remaining work', async () => {
    const data = randomData(12 * MiB)
    // The connection that starts at byte 0 is slow; every other range is fast.
    server.files.set('/files/split.bin', { data, throttle: (start) => (start === 0 ? 1 * MiB : 12 * MiB) })
    const item = makeItem(`${server.url}/files/split.bin`, dir)
    const t0 = Date.now()
    const { result } = await run(item, recorder(), ctx({ settings: testSettings({ connections: 4 }) }))
    const elapsed = Date.now() - t0
    expect(await fileSha(result.filePath)).toBe(sha256(data))
    const rangeRequests = server.log.filter((l) => l.path === '/files/split.bin' && l.range)
    // 4 initial connections + stolen pieces of the slow segment
    expect(rangeRequests.length).toBeGreaterThan(4)
    // Without splitting, the slow 3 MiB segment alone would take ~3 s.
    expect(elapsed).toBeLessThan(2500)
  })

  it('pause keeps the .part and resume continues from the saved ranges', async () => {
    const data = randomData(8 * MiB)
    server.files.set('/files/pause.bin', { data, throttle: 2 * MiB, etag: '"p1"' })
    const item = makeItem(`${server.url}/files/pause.bin`, dir)
    let downloaded = 0
    const rec = recorder((p) => (downloaded = p.downloadedBytes))
    const task = engine.start(item, ctx({ settings: testSettings({ connections: 4 }) }), rec.cb)
    await waitFor(() => downloaded >= 2.5 * MiB)
    await task.pause()
    await expect(task.done).rejects.toMatchObject({ code: 'paused' })
    const state = rec.lastState() as { partPath: string; segments: { start: number; pos: number; end: number }[]; downloaded: number; resumable: boolean }
    expect(state.resumable).toBe(true)
    expect(state.downloaded).toBeGreaterThanOrEqual(2 * MiB)
    expect(existsSync(state.partPath)).toBe(true)
    expect((await stat(state.partPath)).size).toBe(data.length) // preallocated
    const sentBefore = server.bytesSent

    server.reset()
    const resumedItem: DownloadItem = { ...item, engineState: state as unknown as Record<string, unknown> }
    const rec2 = recorder()
    const { result } = await run(resumedItem, rec2, ctx({ settings: testSettings({ connections: 4 }) }))
    expect(await fileSha(result.filePath)).toBe(sha256(data))
    // First progress after resume already shows the saved bytes.
    expect(rec2.progress[0].downloadedBytes).toBe(state.downloaded)
    expect(server.log[0].ifRange).toBe('"p1"')
    expect(server.log[0].range).toMatch(/^bytes=\d+-\d+$/)
    // Only the missing part was transferred again (plus some in-flight slack).
    expect(server.bytesSent).toBeLessThan(data.length - state.downloaded + 2 * MiB)
    expect(sentBefore).toBeGreaterThan(0)
    expect(await listDir(dir)).toEqual(['pause.bin'])
  })

  it('restarts from zero when the file changed between pause and resume (ETag)', async () => {
    const v1 = randomData(6 * MiB)
    const v2 = randomData(7 * MiB)
    server.files.set('/files/etag.bin', { data: v1, throttle: 2 * MiB, etag: '"e1"' })
    const item = makeItem(`${server.url}/files/etag.bin`, dir)
    let downloaded = 0
    const rec = recorder((p) => (downloaded = p.downloadedBytes))
    const task = engine.start(item, ctx(), rec.cb)
    await waitFor(() => downloaded >= 1 * MiB)
    await task.pause()
    await expect(task.done).rejects.toMatchObject({ code: 'paused' })
    const state = rec.lastState()!

    server.files.set('/files/etag.bin', { data: v2, throttle: 8 * MiB, etag: '"e2"' })
    server.reset()
    const { result } = await run({ ...item, engineState: state }, recorder())
    expect(result.size).toBe(v2.length)
    expect(await fileSha(result.filePath)).toBe(sha256(v2))
    expect(server.log[0].ifRange).toBe('"e1"')
    expect(server.log[0].status).toBe(200) // If-Range mismatch → full new file
    expect(await listDir(dir)).toEqual(['etag.bin'])
  })

  it('retries intermittent 503 responses', async () => {
    const data = randomData(4 * MiB)
    server.files.set('/files/flaky.bin', { data, failWhen: (n) => (n % 2 === 1 ? 503 : undefined) })
    const item = makeItem(`${server.url}/files/flaky.bin`, dir)
    const { result } = await run(item)
    expect(await fileSha(result.filePath)).toBe(sha256(data))
    expect(server.log.filter((l) => l.status === 503).length).toBeGreaterThanOrEqual(2)
  })

  it('honours Retry-After', async () => {
    const data = randomData(256 * 1024)
    server.files.set('/files/later.bin', { data, failWhen: (n) => (n === 1 ? 429 : undefined), failHeaders: { 'retry-after': '1' } })
    const t0 = Date.now()
    const { result } = await run(makeItem(`${server.url}/files/later.bin`, dir))
    expect(Date.now() - t0).toBeGreaterThanOrEqual(950)
    expect(await fileSha(result.filePath)).toBe(sha256(data))
  })

  it('gives up after the retry budget with a network error', async () => {
    server.files.set('/files/down.bin', { data: randomData(1024), failWhen: () => 503 })
    const task = engine.start(makeItem(`${server.url}/files/down.bin`, dir), ctx(), recorder().cb)
    await expect(task.done).rejects.toMatchObject({ code: 'network' })
    expect(server.log.length).toBe(7) // 1 attempt + 6 retries
  })

  it('maps 404 → not-found and 403 → login-required without retrying', async () => {
    const t1 = engine.start(makeItem(`${server.url}/files/nope.bin`, dir), ctx(), recorder().cb)
    await expect(t1.done).rejects.toMatchObject({ code: 'not-found' })
    server.routes.set('/forbidden', (_req, res) => void res.writeHead(403).end())
    const t2 = engine.start(makeItem(`${server.url}/forbidden`, dir), ctx(), recorder().cb)
    await expect(t2.done).rejects.toMatchObject({ code: 'login-required' })
    expect(server.log.filter((l) => l.path === '/files/nope.bin').length).toBe(1)
    expect(await listDir(dir)).toEqual([])
  })

  it('without range support uses one connection; pause then resume restarts from zero', async () => {
    const data = randomData(4 * MiB)
    server.files.set('/files/plain.bin', { data, ranges: false, throttle: 3 * MiB })
    const item = makeItem(`${server.url}/files/plain.bin`, dir)
    let downloaded = 0
    const rec = recorder((p) => (downloaded = p.downloadedBytes))
    const task = engine.start(item, ctx(), rec.cb)
    await waitFor(() => downloaded >= MiB)
    await task.pause()
    await expect(task.done).rejects.toMatchObject({ code: 'paused' })
    expect(server.maxConcurrent).toBe(1)
    const state = rec.lastState() as { resumable: boolean }
    expect(state.resumable).toBe(false)

    server.reset()
    const { result } = await run({ ...item, engineState: rec.lastState() }, recorder())
    expect(await fileSha(result.filePath)).toBe(sha256(data))
    expect(server.bytesSent).toBe(data.length) // full restart
    expect(server.maxConcurrent).toBe(1)
    expect(await listDir(dir)).toEqual(['plain.bin'])
  })

  it('cancel stops the transfer and leaves no files behind', async () => {
    const data = randomData(8 * MiB)
    server.files.set('/files/cancel.bin', { data, throttle: 2 * MiB })
    let downloaded = 0
    const task = engine.start(makeItem(`${server.url}/files/cancel.bin`, dir), ctx(), recorder((p) => (downloaded = p.downloadedBytes)).cb)
    await waitFor(() => downloaded >= MiB)
    await task.cancel()
    await expect(task.done).rejects.toMatchObject({ code: 'canceled' })
    expect(await listDir(dir)).toEqual([])
  })

  it('canceled before the server answers again: the part of the last run goes too', async () => {
    server.files.set('/files/silent.bin', { data: randomData(4 * MiB), ranges: false, throttle: 2 * MiB })
    const item = makeItem(`${server.url}/files/silent.bin`, dir)
    let downloaded = 0
    const rec = recorder((p) => (downloaded = p.downloadedBytes))
    const first = engine.start(item, ctx(), rec.cb)
    await waitFor(() => downloaded > 0)
    await first.pause()
    expect(await listDir(dir)).toEqual(['silent.bin.part'])

    let asked = false
    server.routes.set('/files/silent.bin', () => void (asked = true))
    const again = engine.start({ ...item, engineState: rec.lastState() }, ctx(), recorder().cb)
    await waitFor(() => asked)
    await again.cancel()
    await expect(again.done).rejects.toMatchObject({ code: 'canceled' })
    expect(await listDir(dir)).toEqual([])
  })

  it('pause/cancel right after start work before the name is known', async () => {
    server.files.set('/files/early.bin', { data: randomData(MiB), throttle: MiB })
    const t1 = engine.start(makeItem(`${server.url}/files/early.bin`, dir), ctx(), recorder().cb)
    await t1.pause()
    await expect(t1.done).rejects.toMatchObject({ code: 'paused' })
    const t2 = engine.start(makeItem(`${server.url}/files/early.bin`, dir), ctx(), recorder().cb)
    await t2.cancel()
    await expect(t2.done).rejects.toMatchObject({ code: 'canceled' })
    await new Promise((r) => setTimeout(r, 50))
    expect((await listDir(dir)).filter((f) => !f.endsWith('.part'))).toEqual([])
  })

  it('respects the global speed limit (±30 %)', async () => {
    const data = randomData(3 * MiB)
    server.files.set('/files/limited.bin', { data })
    limiter = createRateLimiter(1 * MiB)
    const t0 = Date.now()
    const { result } = await run(makeItem(`${server.url}/files/limited.bin`, dir), recorder(), ctx({ settings: testSettings({ connections: 4 }) }))
    const seconds = (Date.now() - t0) / 1000
    expect(await fileSha(result.filePath)).toBe(sha256(data))
    expect(seconds).toBeGreaterThan(3 * 0.7)
    expect(seconds).toBeLessThan(3 * 1.3)
  })

  it('names the file from Content-Disposition (Turkish) inside a Turkish folder', async () => {
    const data = randomData(3 * MiB)
    server.files.set('/dl', {
      data,
      contentType: 'video/mp4',
      disposition: "attachment; filename=\"x.mp4\"; filename*=UTF-8''%C5%9Eark%C4%B1%20%C4%9F%C3%BC%C5%9F.mp4"
    })
    const trDir = join(dir, 'İndirilenler çğışöü')
    const { result } = await run(makeItem(`${server.url}/dl`, trDir))
    expect(result.filePath).toBe(join(trDir, 'Şarkı ğüş.mp4'))
    expect(await fileSha(result.filePath)).toBe(sha256(data))
  })

  it('uses request.filename with the probed extension', async () => {
    server.files.set('/files/clip.mp4', { data: randomData(100_000), contentType: 'video/mp4' })
    const { result } = await run(makeItem(`${server.url}/files/clip.mp4`, dir, { filename: 'Benim Videom: güzel' }))
    expect(result.filePath).toBe(join(dir, 'Benim Videom - güzel.mp4'))
  })

  it('never overwrites an existing file', async () => {
    await writeFile(join(dir, 'video.mp4'), 'existing')
    const data = randomData(50_000)
    server.files.set('/files/video.mp4', { data, contentType: 'video/mp4' })
    const { result } = await run(makeItem(`${server.url}/files/video.mp4`, dir))
    expect(result.filePath).toBe(join(dir, 'video (2).mp4'))
    expect(await fileSha(result.filePath)).toBe(sha256(data))
  })

  it('the local API (the AI connection) saves only media files, whatever the link looks like; for the app and the extension anything goes', async () => {
    // An assistant can be talked into a download by a page it reads; nobody looks at that file name.
    // A list of what is dangerous is never complete (a git hook has no extension): only media pass.
    const data = randomData(20_000)
    server.files.set('/files/setup.exe', { data })
    // Looks like a video, is served as a program: only the name the file would really get counts.
    server.files.set('/watch/clip.mp4', { data, contentType: 'video/mp4', disposition: 'attachment; filename="clip.mp4.bat"' })
    server.files.set('/files/tool.appref-ms', { data })
    server.files.set('/files/clip.mp4', { data, contentType: 'video/mp4' })
    server.files.set('/files/pack.zip', { data, contentType: 'application/zip' })
    server.files.set('/files/post-checkout', { data, contentType: 'application/octet-stream' })
    server.files.set('/files/mix.asx', { data, contentType: 'video/x-ms-asf' })
    const refused: Array<[string, Partial<DownloadItem['request']>]> = [
      ['/files/pack.zip', {}],
      ['/files/post-checkout', {}],
      ['/files/mix.asx', {}],
      ['/files/setup.exe', {}],
      ['/watch/clip.mp4', {}],
      ['/files/tool.appref-ms', {}],
      // The name the caller asks for counts as well when the server says nothing about the type.
      ['/files/setup.exe', { filename: 'Tatil videosu' }],
      ['/files/clip.mp4', { filename: 'run.cmd' }]
    ]
    for (const [path, request] of refused) {
      const task = engine.start(makeItem(`${server.url}${path}`, dir, { ...request, source: 'api' }), ctx(), recorder().cb)
      const failure = await task.done.then(
        () => undefined,
        (e: unknown) => e as { code: string; message: string }
      )
      if (path === '/files/clip.mp4') {
        // "run.cmd" + the probed ".mp4": a video file with an odd name, not a program.
        expect(failure, path).toBeUndefined()
        continue
      }
      expect(failure, path).toMatchObject({ code: 'blocked-type', message: expect.stringMatching(/only video, audio, image and subtitle files are saved/) })
    }
    // Nothing of the refused ones was created, not even a .part.
    expect(await listDir(dir)).toEqual(['run.cmd.mp4'])

    // Media comes through, and the same links work where a person asked for them.
    const video = await run(makeItem(`${server.url}/files/clip.mp4`, dir, { source: 'api' }))
    expect(video.result.filePath).toBe(join(dir, 'clip.mp4'))
    for (const source of ['app', 'extension', 'clipboard', 'protocol'] as const) {
      const sub = join(dir, source)
      await mkdir(sub)
      const { result } = await run(makeItem(`${server.url}/files/setup.exe`, sub, { source }))
      expect(result.filePath, source).toBe(join(sub, 'setup.exe'))
    }
  })

  it('a resumed download for the local API is judged again: a program name saved by an earlier run does not finish', async () => {
    // A download queued before the check existed (1.0.3), paused, and resumed after the update.
    const data = randomData(40_000)
    server.files.set('/files/setup.exe', { data })
    const finalPath = join(dir, 'setup.exe')
    await writeFile(`${finalPath}.part`, Buffer.alloc(data.length))
    const engineState = {
      engine: 'http',
      v: 1,
      url: `${server.url}/files/setup.exe`,
      partPath: `${finalPath}.part`,
      finalPath,
      size: data.length,
      resumable: true,
      segments: [{ start: 0, end: data.length - 1, pos: 0 }],
      downloaded: 0
    }
    const task = engine.start(makeItem(`${server.url}/files/setup.exe`, dir, { source: 'api' }, { engineState }), ctx(), recorder().cb)
    await expect(task.done).rejects.toMatchObject({ code: 'blocked-type', message: expect.stringMatching(/only video, audio, image and subtitle files are saved/) })
    expect(existsSync(finalPath)).toBe(false)
    expect(server.log.filter((l) => l.path === '/files/setup.exe')).toHaveLength(0)
    // The same saved state resumes as before where a person asked for the file.
    const { result } = await run(makeItem(`${server.url}/files/setup.exe`, dir, { source: 'app' }, { engineState }))
    expect(result.filePath).toBe(finalPath)
    expect(await fileSha(finalPath)).toBe(sha256(data))
  })

  it('fails with disk-full before writing anything when the file cannot fit', async () => {
    const huge = 2 ** 50
    server.routes.set('/huge', (_req, res) => {
      res.writeHead(206, { 'content-range': `bytes 0-${huge - 1}/${huge}`, 'content-length': String(huge), 'accept-ranges': 'bytes' })
      res.write(Buffer.alloc(1024))
    })
    const task = engine.start(makeItem(`${server.url}/huge`, dir), ctx(), recorder().cb)
    await expect(task.done).rejects.toMatchObject({ code: 'disk-full' })
    expect(await listDir(dir)).toEqual([])
  })

  it('downloads chunked responses of unknown size in one stream', async () => {
    const data = randomData(2 * MiB + 123)
    server.files.set('/files/chunked.bin', { data, chunked: true, ranges: false })
    const rec = recorder()
    const { result } = await run(makeItem(`${server.url}/files/chunked.bin`, dir), rec)
    expect(result.size).toBe(data.length)
    expect(await fileSha(result.filePath)).toBe(sha256(data))
    expect(rec.progress.some((p) => p.totalBytes === undefined && p.downloadedBytes > 0)).toBe(true)
  })

  it('follows redirects for downloads', async () => {
    const data = randomData(3 * MiB)
    server.files.set('/files/target.bin', { data })
    server.routes.set('/go', (_req, res) => void res.writeHead(301, { location: '/go2' }).end())
    server.routes.set('/go2', (_req, res) => void res.writeHead(307, { location: '/files/target.bin' }).end())
    const { result } = await run(makeItem(`${server.url}/go`, dir))
    expect(result.filePath).toBe(join(dir, 'target.bin'))
    expect(await fileSha(result.filePath)).toBe(sha256(data))
  })

  it('extra connections go straight to the redirect target (no redirect hop per segment)', async () => {
    const data = randomData(6 * MiB)
    server.files.set('/cdn/signed.bin', { data })
    server.routes.set('/short', (_req, res) => void res.writeHead(302, { location: '/cdn/signed.bin?sig=abc' }).end())
    const { result } = await run(makeItem(`${server.url}/short`, dir), recorder(), ctx({ settings: testSettings({ connections: 6 }) }))
    expect(await fileSha(result.filePath)).toBe(sha256(data))
    expect(server.log.filter((l) => l.path === '/short')).toHaveLength(1)
    expect(server.log.filter((l) => l.path === '/cdn/signed.bin').length).toBeGreaterThanOrEqual(6)
  })

  it('falls back to the original URL when the redirect target expires', async () => {
    const data = randomData(6 * MiB)
    let issued = 0
    server.files.set('/cdn/old.bin', { data, failWhen: (n) => (n > 1 ? 403 : undefined) })
    server.files.set('/cdn/new.bin', { data })
    server.routes.set('/expiring', (_req, res) => void res.writeHead(302, { location: issued++ === 0 ? '/cdn/old.bin' : '/cdn/new.bin' }).end())
    const { result } = await run(makeItem(`${server.url}/expiring`, dir), recorder(), ctx({ settings: testSettings({ connections: 4 }) }))
    expect(await fileSha(result.filePath)).toBe(sha256(data))
    expect(server.log.some((l) => l.path === '/cdn/old.bin' && l.status === 403)).toBe(true)
    expect(server.log.filter((l) => l.path === '/cdn/new.bin').length).toBeGreaterThan(0)
  })

  it('downloads empty files', async () => {
    server.files.set('/files/empty.dat', { data: Buffer.alloc(0) })
    const { result } = await run(makeItem(`${server.url}/files/empty.dat`, dir))
    expect(result.size).toBe(0)
    expect((await stat(result.filePath)).size).toBe(0)
  })

  it('sends cookies and Referer on every connection', async () => {
    const data = randomData(4 * MiB)
    server.files.set('/files/auth.bin', { data })
    const item = makeItem(`${server.url}/files/auth.bin`, dir, { pageUrl: 'https://site.example/watch?v=1' })
    const cookies = [
      { name: 'sid', value: 'tr-çerez', domain: '127.0.0.1', path: '/', secure: false, httpOnly: true },
      { name: 'ok', value: 'abc123', domain: '127.0.0.1', path: '/', secure: false, httpOnly: false },
      { name: 'inject', value: 'a\r\nX-Evil: 1', domain: '127.0.0.1', path: '/', secure: false, httpOnly: false }
    ]
    const { result } = await run(item, recorder(), ctx({ cookies }))
    expect(await fileSha(result.filePath)).toBe(sha256(data))
    const reqs = server.log.filter((l) => l.path === '/files/auth.bin')
    expect(reqs.length).toBeGreaterThan(1)
    for (const r of reqs) {
      // Node's server decodes header bytes as latin1; the bytes on the wire are UTF-8 (like Chrome).
      expect(Buffer.from(r.cookie ?? '', 'latin1').toString('utf8')).toBe('sid=tr-çerez; ok=abc123')
      expect(r.referer).toBe('https://site.example/watch?v=1')
    }
  })

  it('keeps going with fewer connections when the server caps them', async () => {
    const data = randomData(8 * MiB)
    server.files.set('/files/capped.bin', { data, limitConnections: 2, throttle: 4 * MiB })
    const { result } = await run(makeItem(`${server.url}/files/capped.bin`, dir))
    expect(await fileSha(result.filePath)).toBe(sha256(data))
    expect(server.log.some((l) => l.status === 503)).toBe(true)
  })

  it('falls back when ranges suddenly stop working (small offsets skipped, large → single stream)', async () => {
    const small = randomData(6 * MiB)
    server.files.set('/files/norange-later.bin', { data: small, honourRange: (start) => start === 0 })
    const r1 = await run(makeItem(`${server.url}/files/norange-later.bin`, dir), recorder(), ctx({ settings: testSettings({ connections: 4 }) }))
    expect(await fileSha(r1.result.filePath)).toBe(sha256(small))

    const big = randomData(40 * MiB)
    server.files.set('/files/norange-big.bin', { data: big, honourRange: (start) => start === 0 })
    const r2 = await run(makeItem(`${server.url}/files/norange-big.bin`, dir), recorder(), ctx({ settings: testSettings({ connections: 4 }) }))
    expect(await fileSha(r2.result.filePath)).toBe(sha256(big))
  })

  it('a resume whose .part vanished starts over under the same name', async () => {
    const data = randomData(3 * MiB)
    server.files.set('/files/gone.bin', { data, throttle: 2 * MiB })
    const item = makeItem(`${server.url}/files/gone.bin`, dir)
    let downloaded = 0
    const rec = recorder((p) => (downloaded = p.downloadedBytes))
    const task = engine.start(item, ctx(), rec.cb)
    await waitFor(() => downloaded > 0)
    await task.pause()
    await task.done.catch(() => undefined)
    const state = rec.lastState() as { partPath: string }
    await removeDir(state.partPath)
    const { result } = await run({ ...item, engineState: rec.lastState() })
    expect(result.filePath).toBe(join(dir, 'gone.bin'))
    expect(await fileSha(result.filePath)).toBe(sha256(data))
  })

  it('recognizes a file the previous run already finished renaming (no re-download)', async () => {
    const data = randomData(3 * MiB)
    server.files.set('/files/renamed.bin', { data })
    const item = makeItem(`${server.url}/files/renamed.bin`, dir)
    const rec = recorder()
    const first = await run(item, rec)
    // Simulate: the app quit after the rename but before the manager saw "completed".
    const state = { ...rec.lastState(), segments: [{ start: 2 * MiB, end: 3 * MiB - 1, pos: 2 * MiB }] }
    server.reset()
    const again = await run({ ...item, engineState: state })
    expect(again.result).toEqual({ filePath: first.result.filePath, size: data.length })
    expect(server.log).toHaveLength(0)
    expect(await listDir(dir)).toEqual(['renamed.bin'])
  })

  it('refuses to run the same item twice and discards only its own .part', async () => {
    const data = randomData(4 * MiB)
    server.files.set('/files/twice.bin', { data, throttle: 2 * MiB })
    const item = makeItem(`${server.url}/files/twice.bin`, dir)
    let downloaded = 0
    const rec = recorder((p) => (downloaded = p.downloadedBytes))
    const task = engine.start(item, ctx(), rec.cb)
    const again = engine.start(item, ctx(), recorder().cb)
    await expect(again.done).rejects.toMatchObject({ code: 'unknown' })
    await waitFor(() => downloaded > 0)
    await task.pause()
    await task.done.catch(() => undefined)
    await writeFile(join(dir, 'unrelated.txt'), 'keep me')
    const paused: DownloadItem = { ...item, status: 'paused', engineState: rec.lastState(), filePath: join(dir, 'twice.bin') }
    await engine.discard(paused)
    expect(await listDir(dir)).toEqual(['unrelated.txt'])
    // A tampered state pointing outside the folder is ignored.
    await engine.discard({ ...paused, engineState: { ...rec.lastState(), finalPath: 'C:\\Windows\\x', partPath: 'C:\\Windows\\x.part' }, filePath: undefined })
    expect(await listDir(dir)).toEqual(['unrelated.txt'])
  })
})

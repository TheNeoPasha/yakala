/**
 * The connections of one download among each other, when they end, break, wait or are refused at the wrong
 * moment: none is dropped that the link will not give again, none gives up although it gets on, all of them
 * stay at work while there is work, and what is there already is never thrown away without need.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomBytes } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DownloadItem, DownloadRequest, ErrorCode } from '../../src/shared/types'
import { createRateLimiter } from '../../src/main/core/limiter'
import { createHttpEngineWith, type HttpTuning } from '../../src/main/engine/http'
import { nullLogger } from '../../src/main/util/logger'
import { fileSha, listDir, makeItem, makeTempDir, recorder, removeDir, testSettings, waitFor, type Recorder } from './helpers'
import { serve, type Answer, type Ask } from './serve'
import { sha256 } from './server'

const MiB = 1024 * 1024
const LOGIN = '<!doctype html><html><head><title>Sign in</title></head><body></body></html>'

let base: string
beforeAll(async () => {
  base = await makeTempDir('connections')
})
afterAll(async () => {
  await removeDir(base)
})

interface Run {
  sha?: string
  code?: ErrorCode
  asks: Ask[]
  files: string[]
  rec: Recorder
  /** Most answers the server was sending at once (of those that `watch` is about). */
  most: number
}
interface Options {
  connections?: number
  tuning?: Partial<HttpTuning>
  request?: Partial<DownloadRequest>
  path?: string
  watch?: (q: Ask) => boolean
  /** Before the start: the item as it was left by an earlier run. */
  prepare?: (item: DownloadItem) => Promise<DownloadItem>
}
let seq = 0
async function run(data: Buffer, decide: (q: Ask) => Answer, o: Options = {}): Promise<Run> {
  const server = await serve(data, decide)
  const engine = createHttpEngineWith({ log: nullLogger, tempDir: '' }, { retryDelaysMs: [20, 50, 100], stateIntervalMs: 30, hostCapMs: 0, ...o.tuning })
  const dir = join(base, `d${++seq}`)
  await mkdir(dir)
  const rec = recorder()
  let item = makeItem(`${server.origin}${o.path ?? '/film.mp4'}`, dir, o.request)
  if (o.prepare) item = await o.prepare(item)
  let most = 0
  const watch = setInterval(() => (most = Math.max(most, server.open(o.watch))), 5)
  const end = await engine.start(item, { settings: testSettings({ connections: o.connections ?? 4 }), limiter: createRateLimiter(0) }, rec.cb).done.then(
    (r) => ({ filePath: r.filePath }),
    (e: { code: ErrorCode }) => ({ code: e.code })
  )
  clearInterval(watch)
  const out: Run = { asks: [...server.asks], files: await listDir(dir), rec, most }
  if ('filePath' in end) out.sha = await fileSha(end.filePath)
  else out.code = end.code
  if (!('filePath' in end)) await waitFor(() => server.open() === 0, 2000).catch(() => Promise.reject(new Error('a connection was left open')))
  await engine.dispose()
  await server.close()
  return out
}

describe('a link that gives the file once', () => {
  const data = randomBytes(4 * MiB)
  it('the first connection is through its piece before the others are refused: it reads on, it is all there is', async () => {
    const r = await run(data, (q) => (q.n === 1 ? {} : { status: 410, delay: 400 }))
    expect(r.sha).toBe(sha256(data))
    expect(r.asks).toHaveLength(4)
  })
  it('the same when it gets just past its piece', async () => {
    const r = await run(data, (q) => (q.n === 1 ? { rate: 12 * MiB } : { status: 410, delay: 150 }))
    expect(r.sha).toBe(sha256(data))
  })
  it('the others land on a small page that has no such bytes (416)', async () => {
    const r = await run(data, (q) => (q.path === '/used.html' ? { data: Buffer.from(LOGIN), type: 'text/html' } : q.n === 1 ? { rate: 8 * MiB } : { status: 302, headers: { location: '/used.html' } }))
    expect(r.sha).toBe(sha256(data))
    expect(r.asks.filter((a) => a.path === '/film.mp4')).toHaveLength(4)
  })
  it('the others land on a large page, with ranges of its own', async () => {
    const page = Buffer.from(LOGIN + ' '.repeat(5 * MiB))
    const r = await run(data, (q) => (q.path === '/used.html' ? { data: page, type: 'text/html' } : q.n === 1 ? { rate: 8 * MiB } : { status: 302, headers: { location: '/used.html' } }))
    expect(r.sha).toBe(sha256(data))
  })
})

describe('all connections stay at work', () => {
  it('a server that takes long to answer: nobody waits, nobody drops what it has', async () => {
    const data = randomBytes(16 * MiB)
    const r = await run(data, (q) => ({ rate: 32 * MiB, delay: q.n === 1 ? 0 : 250 }), { connections: 8 })
    expect(r.sha).toBe(sha256(data))
    // The first connection alone needs half a second; it read on until the others had an answer.
    expect(r.asks[0].range).toBe('bytes=0-')
    expect(r.most).toBeGreaterThan(1)
  })

  /** A download of this version that stopped at `at`, with everything behind it still open. */
  const stoppedAt =
    (data: Buffer, at: number) =>
    async (item: DownloadItem): Promise<DownloadItem> => {
      const finalPath = join(item.outputDir, 'film.mp4')
      const part = Buffer.alloc(data.length)
      data.copy(part, 0, 0, at)
      await writeFile(`${finalPath}.part`, part)
      const state = { engine: 'http', v: 1, url: item.request.url, partPath: `${finalPath}.part`, finalPath, size: data.length, etag: '"1"', resumable: true, segments: [{ start: 0, end: data.length - 1, pos: at }], downloaded: at, durable: true }
      return { ...item, engineState: state }
    }
  it('a download that goes on with one open piece uses all of them', async () => {
    const data = randomBytes(24 * MiB)
    const r = await run(data, () => ({ rate: 4 * MiB, delay: 20, validators: { etag: '"1"' } }), { connections: 8, prepare: stoppedAt(data, MiB) })
    expect(r.sha).toBe(sha256(data))
    expect(r.most).toBe(8)
  })
  // The first eighth of the file is sent slowly, whoever asks for it: seven of eight are through their pieces long before.
  const slow = (q: Ask): boolean => q.start < 4 * MiB
  const slowPart = (q: Ask): Answer => ({ rate: slow(q) ? MiB : 32 * MiB, delay: 60 })
  it('one slow connection at the end: the idle ones share its rest', async () => {
    const data = randomBytes(32 * MiB)
    const r = await run(data, slowPart, { connections: 8, watch: slow })
    expect(r.sha).toBe(sha256(data))
    // The rest is worth that many pieces: none is below 512 KiB.
    expect(r.most).toBe(4)
  })
  it('… also when the first request for that breaks', async () => {
    const data = randomBytes(32 * MiB)
    let asked = 0
    const r = await run(data, (q) => (slow(q) && ++asked === 2 ? { cut: 0, delay: 60 } : slowPart(q)), { connections: 8, watch: slow, tuning: { retryDelaysMs: [60_000] } })
    expect(r.sha).toBe(sha256(data))
    expect(r.most).toBe(4)
  })
  it('the server gives no connection for that: one of them asks, not all', async () => {
    const data = randomBytes(32 * MiB)
    const r = await run(data, (q) => (slow(q) && q.start > 0 ? { status: 503, delay: 400 } : slowPart(q)), { connections: 8 })
    expect(r.sha).toBe(sha256(data))
    expect(r.asks.filter(slow).length).toBeLessThanOrEqual(3)
  })
})

describe('what is there stays', () => {
  it('a server that ends every connection after a while is got through, one piece at a time', async () => {
    const data = randomBytes(24 * MiB)
    const r = await run(data, () => ({ cut: 1.5 * MiB }), { connections: 1 })
    expect(r.sha).toBe(sha256(data))
    expect(r.asks.length).toBeGreaterThan(10)
  })
  it('one that brings nearly nothing each time is given up', async () => {
    const r = await run(randomBytes(24 * MiB), () => ({ cut: 64 * 1024 }), { connections: 1 })
    expect(r).toMatchObject({ code: 'network', files: ['film.mp4.part'] })
    expect(r.asks).toHaveLength(4)
  })
  it('refused right after it broke off, as servers do that still count the old connection: once more, not from zero', async () => {
    const data = randomBytes(16 * MiB)
    let refused = 0
    const r = await run(data, (q) => (q.n === 1 ? { cut: 12 * MiB } : refused++ === 0 ? { status: 403 } : {}), { connections: 1 })
    expect(r.sha).toBe(sha256(data))
    expect(r.asks.slice(1).every((a) => a.start > 10 * MiB)).toBe(true)
  })
  it('a page instead, for the same reason: once more', async () => {
    const data = randomBytes(16 * MiB)
    const r = await run(data, (q) => (q.n === 1 ? { cut: 12 * MiB } : q.n === 2 ? { status: 200, body: LOGIN } : {}), { connections: 1 })
    expect(r.sha).toBe(sha256(data))
    expect(r.asks).toHaveLength(3)
  })
  it('one of several servers behind the address knows no ranges: the next answer goes on where it was', async () => {
    const data = randomBytes(16 * MiB)
    const r = await run(data, (q) => (q.n === 1 ? { cut: 12 * MiB } : { ranges: q.n === 2 ? false : undefined }), { connections: 1 })
    expect(r.sha).toBe(sha256(data))
    expect(r.asks.map((a) => a.start > 10 * MiB)).toEqual([false, true, true])
  })
  it('a link that has run out: asked twice and once for the whole file, and the part is there for another try', async () => {
    const r = await run(randomBytes(16 * MiB), (q) => (q.n === 1 ? { cut: 12 * MiB } : { status: 403 }), { connections: 1, tuning: { stateIntervalMs: 60_000 } })
    expect(r).toMatchObject({ code: 'link-expired', files: ['film.mp4.part'] })
    expect(r.asks.map((a) => a.range?.replace(/\d{3,}/, 'n'))).toEqual(['bytes=0-', expect.stringMatching(/^bytes=n-/), expect.stringMatching(/^bytes=n-/), undefined])
    expect(Number(r.rec.lastState()?.downloaded)).toBeGreaterThan(10 * MiB)
  })
  it('byte ranges stop working and the whole file is refused too: what is there is still claimed', async () => {
    const data = randomBytes(40 * MiB)
    const r = await run(data, (q) => (q.n <= 2 ? { cut: 12 * MiB } : q.range ? { ranges: false } : { status: 404 }), { connections: 2, tuning: { stateIntervalMs: 60_000 } })
    expect(r).toMatchObject({ code: 'link-expired', files: ['film.mp4.part'] })
    expect(Number(r.rec.lastState()?.downloaded)).toBeGreaterThan(20 * MiB)
  })
})

it('no connection is left open when the download ends before it begins', async () => {
  // Refused for its type once the name is known: the answer is already on its way.
  const r = await run(randomBytes(8 * MiB), () => ({ rate: MiB }), { path: '/kur.exe', request: { source: 'api' } })
  expect(r).toMatchObject({ code: 'blocked-type', files: [] })
})

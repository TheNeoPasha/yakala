/**
 * DownloadManager.take: a download the browser is running is taken over only once Yakala has its first bytes.
 * Whatever goes wrong before that leaves no trace, because the browser keeps its download then.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { TakeOutcome } from '../../src/main/contracts'
import type { DownloadProgress, DownloadRequest } from '../../src/shared/types'
import { makeHarness, makeTempDir, removeDir, sleep, waitFor, type FakeTask, type Harness } from './fakes'

/** A folder that takes its time: creating one waits for this. */
const slow = vi.hoisted(() => ({ folder: undefined as Promise<void> | undefined }))
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  const mkdir = async (...a: Parameters<typeof fs.mkdir>): Promise<string | undefined> => (await slow.folder, fs.mkdir(...a))
  return { ...fs, mkdir }
})

const SIZE = 50 * 1024 * 1024
const cookie = { name: 'sid', value: 'x', domain: 'files.example', path: '/', secure: true, httpOnly: true }
let base: string
let h: Harness
beforeAll(async () => {
  base = await makeTempDir('take')
})
afterEach(async () => {
  await h.manager.dispose()
})
afterAll(async () => {
  await removeDir(base)
})

let seq = 0
async function harness(opts: Parameters<typeof makeHarness>[1] = {}): Promise<void> {
  const dir = join(base, `h${++seq}`)
  await mkdir(dir)
  h = await makeHarness(dir, { ...opts, tuning: { takeTimeoutMs: 300, ...opts.tuning } })
}
const request = (over: Partial<DownloadRequest> = {}): DownloadRequest => ({
  url: `https://files.example/get/${seq}/big.zip`,
  finalUrl: 'https://cdn.example/big.zip?sig=1',
  kind: 'file',
  source: 'extension',
  title: 'big.zip',
  expectedSize: SIZE,
  cookies: [cookie],
  ...over
})
const started = async (n = 1): Promise<FakeTask> => {
  await waitFor(() => h.engine.tasks.length === n, 2000, 'the engine was started')
  return h.engine.tasks[n - 1]
}
/** What the engine reports while bytes come. */
const running = (over: Partial<DownloadProgress> = {}): DownloadProgress => ({ downloadedBytes: 10, totalBytes: SIZE, connections: 4, ...over })
const idOf = (r: TakeOutcome): string | undefined => (r.ok ? r.item.id : undefined)
/** Nothing of a refused offer is to be seen anywhere. */
const noTrace = (): void => {
  expect(h.manager.list()).toEqual([])
  expect(h.events).toEqual({ items: [], removed: [], completed: [], failed: [] })
}

describe('taken', () => {
  it('when the first bytes arrive: then it is a running download like any other', async () => {
    await harness()
    const answer = h.manager.take(request())
    const task = await started()
    expect(h.manager.list(), 'not in the list before that').toEqual([])
    expect(task.item.request).toMatchObject({ url: request().url, finalUrl: 'https://cdn.example/big.zip?sig=1', qualityId: 'file' })
    expect(task.ctx.cookies).toEqual([expect.objectContaining({ name: 'sid' })])
    task.cb.onMeta({ filePath: 'C:\\x\\big.zip', ext: 'zip', title: 'big.zip' })
    task.cb.onEngineState({ engine: 'http', downloaded: 0 })
    task.progress(0, SIZE)
    await sleep(20)
    expect(h.manager.list(), 'headers alone are no bytes').toEqual([])
    task.progress(1000, SIZE)
    const r = await answer
    expect(r).toMatchObject({ ok: true, duplicate: false, item: { status: 'downloading', title: 'big.zip', ext: 'zip', progress: { downloadedBytes: 1000, totalBytes: SIZE } } })
    expect(h.manager.list()).toHaveLength(1)
    expect(h.manager.get(task.item.id)!.engineState).toEqual({ engine: 'http', downloaded: 0 })
    // From now on its reports go the usual way, and so does its end.
    task.progress(2000, SIZE)
    expect(h.manager.get(task.item.id)!.progress.downloadedBytes).toBe(2000)
    task.complete()
    await waitFor(() => h.events.completed.length === 1)
    expect(h.manager.get(task.item.id)!.status).toBe('completed')
  })

  it('a file so small that it is finished at once', async () => {
    await harness()
    const answer = h.manager.take(request({ expectedSize: undefined }))
    ;(await started()).complete()
    expect(await answer).toMatchObject({ ok: true })
    await waitFor(() => h.events.completed.length === 1)
    expect(h.manager.list()).toHaveLength(1)
  })

  it('at once, also when all places of the queue are taken', async () => {
    await harness({ settings: { maxConcurrent: 1 } })
    await h.manager.add([{ url: 'https://a.example/1.zip', kind: 'file', source: 'app' }, { url: 'https://a.example/2.zip', kind: 'file', source: 'app' }])
    await started()
    const answer = h.manager.take(request())
    const task = await started(2)
    task.progress(1, SIZE)
    expect(await answer).toMatchObject({ ok: true })
    // … and the queue waits until the places are free again.
    h.engine.tasks[0].complete()
    await sleep(50)
    expect(h.engine.tasks).toHaveLength(2)
    task.complete()
    await started(3)
  })

  it('pausing and resuming it: with its cookies, and what is saved has no signed address', async () => {
    await harness()
    const answer = h.manager.take(request())
    const task = await started()
    task.progress(1, SIZE)
    const id = ((await answer) as { item: { id: string } }).item.id
    await h.manager.pause([id])
    expect(h.manager.get(id)!.status).toBe('paused')
    await h.manager.resume([id])
    const again = await started(2)
    expect(again.item.engineState).toEqual({ resumeFrom: 42 })
    expect(again.ctx.cookies).toEqual([expect.objectContaining({ name: 'sid' })])
    await h.manager.dispose()
    const saved = await readFile(h.storePath, 'utf8')
    expect(saved).toContain(request().url)
    expect(saved).not.toContain('sig=1')
    expect(saved).not.toContain('"sid"')
  })

  it('the same file is running already: that one, and nothing is started', async () => {
    await harness()
    const first = h.manager.take(request())
    ;(await started()).cb.onProgress(running())
    const a = await first
    const b = await h.manager.take(request())
    expect(b).toMatchObject({ ok: true, duplicate: true, item: { id: idOf(a) } })
    expect(h.engine.tasks).toHaveLength(1)
  })

  it('clicked twice, or offered again because the answer got lost: one download, one answer for both', async () => {
    await harness()
    const answers = [h.manager.take(request()), h.manager.take(request())]
    const task = await started()
    await sleep(20)
    task.complete(undefined, SIZE) // … also when it is finished by then
    const [a, b] = await Promise.all([answers[0], answers[1]])
    expect([a, b]).toMatchObject([{ ok: true, duplicate: false }, { ok: true, duplicate: true, item: { id: idOf(a) } }])
    expect(h.engine.tasks).toHaveLength(1)
    expect(h.manager.list()).toHaveLength(1)
  })

  it('it is in the saved list before the browser hears of it: a crash right then loses nothing', async () => {
    await harness({ tuning: { storeDebounceMs: 60_000, storeProgressDebounceMs: 60_000 } })
    const answer = h.manager.take(request())
    ;(await started()).cb.onProgress(running())
    const id = idOf(await answer)
    expect(JSON.parse(await readFile(h.storePath, 'utf8'))).toMatchObject({ items: [{ id, status: 'downloading' }] })
  })
})

describe('refused, without a trace', () => {
  it('the engine fails: with its reason', async () => {
    await harness()
    const answer = h.manager.take(request())
    ;(await started()).fail('browser-check', 'a check page')
    expect(await answer).toEqual({ ok: false, error: expect.objectContaining({ code: 'browser-check' }) })
    noTrace()
  })

  it('the connection breaks before a byte came: its part goes as well', async () => {
    await harness()
    const answer = h.manager.take(request())
    const task = await started()
    task.cb.onEngineState({ engine: 'http', partPath: 'big.zip.part' })
    task.fail('network')
    expect(await answer).toMatchObject({ ok: false, error: { code: 'network' } })
    expect(h.engine.discarded).toEqual([expect.objectContaining({ id: task.item.id, engineState: { engine: 'http', partPath: 'big.zip.part' } })])
    noTrace()
  })

  it('no bytes in time: canceled', async () => {
    await harness()
    const answer = h.manager.take(request())
    const task = await started()
    task.progress(0, SIZE)
    expect(await answer).toMatchObject({ ok: false, error: { code: 'network' } })
    expect(task.cancelCalls).toBe(1)
    noTrace()
  })

  it('another size than the browser’s: canceled before a byte counts', async () => {
    await harness()
    const answer = h.manager.take(request())
    const task = await started()
    task.progress(0, 500_000)
    expect(await answer).toMatchObject({ ok: false, error: { code: 'not-a-file' } })
    expect(task.cancelCalls).toBe(1)
    noTrace()
  })

  it.each([
    ['after it said so', true],
    ['without a word before', false]
  ])('… also when that other file was finished already, %s: it goes', async (_when, said) => {
    await harness()
    const answer = h.manager.take(request())
    const task = await started()
    const file = join(h.dir, 'other.zip')
    await writeFile(file, 'x')
    if (said) task.progress(0, 500_000)
    task.complete(file, 500_000)
    expect(await answer).toMatchObject({ ok: false, error: { code: 'not-a-file' } })
    expect(existsSync(file)).toBe(false)
    noTrace()
  })

  it('the server does not say how large it is, though the browser knows: another answer than the browser’s', async () => {
    await harness()
    const answer = h.manager.take(request())
    ;(await started()).progress(1000)
    expect(await answer).toMatchObject({ ok: false, error: { code: 'not-a-file' } })
    noTrace()
  })

  it('clicked twice: asked once, refused for both', async () => {
    await harness()
    const answers = Promise.all([h.manager.take(request()), h.manager.take(request())])
    ;(await started()).fail('browser-check')
    const refused = { ok: false, error: expect.objectContaining({ code: 'browser-check' }) }
    expect(await answers).toEqual([refused, refused])
    expect(h.engine.tasks).toHaveLength(1)
    noTrace()
  })

  it('the same address gives two files at a time: the browser keeps the second', async () => {
    await harness()
    const one = h.manager.take(request())
    const two = h.manager.take(request({ expectedSize: SIZE + 1 }))
    ;(await started()).cb.onProgress(running())
    expect([await one, await two]).toMatchObject([{ ok: true }, { ok: false }])
    expect(await h.manager.take(request({ expectedSize: SIZE + 1 })), 'also later').toMatchObject({ ok: false })
    expect(h.engine.tasks).toHaveLength(1)
  })

  it.each([
    ['waits for the server', { connections: 0 }],
    ['has got nothing for a while', { speed: 0 }]
  ])('it runs already, but %s: that one may never get the file', async (_what, over) => {
    await harness()
    const first = h.manager.take(request())
    const task = await started()
    task.cb.onProgress(running())
    const id = idOf(await first)!
    task.cb.onProgress(running(over))
    expect(await h.manager.take(request())).toMatchObject({ ok: false })
    expect(h.manager.get(id)!.status).toBe('downloading')
    expect(h.engine.tasks).toHaveLength(1)
  })

  it('the folder takes too long (a drive that has to wake up): nothing is started', async () => {
    await harness()
    let wake!: () => void
    slow.folder = new Promise((r) => (wake = r))
    try {
      expect(await h.manager.take(request())).toMatchObject({ ok: false, error: { code: 'network' } })
    } finally {
      wake()
      slow.folder = undefined
    }
    await sleep(20)
    expect(h.engine.tasks).toHaveLength(0)
    noTrace()
  })

  it('a download that does not stop when it is told to: the answer comes all the same', async () => {
    await harness({ tuning: { stopTimeoutMs: 50 } })
    h.engine.hangOnStop = true
    const answer = h.manager.take(request())
    const task = await started()
    expect(await answer).toMatchObject({ ok: false, error: { code: 'network' } })
    expect(task.cancelCalls).toBe(1)
    noTrace()
    // Its part goes when it stops after all.
    task.cb.onEngineState({ engine: 'http', partPath: 'big.zip.part' })
    task.fail('canceled')
    await waitFor(() => h.engine.discarded.length === 1)
  })

  it('it waits in the list, or is paused: else nothing would run for the person', async () => {
    await harness()
    const [item] = await h.manager.add([{ ...request({ cookies: undefined, finalUrl: undefined }), startPaused: true }])
    expect(await h.manager.take(request())).toMatchObject({ ok: false })
    expect(h.manager.get(item.id)!.status).toBe('paused')
    expect(h.engine.tasks).toHaveLength(0)
  })

  it('no file, no link', async () => {
    await harness()
    expect(await h.manager.take(request({ kind: 'media' }))).toMatchObject({ ok: false, error: { code: 'unsupported' } })
    expect(await h.manager.take(request({ url: 'javascript:alert(1)' }))).toMatchObject({ ok: false, error: { code: 'invalid-url' } })
    expect(h.engine.tasks).toHaveLength(0)
  })

  it.each([
    ['before a byte came', 0],
    ['in the moment the first bytes come', 1]
  ])('Yakala is closed %s: it waits until nothing of it is left', async (_when, bytes) => {
    await harness({ tuning: { takeTimeoutMs: 60_000 } })
    h.engine.hangOnStop = true
    const answer = h.manager.take(request())
    const task = await started()
    task.cb.onEngineState({ engine: 'http', partPath: 'big.zip.part' })
    if (bytes) task.progress(bytes, SIZE)
    let closed = false
    const closing = h.manager.dispose().then(() => (closed = true))
    await waitFor(() => task.cancelCalls === 1)
    await sleep(50)
    expect(closed, 'the download has not stopped yet').toBe(false)
    task.fail('canceled')
    await closing
    expect(h.engine.discarded).toHaveLength(1)
    expect(await answer).toMatchObject({ ok: false, error: { code: 'network' } })
    expect(await h.manager.take(request()), 'and takes nothing more').toMatchObject({ ok: false })
    noTrace()
  })
})

describe('a site that complains about the person’s own session', () => {
  it('is not asked again by itself; without a session it is, twice', async () => {
    await harness()
    const media = { kind: 'media' as const, qualityId: 'best', source: 'extension' as const }
    const [own] = await h.manager.add([{ url: 'https://video.example/1', ...media, cookies: [{ ...cookie, domain: 'video.example' }] }])
    ;(await started()).fail('rate-limited')
    await waitFor(() => h.events.failed.length === 1)
    expect(h.manager.get(own.id)).toMatchObject({ status: 'failed', error: { code: 'rate-limited' } })
    await sleep(120)
    expect(h.engine.tasks).toHaveLength(1)
    const [plain] = await h.manager.add([{ url: 'https://video.example/2', ...media }])
    for (const n of [2, 3, 4]) (await started(n)).fail('rate-limited')
    await waitFor(() => h.manager.get(plain.id)!.status === 'failed')
    expect(h.engine.tasks).toHaveLength(4)
  })

  it('a file is tried again twice, also with the session: there it is about connections', async () => {
    await harness()
    const [file] = await h.manager.add([{ url: 'https://files.example/film.zip', kind: 'file', source: 'extension', cookies: [{ ...cookie, domain: 'files.example' }] }])
    for (const n of [1, 2, 3]) (await started(n)).fail('rate-limited')
    await waitFor(() => h.manager.get(file.id)!.status === 'failed')
    expect(h.engine.tasks).toHaveLength(3)
  })
})

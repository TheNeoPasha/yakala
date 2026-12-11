/**
 * Several downloads with one file name, with the real list: none writes to another one's unfinished file or deletes it, also when its
 * own is gone (a page came instead of the file, canceled, deleted in the folder). And a few words instead of the file never replace
 * what is there of it.
 */
import { afterAll, beforeAll, expect, it } from 'vitest'
import { mkdir, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { createHttpEngineWith } from '../../src/main/engine/http'
import type { Engine } from '../../src/main/contracts'
import { nullLogger } from '../../src/main/util/logger'
import { makeHarness, makeTempDir, removeDir, waitFor } from '../core/fakes'
import { serve, type Answer, type Ask } from './serve'

const MiB = 1024 * 1024
const PAGE = Buffer.from(`<!doctype html><html><title>Sign in</title>${'x'.repeat(3000)}`)
const page: Answer = { data: PAGE, type: 'application/octet-stream' }
const file = (what: string, mib = 12): Buffer => Buffer.alloc(mib * MiB, what)

let root: string
beforeAll(async () => void (root = await makeTempDir('same-name')))
afterAll(() => removeDir(root))

let dirs = 0
async function setup(decide: (q: Ask) => Answer) {
  const site = await serve(Buffer.alloc(0), decide)
  const http = createHttpEngineWith({ log: nullLogger, tempDir: '' }, { retryDelaysMs: [30, 60, 90], stateIntervalMs: 60 })
  const st = { state: 'ready' as const, components: [] }
  const engine: Engine = {
    init: async () => st,
    getStatus: () => st,
    update: async () => st,
    probe: async () => ({ type: 'error', error: { code: 'unsupported', message: '' } }),
    start: (i, c, cb) => http.start(i, c, cb),
    discard: (i, others) => http.discard(i, others),
    dispose: () => http.dispose()
  }
  const dir = join(root, String(++dirs))
  await mkdir(dir)
  const { manager } = await makeHarness(dir, { engine, storePath: join(dir, 'downloads.json'), settings: { connections: 4, maxConcurrent: 3, downloadDir: dir } })
  return {
    manager,
    add: async (path: string) => (await manager.add([{ url: site.origin + path, kind: 'file', source: 'app' }]))[0].id,
    over: (id: string) => waitFor(() => ['completed', 'failed'].includes(manager.get(id)!.status), 40_000),
    got: (id: string, mib: number) => waitFor(() => (manager.get(id)?.progress.downloadedBytes ?? 0) > mib * MiB, 20_000),
    list: async () => (await readdir(dir)).filter((n) => !n.startsWith('downloads.json')).sort(),
    remove: (name: string) => rm(join(dir, name)),
    /** What has become of a download, in one line. */
    async end(id: string, data: Buffer): Promise<string> {
      const it = manager.get(id)!
      if (it.status !== 'completed') return `${it.status}: ${it.error?.message}`
      const got = await readFile(it.filePath!)
      return `${it.filePath!.slice(dir.length + 1)} ${got.equals(data) ? 'right' : `WRONG, ${got.length} bytes`}`
    },
    async close() {
      await manager.dispose()
      await site.close()
    }
  }
}

it('a page came instead of three files with one name; after signing in each gets a file of its own', async () => {
  let signedIn = false
  const files = [1, 2, 3].map((n) => file(String(n), 7 + n))
  const t = await setup((q) => {
    const n = Number(q.query.get('id'))
    return signedIn ? { data: files[n - 1], rate: (4 - n) * MiB } : page
  })
  const ids: string[] = []
  for (const n of [1, 2, 3]) {
    ids.push(await t.add(`/get/video.mp4?id=${n}`))
    await t.over(ids[n - 1])
    expect(t.manager.get(ids[n - 1])!.error?.code).toBe('not-a-file')
  }
  expect(await t.list()).toEqual([])
  signedIn = true
  await t.manager.retry(ids)
  for (const id of ids) await t.over(id)
  const ends = await Promise.all(ids.map((id, i) => t.end(id, files[i])))
  await t.close()
  expect(ends.map((e) => e.split(' ').at(-1))).toEqual(['right', 'right', 'right'])
})

it('the row for which a page came is cleared while another download with that name runs', async () => {
  const data = file('1')
  const t = await setup((q) => (q.path.startsWith('/a/') ? page : { data, rate: 2 * MiB }))
  await t.over(await t.add('/a/video.mp4'))
  const b = await t.add('/b/video.mp4')
  await t.got(b, 4)
  await t.manager.clearFinished()
  expect(await t.list()).toEqual(['video.mp4.part'])
  await t.over(b)
  expect(await t.end(b, data)).toBe('video.mp4 right')
  await t.close()
})

it('canceled, a new link with that name, the old one tried again in vain and cleared', async () => {
  const data = file('1')
  let gone = false
  const t = await setup((q) => (gone && q.path.startsWith('/old') ? { status: 404 } : { data, rate: 2 * MiB }))
  const a = await t.add('/old/video.mp4')
  await t.got(a, 1)
  await t.manager.cancel([a])
  gone = true
  const b = await t.add('/new/video.mp4')
  await t.got(b, 4)
  await t.manager.retry([a])
  await t.over(a)
  await t.manager.clearFinished()
  await t.over(b)
  expect(await t.end(b, data)).toBe('video.mp4 right')
  await t.close()
})

// Its unfinished file was deleted in the folder, and another download got the name.
it.each([
  ['goes on', async (m: Awaited<ReturnType<typeof setup>>['manager'], id: string) => void (await m.resume([id]))],
  ['is removed', async (m: Awaited<ReturnType<typeof setup>>['manager'], id: string) => void (await m.remove([id]))]
])('a paused download whose file is another one’s by now %s', async (how, act) => {
  const [first, second] = [file('1', 10), file('2')]
  const t = await setup((q) => ({ data: q.path.startsWith('/a/') ? first : second, rate: 2 * MiB, validators: { etag: `"${q.path}"` } }))
  // The second one was added first: what counts is who made the file, not the place in the list.
  const b = await t.add('/b/video.mp4')
  await t.got(b, 0)
  await t.manager.cancel([b])
  const a = await t.add('/a/video.mp4')
  await t.got(a, 3)
  await t.manager.pause([a])
  expect(await t.list()).toEqual(['video.mp4.part'])
  await t.remove('video.mp4.part')
  await t.manager.retry([b])
  await t.got(b, 3)
  // In the middle, and once more with both at rest.
  await act(t.manager, a)
  await t.got(b, 5)
  await t.manager.pause([b])
  expect(await t.list()).toContain('video.mp4.part')
  await t.manager.resume([b])
  await t.over(b)
  expect(await t.end(b, second)).toBe('video.mp4 right')
  if (how === 'goes on') {
    await t.over(a)
    expect(await t.end(a, first)).toBe('video (2).mp4 right')
  }
  await t.close()
})

it.each(['application/json', 'text/plain', 'text/html'])('a paused film goes on, and the site only says why not, with 200 and as %s', async (type) => {
  const data = file('1')
  let no = false
  const t = await setup(() => (no ? { status: 200, type, body: '{"error":"session expired"}' } : { data, rate: 2 * MiB, validators: { etag: '"a"' } }))
  const id = await t.add('/film.mp4')
  await t.got(id, 4)
  await t.manager.pause([id])
  no = true
  await t.manager.resume([id])
  await t.over(id)
  expect(t.manager.get(id)).toMatchObject({ status: 'failed', error: { code: 'not-a-file' } })
  expect(await t.list()).toEqual(['film.mp4.part'])
  no = false
  await t.manager.retry([id])
  await t.over(id)
  expect(await t.end(id, data)).toBe('film.mp4 right')
  await t.close()
})

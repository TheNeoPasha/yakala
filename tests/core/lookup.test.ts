/**
 * manager.hasUrl(): the clipboard watcher's "already in the list?" check without list(), which
 * sorts and deep-copies every item.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomBytes, randomUUID } from 'node:crypto'
import type { DownloadItem } from '../../src/shared/types'
import { makeHarness, makeTempDir, removeDir, waitFor, type Harness } from './fakes'

let base: string
const open: Harness[] = []

beforeAll(async () => {
  base = await makeTempDir('lookup')
})

afterEach(async () => {
  for (const h of open.splice(0)) await h.manager.dispose()
})

afterAll(async () => {
  await removeDir(base)
})

async function harness(storePath?: string): Promise<Harness> {
  const dir = join(base, randomBytes(3).toString('hex'))
  await mkdir(dir, { recursive: true })
  const h = await makeHarness(dir, { storePath })
  open.push(h)
  return h
}

describe('manager.hasUrl', () => {
  it('finds links by URL and by the page URL a probe moved aside; ignores failed and canceled', async () => {
    const h = await harness()
    h.engine.probeImpl = async () => ({
      type: 'video',
      info: { url: 'https://www.youtube.com/watch?v=abc', id: 'abc', title: 'T', extractor: 'Youtube', site: 'YouTube', qualities: [], formats: [], subtitles: [] }
    })
    const [probed] = await h.manager.add([{ url: 'https://youtu.be/abc', source: 'clipboard' }])
    await waitFor(() => h.manager.get(probed.id)?.request.pageUrl === 'https://youtu.be/abc')
    expect(h.manager.hasUrl?.('https://youtu.be/abc')).toBe(true)
    expect(h.manager.hasUrl?.('https://www.youtube.com/watch?v=abc')).toBe(true)
    expect(h.manager.hasUrl?.('https://www.youtube.com/watch?v=other')).toBe(false)

    const [file] = await h.manager.add([{ url: 'https://files.example/a.mp4', kind: 'file', source: 'app' }])
    await waitFor(() => h.engine.tasks.some((t) => t.item.id === file.id))
    h.engine.last(file.id)!.fail('not-found')
    await waitFor(() => h.manager.get(file.id)?.status === 'failed')
    expect(h.manager.hasUrl?.('https://files.example/a.mp4')).toBe(false)

    // A row of a post with several videos: the post's own link is in the list too.
    const post = 'https://www.instagram.com/p/X/'
    const [second] = await h.manager.add([{ url: `${post}#yakala-video=2:abc`, kind: 'media', title: 'Second', qualityId: 'best', source: 'app' }])
    expect([h.manager.hasUrl?.(post), h.manager.hasUrl?.('https://www.instagram.com/p/Y/')]).toEqual([true, false])
    // The engine gets the row's link as it is: which video it is stands in it (engine/ytdlp/playlist.ts).
    await waitFor(() => h.engine.tasks.some((t) => t.item.id === second.id))
    expect(h.engine.tasks.find((t) => t.item.id === second.id)?.item.request.url).toBe(`${post}#yakala-video=2:abc`)
  })

  it('stays cheap with thousands of items', async () => {
    const dir = join(base, `big-${randomBytes(3).toString('hex')}`)
    await mkdir(dir, { recursive: true })
    const storePath = join(dir, 'downloads.json')
    const now = Date.now()
    const items: DownloadItem[] = Array.from({ length: 3000 }, (_, i) => ({
      id: randomUUID(),
      kind: 'media',
      status: 'completed',
      request: { url: `https://www.youtube.com/watch?v=${i}`, source: 'app', title: `Video ${i}`, headers: { Referer: 'https://www.youtube.com/' } },
      title: `Video ${i} — Çağrı`,
      outputDir: dir,
      progress: { downloadedBytes: 1, totalBytes: 1, percent: 100 },
      createdAt: now - i,
      updatedAt: now - i,
      completedAt: now - i
    }))
    await writeFile(storePath, JSON.stringify({ version: 1, items }))
    const h = await harness(storePath)
    expect(h.manager.list()).toHaveLength(3000)
    const t0 = performance.now()
    for (let i = 0; i < 100; i++) h.manager.hasUrl?.('https://www.youtube.com/watch?v=not-there')
    const lookup = (performance.now() - t0) / 100
    const t1 = performance.now()
    h.manager.list()
    const list = performance.now() - t1
    console.log(`hasUrl ${lookup.toFixed(3)} ms vs list() ${list.toFixed(1)} ms for 3000 items`)
    expect(h.manager.hasUrl?.('https://www.youtube.com/watch?v=2999')).toBe(true)
    expect(lookup).toBeLessThan(list / 5)
  })
})

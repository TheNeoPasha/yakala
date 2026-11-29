/**
 * The duplicate guard across a restart: asking for a download that was interrupted when Yakala
 * quit returns that download instead of starting a second one. The probe rewrites the stored
 * request (page link → media link, the chosen row's selector, "file" for a file), so the key taken
 * from what was asked is saved with the item (DownloadItem.dedupeKey). The real store writes it and
 * reads it back: these tests go through it, from the file on disk to the next session.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { DownloadItem, DownloadRequest, ProbeResult } from '../../src/shared/types'
import { makeHarness, makeTempDir, removeDir, waitFor, type Harness } from './fakes'

let base: string
const open: Harness[] = []

beforeAll(async () => {
  base = await makeTempDir('restart-key')
})

afterEach(async () => {
  for (const h of open.splice(0)) await h.manager.dispose()
})

afterAll(async () => {
  await removeDir(base)
})

async function folder(): Promise<string> {
  const dir = join(base, randomBytes(3).toString('hex'))
  await mkdir(dir, { recursive: true })
  return dir
}

/** What an AI connection sends for "download this video into <outputDir>". */
const asked = (outputDir: string, url = 'https://www.youtube.com/watch?v=abc'): DownloadRequest => ({
  url,
  qualityId: 'compat-best',
  noPlaylist: true,
  source: 'api',
  outputDir
})

const video: ProbeResult = {
  type: 'video',
  info: {
    url: 'https://cdn.example/abc/master.m3u8',
    webpageUrl: 'https://www.youtube.com/watch?v=abc',
    id: 'abc',
    title: 'Klip',
    extractor: 'Youtube',
    site: 'YouTube',
    qualities: [
      { id: 'compat-best', kind: 'video', label: '720p', detail: 'H.264 · AAC', height: 720, ext: 'mp4', lossless: true, compatible: true, formatSelector: '136+140/b' }
    ],
    formats: [],
    subtitles: []
  }
}

/** Runs one session until the download is under way, then quits the app (which pauses it). */
async function interrupted(dir: string, req: DownloadRequest, probe: ProbeResult): Promise<DownloadItem> {
  const h = await makeHarness(dir)
  h.engine.probeImpl = async () => probe
  const [item] = await h.manager.add([req])
  await waitFor(() => h.manager.get(item.id)?.status === 'downloading', 5000, 'downloading')
  const stored = h.manager.get(item.id)!
  await h.manager.dispose()
  return stored
}

describe('asking again after Yakala restarted', () => {
  it('a video: the interrupted download is found although the probe rewrote its request', async () => {
    const dir = await folder()
    const req = asked(join(dir, 'Kurgu'))
    const before = await interrupted(dir, req, video)
    // What the probe made of the request: it no longer looks like what was asked.
    expect(before.request).toMatchObject({ url: 'https://cdn.example/abc/master.m3u8', pageUrl: req.url, formatSelector: '136+140/b' })
    const saved = JSON.parse(await readFile(join(dir, 'downloads.json'), 'utf8')) as { items: Array<Record<string, unknown>> }
    expect(saved.items[0].dedupeKey).toEqual(expect.any(String))

    const h = await makeHarness(dir)
    open.push(h)
    expect(h.manager.get(before.id)?.status).toBe('paused')
    const [again] = await h.manager.add([req])
    expect(again.id).toBe(before.id)
    expect(h.manager.list()).toHaveLength(1)
    expect(h.engine.tasks).toHaveLength(0)
  })

  it('a link that is a file itself (its quality became "file")', async () => {
    const dir = await folder()
    const req = asked(join(dir, 'Kurgu'), 'https://files.example/klip.mp4')
    const file: ProbeResult = { type: 'file', file: { url: req.url, filename: 'klip.mp4', size: 1000, resumable: true } }
    const before = await interrupted(dir, req, file)
    expect(before.request).toMatchObject({ kind: 'file', qualityId: 'file' })

    const h = await makeHarness(dir)
    open.push(h)
    const [again] = await h.manager.add([req])
    expect(again.id).toBe(before.id)
    expect(h.manager.list()).toHaveLength(1)
  })

  it('a list saved before the key was kept: an item whose request the probe never touched is still found', async () => {
    const dir = await folder()
    const out = join(dir, 'Kurgu')
    const req: DownloadRequest = { url: 'https://example.com/v/1', kind: 'media', qualityId: 'best', source: 'app', outputDir: out }
    const old: DownloadItem = {
      id: 'saved-before',
      kind: 'media',
      status: 'paused',
      request: req,
      title: 'Eski',
      outputDir: out,
      progress: { downloadedBytes: 10 },
      createdAt: 1000,
      updatedAt: 1000
    }
    await writeFile(join(dir, 'downloads.json'), JSON.stringify({ version: 1, items: [old] }))
    const h = await makeHarness(dir)
    open.push(h)
    const [again] = await h.manager.add([{ ...req, outputDir: `${out}\\` }])
    expect(again.id).toBe('saved-before')
  })
})

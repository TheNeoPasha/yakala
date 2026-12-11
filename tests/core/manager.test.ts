import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { CookieRecord, DownloadItem, DownloadRequest, ProbeResult } from '../../src/shared/types'
import { FakeEngine, makeHarness, makeTempDir, removeDir, sleep, waitFor, type Harness } from './fakes'

let base: string
const open: Harness[] = []

beforeAll(async () => {
  base = await makeTempDir('manager')
})

afterEach(async () => {
  for (const h of open.splice(0)) await h.manager.dispose()
})

afterAll(async () => {
  await removeDir(base)
})

async function harness(opts: Parameters<typeof makeHarness>[1] = {}): Promise<Harness> {
  const dir = join(base, randomBytes(3).toString('hex'))
  await mkdir(dir, { recursive: true })
  const h = await makeHarness(dir, opts)
  open.push(h)
  return h
}

const fileReq = (n: number, extra: Partial<DownloadRequest> = {}): DownloadRequest => ({
  url: `https://files.example/f${n}.bin`,
  kind: 'file',
  source: 'app',
  ...extra
})

const cookie = (value: string): CookieRecord => ({ name: 'sid', value, domain: 'files.example', path: '/', secure: true, httpOnly: true })

describe('queue', () => {
  it('starts queued items oldest first within maxConcurrent; list is newest first', async () => {
    const h = await harness({ settings: { maxConcurrent: 2 } })
    const items = await h.manager.add([1, 2, 3, 4, 5].map((n) => fileReq(n)))
    await waitFor(() => h.engine.tasks.length === 2)
    expect(h.engine.tasks.map((t) => t.item.id)).toEqual([items[0].id, items[1].id])
    await sleep(30)
    expect(h.engine.tasks).toHaveLength(2)
    h.engine.tasks[0].complete()
    await waitFor(() => h.engine.tasks.length === 3)
    expect(h.engine.tasks[2].item.id).toBe(items[2].id)
    expect(h.manager.get(items[0].id)?.status).toBe('completed')
    expect(h.manager.list().map((i) => i.id)).toEqual([...items].reverse().map((i) => i.id))
    // a later add is still behind the older queued items
    await sleep(5)
    const [late] = await h.manager.add([fileReq(9)])
    h.engine.tasks[1].complete()
    await waitFor(() => h.engine.tasks.length === 4)
    expect(h.engine.tasks[3].item.id).toBe(items[3].id)
    expect(h.manager.get(late.id)?.status).toBe('queued')
  })

  it('applies maxConcurrent changes live (raise starts more, lower lets running ones finish)', async () => {
    const h = await harness({ settings: { maxConcurrent: 1 } })
    await h.manager.add([1, 2, 3, 4].map((n) => fileReq(n)))
    await waitFor(() => h.engine.tasks.length === 1)
    h.settings.update({ maxConcurrent: 3 })
    await waitFor(() => h.engine.running().length === 3)
    h.settings.update({ maxConcurrent: 1 })
    await sleep(30)
    expect(h.engine.running()).toHaveLength(3)
    h.engine.tasks[0].complete()
    h.engine.tasks[1].complete()
    await sleep(30)
    expect(h.engine.tasks).toHaveLength(3)
    h.engine.tasks[2].complete()
    await waitFor(() => h.engine.tasks.length === 4)
  })

  it('uses settings.defaultQuality (ask → best), startPaused, explicit folders and playlist names', async () => {
    const h = await harness({ settings: { defaultQuality: 'h720' } })
    const custom = join(h.dir, 'Özel Klasör ğüşiöç')
    const [a, b, c] = await h.manager.add([
      { url: 'https://v.example/q', kind: 'media', source: 'app' },
      fileReq(1, { startPaused: true }),
      { url: 'https://v.example/1', kind: 'media', source: 'app', title: 'İlk Bölüm', playlist: { id: 'p', title: 'Liste', index: 3, count: 120 }, outputDir: custom }
    ])
    expect(a.request.qualityId).toBe('h720')
    expect(b.status).toBe('paused')
    expect(b.request.qualityId).toBe('file')
    expect(c.request.filename).toBe('003 - İlk Bölüm')
    expect(c.outputDir).toBe(custom)
    expect(existsSync(custom)).toBe(true)
    h.settings.update({ defaultQuality: 'ask' })
    const [d] = await h.manager.add([
      { url: 'https://v.example/2', kind: 'media', source: 'app', title: 'X: y', playlist: { id: 'p', title: 'Gezi: Türkiye', index: 1, count: 5 } }
    ])
    expect(d.request.qualityId).toBe('best')
    expect(d.outputDir).toBe(join(h.settings.get().downloadDir, 'Gezi - Türkiye'))
    expect(d.request.filename).toBe('01 - X - y')
    await sleep(20)
    expect(h.engine.tasks.find((t) => t.item.id === b.id)).toBeUndefined()
  })
})

describe('controls', () => {
  it('pause keeps engine state; resume starts again with it; completion clears it', async () => {
    const h = await harness()
    const [a] = await h.manager.add([fileReq(1)])
    await waitFor(() => h.engine.tasks.length === 1)
    const t = h.engine.tasks[0]
    t.progress(500, 1000, 100)
    await h.manager.pause([a.id])
    expect(t.pauseCalls).toBe(1)
    const paused = h.manager.get(a.id)!
    expect(paused.status).toBe('paused')
    expect(paused.engineState).toEqual({ resumeFrom: 42 })
    expect(paused.progress.downloadedBytes).toBe(500)
    expect(paused.progress.speed).toBeUndefined()
    await h.manager.resume([a.id])
    await waitFor(() => h.engine.tasks.length === 2)
    expect(h.engine.tasks[1].item.engineState).toEqual({ resumeFrom: 42 })
    h.engine.tasks[1].complete(join(h.settings.get().downloadDir, 'f1.bin'), 1000)
    await waitFor(() => h.manager.get(a.id)?.status === 'completed')
    const done = h.manager.get(a.id)!
    expect(done.engineState).toBeUndefined()
    expect(done.ext).toBe('bin')
    expect(done.progress).toMatchObject({ percent: 100, downloadedBytes: 1000, totalBytes: 1000 })
    expect(h.events.completed).toEqual([a.id])
  })

  it('pauses queued items and cancels in every state', async () => {
    const h = await harness({ settings: { maxConcurrent: 1 } })
    const [a, b, c] = await h.manager.add([fileReq(1), fileReq(2), fileReq(3)])
    await waitFor(() => h.engine.tasks.length === 1)
    await h.manager.pause([b.id])
    expect(h.manager.get(b.id)?.status).toBe('paused')
    await h.manager.cancel([a.id])
    expect(h.engine.tasks[0].cancelCalls).toBe(1)
    expect(h.manager.get(a.id)).toMatchObject({ status: 'canceled', progress: { downloadedBytes: 0 } })
    await waitFor(() => h.engine.tasks.length === 2)
    expect(h.engine.tasks[1].item.id).toBe(c.id)
    await h.manager.cancel([b.id])
    expect(h.engine.discarded.map((i) => i.id)).toContain(b.id)
    expect(h.manager.get(b.id)?.status).toBe('canceled')
    // completed items cannot be canceled
    h.engine.tasks[1].complete()
    await waitFor(() => h.manager.get(c.id)?.status === 'completed')
    await h.manager.cancel([c.id])
    expect(h.manager.get(c.id)?.status).toBe('completed')
  })

  it('retry re-queues failed items with their engine state and canceled ones without', async () => {
    const h = await harness()
    const [a, b] = await h.manager.add([fileReq(1), fileReq(2)])
    await waitFor(() => h.engine.tasks.length === 2)
    h.engine.tasks[0].cb.onEngineState({ partial: true })
    h.engine.tasks[0].fail('not-found', 'gone')
    await h.manager.cancel([b.id])
    await waitFor(() => h.manager.get(a.id)?.status === 'failed')
    expect(h.manager.get(a.id)?.error).toEqual({ code: 'not-found', message: 'gone' })
    await h.manager.retry([a.id, b.id])
    await waitFor(() => h.engine.tasks.length === 4)
    expect(h.engine.last(a.id)!.item.engineState).toEqual({ partial: true })
    expect(h.engine.last(b.id)!.item.engineState).toBeUndefined()
    expect(h.manager.get(a.id)?.error).toBeUndefined()
  })

  it('remove cancels active items, deletes completed files only inside their folder, emits onRemoved', async () => {
    const h = await harness()
    const outDir = h.settings.get().downloadDir
    const [a, b, c, d] = await h.manager.add([fileReq(1), fileReq(2), fileReq(3), fileReq(4)])
    await waitFor(() => h.engine.tasks.length === 3)
    const inside = join(outDir, 'tamam ğüş.mp4')
    await writeFile(inside, 'x')
    const elsewhere = join(h.dir, 'başka')
    await mkdir(elsewhere, { recursive: true })
    const outside = join(elsewhere, 'koru.mp4')
    await writeFile(outside, 'x')
    h.engine.last(b.id)!.complete(inside, 1)
    h.engine.last(c.id)!.complete(outside, 1)
    await waitFor(() => h.manager.get(c.id)?.status === 'completed' && h.manager.get(b.id)?.status === 'completed')
    await waitFor(() => !!h.engine.last(d.id))
    await h.manager.pause([d.id])
    await h.manager.remove([a.id, b.id, c.id, d.id], { deleteFiles: true })
    expect(h.engine.last(a.id)!.cancelCalls).toBe(1)
    expect(existsSync(inside)).toBe(false)
    expect(existsSync(outside)).toBe(true)
    expect(h.engine.discarded.map((i) => i.id)).toContain(d.id)
    expect(h.manager.list()).toEqual([])
    expect(h.events.removed.flat().sort()).toEqual([a.id, b.id, c.id, d.id].sort())
  })

  it('pauseAll / resumeAll / clearFinished / refreshFiles', async () => {
    const h = await harness({ settings: { maxConcurrent: 2 } })
    const [a, b, c, d] = await h.manager.add([fileReq(1), fileReq(2), fileReq(3), fileReq(4)])
    await waitFor(() => h.engine.tasks.length === 2)
    await h.manager.pauseAll()
    expect(h.manager.list().every((i) => i.status === 'paused')).toBe(true)
    await h.manager.resumeAll()
    await waitFor(() => h.engine.running().length === 2)
    const file = join(h.settings.get().downloadDir, 'bitti.bin')
    await writeFile(file, 'x')
    h.engine.last(a.id)!.complete(file, 1)
    h.engine.last(b.id)!.fail('not-found')
    await waitFor(() => h.manager.get(b.id)?.status === 'failed' && h.manager.get(a.id)?.status === 'completed')
    await rm(file)
    await h.manager.refreshFiles()
    expect(h.manager.get(a.id)?.fileMissing).toBe(true)
    await h.manager.clearFinished()
    expect(h.manager.list().map((i) => i.id).sort()).toEqual([c.id, d.id].sort())
    expect(h.engine.discarded.map((i) => i.id)).toContain(b.id)
  })

  // Which files of an older version belong to another download: the engine asks for that when it needs it (download.ts).
  it('the engine sees the whole list, as it is when it looks', async () => {
    const h = await harness()
    const [a, b] = await h.manager.add([fileReq(1), fileReq(2)])
    await waitFor(() => h.engine.tasks.length === 2)
    const others = h.engine.last(a.id)!.ctx.others!
    expect(others().map((i) => i.id)).toEqual([a.id, b.id])
    const [c] = await h.manager.add([fileReq(3)])
    expect(others().map((i) => i.id)).toEqual([a.id, b.id, c.id])
    await h.manager.pause([b.id])
    await waitFor(() => h.manager.get(b.id)?.status === 'paused')
    await h.manager.cancel([b.id])
    expect(h.engine.discarded.map((i) => i.id)).toEqual([b.id])
    expect(h.engine.besides).toEqual([[a.id, b.id, c.id]])
  })

  it('a finished video has the number of the pieces its site did not have, also after a restart; a whole one has none', async () => {
    const h = await harness()
    const told: Array<[string, number | undefined]> = []
    h.manager.onCompleted((i) => told.push([i.id, i.missingPieces]))
    const [a, b] = await h.manager.add([fileReq(1), fileReq(2)])
    await waitFor(() => h.engine.tasks.length === 2)
    const files = [join(h.settings.get().downloadDir, 'a.mp4'), join(h.settings.get().downloadDir, 'b.mp4')]
    for (const f of files) await writeFile(f, 'x')
    h.engine.last(a.id)!.complete(files[0], 1, 2)
    h.engine.last(b.id)!.complete(files[1], 1)
    await waitFor(() => told.length === 2)
    // The notification is made of what is told here.
    expect(told).toEqual([[a.id, 2], [b.id, undefined]])
    expect(h.manager.get(a.id)).toMatchObject({ status: 'completed', missingPieces: 2 })
    expect(h.manager.get(b.id)).not.toHaveProperty('missingPieces')
    await h.manager.dispose()
    const again = await makeHarness(h.dir, { storePath: h.storePath })
    open.push(again)
    expect(again.manager.get(a.id)).toMatchObject({ status: 'completed', missingPieces: 2 })
    expect(again.manager.get(b.id)).not.toHaveProperty('missingPieces')
  })

  it('a download that is whole this time does not keep the number of the time before, and neither does a new one of the same link', async () => {
    const dir = join(base, randomBytes(3).toString('hex'))
    await mkdir(dir, { recursive: true })
    const storePath = join(dir, 'downloads.json')
    const saved = (id: string, n: number): DownloadItem => ({
      id,
      kind: 'file',
      status: 'paused',
      request: fileReq(n, { qualityId: 'file' }),
      title: id,
      outputDir: join(dir, 'Yakala'),
      progress: { downloadedBytes: 0 },
      createdAt: n,
      updatedAt: n,
      missingPieces: 3
    })
    await writeFile(storePath, JSON.stringify({ version: 2, items: [saved('whole', 1), saved('less', 2)] }))
    const h = await makeHarness(dir, { storePath })
    open.push(h)
    await h.manager.resume(['whole', 'less'])
    await waitFor(() => h.engine.tasks.length === 2)
    h.engine.last('whole')!.complete()
    h.engine.last('less')!.complete(undefined, 1000, 1)
    await waitFor(() => h.manager.stats().completed === 2)
    expect(h.manager.get('whole')).not.toHaveProperty('missingPieces')
    expect(h.manager.get('less')?.missingPieces).toBe(1)

    // "Tekrar indir", and the same link in another quality: an item of its own.
    const [next] = await h.manager.add([fileReq(2)])
    expect(next.id).not.toBe('less')
    await waitFor(() => h.engine.tasks.length === 3)
    h.engine.last(next.id)!.complete()
    await waitFor(() => h.manager.get(next.id)?.status === 'completed')
    expect(h.manager.get(next.id)).not.toHaveProperty('missingPieces')
  })

  it('a download in progress answers a program with the key only when it is a program’s own; anyone else is answered with any', async () => {
    const h = await harness()
    const paused = { startPaused: true }
    const [ext] = await h.manager.add([fileReq(7, { ...paused, source: 'extension' })])
    // An AI app's request is not merged into the extension's (or a caller without the key's) download …
    const [mine] = await h.manager.add([fileReq(7, { ...paused, source: 'api' })])
    expect(mine.id).not.toBe(ext.id)
    // … but into its own, and the extension's request may be merged into the AI app's.
    expect((await h.manager.add([fileReq(7, { ...paused, source: 'api' })]))[0].id).toBe(mine.id)
    expect([ext.id, mine.id]).toContain((await h.manager.add([fileReq(7, { ...paused, source: 'extension' })]))[0].id)
    expect(h.manager.list()).toHaveLength(2)
  })

  it('a program’s download saved before the key (preKey, from a 1.0.3 list) is not merged into by a program with the key', async () => {
    const dir = join(base, randomBytes(3).toString('hex'))
    await mkdir(dir, { recursive: true })
    const storePath = join(dir, 'downloads.json')
    const req = fileReq(8, { source: 'api', qualityId: 'file' })
    await writeFile(
      storePath,
      JSON.stringify({
        version: 1,
        items: [{ id: 'old', kind: 'file', status: 'paused', request: req, title: 'Eski', outputDir: join(dir, 'Yakala'), progress: { downloadedBytes: 0 }, createdAt: 1, updatedAt: 1 }]
      })
    )
    const h = await makeHarness(dir, { storePath })
    open.push(h)
    expect(h.manager.get('old')?.preKey).toBe(true)
    const [fresh] = await h.manager.add([{ ...req, startPaused: true }])
    expect(fresh.id).not.toBe('old')
    // The person's own request (the window) may still be merged into it.
    expect((await h.manager.add([{ ...req, source: 'app', startPaused: true }]))[0].id).toBe('old')
  })

  it('refreshFiles with ids looks only at those downloads (a share that is offline can make each look slow)', async () => {
    const h = await harness({ settings: { maxConcurrent: 2 } })
    const [a, b] = await h.manager.add([fileReq(1), fileReq(2)])
    await waitFor(() => h.engine.tasks.length === 2)
    const files = [join(h.settings.get().downloadDir, 'a.bin'), join(h.settings.get().downloadDir, 'b.bin')]
    for (const f of files) await writeFile(f, 'x')
    h.engine.last(a.id)!.complete(files[0], 1)
    h.engine.last(b.id)!.complete(files[1], 1)
    await waitFor(() => h.manager.get(a.id)?.status === 'completed' && h.manager.get(b.id)?.status === 'completed')
    for (const f of files) await rm(f)
    await h.manager.refreshFiles([a.id])
    expect(h.manager.get(a.id)?.fileMissing).toBe(true)
    expect(h.manager.get(b.id)?.fileMissing).toBeUndefined()
    await h.manager.refreshFiles()
    expect(h.manager.get(b.id)?.fileMissing).toBe(true)
  })

  it('reflects engine status and metadata callbacks', async () => {
    const h = await harness()
    const [a] = await h.manager.add([{ url: 'https://v.example/m', kind: 'media', source: 'app' }])
    await waitFor(() => h.engine.tasks.length === 1)
    const t = h.engine.tasks[0]
    t.cb.onStatus('merging')
    t.cb.onMeta({ title: 'Gerçek Başlık', filePath: join(h.dir, 'x.mkv'), ext: 'MKV', qualityLabel: '1080p60' })
    t.cb.onStatus('nonsense' as 'merging')
    t.cb.onMeta({ filePath: 'relative.mkv' })
    await sleep(20)
    expect(h.manager.get(a.id)).toMatchObject({ status: 'merging', title: 'Gerçek Başlık', ext: 'mkv', qualityLabel: '1080p60', filePath: join(h.dir, 'x.mkv') })
    t.cb.onStatus('processing')
    await sleep(5)
    expect(h.manager.get(a.id)?.status).toBe('processing')
  })

  it('detaches an engine task that does not stop in time and ignores its late callbacks', async () => {
    const engine = new FakeEngine()
    engine.hangOnStop = true
    const h = await harness({ engine, tuning: { stopTimeoutMs: 200 } })
    const [a] = await h.manager.add([fileReq(1)])
    await waitFor(() => engine.tasks.length === 1)
    const t0 = Date.now()
    await h.manager.pause([a.id])
    expect(Date.now() - t0).toBeGreaterThanOrEqual(150)
    expect(h.manager.get(a.id)?.status).toBe('paused')
    engine.tasks[0].progress(999, 1000)
    engine.tasks[0].complete()
    await sleep(50)
    expect(h.manager.get(a.id)?.status).toBe('paused')
    expect(h.manager.get(a.id)?.progress.downloadedBytes).toBe(0)
  })
})

describe('probing', () => {
  const video = (over: Record<string, unknown> = {}): ProbeResult => ({
    type: 'video',
    info: {
      url: 'https://www.youtube.com/watch?v=abc',
      id: 'abc',
      title: 'Güzel Video',
      extractor: 'Youtube',
      site: 'YouTube',
      duration: 212,
      thumbnail: 'https://i.ytimg.com/vi/abc/hq.jpg',
      qualities: [
        { id: 'best', kind: 'video', label: '4K', ext: 'mkv', lossless: true, recommended: true, height: 2160, formatSelector: '401+251/bv*+ba/b', filesize: 123456 },
        { id: 'h1080', kind: 'video', label: '1080p', ext: 'mp4', lossless: true, height: 1080, formatSelector: '137+140/bv*[height<=1080]+ba/b' }
      ],
      formats: [],
      subtitles: [],
      headers: { Referer: 'https://www.youtube.com/' },
      ...over
    }
  })

  it('probes requests without kind and fills in media details', async () => {
    const h = await harness()
    h.engine.probeImpl = async () => {
      await sleep(20) // changes within one tick are coalesced into the newest state
      return video()
    }
    const [p] = await h.manager.add([{ url: 'https://youtu.be/abc', source: 'clipboard', title: 'Sekme başlığı' }])
    await waitFor(() => h.engine.tasks.length === 1)
    await sleep(5)
    expect(h.statuses.get(p.id)).toEqual(['probing', 'downloading'])
    expect(h.engine.probeCalls[0]).toMatchObject({ url: 'https://youtu.be/abc', noPlaylist: true, titleHint: 'Sekme başlığı' })
    const t = h.engine.tasks[0]
    expect(t.item).toMatchObject({ kind: 'media', title: 'Güzel Video', site: 'YouTube', duration: 212, qualityLabel: '4K', ext: 'mkv' })
    expect(t.item.request).toMatchObject({
      url: 'https://www.youtube.com/watch?v=abc',
      pageUrl: 'https://youtu.be/abc',
      kind: 'media',
      qualityId: 'best',
      formatSelector: '401+251/bv*+ba/b',
      expectedSize: 123456,
      headers: { Referer: 'https://www.youtube.com/' }
    })
  })

  it('maps hNNN to the best quality at or below that height', async () => {
    const h = await harness()
    h.engine.probeImpl = async () => video()
    const [p] = await h.manager.add([{ url: 'https://youtu.be/q', source: 'app', qualityId: 'h1440' }])
    await waitFor(() => h.engine.tasks.length === 1)
    expect(h.manager.get(p.id)?.qualityLabel).toBe('1080p')
  })

  it('turns a probed direct file into a file download', async () => {
    const h = await harness()
    h.engine.probeImpl = async (req) => ({
      type: 'file',
      file: { url: req.url, finalUrl: 'https://cdn.example/x', filename: 'Şarkı.mp3', size: 5_000_000, resumable: true, mime: 'audio/mpeg' }
    })
    const [p] = await h.manager.add([{ url: 'https://files.example/get?id=7', source: 'app' }])
    await waitFor(() => h.engine.tasks.length === 1)
    expect(h.engine.tasks[0].item).toMatchObject({ id: p.id, kind: 'file', title: 'Şarkı.mp3', ext: 'mp3', progress: { totalBytes: 5_000_000 } })
    expect(h.engine.tasks[0].item.request).toMatchObject({ kind: 'file', qualityId: 'file', url: 'https://files.example/get?id=7' })
  })

  it('a playlist or channel asked for by a program (an AI connection) is not expanded: it fails, with nothing queued', async () => {
    // Up to a thousand videos would otherwise be queued without anyone being asked.
    const h = await harness()
    h.engine.probeImpl = async () => ({
      type: 'playlist',
      playlist: { id: 'PL2', url: 'https://www.youtube.com/playlist?list=PL2', title: 'Kanal', site: 'YouTube', count: 3, entries: [1, 2, 3].map((i) => ({ id: `v${i}`, url: `https://www.youtube.com/watch?v=v${i}`, title: `Video ${i}`, index: i })) }
    })
    const [placeholder] = await h.manager.add([{ url: 'https://www.youtube.com/playlist?list=PL2', source: 'api', qualityId: 'compat-best' }])
    await waitFor(() => h.manager.get(placeholder.id)?.status === 'failed')
    expect(h.manager.get(placeholder.id)?.error).toMatchObject({ code: 'unsupported', message: expect.stringMatching(/one by one/) })
    expect(h.manager.list()).toHaveLength(1)
    expect(h.engine.tasks).toHaveLength(0)
  })

  it('expands a playlist into one item per available entry', async () => {
    const h = await harness({ settings: { playlistSubfolder: true } })
    h.engine.probeImpl = async () => ({
      type: 'playlist',
      playlist: {
        id: 'PL1',
        url: 'https://www.youtube.com/playlist?list=PL1',
        title: 'Gezi: Türkiye',
        site: 'YouTube',
        count: 12,
        entries: Array.from({ length: 12 }, (_, i) => ({
          id: `v${i + 1}`,
          url: `https://www.youtube.com/watch?v=v${i + 1}`,
          title: `Bölüm ${i + 1}`,
          index: i + 1,
          duration: 60 + i,
          unavailable: i === 4
        }))
      }
    })
    const cookies = [cookie('pl')]
    const returned = await h.manager.add([{ url: 'https://www.youtube.com/playlist?list=PL1', source: 'app', qualityId: 'h1080', cookies }])
    await waitFor(() => h.manager.list().length === 11 && h.events.removed.flat().length === 1)
    const placeholder = h.events.removed.flat()[0]
    expect(h.manager.get(placeholder)).toBeUndefined()
    // add() answers with live items only (the entries, once the placeholder is gone)
    for (const it of returned) expect(it.id === placeholder || !!h.manager.get(it.id)).toBe(true)
    const items = h.manager.list().sort((x, y) => x.request.playlist!.index - y.request.playlist!.index)
    expect(items[0].request).toMatchObject({
      kind: 'media',
      qualityId: 'h1080',
      filename: '01 - Bölüm 1',
      playlist: { id: 'PL1', title: 'Gezi: Türkiye', index: 1, count: 12 },
      noPlaylist: true
    })
    expect(items[0]).toMatchObject({ title: 'Bölüm 1', duration: 60, site: 'YouTube' })
    expect(items.map((i) => i.request.playlist!.index)).not.toContain(5)
    expect(items[0].outputDir).toBe(join(h.settings.get().downloadDir, 'Gezi - Türkiye'))
    await waitFor(() => existsSync(items[0].outputDir))
    await waitFor(() => h.engine.tasks.length === 3)
    expect(h.engine.tasks[0].ctx.cookies).toEqual(cookies)
    expect(h.engine.tasks.map((t) => t.item.request.playlist!.index)).toEqual([1, 2, 3])
  })

  it('add() answers with the playlist entries when the probe result is already cached (no ghost placeholder)', async () => {
    const h = await harness()
    h.engine.probeImpl = async () => ({
      type: 'playlist',
      playlist: {
        id: 'P2',
        url: 'https://www.youtube.com/playlist?list=P2',
        title: 'Kısa',
        site: 'YouTube',
        count: 2,
        entries: [
          { id: 'x1', url: 'https://www.youtube.com/watch?v=x1', title: 'Bir', index: 1 },
          { id: 'x2', url: 'https://www.youtube.com/watch?v=x2', title: 'İki', index: 2 }
        ]
      }
    })
    // The add dialog probed first, so the result is cached and arrives almost instantly.
    await h.manager.probe({ url: 'https://www.youtube.com/playlist?list=P2', noPlaylist: true })
    const returned = await h.manager.add([{ url: 'https://www.youtube.com/playlist?list=P2', source: 'app' }])
    await sleep(20)
    const live = new Set(h.manager.list().map((i) => i.id))
    expect(returned.length).toBeGreaterThan(0)
    for (const it of returned) expect(live.has(it.id)).toBe(true)
    expect(h.manager.list()).toHaveLength(2)
  })

  it('uses the single video of a watch?v=…&list=… result (noPlaylist default)', async () => {
    const h = await harness()
    h.engine.probeImpl = async () => {
      const v = video()
      return { type: 'playlist', playlist: { id: 'L', url: 'https://x', title: 'L', site: 'YouTube', count: 1, entries: [] }, video: v.type === 'video' ? v.info : undefined }
    }
    const [p] = await h.manager.add([{ url: 'https://www.youtube.com/watch?v=abc&list=L', source: 'app' }])
    await waitFor(() => h.engine.tasks.length === 1)
    expect(h.manager.get(p.id)?.title).toBe('Güzel Video')
  })

  it('fails with the probe error (onFailed once)', async () => {
    const h = await harness()
    h.engine.probeImpl = async () => ({ type: 'error', error: { code: 'drm', message: 'DRM protected' } })
    const [p] = await h.manager.add([{ url: 'https://www.netflix.com/watch/1', source: 'app' }])
    await waitFor(() => h.manager.get(p.id)?.status === 'failed')
    expect(h.manager.get(p.id)?.error).toMatchObject({ code: 'drm' })
    await sleep(20)
    expect(h.events.failed).toEqual([p.id])
    expect(h.engine.tasks).toHaveLength(0)
  })

  it('probes at most three at a time and does not use download slots', async () => {
    const h = await harness({ settings: { maxConcurrent: 1 } })
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    h.engine.probeImpl = async (req) => {
      await gate
      return { type: 'file', file: { url: req.url, filename: 'x.bin', resumable: true } }
    }
    await h.manager.add([fileReq(1)])
    await waitFor(() => h.engine.tasks.length === 1)
    await h.manager.add([1, 2, 3, 4, 5].map((n) => ({ url: `https://pages.example/p${n}`, source: 'app' as const })))
    await waitFor(() => h.engine.probeCalls.length === 3)
    await sleep(40)
    expect(h.engine.probeCalls).toHaveLength(3)
    expect(h.engine.maxActiveProbes).toBe(3)
    release()
    await waitFor(() => h.manager.list().filter((i) => i.status === 'queued').length === 5)
    expect(h.engine.probeCalls).toHaveLength(5)
    expect(h.engine.tasks).toHaveLength(1)
  })

  it('pause during probing; resume probes again (cached result)', async () => {
    const h = await harness()
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    h.engine.probeImpl = async () => {
      await gate
      return video()
    }
    const [p] = await h.manager.add([{ url: 'https://youtu.be/pp', source: 'app' }])
    await waitFor(() => h.engine.probeCalls.length === 1)
    await h.manager.pause([p.id])
    expect(h.manager.get(p.id)?.status).toBe('paused')
    release()
    await sleep(30)
    expect(h.manager.get(p.id)?.status).toBe('paused')
    await h.manager.resume([p.id])
    await waitFor(() => h.engine.tasks.length === 1)
    expect(h.engine.probeCalls).toHaveLength(1) // second probe came from the cache
    expect(h.manager.get(p.id)?.title).toBe('Güzel Video')
  })

  it('startPaused requests are probed and then wait paused', async () => {
    const h = await harness()
    h.engine.probeImpl = async () => video()
    const [p] = await h.manager.add([{ url: 'https://youtu.be/sp', source: 'app', startPaused: true }])
    await waitFor(() => h.manager.get(p.id)?.status === 'paused')
    expect(h.manager.get(p.id)?.title).toBe('Güzel Video')
    await sleep(20)
    expect(h.engine.tasks).toHaveLength(0)
  })
})

describe('duplicates, retries, validation', () => {
  it('returns the existing item for a duplicate active request', async () => {
    const h = await harness({ settings: { maxConcurrent: 1 } })
    const [a] = await h.manager.add([{ url: 'https://v.example/x', kind: 'media', source: 'app', qualityId: 'best' }])
    const [b, c, d] = await h.manager.add([
      { url: 'https://v.example/x', kind: 'media', source: 'extension' },
      { url: 'https://v.example/x', kind: 'media', source: 'app', qualityId: 'h720' },
      { url: 'https://v.example/x', kind: 'media', source: 'app', qualityId: 'h720' }
    ])
    expect(b.id).toBe(a.id)
    expect(c.id).not.toBe(a.id)
    expect(d.id).toBe(c.id)
    await waitFor(() => h.engine.tasks.length === 1)
    h.engine.tasks[0].complete()
    await waitFor(() => h.manager.get(a.id)?.status === 'completed')
    const [e] = await h.manager.add([{ url: 'https://v.example/x', kind: 'media', source: 'app' }])
    expect(e.id).not.toBe(a.id)
  })

  it('different subtitles, file name or folder are a different download, not a duplicate', async () => {
    const h = await harness({ settings: { maxConcurrent: 1 } })
    const base = { url: 'https://v.example/y', kind: 'media' as const, source: 'app' as const, qualityId: 'best' }
    const subs = (langs: string[], embed = true) => ({ enabled: true, langs, embed, auto: false })
    const [a] = await h.manager.add([base])
    const [b, c, d, e, f, g] = await h.manager.add([
      { ...base, subtitles: subs(['tr']) },
      { ...base, subtitles: subs(['tr']) }, // same as b
      { ...base, subtitles: subs(['tr'], false) },
      { ...base, filename: 'Başka ad' },
      { ...base, outputDir: join(h.dir, 'Kurgu') },
      { ...base, subtitles: { enabled: false, langs: ['tr'], embed: true, auto: false } } // no subtitles = same as a
    ])
    expect(b.id).not.toBe(a.id)
    expect(c.id).toBe(b.id)
    expect(new Set([a.id, b.id, d.id, e.id, f.id]).size).toBe(5)
    expect(g.id).toBe(a.id)
  })

  it('auto-retries transient failures twice with backoff, then fails', async () => {
    const h = await harness()
    const [a] = await h.manager.add([fileReq(1)])
    await waitFor(() => h.engine.tasks.length === 1)
    h.engine.tasks[0].fail('network', 'connection reset')
    await waitFor(() => h.manager.get(a.id)?.status === 'queued')
    expect(h.manager.get(a.id)?.error?.code).toBe('network')
    await waitFor(() => h.engine.tasks.length === 2)
    h.engine.tasks[1].fail('rate-limited')
    await waitFor(() => h.engine.tasks.length === 3)
    h.engine.tasks[2].fail('network')
    await waitFor(() => h.manager.get(a.id)?.status === 'failed')
    await sleep(120)
    expect(h.engine.tasks).toHaveLength(3)
    expect(h.events.failed).toEqual([a.id])
  })

  it('a site that does not give all pieces of a video may give them a little later', async () => {
    const h = await harness()
    const [a] = await h.manager.add([fileReq(1)])
    for (let n = 1; n <= 3; n++) {
      await waitFor(() => h.engine.tasks.length === n)
      h.engine.tasks[n - 1].fail('pieces-refused', 'HTTP 403')
    }
    await waitFor(() => h.manager.get(a.id)?.status === 'failed')
    expect(h.manager.get(a.id)?.error?.code).toBe('pieces-refused')
  })

  it('does not auto-retry permanent errors; progress earns a fresh retry budget', async () => {
    const h = await harness()
    const [a, b] = await h.manager.add([fileReq(1), fileReq(2)])
    await waitFor(() => h.engine.tasks.length === 2)
    h.engine.last(a.id)!.fail('login-required')
    await waitFor(() => h.manager.get(a.id)?.status === 'failed')
    let mb = 0
    for (let round = 0; round < 4; round++) {
      const t = h.engine.last(b.id)!
      mb += 5
      t.progress(mb * 1024 * 1024, 100 * 1024 * 1024)
      t.fail('network')
      await waitFor(() => h.engine.tasks.filter((x) => x.item.id === b.id).length === round + 2)
    }
    expect(h.manager.get(b.id)?.status).not.toBe('failed')
  })

  it('turns invalid input into failed items and never throws', async () => {
    const h = await harness()
    const out = await h.manager.add([
      { url: 'ftp://x/y', source: 'app' },
      { url: 'javascript:alert(1)', source: 'app' },
      { url: 'https://ok.example/v', kind: 'torrent', source: 'app' } as unknown as DownloadRequest,
      { url: 'https://ok.example/v', source: 'app', headers: { 'Bad Header': 'x' } },
      { url: 'https://ok.example/v', source: 'app', headers: { 'X-Ok': 'a\r\nInjected: 1' } },
      { url: 'https://ok.example/v', source: 'app', cookies: Array.from({ length: 1001 }, () => cookie('x')) },
      null as unknown as DownloadRequest,
      'string' as unknown as DownloadRequest
    ])
    expect(out).toHaveLength(8)
    for (const it of out) expect(it).toMatchObject({ status: 'failed', error: { code: 'invalid-url' } })
    expect(await h.manager.add(undefined as unknown as DownloadRequest[])).toEqual([])
    expect(h.events.failed).toHaveLength(8)
    await h.manager.retry(out.map((i) => i.id))
    expect(h.manager.list().every((i) => i.status === 'failed')).toBe(true)
  })

  it('keeps cookies in memory only', async () => {
    const h = await harness()
    const cookies = [cookie('SECRET-COOKIE-VALUE')]
    const [a] = await h.manager.add([fileReq(1, { cookies })])
    expect(a.request.cookies).toBeUndefined()
    await waitFor(() => h.engine.tasks.length === 1)
    expect(h.engine.tasks[0].ctx.cookies).toEqual(cookies)
    expect(h.engine.tasks[0].item.request.cookies).toBeUndefined()
    expect(h.manager.list()[0].request.cookies).toBeUndefined()
    await h.manager.dispose()
    expect(await readFile(h.storePath, 'utf8')).not.toContain('SECRET-COOKIE-VALUE')
  })
})

describe('probe cache', () => {
  it('caches successes, de-duplicates concurrent probes, never caches errors, passes cookies through', async () => {
    const h = await harness()
    let calls = 0
    h.engine.probeImpl = async (req) => {
      calls++
      await sleep(30)
      return req.url.includes('bad')
        ? { type: 'error', error: { code: 'unsupported', message: 'x' } }
        : { type: 'file', file: { url: req.url, filename: 'a.bin', resumable: false } }
    }
    // The same session cookie with a rotated value is the same session: one probe.
    const [r1, r2] = await Promise.all([
      h.manager.probe({ url: 'https://a.example/f', cookies: [cookie('A')] }),
      h.manager.probe({ url: 'https://a.example/f', cookies: [cookie('B')] })
    ])
    expect(calls).toBe(1)
    expect(r2).toEqual(r1)
    expect(h.engine.probeCalls[0].cookies).toEqual([cookie('A')])
    // Without the session it is another question (the site may answer it differently).
    const r3 = await h.manager.probe({ url: 'https://a.example/f' })
    expect(calls).toBe(2)
    expect(h.engine.probeCalls[1].cookies).toBeUndefined()
    if (r3.type === 'file') r3.file.filename = 'mutated'
    const r4 = await h.manager.probe({ url: 'https://a.example/f' })
    expect(r4.type === 'file' && r4.file.filename).toBe('a.bin')
    // A playlist-aware result also answers the single-video request; `force` is a different question.
    await h.manager.probe({ url: 'https://a.example/f', noPlaylist: true })
    expect(calls).toBe(2)
    await h.manager.probe({ url: 'https://a.example/f', force: 'file' })
    expect(calls).toBe(3)
    await h.manager.probe({ url: 'https://a.example/bad' })
    await h.manager.probe({ url: 'https://a.example/bad' })
    expect(calls).toBe(5)
    expect(await h.manager.probe({ url: 'not a url' })).toMatchObject({ type: 'error', error: { code: 'invalid-url' } })
    h.engine.probeImpl = async () => {
      throw new Error('boom')
    }
    expect(await h.manager.probe({ url: 'https://b.example/' })).toMatchObject({ type: 'error', error: { code: 'unknown', message: 'boom' } })
  })

  it('expires cached results', async () => {
    const h = await harness({ tuning: { probeCacheTtlMs: 50 } })
    let calls = 0
    h.engine.probeImpl = async (req) => {
      calls++
      return { type: 'file', file: { url: req.url, filename: 'a.bin', resumable: false } }
    }
    await h.manager.probe({ url: 'https://c.example/f' })
    await h.manager.probe({ url: 'https://c.example/f' })
    expect(calls).toBe(1)
    await sleep(80)
    await h.manager.probe({ url: 'https://c.example/f' })
    expect(calls).toBe(2)
  })
})

describe('events and stats', () => {
  it('throttles progress to ≤ 4 events/s per item; status changes go out immediately', async () => {
    const h = await harness()
    const [a] = await h.manager.add([fileReq(1)])
    await waitFor(() => h.engine.tasks.length === 1)
    await sleep(30)
    const t = h.engine.tasks[0]
    const before = h.events.items.length
    const t0 = Date.now()
    for (let i = 1; i <= 100; i++) {
      t.progress(i * 10, 1000, 1000)
      await sleep(10)
    }
    const elapsed = (Date.now() - t0) / 1000
    await sleep(300)
    const emissions = h.events.items.slice(before).filter((batch) => batch.includes(a.id)).length
    expect(emissions).toBeLessThanOrEqual(Math.ceil(elapsed * 4) + 1)
    expect(emissions).toBeGreaterThanOrEqual(Math.floor(elapsed * 4) - 1)
    expect(h.manager.get(a.id)?.progress.downloadedBytes).toBe(1000)
    const n = h.events.items.length
    t.cb.onStatus('merging')
    await new Promise((r) => setImmediate(r))
    expect(h.events.items.length).toBe(n + 1)
  })

  it('computes stats over all items', async () => {
    const h = await harness({ settings: { maxConcurrent: 2 } })
    const stats: number[] = []
    h.manager.onStats((s) => stats.push(s.active))
    await h.manager.add([fileReq(1), fileReq(2), fileReq(3), fileReq(4, { startPaused: true }), { url: 'nope', source: 'app' }])
    await waitFor(() => h.engine.tasks.length === 2)
    h.engine.tasks[0].progress(250, 1000, 100)
    h.engine.tasks[1].progress(500, 1000, 300)
    await sleep(300)
    const s = h.manager.stats()
    expect(s).toMatchObject({ active: 2, queued: 1, paused: 1, failed: 1, completed: 0, speed: 400 })
    expect(s.percent).toBeCloseTo(37.5)
    expect(stats.length).toBeGreaterThan(0)
    h.engine.tasks[0].complete()
    await waitFor(() => h.manager.stats().completed === 1)
  })

  it('keeps the speed limiter in sync with settings', async () => {
    const h = await harness({ settings: { speedLimitKBps: 500 } })
    expect(h.limiter.limit).toBe(500 * 1024)
    h.settings.update({ speedLimitKBps: 0 })
    expect(h.limiter.limit).toBe(0)
    h.settings.update({ speedLimitKBps: 2048 })
    expect(h.limiter.limit).toBe(2048 * 1024)
  })
})

describe('persistence', () => {
  it('restores a saved list: interrupted → paused (state kept), queued → started, missing files flagged', async () => {
    const dir = join(base, 'restore')
    await mkdir(dir, { recursive: true })
    const out = join(dir, 'Yakala')
    await mkdir(out, { recursive: true })
    const present = join(out, 'var.mp4')
    await writeFile(present, 'x')
    const mk = (id: string, status: DownloadItem['status'], extra: Partial<DownloadItem> = {}): DownloadItem => ({
      id,
      kind: 'media',
      status,
      request: { url: `https://v.example/${id}`, kind: 'media', source: 'app', qualityId: 'best' },
      title: `Video ${id}`,
      outputDir: out,
      progress: { downloadedBytes: 300, totalBytes: 1000, speed: 5000, eta: 3 },
      createdAt: 1000 + id.charCodeAt(0),
      updatedAt: 2000,
      ...extra
    })
    const saved = [
      mk('a', 'downloading', { engineState: { segments: [1, 2, 3] } }),
      mk('b', 'probing', { request: { url: 'https://v.example/b', source: 'app' } }),
      mk('c', 'merging'),
      mk('d', 'queued'),
      mk('e', 'completed', { filePath: present, completedAt: 3000 }),
      mk('f', 'completed', { filePath: join(out, 'yok.mp4'), completedAt: 3000 }),
      mk('g', 'failed', { error: { code: 'network', message: 'x' } })
    ]
    const storePath = join(dir, 'downloads.json')
    await writeFile(storePath, JSON.stringify({ version: 1, items: saved }))
    const h = await makeHarness(dir, { storePath })
    open.push(h)
    const get = (id: string): DownloadItem => h.manager.get(id)!
    expect(get('a')).toMatchObject({ status: 'paused', engineState: { segments: [1, 2, 3] }, progress: { downloadedBytes: 300 } })
    expect(get('a').progress.speed).toBeUndefined()
    expect(get('b').status).toBe('paused')
    expect(get('c').status).toBe('paused')
    expect(get('e').fileMissing).toBeUndefined()
    expect(get('f').fileMissing).toBe(true)
    expect(get('g').status).toBe('failed')
    await waitFor(() => h.engine.tasks.length === 1)
    expect(h.engine.tasks[0].item.id).toBe('d')
    // a paused-by-restart probing item probes again on resume
    h.engine.probeImpl = async (req) => ({ type: 'file', file: { url: req.url, filename: 'b.bin', resumable: true } })
    await h.manager.resume(['b'])
    await waitFor(() => h.engine.probeCalls.length === 1)
    await waitFor(() => h.manager.get('b')?.kind === 'file')
  })

  it('dispose pauses running tasks, persists them as paused and refuses new work', async () => {
    const dir = join(base, 'dispose')
    await mkdir(dir, { recursive: true })
    const h = await makeHarness(dir)
    const [a, b] = await h.manager.add([fileReq(1), fileReq(2)])
    await waitFor(() => h.engine.tasks.length === 2)
    await h.manager.dispose()
    expect(h.engine.tasks.map((t) => t.pauseCalls)).toEqual([1, 1])
    const saved = JSON.parse(await readFile(h.storePath, 'utf8')) as { items: DownloadItem[] }
    const status = Object.fromEntries(saved.items.map((i) => [i.id, i.status]))
    expect(status[a.id]).toBe('paused')
    expect(status[b.id]).toBe('paused')
    expect(saved.items.find((i) => i.id === a.id)?.engineState).toEqual({ resumeFrom: 42 })
    expect(await h.manager.add([fileReq(3)])).toEqual([])
  })

  it('Windows ends the session while dispose still waits for a task: the list is saved as far as it is', async () => {
    const h = await harness({ tuning: { storeDebounceMs: 60_000, storeProgressDebounceMs: 60_000, disposeTimeoutMs: 300 } })
    h.engine.hangOnStop = true
    const [a] = await h.manager.add([fileReq(1)])
    await waitFor(() => h.engine.tasks.length === 1)
    h.engine.tasks[0].progress(700, 1000)
    const closing = h.manager.dispose()
    h.manager.flushSync?.()
    const saved = JSON.parse(await readFile(h.storePath, 'utf8')) as { items: DownloadItem[] }
    expect(saved.items).toMatchObject([{ id: a.id, progress: { downloadedBytes: 700 } }])
    await closing
  })

  it('prunes the oldest finished items beyond the cap, with what there is of one that failed', async () => {
    const h = await harness({ tuning: { maxFinished: 3 } })
    const items = await h.manager.add([1, 2, 3, 4, 5].map((n) => fileReq(n)))
    await waitFor(() => h.engine.tasks.length === 3)
    for (const [n, t] of [...h.engine.tasks].entries()) {
      if (n) t.complete()
      else t.fail('not-found')
      await sleep(5)
    }
    await waitFor(() => h.engine.tasks.length === 5)
    for (const t of h.engine.tasks.slice(3)) {
      t.complete()
      await sleep(5)
    }
    await waitFor(() => h.manager.list().length === 3)
    expect(h.manager.list().map((i) => i.id).sort()).toEqual(items.slice(2).map((i) => i.id).sort())
    expect(h.engine.discarded.map((i) => i.id)).toEqual([items[0].id])
  })
})

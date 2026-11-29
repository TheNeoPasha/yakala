/**
 * "En uyumlu" (compat-best) through the manager, on a site whose best streams already are
 * H.264 + AAC: the probe has no separate compat-best row there, and the item must still say what it
 * gets (720p · H.264 · AAC) while the engine keeps its own H.264 + AAC rule for the download.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { ProbeResult, QualityOption } from '../../src/shared/types'
import { makeHarness, makeTempDir, removeDir, waitFor, type Harness } from './fakes'

let base: string
const open: Harness[] = []

beforeAll(async () => {
  base = await makeTempDir('manager-quality')
})

afterEach(async () => {
  for (const h of open.splice(0)) await h.manager.dispose()
})

afterAll(async () => {
  await removeDir(base)
})

/** The rows the engine builds for a plain HLS stream (the hunter's local stream): "best" is H.264 + AAC. */
const hlsRows: QualityOption[] = [
  { id: 'best', kind: 'video', label: '720p', detail: 'H.264 · AAC', height: 720, ext: 'mp4', lossless: true, compatible: true, recommended: true, filesize: 21_000_000, formatSelector: '2800/bv*+ba/b' },
  { id: 'h360', kind: 'video', label: '360p', detail: 'H.264 · AAC', height: 360, ext: 'mp4', lossless: true, compatible: true, filesize: 8_250_000, formatSelector: '1100/b' },
  { id: 'audio', kind: 'audio', label: 'AAC', ext: 'm4a', lossless: true, formatSelector: '2800/ba/b' }
]

const hls: ProbeResult = {
  type: 'video',
  info: { url: 'https://site.example/live/master.m3u8', id: 'v1', title: 'Konser', extractor: 'Generic', site: 'site.example', qualities: hlsRows, formats: [], subtitles: [] }
}

async function harness(): Promise<Harness> {
  const dir = join(base, randomBytes(3).toString('hex'))
  await mkdir(dir, { recursive: true })
  const h = await makeHarness(dir)
  h.engine.probeImpl = async () => hls
  open.push(h)
  return h
}

describe('"En uyumlu" where the best streams already are H.264 + AAC', () => {
  it('the item is labelled with the best compatible row; the download keeps the engine’s compat rule', async () => {
    const h = await harness()
    const [a] = await h.manager.add([{ url: 'https://site.example/live', qualityId: 'compat-best', source: 'api' }])
    await waitFor(() => h.manager.get(a.id)?.status === 'downloading', 5000, 'downloading')
    const item = h.manager.get(a.id)!
    expect(item).toMatchObject({ qualityLabel: '720p', qualityDetail: 'H.264 · AAC', ext: 'mp4' })
    expect(item.progress.totalBytes).toBe(21_000_000)
    // The engine gets "compat-best" without the row's selector, whose fallback (bv*+ba/b) could leave H.264 + AAC.
    const started = h.engine.last(a.id)!.item.request
    expect(started.qualityId).toBe('compat-best')
    expect(started.formatSelector).toBeUndefined()
  })

  it('"best" is unchanged: its own row, its selector', async () => {
    const h = await harness()
    const [a] = await h.manager.add([{ url: 'https://site.example/live', qualityId: 'best', source: 'api' }])
    await waitFor(() => h.manager.get(a.id)?.status === 'downloading', 5000, 'downloading')
    expect(h.manager.get(a.id)).toMatchObject({ qualityLabel: '720p', request: { formatSelector: '2800/bv*+ba/b' } })
  })
})

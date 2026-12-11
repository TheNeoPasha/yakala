/** "Bir kısmını indir" without the window: what the fields say, the request it makes, and what the list does with it. */
import { afterEach, describe, expect, it } from 'vitest'
import type { Chapter, DownloadItem, DownloadRequest, QualityOption, YakalaAPI } from '../../src/shared/types'
import { closedClip, readClip } from '../../src/renderer/src/features/add/clip'
import { buildVideoRequest, type AddContext } from '../../src/renderer/src/features/add/requests'
import { setApi } from '../../src/renderer/src/api'
import { isRetryable } from '../../src/renderer/src/lib/items'
import { createMockApi } from '../../src/renderer/src/mock/api'
import { youtubeVideo } from '../../src/renderer/src/mock/fixtures'
import { actions } from '../../src/renderer/src/state/actions'
import { useData } from '../../src/renderer/src/state/data'

const URL_ = 'https://www.youtube.com/watch?v=abc'
const chapters: Chapter[] = [
  { start: 0, end: 80, title: 'Giriş' },
  { start: 80, end: 700, title: 'Orta' },
  { start: 700, end: 754.3, title: 'Son' }
]
const read = (start: string, end: string, duration = 754.3) => readClip({ open: true, start, end }, duration, chapters)

describe('the two fields', () => {
  it('closed, or opened and left as it is: the whole video', () => {
    expect(closedClip(754.3)).toEqual({ open: false, start: '0:00', end: '12:34' })
    expect(readClip({ ...closedClip(754.3), start: '1:20' }, 754.3)).toEqual({})
    expect(readClip({ ...closedClip(754.3), open: true }, 754.3)).toEqual({})
    expect(read('0', '12:35')).toEqual({})
  })
  it('a part, and the chapter it happens to be', () => {
    expect(read('1:25', '1:50')).toEqual({ range: { start: 85, end: 110 } })
    expect(read('0:00', '1:20')).toEqual({ range: { start: 0, end: 80, chapter: 'Giriş' } })
    expect(read('0:00', '1:21')).toEqual({ range: { start: 0, end: 81 } })
    expect(read('0:03,1', '0:04,1')).toEqual({ range: { start: 3.1, end: 4.1 } })
  })
  it('up to the last second shown is up to the end', () => {
    expect(read('1:25', '12:34')).toEqual({ range: { start: 85 } })
    expect(read('1:25', '12:35')).toEqual({ range: { start: 85 } })
    expect(read('11:40', '12:34')).toEqual({ range: { start: 700, chapter: 'Son' } })
  })
  it('what cannot be, and which field', () => {
    expect(read('x', '1:50')).toEqual({ error: 'time', field: 'start' })
    expect(read('1:20', '')).toEqual({ error: 'time', field: 'end' })
    expect(read('1:50', '1:20')).toEqual({ error: 'order', field: 'end' })
    expect(read('1:50', '1:50')).toEqual({ error: 'order', field: 'end' })
    expect(read('1:20', '12:36')).toEqual({ error: 'late', field: 'end' })
    expect(read('12:34', '12:34')).toEqual({ error: 'late', field: 'start' })
  })
})

describe('the request', () => {
  const info = youtubeVideo(URL_)
  const ctx: AddContext = { request: { url: URL_ }, source: 'app' }
  const option = (id: string): QualityOption => info.qualities.find((q) => q.id === id)!
  it('the part’s size, the video’s length', () => {
    const whole = buildVideoRequest(info, { kind: 'option', option: option('h1080') }, undefined, ctx).request
    const part = buildVideoRequest(info, { kind: 'option', option: option('h1080') }, undefined, { ...ctx, clip: { start: 80, end: 110 } }).request
    expect(whole).not.toHaveProperty('clip')
    expect(part.clip).toEqual({ start: 80, end: 110 })
    expect(part.duration).toBe(info.duration)
    expect(part.expectedSize).toBe(Math.round((whole.expectedSize! * 32.5) / info.duration!))
    const sound = buildVideoRequest(info, { kind: 'option', option: option('audio') }, undefined, { ...ctx, clip: { start: 80, end: 110 } }).request
    expect(sound.expectedSize).toBe(Math.round((option('audio').filesize! * 30) / info.duration!))
  })
  it('remembers that the window said the whole may come first', () => {
    const o = { ...option('h1080'), wholeFirst: true as const }
    expect(buildVideoRequest(info, { kind: 'option', option: o }, undefined, { ...ctx, clip: { start: 80 } }).request.clip).toEqual({ start: 80, whole: true })
    const f = { ...info.formats[0], wholeFirst: true as const }
    expect(buildVideoRequest(info, { kind: 'format', format: f }, undefined, { ...ctx, clip: { start: 80 } }).request.clip?.whole).toBe(true)
    expect(buildVideoRequest(info, { kind: 'option', option: { ...o, filesize: undefined } }, undefined, { ...ctx, clip: { start: 80 } }).request).not.toHaveProperty('expectedSize')
  })
})

describe('the list', () => {
  afterEach(() => {
    setApi(null)
    useData.setState({ items: new Map() })
  })
  it('the preview makes the item as the app does: the part’s length, another part is another download', async () => {
    const { api } = createMockApi({ clipboardDemoMs: null })
    const req: DownloadRequest = { url: URL_, kind: 'media', qualityId: 'h1080', duration: 754, source: 'app' }
    const [a] = await api.add([{ ...req, clip: { start: 80, end: 110 } }])
    const [b] = await api.add([{ ...req, clip: { start: 80, end: 110, chapter: 'x' } }])
    const [c] = await api.add([{ ...req, clip: { start: 80, end: 111 } }])
    expect(a.duration).toBe(30)
    expect(b.id).toBe(a.id)
    expect(c.id).not.toBe(a.id)
  })
  it('"Tekrar indir" asks for the same part, also for a program’s download', async () => {
    const added: DownloadRequest[] = []
    const row = (request: DownloadRequest): DownloadItem => ({ id: request.source, kind: 'media', status: 'completed', request, title: 'V', outputDir: 'D:\\V', filePath: 'D:\\V\\V (1.20-1.50).mp4', fileMissing: true, progress: { downloadedBytes: 1 }, createdAt: 1, updatedAt: 1 })
    setApi({ add: async (r: DownloadRequest[]) => (added.push(...r), r.map((x) => ({ ...row(x), status: 'queued' as const }))), remove: async () => {} } as unknown as YakalaAPI)
    for (const source of ['app', 'api'] as const) {
      const item = row({ url: URL_, qualityId: 'best', source, clip: { start: 80, end: 110 } })
      useData.setState({ items: new Map([[item.id, item]]) })
      await actions.redownload(item.id)
    }
    expect(added.map((r) => r.clip)).toEqual([{ start: 80, end: 110 }, { start: 80, end: 110 }])
  })
  it('a site that gives no parts is not asked again and again', () => {
    const failed = { status: 'failed', error: { code: 'no-parts', message: 'x' } } as DownloadItem
    expect(isRetryable(failed)).toBe(false)
  })
})

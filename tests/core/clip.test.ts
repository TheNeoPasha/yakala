/** A part of a video in the list: what people write as times, how it is shown, kept, told apart and measured. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { clipBytes, clipKey, clipLabel, clipLength, clipTimes, coerceClip, formatClipTime, parseClipTime } from '../../src/shared/clip'
import type { DownloadItem, DownloadRequest, MediaInfo, YakalaAPI } from '../../src/shared/types'
import type { IpcContext } from '../../src/main/core/ipc'
import { buildVideoRequest } from '../../src/renderer/src/features/add/requests'
import { createRateLimiter } from '../../src/main/core/limiter'
import { createDownloadManagerWith, pathKey } from '../../src/main/core/manager'
import { coerceItem, coerceRequest, parseStoreData } from '../../src/main/core/store'
import { nullLogger } from '../../src/main/util/logger'
import { fakeSettings } from '../api/helpers'

const clean: Array<() => void | Promise<void>> = []
afterEach(async () => {
  for (const c of clean.splice(0).reverse()) await c()
})

describe('times', () => {
  it('reads what people write', () => {
    const t: Array<[string, number | undefined]> = [
      ['80', 80],
      ['0', 0],
      ['1:20', 80],
      ['01:20', 80],
      [' 2:05 ', 125],
      ['1:02:03', 3723],
      ['90:00', 5400],
      ['1:5', 65],
      // without a colon a dot (Turkish clocks, our own file names) and a comma (the number pad of a Turkish
      // keyboard) mean the same: minutes and seconds, or hours, minutes and seconds
      ['1.20', 80],
      ['1,20', 80],
      ['1.5', 65],
      ['1,5', 65],
      ['1.50', 110],
      ['1,50', 110],
      ['80,5', 4805],
      ['0,30', 30],
      ['1.02.03', 3723],
      ['1,02,03', 3723],
      ['1.2.3', 3723],
      ['1,02.03', 3723],
      // a fraction only after a colon
      ['1:20,5', 80.5],
      ['1:20.5', 80.5],
      ['1:20,250', 80.25],
      ['1:02:03.4', 3723.4],
      ['0:00,5', 0.5],
      ['', undefined],
      ['abc', undefined],
      ['-5', undefined],
      ['1:', undefined],
      [':20', undefined],
      ['1:60', undefined],
      ['1,60', undefined],
      ['1:020', undefined],
      ['1,500', undefined],
      ['1.005', undefined],
      ['1:99:00', undefined],
      ['1.99.00', undefined],
      ['1:005:00', undefined],
      ['1.02:03', undefined],
      ['1:02.03.04', undefined],
      ['1:2:3:4', undefined],
      ['1.2.3.4', undefined],
      ['5,', undefined],
      [',5', undefined],
      ['1:20,', undefined],
      ['1:20,1234', undefined],
      ['1 20', undefined],
      ['1e3', undefined],
      ['999999:00', undefined],
      ['999999', undefined]
    ]
    for (const [text, want] of t) expect(parseClipTime(text), JSON.stringify(text)).toBe(want)
  })

  it('writes them so that they read back', () => {
    expect([80, 3723, 80.5, 0, 3600, 59.999].map((x) => formatClipTime(x))).toEqual(['1:20', '1:02:03', '1:20,5', '0:00', '1:00:00', '0:59,999'])
    expect(formatClipTime(3723, '.')).toBe('1.02.03')
    for (const x of [0, 0.5, 1, 59, 60, 61, 80.5, 80.005, 3599, 3600, 3661.25, 359_999.999]) expect(parseClipTime(formatClipTime(x)), String(x)).toBe(x)
    // what a file name says, typed again
    for (const x of [5, 80, 3723, 36_000]) expect(parseClipTime(formatClipTime(x, '.')), String(x)).toBe(x)
  })

  it('labels', () => {
    expect(clipLabel({ start: 80, end: 110 }, 754.3)).toBe('1:20–1:50')
    // to the end: the end is shown as the video's length is
    expect(clipLabel({ start: 80 }, 754.3)).toBe('1:20–12:34')
    expect(clipLabel({ start: 80, end: 9999 }, 754.3)).toBe('1:20–12:34')
    expect(clipLabel({ start: 80 })).toBe('1:20–')
    expect(clipTimes({ start: 80, end: 110.5 }, 754.3, '.')).toEqual(['1.20', '1.50,5'])
  })

  it('lengths and sizes', () => {
    expect(clipLength({ start: 80, end: 110 }, 754.3)).toBe(30)
    expect(clipLength({ start: 80 }, 754.3)).toBe(674.3)
    expect(clipLength({ start: 80 })).toBeUndefined()
    expect(clipBytes(1000, 100, { start: 0, end: 10 }, true)).toBe(100)
    // a video part starts with the keyframe before it: 2.5 s more on average
    expect(clipBytes(1000, 100, { start: 50, end: 60 }, true)).toBe(125)
    expect(clipBytes(1000, 100, { start: 50, end: 60 }, false)).toBe(100)
    expect(clipBytes(1000, 100, { start: 1, end: 100 }, true)).toBe(1000)
    expect(clipBytes(1000, undefined, { start: 50, end: 60 }, false)).toBeUndefined()
    expect(clipBytes(undefined, 100, { start: 50, end: 60 }, false)).toBeUndefined()
    expect(clipBytes(1000, 100, undefined, true)).toBe(1000)
  })

  it('takes only usable ranges, and only the fields it knows', () => {
    expect(coerceClip({ start: 1, end: 5, chapter: ' Giriş ', x: 1 })).toEqual({ start: 1, end: 5, chapter: 'Giriş' })
    expect(coerceClip({ start: 1, whole: true })).toEqual({ start: 1, whole: true })
    expect(coerceClip({ start: 1, end: null, whole: 'yes' })).toEqual({ start: 1 })
    // one second, also when a computer finds a little less between them (4.1 - 3.1)
    expect(coerceClip({ start: 3.1, end: 4.1 })).toEqual({ start: 3.1, end: 4.1 })
    // a title that would show "Tatilgpj.exe" the other way round, a line break, only such characters
    expect(coerceClip({ start: 1, chapter: 'Tatil\u202Egpj.exe\n2' })?.chapter).toBe('Tatilgpj.exe 2')
    expect(coerceClip({ start: 1, chapter: '\u202E\u0007' })).toEqual({ start: 1 })
    for (const bad of [null, [], 'x', {}, { start: -1 }, { start: 5, end: 5.5 }, { start: 3.1, end: 4.099 }, { start: 5, end: 1 }, { start: NaN }, { start: 1, end: '5' }, { start: Infinity }, { start: 1e9 }]) {
      expect(coerceClip(bad), JSON.stringify(bad)).toBeUndefined()
    }
    expect(clipKey({ start: 80, end: 110, chapter: 'Giriş', whole: true })).toBe(clipKey({ start: 80, end: 110 }))
    expect(clipKey({ start: 80 })).not.toBe(clipKey({ start: 80, end: 110 }))
  })
})

describe('the saved list', () => {
  it('keeps a part; a damaged one is dropped, never turned into the whole video', () => {
    expect(coerceRequest({ url: 'https://x.test/v', clip: { start: 1, end: 9, chapter: 'A' } })?.clip).toEqual({ start: 1, end: 9, chapter: 'A' })
    expect(coerceRequest({ url: 'https://x.test/v', clip: { start: 'x' } })).toBeNull()
    expect(coerceRequest({ url: 'https://x.test/v' })).not.toHaveProperty('clip')
    const item = { id: 'a', kind: 'media', status: 'paused', outputDir: 'C:\\x', request: { url: 'https://x.test/v', clip: 5 } }
    expect(parseStoreData({ version: 2, items: [item] })).toEqual({ items: [], dropped: 1 })
    const failed = coerceItem({ ...item, status: 'failed', request: { url: 'https://x.test/v', clip: { start: 1, end: 9 } }, error: { code: 'no-parts', message: 'only whole' } })
    expect(failed?.error?.code).toBe('no-parts')
  })
})

describe('the queue', () => {
  const info: MediaInfo = {
    url: 'https://x.test/v',
    id: 'v',
    title: 'Video',
    extractor: 'X',
    site: 'x',
    duration: 600,
    qualities: [{ id: 'best', kind: 'video', label: '1080p', ext: 'mp4', lossless: true, recommended: true, filesize: 600_000_000, formatSelector: '137+140/b' }],
    formats: [],
    subtitles: []
  }
  const make = (result: unknown = { type: 'video', info }) => {
    const dir = mkdtempSync(join(tmpdir(), 'yk-clip-'))
    clean.push(() => rmSync(dir, { recursive: true, force: true }))
    const started: DownloadItem[] = []
    const engine = {
      init: async () => ({}),
      getStatus: () => ({}),
      update: async () => ({}),
      probe: async () => result,
      start: (i: DownloadItem) => {
        started.push(i)
        return { done: new Promise(() => {}), pause: async () => {}, cancel: async () => {} }
      },
      discard: async () => {},
      dispose: async () => {}
    }
    const m = createDownloadManagerWith(
      { engine: engine as never, settings: fakeSettings({ downloadDir: dir, maxConcurrent: 10 }), limiter: createRateLimiter(0), storePath: join(dir, 'd.json'), log: nullLogger },
      { storeDebounceMs: 5, disposeTimeoutMs: 20 }
    )
    clean.push(() => m.dispose())
    return { m, started, dir }
  }
  const req = (clip?: DownloadRequest['clip'], more: Partial<DownloadRequest> = {}): DownloadRequest => ({
    url: 'https://x.test/v',
    kind: 'media',
    qualityId: 'best',
    title: 'Video',
    duration: 600,
    expectedSize: 50_000_000,
    source: 'app',
    ...(clip ? { clip } : {}),
    ...more
  })

  it('shows the part’s length; another part, or the whole, is another download', async () => {
    const { m } = make()
    await m.init()
    const [a] = await m.add([req({ start: 80, end: 110 })])
    expect(a.duration).toBe(30)
    expect(a.request.duration).toBe(600)
    expect(a.progress).toMatchObject({ totalBytes: 50_000_000, totalApprox: true })
    const [b] = await m.add([req({ start: 80, end: 110, chapter: 'Giriş' })])
    const [c] = await m.add([req({ start: 80, end: 111 })])
    const [d] = await m.add([req()])
    expect(b.id).toBe(a.id)
    expect(new Set([a.id, c.id, d.id]).size).toBe(3)
    expect(d.duration).toBe(600)
  })

  it('keeps the key of a whole video as older lists have it', async () => {
    const { m, dir } = make()
    await m.init()
    const [d] = await m.add([req()])
    expect(d.dedupeKey).toBe(createHash('sha256').update(['https://x.test/v', 'best', '', '', '', pathKey(dir)].join('\u0000')).digest('base64url'))
  })

  it('a request without details: the probe fills in the length and the part’s size', async () => {
    const { m, started } = make()
    await m.init()
    const [a] = await m.add([{ url: 'https://x.test/v', qualityId: 'best', source: 'api', clip: { start: 80, end: 110 } }])
    await expect.poll(() => started.length).toBe(1)
    const i = m.get(a.id)!
    expect(i.duration).toBe(30)
    expect(i.request).toMatchObject({ duration: 600, clip: { start: 80, end: 110 }, formatSelector: '137+140/b' })
    expect(i.request.expectedSize).toBe(Math.round((600_000_000 * 32.5) / 600))
  })

  it('takes the last second', async () => {
    const { m, started } = make({ type: 'video', info: { ...info, duration: 64.1 } })
    await m.init()
    await m.add([{ url: 'https://x.test/v', qualityId: 'best', source: 'api', clip: { start: 63.1 } }])
    await expect.poll(() => started.length).toBe(1)
    expect(started[0].duration).toBe(1)
  })

  it('refuses a part that begins after the end, of a file, of a list', async () => {
    for (const [result, clip, message] of [
      [{ type: 'video', info }, { start: 700 }, /only 600 s long/],
      [{ type: 'file', file: { url: 'https://x.test/v.mp4', filename: 'v.mp4', resumable: true } }, { start: 1, end: 5 }, /not from a link to a file/],
      [{ type: 'playlist', playlist: { id: 'p', url: 'https://x.test/p', title: 'P', site: 'x', count: 1, entries: [{ id: 'a', url: 'https://x.test/a', title: 'A', index: 1 }] } }, { start: 1, end: 5 }, /not from a list/]
    ] as const) {
      const { m, started } = make(result)
      await m.init()
      const [a] = await m.add([{ url: 'https://x.test/v', qualityId: 'best', source: 'app', clip }])
      await expect.poll(() => m.get(a.id)?.status).toBe('failed')
      expect(m.get(a.id)?.error?.message).toMatch(message)
      expect(started).toHaveLength(0)
    }
  })

  it('from the window: the preload script and the handlers pass the chapters, wholeFirst and the part on', async () => {
    const chapters = [{ start: 0, end: 80, title: 'Giriş' }, { start: 80, end: 600, title: 'Son' }]
    const { m, started } = make({ type: 'video', info: { ...info, chapters, qualities: [{ ...info.qualities[0], wholeFirst: true }] } })
    await m.init()
    const handlers = new Map<string, (...args: unknown[]) => unknown>()
    const sender = { mainFrame: {} }
    let api: YakalaAPI | undefined
    vi.doMock('electron', () => ({
      ipcMain: { handle: (channel: string, fn: (...args: unknown[]) => unknown) => void handlers.set(channel, fn) },
      // What goes through Electron is cloned, both ways.
      ipcRenderer: { on() {}, removeListener() {}, invoke: async (channel: string, ...args: unknown[]) => structuredClone(await handlers.get(channel)!({ sender, senderFrame: sender.mainFrame }, ...structuredClone(args))) },
      contextBridge: { exposeInMainWorld: (_name: string, v: YakalaAPI) => void (api = v) },
      BrowserWindow: class {},
      clipboard: {},
      dialog: {},
      shell: {}
    }))
    try {
      vi.resetModules()
      const { registerIpc } = await import('../../src/main/core/ipc')
      registerIpc({ getWindow: () => ({ isDestroyed: () => false, webContents: sender }), manager: m, settings: fakeSettings({}), log: nullLogger } as unknown as IpcContext)
      await import('../../src/preload/index')
      const seen = await api!.probe({ url: 'https://x.test/v' })
      if (seen.type !== 'video') throw new Error('expected a video')
      expect(seen.info.chapters).toEqual(chapters)
      const { request } = buildVideoRequest(seen.info, { kind: 'option', option: seen.info.qualities[0] }, undefined, { request: { url: 'https://x.test/v' }, source: 'app', clip: { start: 80, end: 110, chapter: 'Son' } })
      await api!.add([request])
      await expect.poll(() => started.length).toBe(1)
      expect(started[0].request.clip).toEqual({ start: 80, end: 110, chapter: 'Son', whole: true })
      expect(started[0]).toMatchObject({ duration: 30, request: { duration: 600 } })
    } finally {
      vi.doUnmock('electron')
      vi.resetModules()
    }
  })

  it('refuses an unusable part instead of downloading everything', async () => {
    const { m, started } = make()
    await m.init()
    const [a] = await m.add([req({ start: 5, end: 1 } as never)])
    const [b] = await m.add([req({ start: 5, end: 9 }, { kind: 'file', url: 'https://x.test/w' })])
    expect([a.status, b.status]).toEqual(['failed', 'failed'])
    expect(started).toHaveLength(0)
  })
})

/**
 * Two different videos with the same title ("Video by ada": every Reel of an account is called that), with the real list,
 * the real engine, the real yt-dlp. The first one did not get far enough to have a file in the folder: the site refused it,
 * or it was paused in its first seconds. Its name is only in its state then, and the next one gets the same.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { DownloadItem, Settings } from '../../src/shared/types'
import type { DownloadManager } from '../../src/main/contracts'
import { createRateLimiter } from '../../src/main/core/limiter'
import { createDownloadManagerWith } from '../../src/main/core/manager'
import { createSettingsStore } from '../../src/main/core/settings'
import { DEFAULT_SETTINGS } from '../../src/shared/constants'
import { begin, difference, end, openLab, silence, wait, type Lab, type Video } from './helpers/hands'
import { testLog } from './helpers/engine'
import { ff, haveBinaries } from './helpers/media'

const TITLE = 'Video by ada'

describe.skipIf(!haveBinaries()).concurrent('two videos with the same title (real yt-dlp, the real list)', () => {
  let lab: Lab
  let high = ''
  let low = ''
  const managers: DownloadManager[] = []
  const files = new Map<string, Buffer>()
  beforeAll(async () => {
    lab = await openLab('hands-same-title', { extra: (file) => (files.has(file) ? { type: 'video/mp4', data: files.get(file)! } : undefined) })
    // Reels come in one go, not in pieces.
    const reels = [6, 7, 8, 9, 10, 11].map(async (length, i) => {
      const to = join(lab.media.dir, `reel${i}.mp4`)
      await ff(['-i', join(lab.media.dir, 'whole.mp4'), '-ss', String(i * 9), '-t', String(length), '-c', 'copy', '-movflags', '+faststart', to])
      files.set(`reel${i}.mp4`, readFileSync(to))
    })
    const of = async (list: string): Promise<string> => (await end(begin(lab, lab.video({ list }), {}))).result!.filePath
    ;[high, low] = await Promise.all([of('x.m3u8'), of('low.m3u8')])
    await Promise.all(reels)
  }, 120_000)
  afterAll(async () => {
    await Promise.all(managers.map((m) => m.dispose()))
    await lab?.close()
  })

  /** The list of one test, with a folder of its own. */
  class List {
    readonly dir: string
    readonly manager: DownloadManager
    constructor(more: Partial<Settings> = {}) {
      const at = join(lab.base, `m${managers.length}`)
      this.dir = join(at, 'Yakala')
      mkdirSync(this.dir, { recursive: true })
      const settings = createSettingsStore({ filePath: join(at, 'settings.json'), defaults: { ...DEFAULT_SETTINGS, downloadDir: this.dir, ...more }, log: testLog })
      this.manager = createDownloadManagerWith({ engine: lab.engine, settings, limiter: createRateLimiter(0), storePath: join(at, 'downloads.json'), log: testLog })
      managers.push(this.manager)
    }
    static async open(more?: Partial<Settings>): Promise<List> {
      const list = new List(more)
      await list.manager.init()
      return list
    }

    async add(v: Video): Promise<string> {
      return (await this.manager.add([{ url: v.item.request.url, title: TITLE, kind: 'media', qualityId: 'best', formatSelector: 'b', source: 'app' }]))[0].id
    }
    now(id: string): DownloadItem {
      return this.manager.list().find((x) => x.id === id) as DownloadItem
    }
    async when(id: string, ok: (i: DownloadItem) => boolean, what: string): Promise<DownloadItem> {
      for (let i = 0; i < 12_000; i++) {
        if (ok(this.now(id))) return this.now(id)
        await wait(10)
      }
      throw new Error(`${what}: ${JSON.stringify(this.now(id))}`)
    }
    over(id: string): Promise<DownloadItem> {
      return this.when(id, (i) => ['completed', 'failed', 'canceled'].includes(i.status), 'over')
    }
    /** The first one, refused by the site (a login wall, too many requests …). */
    async refused(): Promise<string> {
      const a = lab.video({ list: 'x.m3u8', rules: { ms: () => 60, wrong: (_f, piece) => (piece === 0 ? 403 : undefined) } })
      const id = await this.add(a)
      expect((await this.over(id)).status).toBe('failed')
      a.rules.wrong = () => undefined
      return id
    }

    /** What became of it, in words; undefined when it is what was asked for. */
    async judge(id: string, right: string): Promise<string | undefined> {
      const i = this.now(id)
      if (i.status !== 'completed') return `${i.status} ${i.error?.code ?? ''}`
      if (!i.filePath || i.fileMissing || !existsSync(i.filePath)) return 'the list says that its file is gone'
      if (i.missingPieces) return `the list says that ${i.missingPieces} pieces are missing`
      const d = await difference(i.filePath, right)
      const other = d && !(await difference(i.filePath, right === high ? low : high))
      return other ? `${basename(i.filePath)} is THE OTHER VIDEO` : d && `${basename(i.filePath)}: ${d}`
    }
    async both(what: string, a: string, b: string): Promise<void> {
      const is = { first: await this.judge(a, high), second: await this.judge(b, low) }
      const there = readdirSync(this.dir)
      console.log(`${what}: the first: ${is.first ?? 'right'}; the second: ${is.second ?? 'right'}; in the folder: ${there.join(', ')}`)
      expect(is).toEqual({ first: undefined, second: undefined })
      expect(there).toHaveLength(2)
    }
  }

  it('refused; the second one is finished; then the first one is tried again', async () => {
    const list = await List.open()
    const id = await list.refused()
    const b = await list.add(lab.video({ list: 'low.m3u8' }))
    expect((await list.over(b)).status).toBe('completed')
    await list.manager.retry([id])
    await list.over(id)
    await list.both('tried again after the second is finished', id, b)
  }, 180_000)

  it('refused; the second one is finished; then the first one is taken off the list', async () => {
    const list = await List.open()
    const id = await list.refused()
    const b = await list.add(lab.video({ list: 'low.m3u8' }))
    expect((await list.over(b)).status).toBe('completed')
    await list.manager.remove([id])
    await list.manager.refreshFiles()
    const is = await list.judge(b, low)
    console.log(`taken off the list: the second: ${is ?? 'right'}; in the folder: ${readdirSync(list.dir).join(', ') || 'nothing'}`)
    expect(is).toBeUndefined()
  }, 180_000)

  it('refused; the second one is on its way while the first one is tried again', async () => {
    const list = await List.open()
    const id = await list.refused()
    const second = lab.video({ list: 'low.m3u8', rules: { ms: () => 250 } })
    const b = await list.add(second)
    for (let i = 0; i < 6000 && second.asked.length < 24; i++) await wait(10)
    await list.manager.retry([id])
    await Promise.all([list.over(id), list.over(b)])
    await list.both('tried again while the second is on its way', id, b)
  }, 180_000)

  it('refused; the second one is paused half way; the first one is tried again, then the second goes on', async () => {
    const list = await List.open()
    const id = await list.refused()
    const second = lab.video({ list: 'low.m3u8', rules: { ms: () => 250 } })
    const b = await list.add(second)
    for (let i = 0; i < 6000 && second.asked.length < 24; i++) await wait(10)
    silence(second)
    await list.manager.pause([b])
    second.rules.ms = () => 20
    await list.manager.retry([id])
    await list.over(id)
    await list.manager.resume([b])
    await list.over(b)
    await list.both('tried again while the second is paused', id, b)
  }, 180_000)

  it('paused in its first second; the second one is finished; then the first one goes on', async () => {
    const list = await List.open()
    const id = await list.add(lab.video({ list: 'x.m3u8' }))
    await list.when(id, (i) => !!i.engineState, 'has begun')
    await list.manager.pause([id])
    expect(readdirSync(list.dir)).toEqual([])
    const b = await list.add(lab.video({ list: 'low.m3u8' }))
    expect((await list.over(b)).status).toBe('completed')
    await list.manager.resume([id])
    await list.over(id)
    await list.both('paused in its first second', id, b)
  }, 180_000)

  it.each([[3, 1], [6, 3]])('%i Reels of one account in the list, %i at once; the first loses its connection once: nobody does anything', async (count, atOnce) => {
    const list = await List.open({ maxConcurrent: atOnce })
    const reels = Array.from({ length: count }, (_, i) => lab.video({ list: `reel${i}.mp4` }))
    let lost = 0
    // What is asked about it beforehand, and then the download itself.
    reels[0].rules.wrong = () => (lost < 2 && ++lost ? 'gone' : undefined)
    const ids = [] as string[]
    for (const v of reels) ids.push(await list.add(v))
    await list.when(ids[0], (i) => i.status === 'queued' && !!i.error, 'waits until it is tried again')
    const items = await Promise.all(ids.map((id) => list.over(id)))
    const is = await Promise.all(items.map(async (i, k) => (i.status !== 'completed' ? `${i.status} ${i.error?.code}` : !i.filePath || i.fileMissing ? 'its file is gone' : `${basename(i.filePath)}${(await difference(i.filePath, join(lab.media.dir, `reel${k}.mp4`))) ? ' IS ANOTHER ONE' : ''}`)))
    console.log(`${count} Reels, ${atOnce} at once: ${is.join('; ')}; in the folder: ${readdirSync(list.dir).join(', ')}`)
    expect(readdirSync(list.dir)).toHaveLength(count)
    expect(is.join()).not.toMatch(/ANOTHER|gone|failed/)
  }, 180_000)
})

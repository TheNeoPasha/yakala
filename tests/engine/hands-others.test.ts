/**
 * Other hands in the folder while a video is paused or on its way: files of the person's own with the same name or a similar
 * one. Nothing of theirs is deleted or changed, and the video is right in the end. (Files that are gone or moved:
 * hands-gone.test.ts; held by another program: hands-note-held.test.ts.)
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { DownloadRequest, Settings } from '../../src/shared/types'
import { begin, decoy, difference, end, openLab, until, wait, type Lab, type Video } from './helpers/hands'
import { haveBinaries } from './helpers/media'

describe.skipIf(!haveBinaries())('other hands in the folder (real yt-dlp)', () => {
  let lab: Lab
  beforeAll(async () => void (lab = await openLab('hands-others')), 120_000)
  afterAll(async () => await lab?.close())

  const PLAIN: Partial<Settings> = { embedThumbnail: false, embedMetadata: false, embedChapters: false }
  const rights = new Map<string, Promise<string>>()
  /** The same video, undisturbed. */
  const right = (list: string, request: Partial<DownloadRequest> = {}, s: Partial<Settings> = {}): Promise<string> => {
    const key = JSON.stringify([list, request, s])
    const get = rights.get(key) ?? (async () => (await end(begin(lab, lab.video({ list, request }), { settings: s }))).result!.filePath)()
    rights.set(key, get)
    return get
  }
  /** Half of it, then a pause. */
  async function half(v: Video, s: Partial<Settings>): Promise<void> {
    v.rules.ms = () => 150
    const run = begin(lab, v, { settings: s })
    expect(await until(run, () => v.asked.length > 30), 'paused half way').toBe(true)
    await run.task.pause()
    expect((await end(run)).result).toBeUndefined()
    v.rules.ms = () => 20
  }

  const KINDS: Array<[string, string, Partial<Settings>]> = [
    ['HLS, one file', 'x.m3u8', PLAIN],
    ['HLS, one file, details in the file', 'page-x.m3u8.html', {}],
    ['HLS, picture and sound apart', 'master.m3u8', PLAIN],
    ['HLS, apart, details in the file', 'page-master.m3u8.html', {}],
    ['DASH, apart', 'av.mpd', PLAIN]
  ]
  it.each(KINDS)('a file of the person’s own gets the name of the paused video: %s', async (_, list, s) => {
    const whole = await right(list, {}, s)
    const v = lab.video({ list })
    await half(v, s)
    // Their own video, with the title that it has everywhere.
    const mine = decoy(v.dir, 'parca.mp4', readFileSync(await right('low.m3u8', {}, PLAIN)))
    const r = await end(begin(lab, v, { settings: s }))
    const what = r.result ? await difference(r.result.filePath, whole) : undefined
    console.log(`${list}: their file ${!existsSync(mine.path) ? 'IS GONE' : mine.intact() ? 'is as it was' : 'WAS CHANGED'}; ${r.error ? `error ${r.error.code}` : `finished as ${basename(r.result!.filePath)}: ${what ?? 'right'}`}; in the folder: ${readdirSync(v.dir).join(', ')}`)
    expect.soft(mine.intact(), 'the person’s file').toBe(true)
    if (r.result) expect.soft(what, 'what is called finished').toBeUndefined()
  }, 60_000)

  it.each(['paused half way', 'refused at its first byte'])('%s; the person gets the video in another way, under the same name, and takes this one off the list', async (how) => {
    const v = lab.video({ list: 'x.m3u8' })
    if (how === 'paused half way') await half(v, PLAIN)
    else {
      v.rules.wrong = () => 403
      expect((await end(begin(lab, v, { settings: PLAIN }))).error).toBeDefined()
    }
    const mine = decoy(v.dir, 'parca.mp4', readFileSync(await right('low.m3u8', {}, PLAIN)))
    v.item.status = how === 'paused half way' ? 'paused' : 'failed'
    await lab.engine.discard(v.item)
    console.log(`${how}: their file ${!existsSync(mine.path) ? 'IS GONE' : mine.intact() ? 'is as it was' : 'WAS CHANGED'}; in the folder: ${readdirSync(v.dir).join(', ') || 'nothing'}`)
    expect(mine.intact(), 'the person’s file').toBe(true)
    expect(readdirSync(v.dir)).toEqual(['parca.mp4'])
  }, 60_000)

  it('files with a similar name stay as they are: paused and gone on with, finished, canceled', async () => {
    const names = ['parca.notlar.txt', 'parca.f1.mp4', 'parca.part-Frag3', 'parca.mp4.part-Frag3.bak', 'parca (2).mp4', 'parca.final.mov', 'parca2.mp4.part', 'parca.en.txt', 'Parca.MP4.part1.rar', 'parca.mp4.txt', 'parca.temp', 'parca.srt', 'parca.jpg', 'parca.fotokopi.mp4']
    for (const how of ['finished', 'canceled'] as const) {
      const v = lab.video({ list: 'master.m3u8' })
      await half(v, PLAIN)
      const mine = names.map((name) => decoy(v.dir, name))
      if (how === 'canceled') await lab.engine.discard(v.item)
      else expect((await end(begin(lab, v, { settings: PLAIN }))).error).toBeUndefined()
      await wait(50)
      const lost = mine.filter((d) => !d.intact()).map((d) => basename(d.path))
      console.log(`${how}: lost or changed: ${lost.join(', ') || 'none'}; in the folder: ${readdirSync(v.dir).filter((n) => !names.includes(n)).join(', ')}`)
      expect.soft(lost, how).toEqual([])
      void join
    }
  }, 60_000)
})

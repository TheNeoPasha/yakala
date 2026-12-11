/**
 * The measure of the other hands-*.test.ts: what nobody disturbs is right, whatever it is made of, with the settings as they
 * are for everybody (cover, chapters, details in the file), and the same thing twice is the same.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readdirSync } from 'node:fs'
import { basename } from 'node:path'
import type { DownloadRequest, Settings } from '../../src/shared/types'
import { begin, difference, end, openLab, probe, type Lab } from './helpers/hands'
import { haveBinaries } from './helpers/media'

describe.skipIf(!haveBinaries())('undisturbed (real yt-dlp)', () => {
  let lab: Lab
  beforeAll(async () => void (lab = await openLab('hands-calibrate')), 120_000)
  afterAll(async () => await lab?.close())

  const CASES: Array<[string, string, Partial<DownloadRequest>, Partial<Settings>]> = [
    ['HLS, picture and sound in one', 'x.m3u8', {}, {}],
    ['HLS, apart', 'master.m3u8', {}, {}],
    ['DASH, apart', 'av.mpd', {}, {}],
    ['one file', 'whole.mp4', {}, {}],
    ['a page with a cover and chapters, HLS', 'page-x.m3u8.html', {}, {}],
    ['a page, apart', 'page-master.m3u8.html', {}, {}],
    ['a page, DASH, apart', 'page-av.mpd.html', {}, {}],
    ['a page, HLS, MKV', 'page-x.m3u8.html', {}, { container: 'mkv' }],
    ['a page, apart, MKV', 'page-master.m3u8.html', {}, { container: 'mkv' }],
    ['a page, one file, MKV', 'page-whole.mp4.html', {}, { container: 'mkv' }],
    ['a page, the sound', 'page-master.m3u8.html', { qualityId: 'audio', formatSelector: 'ba/b' }, {}],
    ['a page, MP3', 'page-master.m3u8.html', { qualityId: 'audio-mp3', formatSelector: 'ba/b' }, {}]
  ]
  it.each(CASES)('%s', async (_, list, request, s) => {
    const of = async (): Promise<string> => {
      const v = lab.video({ list, request })
      const r = await end(begin(lab, v, { settings: s }))
      expect(r.error).toBeUndefined()
      expect(readdirSync(v.dir)).toEqual([basename(r.result!.filePath)])
      const p = probe(r.result!.filePath)
      console.log(`${basename(r.result!.filePath)} ${r.result!.size} bytes, ${p.duration} s, ${p.streams.join(', ')}, ${p.chapters} chapters, title ${p.title}, ${r.ms} ms, ${v.asked.length} pieces asked for, formats ${JSON.stringify((v.item.engineState as { formatIds?: string[] }).formatIds)}`)
      expect(v.asked.length === new Set(v.asked).size, 'each piece once').toBe(true)
      return r.result!.filePath
    }
    const [a, b] = [await of(), await of()]
    expect(await difference(b, a)).toBeUndefined()
    // The measure itself: another file is another one.
    expect(Math.abs(probe(a).duration - 60)).toBeLessThan(0.5)
  }, 60_000)
})

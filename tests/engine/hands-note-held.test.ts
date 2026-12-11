/**
 * Another program (a virus scanner, a sync or an index program) has the little note of yt-dlp ("<file>.ytdl") open for a while,
 * just when the format is done and yt-dlp wants to delete it. Nothing is missing then, and yt-dlp puts the video together; it only
 * says "Unable to remove file …" and ends with an error code.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { Settings } from '../../src/shared/types'
import { begin, called, difference, end, openLab, wait, type Lab } from './helpers/hands'
import { Other } from './helpers/hands-shell'
import { haveBinaries } from './helpers/media'

describe.skipIf(!haveBinaries())('the note is open in another program when a format is done (real yt-dlp)', () => {
  let lab: Lab
  let other: Other
  beforeAll(async () => {
    lab = await openLab('hands-note-held')
    other = new Other()
    await other.ask("'ready'")
  }, 120_000)
  afterAll(async () => {
    await other?.close()
    await lab?.close()
  })

  const KINDS: Array<[string, string, string, string, Partial<Settings>, number]> = [
    ['HLS, the one of the sound, for a second', 'page-master.m3u8.html', 'parca.fa-x.mp4.ytdl', 'a ', {}, 1000],
    ['HLS, the one of the sound, until it is over', 'page-master.m3u8.html', 'parca.fa-x.mp4.ytdl', 'a ', {}, 60_000],
    ['HLS, the one of the picture, for a second', 'page-master.m3u8.html', 'parca.f900.mp4.ytdl', 'v ', {}, 1000],
    ['DASH, the one of the sound, for a second', 'page-av.mpd.html', 'parca.f1.m4a.ytdl', 'd1 ', {}, 1000],
    ['HLS, one file, for a second', 'page-x.m3u8.html', 'parca.mp4.ytdl', 'x ', {}, 1000]
  ]
  it.each(KINDS)('%s', async (kind, list, note, its, s, ms) => {
    const right = (await end(begin(lab, lab.video({ list }), { settings: s }))).result!.filePath
    const v = lab.video({ list, rules: { ms: () => 100 } })
    const run = begin(lab, v, { settings: { connections: 4, ...s } })
    // While its last pieces come. Writing to it is possible all the time, deleting it is not.
    const came = (): number => v.asked.filter((x) => x.startsWith(its)).length
    let free: (() => Promise<unknown>) | false = false
    while (!run.over && !free) {
      if (came() >= 50) free = await other.hold(join(v.dir, called(run, note)), 'ReadWrite')
      await wait(5)
    }
    expect(free, 'held').toBeTruthy()
    const release = (async () => {
      while (!run.over && came() < 60) await wait(5)
      for (let at = Date.now(); !run.over && Date.now() - at < ms; ) await wait(20)
      if (free) await free()
    })()
    let r = await end(run)
    const first = { asked: v.asked.length, left: readdirSync(v.dir), error: r.error && `${r.error.code}: ${r.error.message}` }
    await release
    for (let i = 0; i < 3 && !r.result; i++) {
      await wait(500)
      r = await end(begin(lab, v, { settings: s }))
    }
    const is = r.result ? await difference(r.result.filePath, right) : `${r.error?.code}: ${r.error?.message}`
    const twice = v.asked.length - new Set(v.asked).size
    console.log(
      `${kind}: the first start ended with ${first.error ?? 'the video'}, ${first.asked} pieces asked for, in the folder ${first.left.join(', ') || 'nothing'}; in the end ${is ?? 'right'}, ${twice} of ${new Set(v.asked).size} pieces fetched twice; in the folder: ${readdirSync(v.dir).filter((n) => !r.result || n !== basename(r.result.filePath)).join(', ') || 'nothing else'}`
    )
    expect(is).toBeUndefined()
    // All of it was there.
    expect([first.error, twice]).toEqual([undefined, 0])
  }, 120_000)
})

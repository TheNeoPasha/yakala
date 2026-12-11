/**
 * Yakala fetches a new yt-dlp as soon as there is one, and where a file goes on it tells yt-dlp in yt-dlp's own note ("<file>.ytdl").
 * A later one may read that differently. Then it puts all pieces after those that are in the file already, and calls that finished:
 * the video would have its beginning twice. It has to begin anew instead, and from then on nothing is fetched twice.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cpSync, mkdirSync, rmdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { begin, end, fault, openLab, until, type Lab } from './helpers/hands'
import { BUNDLED_BIN, haveBinaries } from './helpers/media'

/** As yt-dlp itself does it with a note that it cannot read. */
const LATER = `from yt_dlp.downloader.fragment import FragmentFD
def read(self, ctx):
    ctx['ytdl_corrupt'] = True
FragmentFD._read_ytdl_file = read
`

describe.skipIf(!haveBinaries())('a later yt-dlp does not take the note (real yt-dlp)', () => {
  let lab: Lab
  let link = ''
  beforeAll(async () => {
    // As often as it looks in the app: these videos can be finished before it does.
    const bin = (base: string): string => {
      const plugins = join(base, 'later', 'plugins')
      cpSync(join(BUNDLED_BIN, '..', 'plugins'), plugins, { recursive: true })
      const its = join(plugins, 'later', 'yt_dlp_plugins', 'postprocessor')
      mkdirSync(its, { recursive: true })
      writeFileSync(join(its, 'later.py'), LATER)
      symlinkSync(BUNDLED_BIN, (link = join(base, 'later', 'bin')), 'junction')
      return link
    }
    lab = await openLab('hands-later', { bin, deps: { joinedEveryMs: 1000 } })
  }, 120_000)
  afterAll(async () => {
    if (link) rmdirSync(link)
    await lab?.close()
  })

  it.each([
    ['HLS, one file', 'page-x.m3u8.html', 60, 60],
    ['HLS, one file, slowly', 'page-x.m3u8.html', 60, 400],
    ['HLS, picture and sound', 'page-master.m3u8.html', 120, 60],
    ['DASH, picture and sound', 'page-av.mpd.html', 120, 60]
  ])('%s', async (_, list, pieces, ms) => {
    const right = (await end(begin(lab, lab.video({ list })))).result!.filePath
    const v = lab.video({ list, rules: { ms: () => ms } })
    /** So many pieces are asked for after `when`, and then it is paused. */
    const some = async (when: (state: { fromFirst?: boolean } | undefined) => boolean): Promise<void> => {
      const run = begin(lab, v)
      expect(await until(run, () => when(run.states.at(-1)))).toBe(true)
      const { length } = v.asked
      expect(await until(run, () => v.asked.length >= length + pieces * 0.75)).toBe(true)
      await run.task.pause()
      await end(run)
    }
    await some(() => true)
    await some((state) => !!state?.fromFirst)
    const { length } = v.asked
    expect(await fault(await end(begin(lab, v)), right)).toBeUndefined()
    // What has come since it knows that: at most those that were on their way are asked for again.
    expect(v.asked.length - length).toBeLessThanOrEqual(pieces * 0.25 + 2 * 8)
  }, 120_000)
})

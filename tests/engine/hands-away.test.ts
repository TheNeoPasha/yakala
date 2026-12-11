/**
 * A site that gives nothing for a while, in the middle of a video or just before its end: a short ban for too many requests (403),
 * a server in trouble (503), a connection that breaks. Then it gives everything again. Whenever that is, in a try, in a look or
 * between two starts: in the end all of the video is there, and no piece was called missing (missing.ts).
 *
 * The while is over after so many requests here, and all waits are short. YAKALA_SECONDS=20,45,90 tries whiles of so many seconds,
 * with the waits of real life: the list tries again after 5 and after 20 seconds, and then the person does, every 30.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { begin, difference, end, openLab, PIECES, wait, type Ended, type Lab, type No } from './helpers/hands'
import { haveBinaries } from './helpers/media'

const REAL = process.env.YAKALA_SECONDS
/** One start asks up to 11 times for each piece, a look 3 times, one piece after another. */
const WHILES = (REAL ?? '10,36,44,60,95,110,140').split(',').map(Number)
const WAITS = REAL ? [0, 5000, 20_000, 30_000, 30_000, 30_000, 30_000, 30_000] : [0, 500, 500, 500, 500, 500, 500, 500]

describe.skipIf(!haveBinaries())(`the site gives nothing for a while, then everything (real yt-dlp${REAL ? ', waits of real life' : ''})`, () => {
  let lab: Lab
  beforeAll(async () => {
    lab = await openLab('hands-away', { deps: REAL ? { retrySleep: undefined, joinedEveryMs: undefined, lookStallMs: undefined } : {} })
  }, 120_000)
  afterAll(async () => await lab?.close())

  it.concurrent.each<[string, No, string, number]>([
    ['403 in the middle', 403, 'x.m3u8', 25],
    ['403 in the middle, picture and sound apart', 403, 'master.m3u8', 25],
    ['the connection breaks in the middle', 'gone', 'x.m3u8', 25],
    ['403 from the third last piece on, picture and sound apart', 403, 'master.m3u8', PIECES - 2],
    ['503 from the third last piece on', 503, 'x.m3u8', PIECES - 2]
  ])('%s', async (what, no, list, first) => {
    const right = (await end(begin(lab, lab.video({ list, rules: { ms: () => 10 } })))).result!.filePath
    const wrong: string[] = []
    await Promise.all(
      WHILES.map(async (long) => {
        let since = 0
        let refused = 0
        const v = lab.video({ list, rules: { ms: () => (REAL ? 150 : 20) } })
        // The page and the list are there all the time: they come from another server.
        v.rules.wrong = (_file, piece) => {
          if (piece === first) since ||= Date.now()
          if (!piece || !since || (REAL ? Date.now() - since >= long * 1000 : refused >= long)) return undefined
          refused++
          return no
        }
        const t0 = Date.now()
        const story: string[] = []
        let r: Ended = { ms: 0 }
        for (const before of WAITS) {
          await wait(before)
          r = await end(begin(lab, v, { settings: { connections: 8 } }), 'last', 300_000)
          story.push(`${((Date.now() - t0) / 1000).toFixed(0)} s: ${r.result ? 'finished' : `${r.error?.code} (${r.error?.message})`}`)
          if (r.result) break
        }
        const is = r.result ? await difference(r.result.filePath, right) : 'NOT FINISHED'
        const missing = r.result?.missingPieces ?? 0
        console.log(`${what}, for ${long} ${REAL ? 's' : 'requests'}: ${is ?? 'the same video'}${missing ? `; says that ${missing} PIECES ARE MISSING, and the site has them all` : ''} (${story.join('; ')})`)
        if (is || missing) wrong.push(`${long}: ${is}; ${missing} pieces missing`)
      })
    )
    expect(wrong).toEqual([])
  }, REAL ? 900_000 : 240_000)
})

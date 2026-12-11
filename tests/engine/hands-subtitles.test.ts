/**
 * The subtitles are switched on, off, into the video or beside it while a download waits: it is stopped with the one setting, and
 * goes on with the other. The video has to be right, with the subtitles that are wanted by then, and nothing else. (Every kind of
 * change without yt-dlp: names.test.ts)
 *
 * YAKALA_TIMES=n: so many videos of each kind (2), all but the first stopped at random moments. YAKALA_SEED repeats the order of things (not to the millisecond).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { existsSync, readdirSync } from 'node:fs'
import { basename } from 'node:path'
import type { Settings } from '../../src/shared/types'
import { fakeLimiter } from './helpers/engine'
import { begin, Chance, cuesOf, end, fault, openLab, SEED, silence, until, type Ended, type Lab } from './helpers/hands'
import { disturbed, Happened, stop } from './helpers/hands-moments'
import { haveBinaries } from './helpers/media'

const TIMES = Number(process.env.YAKALA_TIMES) || 2
const AT_ONCE = Number(process.env.YAKALA_AT_ONCE) || 4
const SPAN = 2000

describe.skipIf(!haveBinaries()).concurrent(`subtitles switched between two starts (real yt-dlp, seed ${SEED})`, () => {
  let lab: Lab
  beforeAll(async () => {
    lab = await openLab('hands-subtitles')
  }, 120_000)
  afterAll(async () => await lab?.close())

  const subs = (enabled: boolean, embed = false): Partial<Settings> => ({ subtitles: { enabled, langs: ['tr'], auto: false, embed } }) as Partial<Settings>
  const KINDS: Array<[string, Partial<Settings>, Partial<Settings>, 'in it' | 'beside it' | undefined]> = [
    ['in it, then off', subs(true, true), subs(false), undefined],
    ['beside it, then off', subs(true), subs(false), undefined],
    ['off, then in it', subs(false), subs(true, true), 'in it'],
    ['beside it, then in it', subs(true), subs(true, true), 'in it'],
    ['in it, then beside it', subs(true, true), subs(true), 'beside it']
  ]
  it.each(KINDS)('%s', async (what, first, then, wanted) => {
    const right = (await end(begin(lab, lab.video({ list: 'subs.m3u8' }), { settings: subs(false) }))).result!.filePath
    const chance = new Chance(SEED + KINDS.findIndex((k) => k[0] === what) * 7919)
    const wrong: string[] = []
    const happened = new Happened()
    let next = 0
    let done = 0
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        for (let n = next++; n < TIMES; n = next++) {
          const v = lab.video({ list: 'subs.m3u8', chance })
          const story: string[] = []
          let last: Ended = { ms: 0 }
          for (let stops = n ? 1 + chance.up(2) : 1; stops > 0 && !last.result; stops--) {
            const connections = chance.one([1, 4, 8])
            v.rules.ms = () => (SPAN / 120) * connections * (0.5 + chance.next())
            const limiter = fakeLimiter(0)
            const run = begin(lab, v, { settings: { connections, ...first }, limiter })
            // The subtitles come before the video.
            const half = async (): Promise<{ what: string; r: Ended }> => {
              await until(run, () => v.asked.filter((x) => !x.startsWith('s')).length > 20)
              silence(v)
              return { what: 'pause with the subtitles there', r: await stop(run, 'pause', chance) }
            }
            const d = n ? await disturbed(run, v, chance, SPAN, limiter) : await half()
            happened.note(d.what)
            story.push(`${d.what}${d.r.error ? ` (${d.r.error.code}: ${d.r.error.message})` : ''}; in the folder: ${readdirSync(v.dir).slice(0, 12).join(', ')}`)
            last = d.r
          }
          // It was over before anything happened to it.
          if (last.result) continue
          v.rules.ms = () => 10
          for (let i = 0; i < 4 && !last.result; i++) {
            last = await end(begin(lab, v, { settings: then }))
            if (last.error) story.push(`left alone: ${last.error.code}: ${last.error.message}`)
          }
          done++
          const say = (text: string): void => {
            wrong.push(`${v.id}: ${text}`)
            console.log(`${what} ${v.id}: ${text}\n  ${story.join('\n  ')}\n  in the folder: ${readdirSync(v.dir).join(', ')}`)
          }
          const is = await fault(last, right)
          if (is) say(is)
          if (!last.result) continue
          const beside = `${v.dir}/${basename(last.result.filePath).replace(/\.\w+$/, '')}.tr.srt`
          const cues = wanted === 'in it' ? cuesOf(last.result.filePath) : wanted && existsSync(beside) ? cuesOf(beside) : []
          const should = wanted ? Array.from({ length: 30 }, (_, i) => i * 2) : []
          if (cues.join() !== should.join()) say(`the subtitles have ${cues.join() || 'nothing'}`)
          const others = readdirSync(v.dir).filter((n) => n !== basename(last.result!.filePath) && !(wanted === 'beside it' && n === basename(beside)))
          if (others.length) say(`left for good: ${others.join(', ')}`)
        }
      })
    )
    console.log(`${what}: ${wrong.length} findings in ${done} videos; ${happened} (seed ${SEED})`)
    expect(done).toBeGreaterThan(0)
    expect(wrong).toEqual([])
  }, 60_000 + TIMES * 60_000)
})

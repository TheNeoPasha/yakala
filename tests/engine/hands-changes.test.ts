/**
 * What is different at the next start: the site offers another quality, the list of pieces is another one, the settings
 * (container, cover, details, chapters, subtitles) have been changed in between.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readdirSync } from 'node:fs'
import { basename } from 'node:path'
import type { Settings } from '../../src/shared/types'
import { begin, Chance, difference, end, openLab, probe, SEED, until, type Lab, type Video } from './helpers/hands'
import { haveBinaries } from './helpers/media'

const TIMES = Number(process.env.YAKALA_TIMES) || 3
const PLAIN: Partial<Settings> = { embedThumbnail: false, embedMetadata: false, embedChapters: false }

describe.skipIf(!haveBinaries())(`changed between two starts (real yt-dlp, seed ${SEED})`, () => {
  let lab: Lab
  let high = ''
  let low = ''
  beforeAll(async () => {
    lab = await openLab('hands-changes')
    const of = async (list: string): Promise<string> => (await end(begin(lab, lab.video({ list }), { settings: PLAIN }))).result!.filePath
    high = await of('x.m3u8')
    low = await of('low.m3u8')
  }, 120_000)
  afterAll(async () => await lab?.close())

  async function half(v: Video, s: Partial<Settings>, pieces = 30): Promise<void> {
    const ms = v.rules.ms
    v.rules.ms = () => 150
    const run = begin(lab, v, { settings: s })
    expect(await until(run, () => v.asked.length > pieces), 'paused half way').toBe(true)
    await run.task.pause()
    expect((await end(run)).result).toBeUndefined()
    v.rules.ms = ms
  }

  // Without the person's session (it is not kept over a restart of Yakala) many sites only offer less.
  it.each([
    ['only the lower one is offered by then', (text: string) => text.replace(/#EXT-X-STREAM-INF[^\n]*320x180[^\n]*\n[^\n]*\n/, '')],
    ['the higher one is offered only by then', (text: string) => text]
  ])('a site with two qualities, each in one file; %s', async (what, list) => {
    const early = what.startsWith('only') ? (text: string) => text : (text: string) => text.replace(/#EXT-X-STREAM-INF[^\n]*320x180[^\n]*\n[^\n]*\n/, '')
    const v = lab.video({ list: 'two.m3u8' })
    v.rules.list = (_, text) => early(text)
    await half(v, PLAIN)
    const kinds = new Set(v.asked.map((a) => a.split(' ')[0]))
    v.rules.list = (_, text) => list(text)
    const r = await end(begin(lab, v, { settings: PLAIN }))
    const is = r.result && [await difference(r.result.filePath, high), await difference(r.result.filePath, low)]
    const ok = !!is?.some((d) => !d)
    console.log(`${what}: begun with ${[...kinds].join()}, then ${[...new Set(v.asked.map((a) => a.split(' ')[0]))].join(' and ')}: ${r.error ? `${r.error.code}: ${r.error.message}` : ok ? 'one of them, whole' : `A MIXTURE; compared with the higher one: ${is![0]}`}`)
    expect(ok).toBe(true)
  }, 60_000)

  it('the list has one piece more at its beginning by then (an advertisement)', async () => {
    const v = lab.video()
    await half(v, PLAIN)
    v.rules.list = (_, text) => text.replace('#EXTINF', '#EXTINF:1.000000,\nlow0.ts\n#EXTINF')
    const r = await end(begin(lab, v, { settings: PLAIN }))
    expect(r.error).toBeUndefined()
    // The whole video, and the advertisement's second before it.
    expect(await difference(r.result!.filePath, high)).toMatch(
      /^video: 610 packets instead of 600, 0 missing, 0 twice, 10 that are not from it; sound: \d+ packets instead of \d+, 0 missing, 0 twice, \d+ that are not from it$/
    )
  }, 60_000)

  // What stays in the folder for good, when a step is not made again because the setting is off by now.
  const CHANGES: Array<[string, string, Partial<Settings>, Partial<Settings>]> = [
    ['details and chapters on, then off', 'page-x.m3u8.html', {}, PLAIN],
    ['details and chapters on, then off (apart)', 'page-master.m3u8.html', {}, PLAIN],
    ['MKV with a cover, then without', 'page-master.m3u8.html', { container: 'mkv' }, { container: 'mkv', ...PLAIN }],
    ['MKV, then automatic (apart)', 'page-master.m3u8.html', { container: 'mkv' }, {}],
    ['automatic, then MKV (apart)', 'page-master.m3u8.html', {}, { container: 'mkv' }],
    ['automatic, then MKV (one file)', 'page-x.m3u8.html', {}, { container: 'mkv' }],
    ['MKV, then automatic (one file)', 'page-x.m3u8.html', { container: 'mkv' }, {}]
  ]
  it.each(CHANGES)('%s', async (_, list, first, then) => {
    const rights = await Promise.all([first, then].map(async (s) => (await end(begin(lab, lab.video({ list }), { settings: s }))).result!.filePath))
    const chance = new Chance(SEED)
    const wrong: string[] = []
    let stopped = 0
    let next = 0
    await Promise.all(
      Array.from({ length: 3 }, async () => {
        while (next++ < TIMES * 4) {
          const v = lab.video({ list, chance, rules: { ms: () => 10 } })
          const run = begin(lab, v, { settings: first })
          // While one of the last steps is on.
          const which = chance.one([/\.temp\./, /\.meta$/, /^parca\.yakala-\w+\.(?:mp4|mkv)$/, /^parca\.yakala-\w+\.(?:mp4|mkv)$/])
          const late = chance.next() * 250
          let at = 0
          if (!(await until(run, () => (at ||= readdirSync(v.dir).some((n) => which.test(n)) ? Date.now() : 0) > 0 && Date.now() - at >= late))) {
            await end(run)
            continue
          }
          await run.task.pause()
          if ((await end(run)).result) continue
          stopped++
          const left = readdirSync(v.dir)
          const r = await end(begin(lab, v, { settings: then }))
          const d = r.result ? ((await difference(r.result.filePath, rights[1])) && (await difference(r.result.filePath, rights[0]))) : `${r.error?.code}: ${r.error?.message}`
          const more = r.result ? readdirSync(v.dir).filter((n) => n !== basename(r.result!.filePath)) : []
          const chapters = r.result && probe(r.result.filePath).chapters
          if (d || more.length) {
            wrong.push(`${d ?? ''}${more.length ? ` left for good: ${more.join(', ')}` : ''}`)
            console.log(`${v.id}: stopped with ${left.join(', ')}; then ${d ?? 'right'}, ${chapters} chapters; in the folder: ${readdirSync(v.dir).join(', ')}`)
          }
        }
      })
    )
    console.log(`${wrong.length} of ${stopped} wrong (seed ${SEED})`)
    expect(wrong).toEqual([])
  }, 60_000 + TIMES * 60_000)
})

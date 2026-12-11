/**
 * Cancelled at any moment, while it runs or after it was paused or left by a crash: nothing of the download is in the folder
 * afterwards, and what the person has there is as it was.
 *
 * YAKALA_TIMES=n: so many videos of each kind (3). YAKALA_SEED repeats the order of things (not to the millisecond).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readdirSync } from 'node:fs'
import type { DownloadRequest, Settings } from '../../src/shared/types'
import { begin, Chance, decoy, end, openLab, PIECES, SEED, until, type Lab, type No } from './helpers/hands'
import { Happened, moment, stop } from './helpers/hands-moments'
import { haveBinaries } from './helpers/media'

const TIMES = Number(process.env.YAKALA_TIMES) || 3
const AT_ONCE = Number(process.env.YAKALA_AT_ONCE) || 2
/** How long the pieces take, or a file that comes in one go (ms). */
const SPAN = 2500

describe.skipIf(!haveBinaries())(`cancelled (real yt-dlp, seed ${SEED})`, () => {
  let lab: Lab
  beforeAll(async () => {
    lab = await openLab('hands-cancel', { deps: { partTuning: { minSaved: 0, firstLook: 4096, minChunk: 32 * 1024, retrySleep: '0' } } })
  }, 120_000)
  afterAll(async () => await lab?.close())

  const subtitles = { enabled: true, langs: ['tr'], auto: false, embed: false }
  const part = { clip: { start: 11.3, end: 48.7 }, duration: PIECES }
  const KINDS: Record<string, { list: string; names: string[]; settings?: Partial<Settings>; request?: Partial<DownloadRequest> }> = {
    'HLS, one file': { list: 'page-x.m3u8.html', names: ['x'] },
    'HLS, apart': { list: 'page-master.m3u8.html', names: ['v', 'a'] },
    'DASH, apart, MKV': { list: 'page-av.mpd.html', names: ['0-', '1-'], settings: { container: 'mkv' } },
    'HLS, apart, subtitles beside it': { list: 'subs.m3u8', names: ['v', 'a', 's'], request: { subtitles } },
    'the sound, MP3': { list: 'page-master.m3u8.html', names: ['a'], request: { qualityId: 'audio-mp3', formatSelector: 'ba/b' } },
    'a part, HLS, one file': { list: 'x.m3u8', names: ['x'], request: part },
    'files in one go, apart': { list: 'page-apart.mpd.html', names: ['picture.mp4', 'sound.m4a'] },
    'a part of a file in one go': { list: 'whole.mp4', names: ['whole.mp4'], request: part }
  }
  it.concurrent.each(Object.keys(KINDS))('%s', async (name) => {
    const kind = KINDS[name]
    const chance = new Chance(SEED + Object.keys(KINDS).indexOf(name) * 7919)
    const happened = new Happened()
    const wrong: string[] = []
    let next = 0
    let done = 0
    let over = 0
    let slowest = 0
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        while (next++ < TIMES) {
          const v = lab.video({ list: kind.list, request: kind.request, chance })
          const mine = ['parcam.mp4', 'parca .mp4', 'parca notlar.txt', 'parca.notlar.docx'].map((n) => decoy(v.dir, n))
          const theirs = new Set(readdirSync(v.dir))
          const its = chance.one(kind.names)
          const no = chance.yes(0.4) ? { piece: 1 + chance.up(its === 's' ? 5 : PIECES), what: chance.one<No>([404, 403, 503, 'empty', 'gone']) } : undefined
          v.rules.wrong = (file, piece) => (no && file.startsWith(its) && piece === no.piece ? no.what : undefined)
          const connections = chance.one([1, 4, 8])
          v.rules.ms = () => (SPAN / PIECES) * connections * (0.5 + chance.next())
          v.rules.speed = lab.media.whole.length / (SPAN / 1000)
          const story: string[] = no ? [`${its}${no.piece}: ${no.what}`] : []
          let result = false
          // A start or two, and then it is cancelled: while it runs, or while it waits.
          const starts = 1 + chance.up(2)
          const waits = chance.yes(0.4)
          for (let i = 1; i <= starts && !result; i++) {
            const run = begin(lab, v, { settings: { connections, ...kind.settings } })
            const [when, is] = moment(run, v, chance, SPAN)
            const there = await until(run, is)
            const t0 = Date.now()
            if (!there) {
              const r = await end(run)
              result = !!r.result
              story.push(`over before "${when}"${r.error ? ` (${r.error.code}: ${r.error.message})` : ''}`)
              happened.note(`over before "${when}"`)
            } else if (i < starts || waits) {
              const how = chance.one(['pause', 'crash'] as const)
              result = !!(await stop(run, how, chance)).result
              story.push(`${how} ${when}`)
              happened.note(`${how} ${when}`)
            } else {
              await run.task.cancel()
              result = !!(await end(run)).result
              story.push(`cancelled ${when}, in ${Date.now() - t0} ms`)
              slowest = Math.max(slowest, Date.now() - t0)
              happened.note(`cancelled ${when}`)
            }
          }
          done++
          if (result) {
            over++
            continue
          }
          if (waits || /^over/.test(story.at(-1) ?? '')) {
            v.item.status = 'paused'
            await lab.engine.discard(v.item)
            story.push('cancelled while it waited')
          }
          const left = readdirSync(v.dir).filter((n) => !theirs.has(n))
          if (left.length) {
            wrong.push(`${v.id}: ${left.join(', ')}`)
            console.log(`${name} ${v.id}: left for good: ${left.join(', ')}\n  ${story.join('\n  ')}`)
          }
          if (mine.some((m) => !m.intact())) wrong.push(`${v.id}: a file of the person's own is gone or changed`)
        }
      })
    )
    console.log(`${name}: ${wrong.length} of ${done} wrong, ${over} were finished before; the slowest cancel took ${slowest} ms (seed ${SEED})`)
    console.log(`${name}: ${happened}`)
    expect(wrong).toEqual([])
  }, 60_000 + TIMES * 30_000)
})

/**
 * Like hands-chaos.test.ts, for files that come in one go: a Reel, or a file for the picture and one for the sound. A download is
 * started up to four times and paused, left by a crash of Yakala, or its yt-dlp is ended from outside, or it gets another limit.
 * The site refuses a file, gives nothing or a page instead of it, or the connection breaks in the middle, again and again. Then it
 * is left alone. In the end it is like one that nothing happened to, and nothing else is in the folder.
 *
 * YAKALA_TIMES=n: so many videos of each kind (2). YAKALA_SEED repeats the order of things (not to the millisecond).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { readdirSync } from 'node:fs'
import { basename } from 'node:path'
import type { DownloadRequest, Settings } from '../../src/shared/types'
import { fakeLimiter } from './helpers/engine'
import { begin, Chance, difference, end, openLab, SEED, type Ended, type Lab, type No, type Video } from './helpers/hands'
import { disturbed, Happened } from './helpers/hands-moments'
import { endYtDlp } from './helpers/hands-started'
import { haveBinaries } from './helpers/media'

vi.mock('node:child_process', async (original) => (await import('./helpers/hands-started')).noted(await original()))

const TIMES = Number(process.env.YAKALA_TIMES) || 2
const AT_ONCE = Number(process.env.YAKALA_AT_ONCE) || 2
/** How long all of it takes in a start that something happens to (ms). */
const SPAN = 3000

/** What the site does to a start, in words. `names`: its files, `all`: how long they are together. */
function trouble(v: Video, names: readonly string[], all: number, chance: Chance): string {
  const times = chance.one([1, 1, 2, 5, 30])
  if (chance.yes(0.4)) {
    const every = Math.round(all * (0.02 + chance.next() * 0.9))
    let next = v.sent + every
    let left = times
    v.rules.breaks = () => v.sent >= next && left-- > 0 && (next = v.sent + every) > 0
    return `the connection breaks after ${every} bytes, ${times} times`
  }
  const its = chance.one(names)
  const no = chance.one<No>([403, 404, 410, 416, 429, 500, 503, 'empty', 'gone', 'page', 'page'])
  // The first request of a link to a file only asks what it is.
  let asked = its === 'whole.mp4' ? -1 : 0
  v.rules.wrong = (file) => (file === its && ++asked > 0 && asked <= times ? no : undefined)
  return `${its}: ${no}, ${times} times`
}

describe.skipIf(!haveBinaries())(`files that come in one go, everything at random (real yt-dlp, seed ${SEED})`, () => {
  let lab: Lab
  beforeAll(async () => {
    lab = await openLab('hands-whole')
  }, 120_000)
  afterAll(async () => await lab?.close())

  interface Kind {
    list: string
    names: Array<'whole.mp4' | 'picture.mp4' | 'sound.m4a'>
    settings?: Partial<Settings>
    request?: Partial<DownloadRequest>
  }
  const PLAIN: Partial<Settings> = { embedThumbnail: false, embedMetadata: false, embedChapters: false }
  const KINDS: Record<string, Kind> = {
    'one file': { list: 'page-whole.mp4.html', names: ['whole.mp4'] },
    'one file, nothing added': { list: 'page-whole.mp4.html', names: ['whole.mp4'], settings: PLAIN },
    'one file, MKV': { list: 'page-whole.mp4.html', names: ['whole.mp4'], settings: { container: 'mkv' } },
    apart: { list: 'page-apart.mpd.html', names: ['picture.mp4', 'sound.m4a'] },
    'apart, nothing added, MKV': { list: 'page-apart.mpd.html', names: ['picture.mp4', 'sound.m4a'], settings: { ...PLAIN, container: 'mkv' } },
    'the sound, MP3': { list: 'page-apart.mpd.html', names: ['sound.m4a'], request: { qualityId: 'audio-mp3', formatSelector: 'ba/b' } },
    'the sound, M4A': { list: 'page-apart.mpd.html', names: ['sound.m4a'], request: { qualityId: 'audio-m4a', formatSelector: 'ba[ext=m4a]/ba/b' } }
  }

  it.concurrent.each(Object.keys(KINDS))('%s', async (name) => {
    const { list, names, settings, request } = KINDS[name]
    const right = (await end(begin(lab, lab.video({ list, request }), { settings }))).result!.filePath
    const all = names.reduce((sum, its) => sum + (its === 'whole.mp4' ? lab.media.whole : lab.media.apart[its]).length, 0)
    const chance = new Chance(SEED + Object.keys(KINDS).indexOf(name) * 7919)
    const happened = new Happened()
    const wrong: string[] = []
    let next = 0
    let done = 0
    let starts = 0
    let quiet = 0
    let again = 0
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        while (next++ < TIMES) {
          const v = lab.video({ list, request, chance })
          const story: string[] = []
          let refused = false
          let last: Ended = { ms: 0 }
          let left = 1 + chance.up(4)
          for (let more = 0; !last.result && more < 12; left--, more++) {
            const limiter = fakeLimiter(chance.one([0, 0, 0, 6e6]))
            Object.assign(v.rules, { wrong: () => undefined, breaks: undefined, speed: left > 0 ? all / (SPAN / 1000) : undefined })
            if (left > 0 && chance.yes(0.5)) {
              refused = true
              story.push(trouble(v, names, all, chance))
            }
            const run = begin(lab, v, { settings: { connections: chance.one([1, 4, 8]), ...settings }, limiter })
            starts++
            if (left > 0) {
              const { what, r } = await disturbed(run, v, chance, SPAN, limiter, { 'yt-dlp ended': () => endYtDlp(v) })
              happened.note(what)
              story.push(`${what}${r.error ? ` (${r.error.code}: ${r.error.message})` : ''}`)
              last = r
            } else {
              last = await end(run)
              if (last.error) story.push(`left alone: ${last.error.code}: ${last.error.message}`)
            }
            if (last.error?.code === 'HANGS') break
          }
          done++
          const say = (text: string): void => {
            wrong.push(`${v.id}: ${text}`)
            console.log(`${name} ${v.id}: ${text}\n  ${story.join('\n  ')}\n  in the folder: ${readdirSync(v.dir).join(', ')}; ${v.sent} bytes sent, it has ${all}`)
          }
          if (!last.result) {
            say(`NOT FINISHED: ${last.error?.code}: ${last.error?.message}`)
            continue
          }
          const is = await difference(last.result.filePath, right, request ? { sound: 'only' } : {})
          if (is) say(is)
          if (last.result.missingPieces) say(`says that ${last.result.missingPieces} pieces are missing`)
          const others = readdirSync(v.dir).filter((n) => n !== basename(last.result!.filePath))
          if (others.length) say(`left for good: ${others.join(', ')}`)
          if (!refused) {
            quiet++
            again += v.sent / all - 1
          }
        }
      })
    )
    console.log(`${name}: ${wrong.length} of ${done} wrong, ${starts} starts; without refusals ${((again / Math.max(1, quiet)) * 100).toFixed(0)} % more was sent than it has (seed ${SEED})`)
    console.log(`${name}: ${happened}`)
    expect(wrong).toEqual([])
  }, 60_000 + TIMES * 60_000)
})

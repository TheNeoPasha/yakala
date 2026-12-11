/**
 * A part of a video (request.clip) that is paused, left by a crash and given other limits at random moments: while its pieces are
 * fetched, while the part is cut out and while it gets its name. In the end it has the same packets as one that nobody disturbed.
 *
 * YAKALA_TIMES=n: so many videos of each kind (2). YAKALA_SEED repeats the order of things (not to the millisecond).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { DownloadRequest, Settings } from '../../src/shared/types'
import { fakeLimiter } from './helpers/engine'
import { begin, Chance, cuesOf, difference, end, openLab, PIECES, SEED, type Ended, type Lab, type No } from './helpers/hands'
import { disturbed, Happened } from './helpers/hands-moments'
import { haveBinaries } from './helpers/media'

const TIMES = Number(process.env.YAKALA_TIMES) || 2
const AT_ONCE = Number(process.env.YAKALA_AT_ONCE) || 2
/** How long the pieces of a start take that something happens to (ms). */
const SPAN = 2500

describe.skipIf(!haveBinaries())(`a part of a video (real yt-dlp, seed ${SEED})`, () => {
  let lab: Lab
  beforeAll(async () => {
    lab = await openLab('hands-clip', { deps: { partTuning: { minSaved: 0, firstLook: 4096, minChunk: 32 * 1024, retrySleep: '0' } } })
  }, 120_000)
  afterAll(async () => await lab?.close())

  const subtitles = { enabled: true, langs: ['tr'], auto: false, embed: false }
  const KINDS: Record<string, { list: string; names: string[]; settings?: Partial<Settings>; request?: Partial<DownloadRequest> }> = {
    'HLS, one file': { list: 'x.m3u8', names: ['x'] },
    'HLS, apart': { list: 'master.m3u8', names: ['v', 'a'] },
    'DASH, apart': { list: 'av.mpd', names: ['0-', '1-'] },
    'HLS, apart, MKV': { list: 'page-master.m3u8.html', names: ['v', 'a'], settings: { container: 'mkv' } },
    'one file that comes in one go': { list: 'whole.mp4', names: ['whole'] },
    'HLS, apart, subtitles beside it': { list: 'subs.m3u8', names: ['v', 'a'], request: { subtitles } },
    'the sound, MP3': { list: 'master.m3u8', names: ['a'], request: { qualityId: 'audio-mp3', formatSelector: 'ba/b' } }
  }
  it.concurrent.each(Object.keys(KINDS))('%s', async (name) => {
    const kind = KINDS[name]
    const request = { clip: { start: 11.3, end: 48.7 }, duration: PIECES, ...kind.request }
    const first = await end(begin(lab, lab.video({ list: kind.list, request }), { settings: kind.settings }))
    expect(first.error).toBeUndefined()
    const right = first.result!.filePath
    const cues = kind.request?.subtitles ? cuesOf(right.replace(/\.\w+$/, '.tr.srt')) : undefined
    const chance = new Chance(SEED + Object.keys(KINDS).indexOf(name) * 7919)
    const happened = new Happened()
    const wrong: string[] = []
    let next = 0
    let done = 0
    let starts = 0
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        while (next++ < TIMES) {
          const v = lab.video({ list: kind.list, request, chance })
          const story: string[] = []
          let refused = false
          let last: Ended = { ms: 0 }
          let left = 1 + chance.up(4)
          for (let more = 0; !last.result && more < 12; left--, more++) {
            const connections = chance.one([1, 4, 8])
            const limiter = fakeLimiter(chance.one([0, 0, 0, 6e6]))
            const its = chance.one(kind.names)
            // Refused for a moment only: the part is the same in the end.
            const no = left > 0 && chance.yes(0.3) ? { piece: 1 + chance.up(PIECES), what: chance.one<No>([503, 'gone', 429]), times: chance.one([1, 99]) } : undefined
            v.rules.wrong = (file, piece) => (no && file.startsWith(its) && (piece === no.piece || its === 'whole') && no.times-- > 0 ? no.what : undefined)
            if (no) story.push(`${its}${no.piece}: ${no.what}${no.times === 1 ? ' once' : ''}`)
            refused ||= !!no
            v.rules.ms = left > 0 ? () => (SPAN / 40) * connections * (0.5 + chance.next()) : () => 10
            v.rules.speed = left > 0 ? 5e6 : undefined
            const run = begin(lab, v, { settings: { connections, ...kind.settings }, limiter })
            starts++
            if (left > 0) {
              const { what, r } = await disturbed(run, v, chance, SPAN, limiter)
              happened.note(what)
              story.push(`-N ${connections} ${what}${r.error ? ` (${r.error.code}: ${r.error.message})` : ''}; ${(v.item.engineState as { part?: { how?: string } } | undefined)?.part?.how}`)
              last = r
            } else {
              last = await end(run)
              if (last.error) story.push(`-N ${connections} left alone: ${last.error.code}: ${last.error.message}`)
            }
            if (last.error?.code === 'HANGS') break
          }
          done++
          const say = (text: string): void => {
            wrong.push(`${v.id}: ${text}`)
            console.log(`${name} ${v.id}: ${text}\n  ${story.join('\n  ')}\n  in the folder: ${readdirSync(v.dir).join(', ')}`)
          }
          if (!last.result) {
            say(`NOT FINISHED: ${last.error?.code}: ${last.error?.message} ${(last.error?.detail ?? '').slice(-300)}`)
            continue
          }
          const is = await difference(last.result.filePath, right)
          if (is && !(refused && last.result.missingPieces)) say(is)
          if (last.result.missingPieces) console.log(`${name} ${v.id}: says that ${last.result.missingPieces} are missing${refused ? '' : ', though the site gave everything'}`)
          if (last.result.missingPieces && !refused) say('says that pieces are missing')
          const beside = cues && `${basename(last.result.filePath).replace(/\.\w+$/, '')}.tr.srt`
          const its = beside && (readdirSync(v.dir).includes(beside) ? cuesOf(join(v.dir, beside)) : [])
          if (its && its.join() !== cues?.join()) say(`the subtitles have ${its.join() || 'nothing'}`)
          const others = readdirSync(v.dir).filter((n) => n !== basename(last.result!.filePath) && n !== beside)
          if (others.length) say(`left for good: ${others.join(', ')}`)
        }
      })
    )
    console.log(`${name}: ${wrong.length} of ${done} wrong, ${starts} starts (seed ${SEED})`)
    console.log(`${name}: ${happened}`)
    expect(wrong).toEqual([])
  }, 60_000 + TIMES * 60_000)
})

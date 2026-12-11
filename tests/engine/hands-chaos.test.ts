/**
 * Everything that can go wrong, one after the other and at random: a download is started up to four times and paused, left by a
 * crash of Yakala (with an older state than the last one), or its yt-dlp is ended from outside. The site does not give a piece, or
 * some in a row, or nothing at all for a while. And there are other connections and limits every time. Then it is left alone. What
 * is in the video then, packet by packet, has to be right: it may only lack what the site did not give as long as a start was on,
 * and says how many pieces that are. And nothing else may be in the folder.
 *
 * YAKALA_TIMES=n: so many videos of each kind (2). YAKALA_SEED repeats the order of things (not to the millisecond).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { DownloadRequest, Settings } from '../../src/shared/types'
import { fakeLimiter } from './helpers/engine'
import { ALL, begin, Chance, cuesOf, end, openLab, packetsOf, PIECES, SEED, type Ended, type Lab, type No } from './helpers/hands'
import { disturbed, Happened } from './helpers/hands-moments'
import { endYtDlp } from './helpers/hands-started'
import { haveBinaries } from './helpers/media'

vi.mock('node:child_process', async (original) => (await import('./helpers/hands-started')).noted(await original()))

const TIMES = Number(process.env.YAKALA_TIMES) || 2
const AT_ONCE = Number(process.env.YAKALA_AT_ONCE) || 2
/** How long the pieces of a start take that something happens to (ms). */
const SPAN = 3000

/** The 30th piece of "x" is "x29.ts", and that of "0-" is "0-30.m4s": there a header comes first. Both are called by their number here. */
function pieceOf(file: string): string | undefined {
  const m = /^(\d+-|[a-z]+)(\d+)\.(?:ts|m4s|vtt)$/.exec(file)
  return m ? `${m[1]}${Number(m[2]) + (m[1].endsWith('-') ? 0 : 1)}` : undefined
}

/** What the site does to a start. `never`: the pieces that do not come at all. */
interface Trouble {
  what: string
  never: string[]
  wrong(file: string): No | undefined
}
function trouble(names: readonly string[], chance: Chance): Trouble {
  const its = chance.one(names)
  const most = its === 's' ? 5 : PIECES
  const no = chance.one<No>([404, 403, 410, 429, 500, 503, 'empty', 'gone', 'page'])
  // Often one of the last ones: none comes after them that could prove anything.
  const first = chance.yes(0.3) ? most - chance.up(4) : 1 + chance.up(most)
  const last = chance.yes(0.5) ? first : Math.min(most, first + 1 + chance.up(3))
  const pieces = ALL.slice(first - 1, last).map((n) => `${its}${n}`)
  const is = (file: string): boolean => pieces.includes(pieceOf(file) ?? '')
  const how = chance.one(['for a moment', 'never', 'never', 'nothing', 'nothing'] as const)
  if (how === 'never') return { what: `${pieces.join()}: ${no}`, never: pieces, wrong: (file) => (is(file) ? no : undefined) }
  // One run asks 11 times for a piece, but only once when the answer is empty or a page: the third time it counts as not there.
  // When the site gives nothing at all, it goes on with that in the looks, and at the next start.
  const times = 1 + chance.up(how === 'nothing' ? 150 : no === 'empty' || no === 'page' ? 2 : 10)
  let left = times
  let begun = false
  return {
    what: `${how === 'nothing' ? `everything from ${pieces[0]} on` : pieces.join()}: ${no}, ${times} times`,
    never: [],
    wrong: (file) => ((how === 'nothing' ? (begun ||= is(file)) && pieceOf(file) : is(file)) && left-- > 0 ? no : undefined)
  }
}

/** Which pieces `file` lacks, by what is in `right`; or what else is wrong with it, in words. */
async function lacks(file: string, right: string): Promise<{ video: number[]; sound: number[] } | string> {
  const [is, should] = await Promise.all([packetsOf(file).catch((e: Error) => e), packetsOf(right)])
  if (is instanceof Error) return `cannot be read: ${is.message.slice(0, 200)}`
  const out = { video: [] as number[], sound: [] as number[] }
  for (const kind of ['video', 'sound'] as const) {
    const at = new Map(should[kind].map((sum, i) => [sum, i]))
    const now = is[kind].map((sum) => at.get(sum) ?? -1)
    const strange = now.filter((x) => x < 0).length
    const order = now.filter((x, i) => i > 0 && x <= now[i - 1]).length
    const have = new Set(now)
    const per = should[kind].length / PIECES
    const gone = should[kind].flatMap((_, i) => (have.has(i) ? [] : [Math.floor((i + 0.5) / per) + 1]))
    // (The first and the last packet of the sound can belong to the piece beside it.)
    out[kind] = ALL.filter((piece) => gone.filter((p) => p === piece).length > per / 2)
    if (strange || order) return `${kind}: ${now.length} packets instead of ${should[kind].length}, ${strange} that are not from it, ${order} out of order or twice, ${gone.length} missing`
    if (Math.abs(gone.length - out[kind].length * per) > 0.1 * per * Math.max(1, out[kind].length)) return `${kind}: ${gone.length} packets missing, not whole pieces`
  }
  return out
}

describe.skipIf(!haveBinaries())(`everything at random (real yt-dlp, seed ${SEED})`, () => {
  let lab: Lab
  beforeAll(async () => {
    lab = await openLab('hands-chaos')
    // Most of today's HLS: a header, and pieces that are those of the DASH.
    const { lists, dash } = lab.media
    for (const id of [0, 1]) {
      const files = ALL.flatMap((n) => (dash[`${id}-${n}`] ? [`#EXTINF:1,\n${id}-${n}.m4s`] : []))
      lists[`f${id}.m3u8`] = `#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:1\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-MAP:URI="${id}-0.m4s"\n${files.join('\n')}\n#EXT-X-ENDLIST\n`
    }
    lists['fmp4.m3u8'] = lists['master.m3u8'].replace('a.m3u8', 'f1.m3u8').replace('v.m3u8', 'f0.m3u8')
  }, 120_000)
  afterAll(async () => await lab?.close())

  interface Kind {
    list: string
    /** What the pieces of its picture, its sound and its subtitles are called. One name: picture and sound are in one file. */
    names: string[]
    settings?: Partial<Settings>
    request?: Partial<DownloadRequest>
  }
  const subtitles = { enabled: true, langs: ['tr'], auto: false, embed: false }
  const KINDS: Record<string, Kind> = {
    'HLS, one file': { list: 'page-x.m3u8.html', names: ['x'] },
    'HLS, one file, nothing added': { list: 'x.m3u8', names: ['x'], settings: { embedThumbnail: false, embedMetadata: false, embedChapters: false } },
    'HLS, one file, MKV': { list: 'page-x.m3u8.html', names: ['x'], settings: { container: 'mkv' } },
    'HLS, encrypted': { list: 'e.m3u8', names: ['e'] },
    'HLS, apart': { list: 'page-master.m3u8.html', names: ['v', 'a'] },
    'HLS, apart, MKV': { list: 'page-master.m3u8.html', names: ['v', 'a'], settings: { container: 'mkv' } },
    'HLS, apart, fMP4': { list: 'page-fmp4.m3u8.html', names: ['0-', '1-'] },
    'HLS, apart, subtitles beside it': { list: 'subs.m3u8', names: ['v', 'a', 's'], request: { subtitles } },
    'HLS, apart, subtitles in it': { list: 'subs.m3u8', names: ['v', 'a', 's'], request: { subtitles: { ...subtitles, embed: true } } },
    'DASH, apart': { list: 'page-av.mpd.html', names: ['0-', '1-'] }
  }

  it.concurrent.each(Object.keys(KINDS))('%s', async (name) => {
    const { list, names, settings, request } = KINDS[name]
    const right = (await end(begin(lab, lab.video({ list, request }), { settings }))).result!.filePath
    const chance = new Chance(SEED + Object.keys(KINDS).indexOf(name) * 7919)
    const happened = new Happened()
    const wrong: string[] = []
    let next = 0
    let done = 0
    let again = 0
    let quiet = 0
    let missing = 0
    let starts = 0
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        while (next++ < TIMES) {
          const v = lab.video({ list, request, chance })
          const story: string[] = []
          const never = new Set<string>()
          let refused = false
          let last: Ended = { ms: 0 }
          let left = 1 + chance.up(4)
          for (let more = 0; !last.result && more < 12; left--, more++) {
            const connections = chance.one([1, 4, 8, 8, 16])
            const limiter = fakeLimiter(chance.one([0, 0, 0, 6e6]))
            const site = left > 0 && chance.yes(0.5) ? trouble(names, chance) : undefined
            v.rules.wrong = (file) => site?.wrong(file)
            refused ||= !!site
            for (const piece of site?.never ?? []) never.add(piece)
            if (site) story.push(site.what)
            // All of it takes about SPAN, with any number of connections (with a limit there is one); when it is left alone it is quick.
            v.rules.ms = left > 0 ? () => (SPAN / PIECES) * (limiter.limit ? 1 : connections) * (0.5 + chance.next()) : () => 15
            const run = begin(lab, v, { settings: { connections, ...settings }, limiter })
            starts++
            if (left > 0) {
              const { what, r } = await disturbed(run, v, chance, SPAN, limiter, { 'yt-dlp ended': () => endYtDlp(v) })
              happened.note(what)
              story.push(`-N ${connections} ${what}${r.error ? ` (${r.error.code}: ${r.error.message})` : ''}`)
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
            console.log(`${name} ${v.id}: ${text}\n  ${story.join('\n  ')}\n  in the folder: ${readdirSync(v.dir).join(', ')}; pieces asked for: ${v.asked.length}`)
          }
          if (!last.result) {
            say(`NOT FINISHED: ${last.error?.code}: ${last.error?.message}`)
            continue
          }
          const said = last.result.missingPieces ?? 0
          const is = await lacks(last.result.filePath, right)
          if (typeof is === 'string') say(is)
          else {
            const its = [is.video.map((n) => `${names[0]}${n}`), is.sound.map((n) => `${names[names.length > 1 ? 1 : 0]}${n}`)]
            const all = [...new Set(its.flat())]
            if (all.length !== said || (names.length === 1 && its[0].join() !== its[1].join())) say(`lacks ${its[0].join() || 'nothing'} of the picture and ${its[1].join() || 'nothing'} of the sound, and says ${said}`)
            const had = all.filter((piece) => !never.has(piece))
            if (had.length) say(`lacks ${had.join()}, which the site would have given`)
          }
          if (said) missing++
          const beside = request?.subtitles && !request.subtitles.embed ? 'parca.tr.srt' : undefined
          if (request?.subtitles) {
            const cues = !beside || readdirSync(v.dir).includes(beside) ? cuesOf(beside ? join(v.dir, beside) : last.result.filePath) : []
            const should = ALL.slice(0, 30).map((n) => (n - 1) * 2)
            if (refused ? cues.some((c, i) => i > 0 && c <= cues[i - 1]) : cues.join() !== should.join()) say(`the subtitles have ${cues.join() || 'nothing'}`)
          }
          const others = readdirSync(v.dir).filter((n) => n !== basename(last.result!.filePath) && n !== beside)
          if (others.length) say(`left for good: ${others.join(', ')}`)
          if (!refused) {
            quiet++
            again += v.asked.length - new Set(v.asked).size
          }
        }
      })
    )
    console.log(`${name}: ${wrong.length} of ${done} wrong, ${starts} starts, ${missing} say that pieces are missing; without refusals ${(again / Math.max(1, quiet)).toFixed(1)} pieces fetched again on average (seed ${SEED})`)
    console.log(`${name}: ${happened}`)
    expect(wrong).toEqual([])
  }, 60_000 + TIMES * 60_000)
})

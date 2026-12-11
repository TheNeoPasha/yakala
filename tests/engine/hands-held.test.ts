/**
 * Other programs in the folder, while a video is fetched and put together: one opens a file for seconds so that nobody else can
 * (a virus scanner, a sync program) or so that nobody can rename it (a player), one deletes pieces, notes and finished formats
 * or gives them another name, and writing to a file fails for a while. Then the download is left alone. It may have failed until
 * then, with an error; in the end it has to be right, and it has to be possible to finish it.
 *
 * YAKALA_TIMES=n: so many videos of each kind (2). YAKALA_SEED repeats the order of things (not to the millisecond).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readdirSync, renameSync, rmSync } from 'node:fs'
import { basename, join } from 'node:path'
import { begin, Chance, cuesOf, difference, end, openLab, PIECES, SEED, sizeIn, until, wait, type Ended, type Lab } from './helpers/hands'
import { Happened } from './helpers/hands-moments'
import { Other } from './helpers/hands-shell'
import { haveBinaries } from './helpers/media'

const TIMES = Number(process.env.YAKALA_TIMES) || 2
const AT_ONCE = Number(process.env.YAKALA_AT_ONCE) || 2
/** How long the pieces, or files that come in one go, take while the others are there (ms). */
const SPAN = 6000

type Act = 'held' | 'deleted' | 'renamed' | 'not writable'

const kindOf = (name: string): string => {
  if (/\.part-Frag\d+\.part$/.test(name)) return 'a piece that has begun'
  if (/\.part-Frag\d+$/.test(name)) return 'a piece'
  if (/\.part$/.test(name)) return 'the .part'
  if (/\.ytdl$/.test(name)) return 'the note'
  if (/\.temp\./.test(name)) return "ffmpeg's file"
  return /^parca\.yakala-[\da-f]{6}\.f/.test(name) ? 'a finished format' : 'the finished file'
}

describe.skipIf(!haveBinaries())(`other programs in the folder (real yt-dlp, seed ${SEED})`, () => {
  let lab: Lab
  let other: Other
  beforeAll(async () => {
    lab = await openLab('hands-held')
    other = new Other()
    await other.ask("'ready'")
  }, 120_000)
  afterAll(async () => {
    await other?.close()
    await lab?.close()
  })

  const KINDS: Array<[string, string, Act[]]> = [
    ['HLS, one file: held, and not writable', 'page-x.m3u8.html', ['held', 'not writable']],
    ['HLS, apart: held', 'page-master.m3u8.html', ['held']],
    ['HLS, one file: deleted and renamed', 'page-x.m3u8.html', ['deleted', 'renamed']],
    ['HLS, apart: deleted and renamed', 'page-master.m3u8.html', ['deleted', 'renamed']],
    ['DASH, apart: all of it', 'page-av.mpd.html', ['held', 'held', 'deleted', 'renamed', 'not writable']],
    ['files in one go, apart: all of it', 'page-apart.mpd.html', ['held', 'held', 'deleted', 'renamed', 'not writable']]
  ]
  it.concurrent.each(KINDS)('%s', async (kind, list, acts) => {
    const right = (await end(begin(lab, lab.video({ list })))).result!.filePath
    const chance = new Chance(SEED + KINDS.findIndex((k) => k[0] === kind) * 7919)
    const wrong: string[] = []
    const failures = new Map<string, number>()
    const happened = new Happened()
    let next = 0
    let done = 0
    let failed = 0
    let again = 0
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        while (next++ < TIMES) {
          const v = lab.video({ list, chance })
          const connections = chance.one([1, 4, 8])
          const story: string[] = []
          let last: Ended = { ms: 0 }
          const theirs: string[] = []
          /** One thing that another program does, to a file of a kind that is as likely as the others. */
          const disturb = async (): Promise<void> => {
            const names = readdirSync(v.dir).filter((n) => !theirs.includes(n))
            if (!names.length) return
            const which = chance.one([...new Set(names.map(kindOf))])
            const name = chance.one(names.filter((n) => kindOf(n) === which))
            const path = join(v.dir, name)
            const act = chance.one(acts)
            const did = (what: string): void => {
              story.push(what)
              happened.note(`${which} ${act}`)
            }
            if (act === 'held') {
              const share = chance.one(['None', 'None', 'Read', 'ReadWrite'])
              const ms = chance.one([200, 1000, 3000, 6000])
              const free = await other.hold(path, share)
              if (!free) return
              did(`${which} held (${share}) for ${ms} ms`)
              await wait(ms)
              await free()
            } else if (act === 'not writable') {
              if (!/\.part$|\.temp\./.test(name)) return
              const free = await other.lock(path, (sizeIn(v.dir, name) ?? 0) + chance.up(300_000), 1 << 30)
              if (!free) return
              did(`${which} cannot be written to`)
              await wait(chance.one([1000, 4000]))
              await free()
            } else {
              try {
                if (act === 'deleted') rmSync(path)
                else {
                  renameSync(path, join(v.dir, `mein ${name}`))
                  theirs.push(`mein ${name}`)
                }
                did(`${which} ${act} (${name})`)
              } catch {
                // Somebody has it open.
              }
            }
          }
          for (let start = 0; start < 8 && !last.result; start++) {
            const alone = start > 2
            v.rules.ms = alone ? () => 15 : () => (SPAN / PIECES) * connections * (0.5 + chance.next())
            v.rules.speed = alone ? undefined : lab.media.whole.length / (SPAN / 1000)
            const run = begin(lab, v, { settings: { connections } })
            const busy = (async () => {
              await run.begun
              for (let i = 0; !alone && i < 10 && !run.over; i++) {
                await wait(chance.next() * 1500)
                if (!run.over) await disturb()
              }
            })()
            last = await end(run)
            await busy
            if (last.error) {
              story.push(`-N ${connections}: ${last.error.code}: ${last.error.message} (${v.asked.length} pieces asked for by then; ${readdirSync(v.dir).length} files; ${(last.error.detail ?? '').replace(/\s+/g, ' ').slice(-300)})`)
              failed++
              const key = `${last.error.code}: ${last.error.message}`.replace(/[A-Z]:\\[^\s'"]*/g, '…')
              failures.set(key, (failures.get(key) ?? 0) + 1)
            }
            if (last.error?.code === 'HANGS') break
          }
          done++
          const twice = v.asked.length - new Set(v.asked).size
          again += twice
          if (twice > 15) console.log(`${kind} ${v.id}: ${twice} pieces fetched twice\n  ${story.join('\n  ')}`)
          const say = (text: string): void => {
            wrong.push(`${v.id}: ${text}`)
            console.log(`${kind} ${v.id}: ${text}\n  ${story.join('\n  ')}\n  in the folder: ${readdirSync(v.dir).join(', ')}`)
          }
          if (!last.result) {
            say(`CANNOT BE FINISHED: ${last.error?.code}: ${last.error?.message}`)
            continue
          }
          const is = await difference(last.result.filePath, right)
          if (is) say(is)
          if (last.result.missingPieces) say(`says that ${last.result.missingPieces} pieces are missing, though the site gives everything`)
          // What another program has open until the end goes once that lets go of it.
          const left = (): string[] => readdirSync(v.dir).filter((n) => n !== basename(last.result!.filePath) && !theirs.includes(n))
          for (const t0 = Date.now(); left().length && Date.now() - t0 < 5000; ) await wait(100)
          if (left().length) say(`left for good: ${left().join(', ')}`)
        }
      })
    )
    console.log(`${kind}: ${happened}`)
    console.log(`${kind}: ${wrong.length} of ${done} wrong; ${failed} starts failed (${[...failures].map(([k, n]) => `${n} x ${k}`).join('; ') || 'none'}); ${(again / Math.max(1, done)).toFixed(1)} pieces fetched again on average (seed ${SEED})`)
    expect(wrong).toEqual([])
  }, 60_000 + TIMES * 90_000)

  it('the subtitles are open all the time, and yt-dlp cannot delete them when they are in the video: they are not taken for others', async () => {
    const v = lab.video({ list: 'subs.m3u8', request: { subtitles: { enabled: true, langs: ['tr'], auto: false, embed: true } } })
    const run = begin(lab, v)
    const theirs = (): string[] => readdirSync(v.dir).filter((n) => n.endsWith('.tr.vtt'))
    expect(await until(run, () => theirs().length > 0)).toBe(true)
    // Reading and writing them is possible all the time, deleting them is not.
    const free = await other.hold(join(v.dir, theirs()[0]), 'ReadWrite')
    expect(free, 'held').toBeTruthy()
    const r = await end(run)
    const left = theirs()
    if (free) await free()
    expect([r.error, left.length]).toEqual([undefined, 1])
    for (let i = 0; theirs().length && i < 100; i++) await wait(100)
    expect(readdirSync(v.dir)).toEqual(['parca.mp4'])
    expect(cuesOf(r.result!.filePath)).toHaveLength(30)
  }, 60_000)
})

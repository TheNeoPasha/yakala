/**
 * A piece does not come, and yt-dlp writes an earlier one in its place (with several connections it may have the name of the one
 * that is just being written), finishes the file, and puts picture and sound together before Yakala has ended it. Just then the
 * download is paused, or Yakala is gone: at the next start that video must not be taken for the finished one.
 *
 * It does not always have such a name: how often it did is printed. YAKALA_TIMES=n: so many videos of each kind (4). YAKALA_SEED
 * repeats which piece it is and how long the others take.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { readdirSync } from 'node:fs'
import { basename } from 'node:path'
import { begin, Chance, end, fault, openLab, SEED, until, type Ended, type Lab } from './helpers/hands'
import { stop } from './helpers/hands-moments'
import { haveBinaries } from './helpers/media'

/** It takes a second until a program is ended, as on a computer that has a lot to do. */
vi.mock('node:child_process', async (original) => {
  const real = await original<typeof import('node:child_process')>()
  const execFile = new Proxy(real.execFile, { apply: (act, _, a: Parameters<typeof real.execFile>) => (a[0].endsWith('taskkill.exe') ? setTimeout(() => act(...a), 1000) : act(...a)) })
  return { ...real, default: { ...real, execFile }, execFile }
})

const TIMES = Number(process.env.YAKALA_TIMES) || 4
const AT_ONCE = Number(process.env.YAKALA_AT_ONCE) || 3

describe.skipIf(!haveBinaries()).concurrent(`an earlier piece instead of one that does not come (real yt-dlp, seed ${SEED})`, () => {
  let lab: Lab
  beforeAll(async () => {
    lab = await openLab('hands-instead')
  }, 120_000)
  afterAll(() => lab?.close())

  // The piece is one of the sound: that comes last.
  it.each([
    ['HLS', 'master.m3u8', 'a'],
    ['DASH', 'av.mpd', 'd1']
  ])('%s', async (kind, list, sound) => {
    const right = (await end(begin(lab, lab.video({ list })))).result!.filePath
    const chance = new Chance(SEED)
    const wrong: string[] = []
    let without = 0
    let next = 0
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        for (let i = next++; i < TIMES; i = next++) {
          const it = `${sound} ${40 + chance.up(15)}`
          const v = lab.video({ list, rules: { ms: () => 4 + chance.next() * 12 } })
          // Only the first answer is empty: there is no reason for anything to be missing.
          let refused = 0
          v.rules.wrong = () => (v.asked.at(-1) === it && !refused++ ? 'empty' : undefined)
          const run = begin(lab, v)
          const how = i % 2 ? 'crash' : 'pause'
          const made = await until(run, () => readdirSync(v.dir).some((n) => /\.yakala-[\da-f]{6}\.mp4$/.test(n)))
          if (made && v.asked.filter((x) => x === it).length === 1) without++
          let r: Ended = made ? await stop(run, how, chance) : await end(run)
          for (let start = 0; start < 3 && !r.result; start++) r = await end(begin(lab, v))
          const is = await fault(r, right)
          const others = readdirSync(v.dir).filter((n) => n !== basename(r.result?.filePath ?? ''))
          if (!is && !others.length) continue
          wrong.push(`${v.id}, ${it}, ${how}: ${is ?? `left for good: ${others.join(', ')}`}`)
          console.log(wrong.at(-1))
        }
      })
    )
    console.log(`${kind}: ${wrong.length} of ${TIMES} wrong; ${without} times the video had been made without the piece (seed ${SEED})`)
    expect(wrong).toEqual([])
  }, 60_000 + TIMES * 30_000)
})

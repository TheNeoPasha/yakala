/**
 * What a real 1.0.5 left goes on with this version: the engine of that version fetches the first part with the real yt-dlp, is
 * paused in the middle (that is what the update does to a running download), and this one goes on. (YouTube: hands-youtube.test.ts)
 *
 * YAKALA_TIMES=n: so many videos of each kind (2), the first one is paused in the middle for certain. YAKALA_SEED repeats the moments.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { AppEngine } from '../../src/main/engine/ytdlp/facade'
import { fakeHttpEngine, testLog } from './helpers/engine'
import { begin, Chance, end, ENGINE_DEPS, engineOf, fault, openLab, PIECES, SEED, sizeIn, type Lab } from './helpers/hands'
import { have105, paused105, sourcesOf105 } from './helpers/hands-105'
import { BUNDLED_BIN, haveBinaries } from './helpers/media'

const TIMES = Number(process.env.YAKALA_TIMES) || 2

describe.skipIf(!haveBinaries() || !have105()).concurrent(`a download that 1.0.5 began (real yt-dlp, seed ${SEED})`, () => {
  let lab: Lab
  let old: AppEngine
  beforeAll(async () => {
    lab = await openLab('hands-105')
    const src = sourcesOf105(join(lab.base, 'v105'))
    old = (await engineOf(src)).createEngineWith({ userDataDir: join(lab.base, 'old'), bundledBinDir: BUNDLED_BIN, tempDir: join(lab.base, 'oldtmp'), log: testLog }, { httpEngine: fakeHttpEngine(), ...ENGINE_DEPS })
    expect((await old.init(() => {})).state).toBe('ready')
  }, 120_000)
  afterAll(async () => {
    await old?.dispose()
    await lab?.close()
  })

  /** What the folder looks like, for the report: the note, the pieces that wait, the .part in pieces. */
  function look(dir: string, sizes: readonly number[]): string {
    return readdirSync(dir)
      .filter((n) => n.endsWith('.ytdl'))
      .map((n) => {
        const name = n.slice(0, -5)
        const note = readFileSync(join(dir, n), 'utf8')
        let at = 0
        const size = existsSync(join(dir, `${name}.part`)) ? readFileSync(join(dir, `${name}.part`)).length : 0
        let pieces = 0
        while (pieces < sizes.length && at + sizes[pieces] <= size) at += sizes[pieces++]
        const waiting = readdirSync(dir).flatMap((x) => (x.startsWith(`${name}.part-Frag`) && !x.endsWith('.part') ? [Number(/Frag(\d+)/.exec(x)?.[1])] : []))
        return `${name}: note ${/"index": (\d+)/.exec(note)?.[1] ?? JSON.stringify(note)}, in the file ${pieces}${at === size ? '' : ' and a half'}, waiting ${waiting.sort((a, b) => a - b).join(' ') || 'none'}`
      })
      .join('; ')
  }

  /** So many pieces it has; 0: it comes in one go. */
  const KINDS: Array<[string, string, number, number]> = [
    ['HLS, one file, 8 connections', 'x.m3u8', PIECES, 8],
    ['HLS, one file, 4 connections', 'x.m3u8', PIECES, 4],
    ['HLS, one file, 1 connection', 'x.m3u8', PIECES, 1],
    ['HLS, apart, 8 connections', 'master.m3u8', 2 * PIECES, 8],
    ['DASH, apart, 8 connections', 'av.mpd', 2 * PIECES, 8],
    ['one file that comes in one go', 'whole.mp4', 0, 8]
  ]
  it.each(KINDS)('%s', async (kind, list, pieces, connections) => {
    const right = (await end(begin(lab, lab.video({ list }), { settings: { connections } }))).result!.filePath
    const sizes = list === 'x.m3u8' ? lab.media.ts.map((p) => p.length) : []
    const chance = new Chance(SEED)
    const wrong: string[] = []
    let stopped = 0
    let again = 0
    let next = 0
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        for (let i = next++; i < TIMES; i = next++) {
          const v = lab.video({ list, chance })
          // A minute of it takes about two and a half seconds.
          v.rules.ms = () => (2500 / PIECES) * connections * (0.5 + chance.next())
          v.rules.speed = lab.media.whole.length / 2.5
          const after = pieces ? 2 + chance.up(pieces - 10) : Math.floor((0.1 + 0.7 * chance.next()) * lab.media.whole.length)
          const first = begin(lab, v, { engine: old, settings: { connections } })
          const paused = await paused105(first, () => (pieces ? v.asked.length : v.sent) >= after, !i)
          if (!i) expect(paused).toBe(true)
          if (!paused) continue
          stopped++
          const left = pieces ? look(v.dir, sizes) : readdirSync(v.dir).join(', ')
          const had = Math.max(0, ...readdirSync(v.dir).map((n) => sizeIn(v.dir, n) ?? 0))
          const sent = v.sent
          v.rules.ms = () => 15
          v.rules.speed = undefined
          const r = await end(begin(lab, v, { settings: { connections } }))
          const is = await fault(r, right)
          const others = readdirSync(v.dir).filter((n) => n !== basename(r.result?.filePath ?? ''))
          again += pieces ? v.asked.length - new Set(v.asked).size : (v.sent - sent + had) / lab.media.whole.length - 1
          if (!is && !others.length) continue
          wrong.push(`${v.id}: ${is ?? `left for good: ${others.join(', ')}`}`)
          console.log(`${v.id} (after ${after}; ${left}): ${is ?? 'right'}; in the folder: ${readdirSync(v.dir).join(', ')}`)
        }
      })
    )
    console.log(`${kind}: ${wrong.length} of ${stopped} wrong, ${(again / Math.max(1, stopped)).toFixed(2)} ${pieces ? 'pieces' : 'of the whole'} fetched again on average (seed ${SEED})`)
    expect(wrong).toEqual([])
  }, 60_000 + TIMES * 20_000)
})

/**
 * The folder is not there for a while: a stick that is pulled out, a drive in the network that loses its connection. It happens
 * while the video is fetched, put together and finished; it comes back while yt-dlp still runs, or later, and then the download
 * is gone on with. (The folder is a junction here; what yt-dlp has open stays open, as on a network drive that comes back.)
 *
 * YAKALA_TIMES=n: so many videos of each kind (1). YAKALA_SEED repeats the order of things (not to the millisecond).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { lstatSync, mkdirSync, readdirSync, renameSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { Settings } from '../../src/shared/types'
import { begin, Chance, difference, end, openLab, SEED, silence, until, wait, type Ended, type Lab } from './helpers/hands'
import { haveBinaries } from './helpers/media'

const TIMES = Number(process.env.YAKALA_TIMES) || 1
const AT_ONCE = Number(process.env.YAKALA_AT_ONCE) || 5
const SPAN = 3000

describe.skipIf(!haveBinaries()).concurrent(`the folder is gone for a while (real yt-dlp, seed ${SEED})`, () => {
  let lab: Lab
  beforeAll(async () => {
    lab = await openLab('hands-gone')
  }, 120_000)
  afterAll(async () => {
    const stick = join(lab.base, 'stick')
    mkdirSync(stick, { recursive: true })
    for (const n of readdirSync(stick)) if (lstatSync(join(stick, n)).isSymbolicLink()) rmdirSync(join(stick, n))
    await lab?.close()
  })

  /** A folder on a drive that can be taken away. */
  async function stick(name: string): Promise<{ real: string; dir: string; on(): Promise<void>; off(): Promise<void> }> {
    const real = join(lab.base, 'real', name)
    const dir = join(lab.base, 'stick', name)
    mkdirSync(real, { recursive: true })
    mkdirSync(join(lab.base, 'stick'), { recursive: true })
    // On a drive that is away nobody can make the folder anew: a file has its name meanwhile.
    const inPlace = async (make: () => void): Promise<void> => {
      for (let i = 0; ; i++) {
        try {
          return make()
        } catch (e) {
          // Somebody was quicker, with a folder; it may be in use for a moment.
          if (i > 500 || lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) throw e
          try {
            rmSync(dir, { recursive: true, force: true })
          } catch {
            await wait(20)
          }
        }
      }
    }
    const on = (): Promise<void> => inPlace(() => (rmSync(dir, { recursive: true, force: true }), symlinkSync(real, dir, 'junction')))
    const off = (): Promise<void> => (rmdirSync(dir), inPlace(() => writeFileSync(dir, '')))
    await on()
    return { real, dir, on, off }
  }

  const KINDS: Array<[string, string, Partial<Settings>]> = [
    ['HLS, one file', 'page-x.m3u8.html', {}],
    ['HLS, apart', 'page-master.m3u8.html', {}],
    ['DASH, apart', 'page-av.mpd.html', {}],
    ['one file that comes in one go', 'whole.mp4', {}]
  ]
  const rights = new Map<string, Promise<string>>()
  /** The same video, undisturbed. */
  const rightOf = (list: string, s: Partial<Settings>): Promise<string> => {
    const get = rights.get(list) ?? end(begin(lab, lab.video({ list }), { settings: s })).then((r) => r.result!.filePath)
    rights.set(list, get)
    return get
  }
  it.each(KINDS)('at any moments: %s', async (kind, list, s) => {
    const right = await rightOf(list, s)
    const chance = new Chance(SEED + KINDS.findIndex((k) => k[0] === kind) * 7919)
    const wrong: string[] = []
    const failures = new Map<string, number>()
    let next = 0
    let done = 0
    let times = 0
    let again = 0
    let silent = 0
    let holes = 0
    await Promise.all(
      Array.from({ length: AT_ONCE }, async (_, lane) => {
        while (next++ < TIMES) {
          const { real, dir, on, off } = await stick(`${kind.replace(/\W/g, '')}-${lane}-${next}`)
          const v = lab.video({ list, chance, dir })
          const story: string[] = []
          let last: Ended = { ms: 0 }
          const disturb = 1 + chance.up(3)
          for (let start = 0; start < 10 && !last.result; start++) {
            const connections = chance.one([1, 4, 8])
            const alone = start >= disturb
            v.rules.ms = alone ? () => 15 : () => (SPAN / 60) * connections * (0.5 + chance.next())
            v.rules.speed = alone ? undefined : 4e6
            const run = begin(lab, v, { settings: { connections, ...s } })
            if (alone) {
              last = await end(run)
              if (last.error) story.push(`-N ${connections} left alone: ${last.error.code}: ${last.error.message}; ${readdirSync(real).length} files`)
              continue
            }
            await run.begun
            await wait(chance.next() * SPAN * 1.3)
            if (run.over) {
              last = await end(run)
              continue
            }
            const ms = chance.one([50, 300, 1500, 6000])
            await off()
            times++
            await wait(ms)
            await on()
            last = await end(run)
            story.push(`-N ${connections}: gone for ${ms} ms${last.error ? ` (${last.error.code}: ${last.error.message}; ${(last.error.detail ?? '').replace(/\s+/g, ' ').slice(-200)})` : last.result ? ', finished all the same' : ''}`)
            if (last.error) failures.set(last.error.code, (failures.get(last.error.code) ?? 0) + 1)
            if (last.error?.code === 'HANGS') break
          }
          done++
          again += v.asked.length - new Set(v.asked).size
          const say = (text: string): void => {
            wrong.push(`${v.id}: ${text}`)
            console.log(`${kind} ${v.id}: ${text}\n  ${story.join('\n  ')}\n  in the folder: ${readdirSync(real).join(', ')}`)
          }
          if (!last.result) {
            say(`CANNOT BE FINISHED: ${last.error?.code}: ${last.error?.message}`)
            continue
          }
          const is = await difference(last.result.filePath, right)
          const said = last.result.missingPieces ?? 0
          if (is && !said) silent++
          if (said) holes++
          if (is || said) say(`${is ?? 'the same video'}; says that ${said} pieces are missing, and the site gives everything`)
          const others = readdirSync(real).filter((n) => n !== basename(last.result!.filePath))
          if (others.length) say(`left for good: ${others.join(', ')}`)
        }
      })
    )
    console.log(`${kind}: ${wrong.length} of ${done} wrong (${silent} without a word, ${holes} with a hole though all is there), gone ${times} times; errors: ${[...failures].map(([k, n]) => `${n} x ${k}`).join(', ') || 'none'}; ${(again / Math.max(1, done)).toFixed(1)} pieces fetched again on average (seed ${SEED})`)
    expect(wrong).toEqual([])
  }, 60_000 + TIMES * 60_000)

  it.each(KINDS.slice(0, 3))('half way, for six seconds, then it is there again and the download is left alone: %s', async (kind, list, s) => {
    const right = await rightOf(list, s)
    const { real, dir, on, off } = await stick(`once-${kind.replace(/\W/g, '')}`)
    const v = lab.video({ list, dir, rules: { ms: () => 150 } })
    const run = begin(lab, v, { settings: { connections: 4, ...s } })
    expect(await until(run, () => v.asked.length > 44)).toBe(true)
    await off()
    const away = v.asked.length
    await wait(6000)
    await on()
    let r = await end(run)
    const said = r.error && `${r.error.code}: ${r.error.message}`
    // In the files, and waiting for their turn after them.
    const { files } = (v.item.engineState as { joined: { files: Record<string, { n: number }> } }).joined
    const waits = (name: string): boolean => {
      const piece = /^(.+)\.part-Frag(\d+)$/.exec(name)
      return !!piece && Number(piece[2]) > (files[piece[1]]?.n ?? 0)
    }
    const there = Object.values(files).reduce((sum, f) => sum + f.n, 0) + readdirSync(real).filter(waits).length
    const before = v.asked.length
    v.rules.ms = () => 10
    for (let i = 0; i < 3 && !r.result; i++) r = await end(begin(lab, v, { settings: s }))
    const is = r.result ? await difference(r.result.filePath, right) : `NOT FINISHED: ${r.error?.code}: ${r.error?.message}`
    const lacked = new Set(v.asked).size - there
    console.log(`${kind}: away after ${away} pieces (${said ?? 'nothing was said'}); ${there} pieces are there when it is over, ${lacked} are not; then ${is ?? 'right'}${r.result?.missingPieces ? `, says that ${r.result.missingPieces} are missing` : ''}, with ${v.asked.length - before} pieces`)
    expect(is).toBeUndefined()
    expect(r.result?.missingPieces).toBeUndefined()
    // What is there is not fetched again, but for the first one after a start (joined.ts, resumes).
    if (said) expect(v.asked.length - before).toBeLessThanOrEqual(lacked + 1)
  }, 180_000)

  it.each(KINDS)('the folder gets another name while it is paused, and its old one back before the last start: %s', async (kind, list, s) => {
    const right = await rightOf(list, s)
    const v = lab.video({ list })
    const half = async (): Promise<Ended> => {
      Object.assign(v.rules, { ms: () => 150, speed: 5e6 })
      const from = v.asked.length
      const sent = v.sent
      const run = begin(lab, v, { settings: { connections: 4, ...s } })
      await until(run, () => v.asked.length - from > 24 || v.sent - sent > 3e6)
      silence(v)
      await run.task.pause()
      return end(run)
    }
    expect((await half()).result).toBeUndefined()
    const before = readdirSync(v.dir)
    renameSync(v.dir, `${v.dir} eski`)
    // Gone on with in between: it begins anew in a folder of the old name, and is paused again.
    const second = await half()
    expect(second.result).toBeUndefined()
    const between = readdirSync(v.dir).length
    rmSync(v.dir, { recursive: true, force: true })
    renameSync(`${v.dir} eski`, v.dir)
    expect(readdirSync(v.dir)).toEqual(before)
    v.rules.ms = () => 10
    v.rules.speed = undefined
    let r: Ended = { ms: 0 }
    for (let i = 0; i < 3 && !r.result; i++) r = await end(begin(lab, v, { settings: s }))
    const is = r.result ? await difference(r.result.filePath, right) : `NOT FINISHED: ${r.error?.code}: ${r.error?.message} ${(r.error?.detail ?? '').slice(-200)}`
    console.log(`${kind}: ${before.length} files under another name, ${between} made meanwhile; then ${is ?? 'right'}${r.result?.missingPieces ? `, says that ${r.result.missingPieces} are missing` : ''}; in the folder: ${readdirSync(v.dir).join(', ')}`)
    expect(is).toBeUndefined()
    expect(r.result?.missingPieces).toBeUndefined()
    expect(readdirSync(v.dir)).toHaveLength(1)
  }, 180_000)
})

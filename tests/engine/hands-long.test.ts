/**
 * A folder so deep that yt-dlp's names for the pieces are longer than Windows allows by default: the folder is given to yt-dlp in
 * two ways then, and which one it is can change between two starts (the ids of the formats are known by the second one). Stopped
 * at random moments and gone on with. As in longpath-offline.test.ts the yt-dlp here is a copy that has Windows' old limit.
 *
 * YAKALA_TIMES=n: so many videos of each kind for every length (1, for a few of them). YAKALA_SEED repeats the order of things (not to the millisecond).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { Settings } from '../../src/shared/types'
import { createBinaries } from '../../src/main/engine/binaries'
import { fakeLimiter, testLog } from './helpers/engine'
import { begin, Chance, end, fault, openLab, SEED, type Ended, type Lab } from './helpers/hands'
import { disturbed, Happened } from './helpers/hands-moments'
import { BUNDLED_BIN, bundledYtDlp, haveBinaries, ROOT } from './helpers/media'

const TIMES = Number(process.env.YAKALA_TIMES)
const AT_ONCE = Number(process.env.YAKALA_AT_ONCE) || 4
const SPAN = 2000

describe.skipIf(!haveBinaries()).concurrent(`a deep folder (real yt-dlp with Windows' old limit, seed ${SEED})`, () => {
  let lab: Lab
  const res = join(ROOT, 'test-output', `hands-long-res-${process.pid}`)
  const inside = join(res, 'yt-dlp', '_internal')
  beforeAll(async () => {
    const src = dirname(bundledYtDlp() as string)
    mkdirSync(join(res, 'yt-dlp'), { recursive: true })
    const exe = readFileSync(join(src, 'yt-dlp.exe'))
    const from = exe.indexOf('<longPathAware ')
    const to = exe.indexOf('</longPathAware>', from) + '</longPathAware>'.length
    if (from < 0 || to - from > 200) throw new Error('the bundled yt-dlp declares no longPathAware element')
    writeFileSync(join(res, 'yt-dlp', 'yt-dlp.exe'), exe.fill(0x20, from, to))
    if (existsSync(join(src, '_internal'))) symlinkSync(join(src, '_internal'), inside, 'junction')
    const binaries = createBinaries({ userDataDir: join(res, 'userdata'), bundledBinDir: res, tempDir: join(res, 'tmp'), log: testLog, allowDownload: false, systemPath: BUNDLED_BIN })
    lab = await openLab('hands-long', { deps: { binaries } })
  }, 120_000)
  afterAll(async () => {
    await lab?.close()
    // Only the link: what it points to is everybody's.
    if (existsSync(inside)) rmdirSync(inside)
    rmSync(res, { recursive: true, force: true, maxRetries: 5 })
  })

  /** A folder of exactly `length` characters for a video. */
  const deep = (id: number, length: number): string => {
    let p = join(lab.base, 'out', `d${id}`)
    while (p.length + 42 <= length) p = join(p, 'Müşteri İşleri ve Çalışma Dosyaları 2026')
    return p.length + 2 <= length ? join(p, 'ğüşiöçı'.repeat(10).slice(0, length - p.length - 1)) : p
  }

  const KINDS: Array<[string, string, Partial<Settings>]> = [
    ['HLS, one file', 'page-x.m3u8.html', {}],
    ['HLS, apart', 'page-master.m3u8.html', {}],
    ['DASH, apart, MKV', 'page-av.mpd.html', { container: 'mkv' }]
  ]
  // From 152 on the folder is given in its long form as long as nobody knows the formats' ids; from 209 (HLS, apart) and 211 on it always is.
  const LENGTHS = TIMES ? [166, 201, 208, 209, 211, 218, 226, 240, 300] : [201, 209, 218, 300]
  let folders = 0
  it.each(KINDS)('%s', async (name, list, s) => {
    const right = (await end(begin(lab, lab.video({ list }), { settings: s }))).result!.filePath
    const chance = new Chance(SEED + KINDS.findIndex((k) => k[0] === name) * 7919)
    const wrong: string[] = []
    const jobs = LENGTHS.flatMap((length) => Array.from({ length: TIMES || 1 }, () => length))
    const many = jobs.length
    const happened = new Happened()
    let starts = 0
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        for (let length = jobs.pop(); length !== undefined; length = jobs.pop()) {
          const v = lab.video({ list, dir: deep(++folders, length), chance })
          const story: string[] = []
          let last: Ended = { ms: 0 }
          for (let left = 1 + chance.up(3); !last.result && left > -4; left--) {
            const connections = chance.one([1, 4, 8])
            v.rules.ms = left > 0 ? () => (SPAN / 60) * connections * (0.5 + chance.next()) : () => 10
            const limiter = fakeLimiter(0)
            const run = begin(lab, v, { settings: { connections, ...s }, limiter })
            starts++
            if (left > 0) {
              const d = await disturbed(run, v, chance, SPAN, limiter)
              happened.note(d.what)
              story.push(`${d.what}${d.r.error ? ` (${d.r.error.code}: ${d.r.error.message})` : ''}; in the folder: ${readdirSync(v.dir).slice(0, 8).join(', ')}`)
              last = d.r
            } else {
              last = await end(run)
              if (last.error) story.push(`left alone: ${last.error.code}: ${last.error.message}`)
            }
          }
          const say = (text: string): void => {
            wrong.push(`${v.id} (${v.dir.length}): ${text}`)
            console.log(`${name} ${v.id}, a folder of ${v.dir.length} characters: ${text}\n  ${story.join('\n  ')}\n  in the folder: ${readdirSync(v.dir).join(', ')}`)
          }
          const is = await fault(last, right)
          if (is) say(is)
          const others = readdirSync(v.dir).filter((n) => last.result && n !== basename(last.result.filePath))
          if (others.length) say(`left for good: ${others.join(', ')}`)
        }
      })
    )
    console.log(`${name}: ${wrong.length} findings in ${many} videos, ${starts} starts, folders of ${LENGTHS.join(', ')} characters; ${happened} (seed ${SEED})`)
    expect(wrong).toEqual([])
  }, 60_000 + (TIMES || 1) * LENGTHS.length * 60_000)
})

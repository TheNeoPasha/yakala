/**
 * A video that lacks a piece, because its site does not have it, says so in the list (DownloadItem.missingPieces). It has to say
 * so as well when the download is stopped while the details are written into the finished file, and goes on later: the files that
 * the pieces were counted for are gone by then (the formats were put together, the sound became an MP3, the video an MKV).
 * ffmpeg is slow here (helpers/hands-slow.ts), so that the moment can be met.
 *
 * YAKALA_TIMES=n does each of them so often.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { DownloadRequest, Settings } from '../../src/shared/types'
import { anyState, begin, Chance, copy, difference, end, openLab, SEED, until, type Lab, type Video } from './helpers/hands'
import { haveCompiler, slowFfmpeg, type Slow } from './helpers/hands-slow'
import { haveBinaries, ROOT } from './helpers/media'

const TIMES = Number(process.env.YAKALA_TIMES) || 1
/** A step takes about three seconds then: ffmpeg sleeps after many a packet, however fast it is to read. */
const PACE = 3000

describe.skipIf(!haveBinaries() || !haveCompiler())(`a piece is missing, and the last step is interrupted (real yt-dlp, seed ${SEED})`, () => {
  const bin = join(ROOT, 'test-output', `hands-missing-lost-bin-${process.pid}`)
  let lab: Lab
  let slow: Slow
  beforeAll(async () => {
    slow = slowFfmpeg(bin)
    lab = await openLab('hands-missing-lost', { deps: { binaries: slow.binaries } })
  }, 120_000)
  afterAll(async () => {
    await lab?.close()
    rmSync(bin, { recursive: true, force: true, maxRetries: 5 })
  })

  interface Kind {
    list: string
    refused: string
    settings?: Partial<Settings>
    request?: Partial<DownloadRequest>
    /** Only the last step is left. The names are without "parca", and without the name that it has until it is finished. */
    when(names: string[]): boolean
  }
  const together = (names: string[]): boolean => names.includes('.mp4') && !names.some((n) => n.startsWith('.f'))
  const KINDS: Record<string, Kind> = {
    'picture and sound apart (HLS)': { list: 'page-master.m3u8.html', refused: 'v29.ts', when: together },
    'picture and sound apart (DASH)': { list: 'page-av.mpd.html', refused: '1-30.m4s', when: together },
    'one file, MKV': { list: 'page-x.m3u8.html', refused: 'x29.ts', settings: { container: 'mkv' }, when: (names) => names.includes('.mkv') && !names.includes('.mp4') },
    'the sound, MP3': {
      list: 'page-master.m3u8.html',
      refused: 'a29.ts',
      request: { qualityId: 'audio-mp3', formatSelector: 'ba/b' },
      when: (names) => names.includes('.mp3') && !names.some((n) => n === '.mp4' || n === '.m4a')
    }
  }
  const fresh = ({ list, refused, request }: Kind): Video => lab.video({ list, request, rules: { ms: () => 10, wrong: (file) => (file === refused ? 404 : undefined) } })

  it('it is paused then, or Yakala is gone: it still says so in the end', async () => {
    const chance = new Chance(SEED)
    const wrong: string[] = []
    let stopped = 0
    // One ffmpeg for all of them, so they are slow at the same time.
    slow.speed(undefined)
    const rights = await Promise.all(Object.values(KINDS).map((kind) => end(begin(lab, fresh(kind), { settings: kind.settings }))))
    expect(rights.map((r) => r.result?.missingPieces), 'not disturbed').toEqual([1, 1, 1, 1])
    const all = Object.entries(KINDS).flatMap(([name, kind], i) => (['paused', 'Yakala is gone'] as const).map((how) => ({ name, kind, how, right: rights[i].result!.filePath })))
    for (let i = 0; i < TIMES; i++) {
      slow.speed(PACE)
      const left = await Promise.all(
        all.map(async ({ name, kind, how, right }) => {
          const v = fresh(kind)
          const run = begin(lab, v, { settings: kind.settings })
          const late = chance.next() * 1000
          let at = 0
          const there = (): boolean => (at ||= kind.when(readdirSync(v.dir).map((n) => n.replace(/^parca(?:\.yakala-[\da-f]{6})?/, ''))) ? Date.now() : 0) > 0 && Date.now() - at >= late
          if (await until(run, there)) await run.task.pause()
          if ((await end(run)).result) return []
          if (how === 'Yakala is gone') v.item.engineState = copy(run.states[anyState(run, chance)])
          return [{ name, kind, how, right, v, names: readdirSync(v.dir).join(', ') }]
        })
      )
      slow.speed(undefined)
      await Promise.all(
        left.flat().map(async ({ name, kind, how, right, v, names }) => {
          stopped++
          const r = await end(begin(lab, v, { settings: kind.settings }))
          const is = r.result ? await difference(r.result.filePath, right) : `${r.error?.code}: ${r.error?.message}`
          const says = r.result?.missingPieces ?? 0
          console.log(`${name}, ${v.id}: ${how} with ${names}; then it says that ${says} pieces are missing; compared with the one that was not disturbed: ${is ?? 'the same video'}; in the folder: ${readdirSync(v.dir).join(', ')}`)
          if (is || says !== 1) wrong.push(`${name}, ${how}: says ${says}${is ? `, ${is}` : ''}`)
        })
      )
    }
    console.log(`${wrong.length} of ${stopped} wrong (seed ${SEED})`)
    expect(stopped).toBeGreaterThan(0)
    expect(wrong).toEqual([])
  }, 180_000 + TIMES * 120_000)
})

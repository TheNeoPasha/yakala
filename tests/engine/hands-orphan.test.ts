/**
 * Yakala is gone in the middle (a crash, "End task") while ffmpeg puts the video together. Windows ends yt-dlp with it (libuv's
 * job), but not the ffmpeg that yt-dlp has started: that one goes on writing. The person opens Yakala again and goes on with the
 * download before it is done. The same when only yt-dlp is ended (a virus scanner): then Yakala itself begins again at once.
 * ffmpeg is as slow here as with a film of some gigabytes (helpers/hands-slow.ts).
 *
 * YAKALA_TIMES=n does each of them so often (by default each kind is ended once, in one of the two ways).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { readdirSync, rmSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { Settings } from '../../src/shared/types'
import { anyState, begin, Chance, copy, end, fault, openLab, SEED, until, wait, type Lab } from './helpers/hands'
import { haveCompiler, slowFfmpeg, type Slow } from './helpers/hands-slow'
import { haveBinaries, ROOT } from './helpers/media'

/** Every yt-dlp that is started, by the folder it writes to. */
const started = vi.hoisted(() => [] as Array<{ pid: number | undefined; line: string }>)
vi.mock('node:child_process', async (original) => {
  const real = await original<typeof import('node:child_process')>()
  const spawn = (...a: Parameters<typeof real.spawn>): ReturnType<typeof real.spawn> => {
    const p = real.spawn(...a)
    started.push({ pid: p.pid, line: `${a[0]} ${(a[1] as string[] | undefined)?.join(' ') ?? ''}` })
    return p
  }
  return { ...real, default: { ...real, spawn }, spawn }
})

const MANY = Number(process.env.YAKALA_TIMES)
const TIMES = MANY || 1
/** On a computer that has a lot to do, the slow ffmpeg is slower still. */
const LONG = 600_000
/** ffmpeg takes six seconds. So long after it began yt-dlp is ended, and so long after that the download goes on, at the most. */
const WAIT = MANY ? 3000 : 1500

describe.skipIf(!haveBinaries() || !haveCompiler()).concurrent(`Yakala is gone, and its ffmpeg goes on (real yt-dlp, seed ${SEED})`, () => {
  let lab: Lab
  let slow: Slow
  const bin = join(ROOT, 'test-output', `hands-orphan-bin-${process.pid}`)
  const KINDS: Array<[string, string, Partial<Settings>, RegExp]> = [
    ['picture and sound apart, put together', 'page-master.m3u8.html', {}, /^parca\.yakala-[\da-f]{6}\.temp\.mp4$/],
    ['picture and sound apart (DASH), put together', 'page-av.mpd.html', {}, /^parca\.yakala-[\da-f]{6}\.temp\.mp4$/],
    ['picture and sound apart (DASH), MKV', 'page-av.mpd.html', { container: 'mkv' }, /^parca\.yakala-[\da-f]{6}\.temp\.mkv$/],
    ['one file, its sound repaired', 'page-x.m3u8.html', {}, /^parca\.yakala-[\da-f]{6}\.temp\.mp4$/],
    // That is written beside the .mp4 it is made of, and has its last name from the start.
    ['one file, MKV', 'page-x.m3u8.html', { container: 'mkv' }, /^parca\.yakala-[\da-f]{6}\.mkv$/]
  ]
  const rights = new Map<string, string>()
  beforeAll(async () => {
    slow = slowFfmpeg(bin)
    lab = await openLab('hands-orphan', { deps: { binaries: slow.binaries } })
    await Promise.all(KINDS.map(async ([kind, list, s]) => rights.set(kind, (await end(begin(lab, lab.video({ list }), { settings: s }), 'last', LONG)).result!.filePath)))
  }, LONG)
  afterAll(async () => {
    await lab?.close()
    rmSync(bin, { recursive: true, force: true, maxRetries: 5 })
  })

  const WAYS = ['Yakala is gone', 'only yt-dlp is ended'] as const
  const CASES = KINDS.flatMap((k, i) => WAYS.filter((_, j) => MANY || j === i % 2).map((how) => [how, ...k] as const))
  it.each(CASES)('%s: %s', async (how, kind, list, s, writing) => {
    const right = rights.get(kind)!
    const chance = new Chance(SEED)
    const wrong: string[] = []
    let ended = 0
    for (let i = 0; i < TIMES; i++) {
      const v = lab.video({ list, rules: { ms: () => 10 } })
      slow.takes(6, v.id)
      const run = begin(lab, v, { settings: s })
      const late = chance.next() * WAIT
      let at = 0
      const was = await until(run, () => (at ||= readdirSync(v.dir).some((n) => writing.test(n)) ? Date.now() : 0) > 0 && Date.now() - at >= late)
      if (!was) {
        console.log(`${v.id}: over before it could be ended`)
        continue
      }
      ended++
      // What Windows does when Yakala is gone: yt-dlp ends, its ffmpeg does not.
      const its = started.filter((p) => p.line.includes('yt-dlp.exe') && p.line.includes(join('out', v.id, 'parca'))).at(-1)
      process.kill(its!.pid as number)
      // Only that one is slow.
      slow.takes(undefined, v.id)
      if (how === 'Yakala is gone') void run.task.pause()
      const first = await end(run, 'last', LONG)
      const left = readdirSync(v.dir)
      const pause = first.result ? 0 : chance.next() * WAIT
      const errors = first.error ? [`${first.error.code}: ${first.error.message}`] : []
      let r = first
      if (!r.result) {
        if (how === 'Yakala is gone') v.item.engineState = copy(run.states[anyState(run, chance)])
        await wait(pause)
        r = await end(begin(lab, v, { settings: s }), 'last', LONG)
        if (r.error) errors.push(`${r.error.code}: ${r.error.message}`)
      }
      const is = await fault(r, right)
      // The one from before may still be on.
      await wait(5000)
      const later = r.result && (await fault(r, right))
      const others = readdirSync(v.dir).filter((n) => n !== basename(r.result?.filePath ?? ''))
      // It waits until the other one is done, and says nothing.
      const bad = [is, later && `changed afterwards: ${later}`, errors.join('; '), others.length && `left for good: ${others.join(', ')}`].filter(Boolean).join('; ')
      console.log(
        `${v.id}: ended ${late.toFixed(0)} ms after ffmpeg began; ${first.result ? 'Yakala went on by itself' : `left: ${left.join(', ')}; begun again after ${pause.toFixed(0)} ms`}: ${bad || 'right'}; in the folder: ${readdirSync(v.dir).join(', ')}`
      )
      if (bad) wrong.push(`${v.id}: ${bad}`)
    }
    console.log(`${how}, ${kind}: ${wrong.length} of ${ended} wrong (seed ${SEED})`)
    expect(ended).toBeGreaterThan(0)
    expect(wrong).toEqual([])
  }, (1 + TIMES) * LONG)
})

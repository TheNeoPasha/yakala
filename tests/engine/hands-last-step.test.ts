/**
 * Stopped while the last step is on: the sound becomes an MP3, the video an MKV. What is called finished afterwards has its whole
 * length, and what was made half is not left in the folder.
 *
 * YAKALA_TIMES=10 stops each of them so often (1).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { DownloadRequest, Settings } from '../../src/shared/types'
import { begin, Chance, end, madeIn, openLab, probe, processes, SEED, sizeIn, until, type Lab } from './helpers/hands'
import { ff, haveBinaries } from './helpers/media'

const TIMES = Number(process.env.YAKALA_TIMES) || 1

describe.skipIf(!haveBinaries())(`stopped in the last step (real yt-dlp, seed ${SEED})`, () => {
  let lab: Lab
  const files = new Map<string, { type: string; data: Buffer }>()
  beforeAll(async () => {
    lab = await openLab('hands-last-step', { extra: (file) => files.get(file) })
    const { dir } = lab.media
    // Ten minutes of sound, and a video of 250 MB: what is made of them takes long enough to be stopped.
    await ff(['-stream_loop', '9', '-i', join(dir, 'whole.mp4'), '-map', '0:a', '-c', 'copy', join(dir, 'sound.m4a')])
    await ff(['-stream_loop', '19', '-i', join(dir, 'whole.mp4'), '-c', 'copy', '-movflags', '+faststart', join(dir, 'video.mp4')])
    // The same in pieces.
    for (const [name, of] of [['sound', 'sound.m4a'], ['video', 'video.mp4']]) {
      await ff(['-i', join(dir, of), '-c', 'copy', '-f', 'hls', '-hls_time', '60', '-hls_playlist_type', 'vod', '-hls_segment_filename', join(dir, `${name}%d.ts`), join(dir, `${name}.m3u8`)])
    }
    const types: Record<string, string> = { ts: 'video/mp2t', m3u8: 'application/vnd.apple.mpegurl', m4a: 'audio/mp4', mp4: 'video/mp4' }
    for (const name of readdirSync(dir)) {
      const m = /^(?:sound|video)\d*\.(\w+)$/.exec(name)
      if (m) files.set(name, { type: types[m[1]], data: readFileSync(join(dir, name)) })
    }
  }, 120_000)
  afterAll(async () => await lab?.close())

  interface Case {
    list: string
    request?: Partial<DownloadRequest>
    settings?: Partial<Settings>
    /** What it is made of, the ending of what is made, and by how many bytes of that it is stopped at the latest. */
    of: string
    makes: string
    upTo: number
  }
  const MP3 = { request: { qualityId: 'audio-mp3', formatSelector: 'ba/b' }, of: 'sound.m4a', makes: 'mp3', upTo: 12e6 }
  const MKV = { settings: { container: 'mkv' as const }, of: 'video.mp4', makes: 'mkv', upTo: 60e6 }
  const CASES: Record<string, Case> = {
    'the sound as MP3': { list: 'sound.m4a', ...MP3 },
    'a video that comes in one file, as MKV': { list: 'video.mp4', ...MKV },
    'the sound as MP3, from pieces': { list: 'sound.m3u8', ...MP3 },
    'a video that comes in pieces, as MKV': { list: 'video.m3u8', ...MKV }
  }
  it.each(Object.keys(CASES))('%s: paused while it is made, then gone on with', async (name) => {
    const c = CASES[name]
    const seconds = probe(join(lab.media.dir, c.of)).duration
    const chance = new Chance(SEED)
    const wrong: string[] = []
    let stopped = 0
    // One can be done before the pause gets there.
    for (let i = 1; stopped < TIMES && i <= 2 * TIMES + 4; i++) {
      const v = lab.video({ list: c.list, request: c.request })
      const run = begin(lab, v, { settings: c.settings })
      const at = 1 + chance.next() * c.upTo
      if (await until(run, () => madeIn(v.dir, c.makes) >= at)) await run.task.pause()
      if ((await end(run)).result) continue
      stopped++
      const left = readdirSync(v.dir).map((n) => `${n} ${sizeIn(v.dir, n)}`).join(', ')
      const r = await end(begin(lab, v, { settings: c.settings }))
      const is = r.result ? probe(r.result.filePath).duration : NaN
      const said = r.result?.missingPieces
      const bad = r.error ? `${r.error.code}: ${r.error.message}` : Math.abs(is - seconds) > 1 ? `FINISHED WITH ${is.toFixed(1)} s OF ${seconds.toFixed(1)} s` : said && `${said} pieces are said to be missing`
      const more = r.result ? readdirSync(v.dir).filter((n) => n !== basename(r.result!.filePath)) : []
      console.log(`${name} ${i}: stopped with ${left}; then ${bad || `right (${is.toFixed(1)} s of ${seconds.toFixed(1)} s)`}${more.length ? `; left in the folder for good: ${more.join(', ')}` : ''}`)
      if (bad || more.length) wrong.push(`${bad || ''} ${more.join()}`)
    }
    console.log(`${name}: ${wrong.length} of ${stopped} wrong (seed ${SEED})`)
    expect(stopped).toBe(TIMES)
    expect(wrong).toEqual([])
  }, 60_000 + TIMES * 60_000)

  it('ffmpeg ends in the middle of the MP3 (it crashes, a virus scanner or somebody ends it): whatever is called finished is whole', async () => {
    const seconds = probe(join(lab.media.dir, MP3.of)).duration
    const wrong: string[] = []
    let ended = 0
    for (let i = 1; ended < TIMES && i <= 2 * TIMES + 4; i++) {
      const v = lab.video({ list: 'sound.m4a', request: MP3.request })
      const run = begin(lab, v)
      expect(await until(run, () => madeIn(v.dir, 'mp3') > 0)).toBe(true)
      for (const pid of await processes('ffmpeg.exe', `${basename(lab.base)}?out?${v.id}?parca`)) {
        try {
          process.kill(pid)
          ended++
        } catch {
          // It was faster.
        }
      }
      const how: string[] = []
      // The person tries it again, if they have to.
      let r = await end(run)
      for (let again = 0; !r.result && again < 2; again++) {
        how.push(r.error?.code ?? '?')
        r = await end(begin(lab, v))
      }
      const is = r.result ? probe(r.result.filePath).duration : NaN
      how.push(`finished with ${is.toFixed(1)} s of ${seconds.toFixed(1)} s`)
      console.log(`ffmpeg was ended: ${how.join(', then ')}; in the folder: ${readdirSync(v.dir).join(', ')}`)
      if (!(Math.abs(is - seconds) <= 1)) wrong.push(how.join())
    }
    console.log(`ffmpeg was ended ${ended} times, ${wrong.length} wrong (seed ${SEED})`)
    expect(ended).toBe(TIMES)
    expect(wrong).toEqual([])
  }, 60_000 + TIMES * 60_000)
})

/**
 * A power cut while a video is fetched, put together and finished. What is on the disk then is not taken from the engine's own
 * notes: every flush is seen here (FileHandle.datasync), and the sizes of all files over the last minute. After the cut a file
 * has its name, its size and its times as Windows had them, and zeros where nothing had been flushed and the last minute wrote.
 *
 * YAKALA_TIMES=n: n videos whose sound takes more than a minute, n whose sound takes seconds, 4n of each other kind (0, 1 and 2),
 * and three kinds more.
 * YAKALA_SEED repeats the order of things (not to the millisecond).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { AsyncLocalStorage } from 'node:async_hooks'
import { closeSync, openSync, readdirSync, readFileSync, statSync, utimesSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import type { DownloadRequest, Settings } from '../../src/shared/types'
import { anyState, begin, Chance, cuesOf, end, fault, madeIn, openLab, PIECES, SEED, silence, until, wait, type Ended, type Lab, type Running, type Video } from './helpers/hands'
import { ff, haveBinaries } from './helpers/media'

/** When Windows was started last, for each video by itself. */
const windows = vi.hoisted(() => ({ now: undefined as { getStore(): { started: number } | undefined } | undefined, started: Date.now() - 3_600_000 }))
const boot = new AsyncLocalStorage<{ started: number }>()
windows.now = boot
vi.mock('node:os', async (original) => ({ ...(await original<typeof import('node:os')>()), uptime: () => (Date.now() - (windows.now?.getStore()?.started ?? windows.started)) / 1000 }))

/**
 * What of every file is on the disk for certain, by the file itself (a new name changes nothing): what it had when the run
 * began, the size it had when a flush began, and never more than it was cut back to.
 */
const disk = vi.hoisted(() => ({ flushed: new Map<string, number>() }))
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  const open = async (...a: Parameters<typeof real.open>): Promise<Awaited<ReturnType<typeof real.open>>> => {
    const fh = await real.open(...a)
    for (const name of ['datasync', 'sync'] as const) {
      const flush = fh[name].bind(fh)
      fh[name] = async () => {
        const s = await fh.stat({ bigint: true })
        await flush()
        const key = String(s.ino)
        disk.flushed.set(key, Math.max(disk.flushed.get(key) ?? 0, Number(s.size)))
      }
    }
    return fh
  }
  const truncate = async (...a: Parameters<typeof real.truncate>): Promise<void> => {
    const { ino } = await real.stat(a[0], { bigint: true })
    await real.truncate(...a)
    disk.flushed.set(String(ino), Math.min(disk.flushed.get(String(ino)) ?? 0, a[1] ?? 0))
  }
  return { ...real, default: { ...real, open, truncate }, open, truncate }
})

/** What had been flushed when a yt-dlp was over: what a pause flushes after that did not happen. */
const ends = vi.hoisted(() => [] as Array<{ line: string; flushed?: Map<string, number>; at?: number }>)
vi.mock('node:child_process', async (original) => {
  const real = await original<typeof import('node:child_process')>()
  const spawn = (...a: Parameters<typeof real.spawn>): ReturnType<typeof real.spawn> => {
    const p = real.spawn(...a)
    const it: (typeof ends)[number] = { line: `${a[0]} ${(a[1] as string[] | undefined)?.join(' ') ?? ''}` }
    ends.push(it)
    p.once('exit', () => Object.assign(it, { flushed: new Map(disk.flushed), at: performance.now() }))
    return p
  }
  return { ...real, default: { ...real, spawn }, spawn }
})

const MANY = Number(process.env.YAKALA_TIMES)
const TIMES = MANY || 1
const MINUTE = 60_000

describe.skipIf(!haveBinaries()).concurrent(`a power cut (real yt-dlp, seed ${SEED})`, () => {
  let lab: Lab
  const files = new Map<string, { type: string; data: Buffer }>()
  /** When its Windows was started last. */
  const started = new Map<Video, number>()
  beforeAll(async () => {
    lab = await openLab('hands-power-cut', { extra: (file) => files.get(file) })
    const { dir } = lab.media
    // Twenty minutes, picture and sound apart, in pieces of a minute.
    const pieces = (name: string): string[] => ['-f', 'hls', '-hls_time', '60', '-hls_playlist_type', 'vod', '-hls_segment_filename', join(dir, `${name}%d.ts`), join(dir, `${name}.m3u8`)]
    await ff(['-stream_loop', '19', '-i', join(dir, 'whole.mp4'), '-map', '0:v', '-c', 'copy', ...pieces('bigv')])
    await ff(['-stream_loop', '19', '-i', join(dir, 'whole.mp4'), '-map', '0:a', '-c', 'copy', ...pieces('biga')])
    for (const name of readdirSync(dir)) if (/^big[va]\d+\.ts$/.test(name)) files.set(name, { type: 'video/mp2t', data: readFileSync(join(dir, name)) })
    for (const n of ['bigv', 'biga']) files.set(`${n}.m3u8`, { type: 'application/vnd.apple.mpegurl', data: readFileSync(join(dir, `${n}.m3u8`)) })
    files.set('big.m3u8', { type: 'application/vnd.apple.mpegurl', data: Buffer.from(lab.media.lists['master.m3u8'].replace('URI="a.m3u8"', 'URI="biga.m3u8"').replace('v.m3u8', 'bigv.m3u8')) })
  }, 120_000)
  afterAll(async () => await lab?.close())

  /** How long every file of a folder was, and when. */
  function watch(dir: string): { seen: Map<string, Array<[number, number]>>; stop(): void } {
    const seen = new Map<string, Array<[number, number]>>()
    const look = (): void => {
      for (const name of readdirSync(dir)) {
        const s = statSync(join(dir, name), { bigint: true, throwIfNoEntry: false })
        if (!s) continue
        const list = seen.get(String(s.ino)) ?? []
        if (list.at(-1)?.[1] !== Number(s.size)) list.push([Date.now(), Number(s.size)])
        seen.set(String(s.ino), list)
      }
    }
    const timer = setInterval(look, 50)
    return { seen, stop: () => clearInterval(timer) }
  }

  /** The power is gone. What every file has on the disk, in words. */
  function cut(dir: string, seen: Map<string, Array<[number, number]>>, flushed: ReadonlyMap<string, number>, chance: Chance): string {
    const at = Date.now()
    const say: string[] = []
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      const s = statSync(path, { bigint: true })
      const size = Number(s.size)
      // What was there a minute ago is on the disk by itself; of what came later anything can be there.
      const long = (seen.get(String(s.ino)) ?? []).filter(([t]) => t <= at - MINUTE).at(-1)?.[1] ?? 0
      const sure = Math.min(size, Math.max(long, flushed.get(String(s.ino)) ?? 0))
      const on = chance.yes(0.5) ? sure : sure + Math.floor(chance.next() * (size - sure))
      if (on < size) {
        const fd = openSync(path, 'r+')
        const zeros = Buffer.alloc(1 << 20)
        for (let i = on; i < size; i += zeros.length) writeSync(fd, zeros, 0, Math.min(zeros.length, size - i), i)
        closeSync(fd)
        utimesSync(path, Number(s.atimeMs) / 1000, Number(s.mtimeNs) / 1e9)
      }
      if (say.length < 8) say.push(`${name} ${size}${on < size ? ` (${on} on the disk, written ${((at - Number(s.mtimeMs)) / 1000).toFixed(0)} s ago)` : ''}`)
    }
    return say.join(', ')
  }

  const start = (v: Video, s: Partial<Settings>): Running => boot.run({ started: started.get(v) ?? windows.started }, () => begin(lab, v, { settings: s }))

  /** What is wrong with it: what is called finished is right, and on the disk with everything that belongs to it. */
  async function finished(r: Ended, right: string, v: Video): Promise<string | undefined> {
    const is = await fault(r, right)
    if (is) return is
    const there = readdirSync(v.dir)
    const beside = there.filter((n) => v.item.request.subtitles && n.endsWith('.tr.srt'))
    if (there.length > 1 + beside.length) return `left for good: ${there.join(', ')}`
    if (v.item.request.subtitles && !(beside[0] && cuesOf(join(v.dir, beside[0])).length === 30)) return `its subtitles are not whole: ${there.join(', ')}`
    for (const name of there) {
      const { ino, size } = statSync(join(v.dir, name), { bigint: true })
      const on = disk.flushed.get(String(ino)) ?? 0
      if (on < Number(size)) return `finished, and only ${on} of the ${size} bytes of ${name} are on the disk`
    }
    return undefined
  }

  /** It was faster than the cut: undefined when there was none before. After cuts it has to be right as well. */
  async function finishedAnyway(r: Ended, right: string, v: Video): Promise<string | undefined> {
    if (!started.has(v)) return undefined
    const is = await finished(r, right, v)
    if (is) console.log(`${v.id}: after cuts ${is}; in the folder: ${readdirSync(v.dir).join(', ')}`)
    return is ?? 'right'
  }

  /** One video; the power goes as soon as `when` is true. With `more` it is gone again before the video is done: 'cut'. */
  async function through(v: Video, right: string, chance: Chance, s: Partial<Settings>, when: (v: Video) => boolean, more = false): Promise<string | undefined> {
    // What is there survived the last cut, or a pause.
    for (const name of readdirSync(v.dir)) {
      const { ino, size } = statSync(join(v.dir, name), { bigint: true })
      disk.flushed.set(String(ino), Number(size))
    }
    const w = watch(v.dir)
    const run = start(v, s)
    // When each state was handed out.
    const at = run.states.map(() => 0)
    const push = run.states.push.bind(run.states)
    run.states.push = (...x) => (at.push(...x.map(() => performance.now())), push(...x))
    const was = await until(run, () => when(v), 180_000)
    w.stop()
    if (!was) return finishedAnyway(await end(run), right, v)
    await run.task.pause()
    const first: Ended = await end(run)
    if (first.result) return finishedAnyway(first, right, v)
    // The power went when yt-dlp ended: what was flushed and handed out after that (by the pause, or on its way) did not happen.
    const over = ends.filter((e) => e.line.includes('yt-dlp.exe') && e.line.includes(join('out', v.id, 'parca'))).at(-1)
    const flushed = over?.flushed ?? new Map(disk.flushed)
    const last = Math.max(0, at.filter((t) => t <= (over?.at ?? Infinity)).length - 1)
    run.states.length = last + 1
    run.written = Math.min(run.written, last)
    const state = run.states[anyState(run, chance)]
    v.item.engineState = state
    const joined = (state?.joined ?? {}) as { files?: Record<string, { n: number; bytes: number; whole?: true }>; parts?: Record<string, number>; look?: string }
    const left = `${cut(v.dir, w.seen, flushed, chance)}; the list said ${JSON.stringify({ ...Object.fromEntries(Object.entries(joined.files ?? {}).map(([name, j]) => [name, `${j.n} pieces, ${j.bytes}${j.whole ? ' whole' : ''}`])), ...joined.parts })}${state === run.states[0] && last > 0 ? ' (from before this start)' : ''}`
    // A computer does not start twice in a few seconds.
    await wait(Math.max(0, (started.get(v) ?? 0) + 7000 - Date.now()))
    started.set(v, Date.now())
    if (more) {
      console.log(`${v.id}: cut with ${left}`)
      return 'cut'
    }
    v.rules.ms = () => 10
    v.rules.speed = undefined
    v.slow = undefined
    let r: Ended = {} as Ended
    const errors: string[] = []
    for (let i = 0; i < 3 && !r.result; i++) {
      r = await end(start(v, s))
      if (r.error) errors.push(`${r.error.code}: ${r.error.message}`)
    }
    const is = await finished(r, right, v)
    console.log(`${v.id}: cut with ${left}; then ${errors.length && r.result ? `${errors.join('; ')}, then ` : ''}${is ?? 'right'}; in the folder: ${readdirSync(v.dir).join(', ')}`)
    return is ?? 'right'
  }

  function judge(what: string, seen: Array<string | undefined>): void {
    const tried = seen.filter((x) => x !== undefined)
    const wrong = tried.filter((x) => x !== 'right')
    console.log(`${what}: ${wrong.length} of ${tried.length} wrong (seed ${SEED})`)
    expect(tried.length).toBeGreaterThan(0)
    expect(wrong).toEqual([])
  }

  // The first one is over in more than a minute at the earliest. (The same rule in a moment: joined.test.ts, the age of what ffmpeg makes.)
  const SOUND: Array<[string, number]> = [['more than a minute', 15_000], ['a few seconds', 1000]]
  it.each(MANY ? SOUND : SOUND.slice(1))('the sound takes %s; the power goes while the details are written into the finished file', async (takes, ms) => {
    const right = (await end(begin(lab, lab.video({ list: 'page-big.m3u8.html' })))).result!.filePath
    const chance = new Chance(SEED)
    const seen = await Promise.all(
      Array.from({ length: TIMES }, async (_, i) => {
        await wait(i * 300)
        let was: string | undefined
        // It can be done before the power goes.
        for (let tries = 0; !was && tries < 4; tries++) {
          const v = lab.video({ list: 'page-big.m3u8.html' })
          v.slow = (file) => (/^biga\d/.test(file) ? ms : 0)
          was = await through(v, right, chance, { connections: 4 }, () => madeIn(v.dir, 'mp4') > 0)
        }
        return was
      })
    )
    judge(`the sound takes ${takes}`, seen)
  }, 400_000)

  // Everything is over in a few seconds here, so whatever was not flushed can be gone. The number: so many pieces (0: in one go).
  const KINDS: Array<[string, string, number, Partial<Settings>, Partial<DownloadRequest>?]> = [
    ['HLS, one file', 'page-x.m3u8.html', PIECES, {}],
    ['HLS, apart', 'page-master.m3u8.html', 2 * PIECES, {}],
    ['DASH, apart, MKV', 'page-av.mpd.html', 2 * PIECES, { container: 'mkv' }],
    ['HLS, one file, MKV', 'page-x.m3u8.html', PIECES, { container: 'mkv' }],
    ['one file', 'page-whole.mp4.html', 0, {}]
  ]
  // The cover is written into the finished sound itself, an MP3 has its last name from the start, and these subtitles are a file more.
  const MORE: typeof KINDS = [
    ['the sound, with its cover', 'page-master.m3u8.html', PIECES, {}, { qualityId: 'audio', formatSelector: 'ba/b' }],
    ['the sound as MP3', 'page-x.m3u8.html', PIECES, {}, { qualityId: 'audio-mp3', formatSelector: 'ba/b' }],
    ['with subtitles beside it', 'subs.m3u8', 2 * PIECES, {}, { subtitles: { enabled: true, langs: ['tr'], auto: false, embed: false } }]
  ]
  it.each(MANY ? [...KINDS, ...MORE] : KINDS)('at any moments, up to three times in a row: %s', async (kind, list, pieces, s, request) => {
    const right = (await end(begin(lab, lab.video({ list, request }), { settings: s }))).result!.filePath
    const chance = new Chance(SEED)
    const seen: Array<string | undefined> = []
    let next = 0
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        for (let n = next++; n < (MANY ? 4 * MANY : 2); n = next++) {
          const v = lab.video({ list, chance, request })
          v.rules.speed = 6e6
          const connections = chance.one([1, 4, 8])
          let was: string | undefined
          for (let cuts = n ? 1 + chance.up(3) : 1; cuts > 0; cuts--) {
            const at = chance.next()
            const after = at * (connections === 1 ? 9000 : 3500)
            let from = 0
            // The first video of each kind is always cut in the middle. Another one can be done before.
            const middle = (): boolean => {
              const is = pieces ? v.asked.length > at * (pieces - 10) : v.sent > (0.1 + 0.7 * at) * lab.media.whole.length
              if (is) silence(v)
              return is
            }
            const later = (): boolean => (from ||= v.asked.length || v.sent ? Date.now() : 0) > 0 && Date.now() - from >= after
            was = await through(v, right, chance, { ...s, connections }, n ? later : middle, cuts > 1)
            if (was !== 'cut') break
          }
          seen.push(was)
        }
      })
    )
    judge(kind, seen)
  }, 120_000 + TIMES * 60_000)
})

/**
 * A video that comes in pieces is whole, byte for byte, however often and whenever it was paused, with the real yt-dlp and a
 * server on this computer (src/main/engine/ytdlp/joined.ts says what yt-dlp alone makes of it).
 *
 * YAKALA_PAUSES=300 lets 300 videos through instead of a few.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { join } from 'node:path'
import type { DownloadItem } from '../../src/shared/types'
import { EngineError, type Engine, type TaskResult } from '../../src/main/contracts'
import { createEngineWith } from '../../src/main/engine/ytdlp/facade'
import { fakeHttpEngine, fakeLimiter, mediaItem, recorder, settings, testLog, type Recorder } from './helpers/engine'
import { BUNDLED_BIN, ff, haveBinaries, ROOT } from './helpers/media'

/** When Windows was started last. */
const windows = vi.hoisted(() => ({ started: Date.now() - 3_600_000 }))
vi.mock('node:os', async (original) => ({ ...(await original<typeof import('node:os')>()), uptime: () => (Date.now() - windows.started) / 1000 }))

const BASE = join(ROOT, 'test-output', 'engine-joined')
const PIECES = 60
const VIDEOS = Number(process.env.YAKALA_PAUSES) || 6
const AT_ONCE = Math.min(VIDEOS, 4)
/** A format's id as many servers make them; yt-dlp's files have it in their names. */
const ID = 'video=4500000'

interface JoinedInState {
  base: string
  /** What its files are called until it is finished. */
  work: string
  joined: {
    files: Record<string, { n: number; bytes: number; whole?: true; from?: { bytes: number } }>
    parts: Record<string, number>
    at: number
    up: number
    open?: true
  }
}

describe.skipIf(!haveBinaries())('a video in pieces, paused and gone on with (real yt-dlp)', () => {
  let engine: Engine
  let server: Server
  let root = ''
  const sockets = new Set<Socket>()
  const S = settings({ embedThumbnail: false, embedMetadata: false, embedChapters: false, connections: 8 })
  let pieces: Buffer[] = []
  let dash: Buffer[] = []
  /** How long a piece takes, and what is wrong with a request for it. */
  const USUAL = (): number => 40 + Math.random() * 80
  let ms: (piece: number) => number = USUAL
  let wrong: (piece: number, video: string) => number | 'empty' | 'gone' | undefined = () => undefined
  let asked: string[] = []

  const src = join(BASE, 'src')
  beforeAll(async () => {
    rmSync(BASE, { recursive: true, force: true })
    mkdirSync(src, { recursive: true })
    const noise = ['-f', 'lavfi', '-i', "nullsrc=size=320x180:rate=10,geq=lum='random(1)*255':cb=128:cr=128", '-f', 'lavfi', '-i', 'sine=440:sample_rate=48000', '-t', String(PIECES)]
    const coded = ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '34', '-g', '10', '-keyint_min', '10', '-sc_threshold', '0', '-bf', '0', '-c:a', 'aac']
    await ff([...noise, ...coded, '-f', 'hls', '-hls_time', '1', '-hls_playlist_type', 'vod', '-hls_segment_filename', join(src, '%d.ts'), join(src, 'x.m3u8')])
    pieces = Array.from({ length: PIECES }, (_, i) => readFileSync(join(src, `${i}.ts`)))
    await ff([...noise.slice(0, 4), '-t', '20', ...coded.slice(0, -2), '-f', 'dash', '-seg_duration', '1', '-use_timeline', '0', '-init_seg_name', '0.m4s', '-media_seg_name', '$Number$.m4s', 'x.mpd'], src)
    dash = Array.from({ length: 21 }, (_, i) => readFileSync(join(src, `${i}.m4s`)))
    const mpd = readFileSync(join(src, 'x.mpd'), 'utf8').replace(/<Representation id="0"/, `<Representation id="${ID}"`)
    // Picture and sound in two files.
    const apart = ['-init_seg_name', '$RepresentationID$-0.m4s', '-media_seg_name', '$RepresentationID$-$Number$.m4s', '-adaptation_sets', 'id=0,streams=v id=1,streams=a']
    await ff([...noise, ...coded, '-f', 'dash', '-seg_duration', '1', '-use_timeline', '0', ...apart, 'av.mpd'], src)
    const avMpd = readFileSync(join(src, 'av.mpd'), 'utf8')
    const av = Object.fromEntries(readdirSync(src).flatMap((name) => (/^\d+-\d+\.m4s$/.test(name) ? [[name.slice(0, -4), readFileSync(join(src, name))]] : []))) as Record<string, Buffer | undefined>
    const m3u8 = readFileSync(join(src, 'x.m3u8'), 'utf8')
    server = createServer((q, r) => {
      const [, video, file = ''] = new URL(q.url!, 'http://x').pathname.split('/')
      const list = file === 'x.m3u8' ? m3u8 : file === 'x.mpd' ? mpd : file === 'av.mpd' ? avMpd : undefined
      if (list) return void r.writeHead(200, { 'content-type': file === 'x.m3u8' ? 'application/vnd.apple.mpegurl' : 'application/dash+xml', 'content-length': Buffer.byteLength(list) }).end(list)
      const of = /^(\d+)-(\d+)\.m4s$/.exec(file)
      const piece = Number.parseInt(of ? of[2] : file) + 1
      const data = of ? av[`${of[1]}-${of[2]}`] : (file.endsWith('.m4s') ? dash : pieces)[piece - 1]
      if (!data) return void r.writeHead(404).end()
      asked.push(`${video} ${piece}`)
      const no = wrong(piece, video)
      if (no === 'gone') return void q.socket.destroy()
      if (typeof no === 'number') return void r.writeHead(no).end('no')
      if (no === 'empty') return void r.writeHead(200, { 'content-type': 'video/mp2t', 'content-length': 0 }).end()
      setTimeout(() => {
        r.writeHead(200, { 'content-type': 'video/mp2t', 'content-length': data.length })
        // In two steps: a piece can be there by half.
        r.write(data.subarray(0, data.length >> 1))
        setTimeout(() => r.end(data.subarray(data.length >> 1)), 5)
      }, ms(piece))
    })
    server.on('connection', (s) => {
      sockets.add(s)
      s.on('close', () => sockets.delete(s))
      s.on('error', () => {})
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    engine = createEngineWith(
      { userDataDir: join(BASE, 'userdata'), bundledBinDir: BUNDLED_BIN, tempDir: join(BASE, 'tmp'), log: testLog },
      { httpEngine: fakeHttpEngine(), retrySleep: '0.1', joinedEveryMs: 100, lookStallMs: 5000, shareTiming: { settleMs: 50, minRunMs: 100 } }
    )
    expect((await engine.init(() => {})).state).toBe('ready')
  }, 120_000)
  afterAll(async () => {
    await engine?.dispose()
    for (const s of sockets) s.destroy()
    server?.close()
    rmSync(BASE, { recursive: true, force: true, maxRetries: 5 })
  })
  beforeEach(() => {
    asked = []
    ms = USUAL
    wrong = () => undefined
  })

  const copy = <T>(x: T): T => (x === undefined ? x : (JSON.parse(JSON.stringify(x)) as T))
  const times = (video: string, piece: number): number => asked.filter((x) => x === `${video} ${piece}`).length
  const wait = (t: number): Promise<void> => new Promise((r) => setTimeout(r, t))

  /** What yt-dlp's last step makes of these pieces, one after another (MPEG-TS into MP4: always the same bytes). */
  const made = new Map<string, Promise<Buffer>>()
  function outOf(which: readonly number[]): Promise<Buffer> {
    const key = which.join(' ')
    const file = join(src, `made${made.size}`)
    const get = made.get(key) ?? (async () => {
      writeFileSync(`${file}.ts`, Buffer.concat(which.map((p) => pieces[p - 1])))
      await ff(['-i', `file:${file}.ts`, '-map', '0', '-dn', '-ignore_unknown', '-c', 'copy', '-f', 'mp4', '-bsf:a', 'aac_adtstoasc', '-movflags', '+faststart', `file:${file}.mp4`])
      return readFileSync(`${file}.mp4`)
    })()
    made.set(key, get)
    return get
  }
  const ALL = Array.from({ length: PIECES }, (_, i) => i + 1)

  let n = 0
  function video(list = 'x.m3u8'): { item: DownloadItem; dir: string; id: string } {
    const id = `v${++n}`
    const dir = join(BASE, 'out', id)
    mkdirSync(dir, { recursive: true })
    const url = `${root}/${id}/${list}`
    return { id, dir, item: mediaItem({ url, qualityId: 'best', formatSelector: 'bv*+ba/b', title: 'parca' }, dir, { title: 'parca' }) }
  }

  interface Stop {
    /** ms after the first progress of this start. */
    after: number
    /**
     * Yakala itself is ended: what it would have saved at the end is not there, and not all that it handed out was written
     * by then (the list is written every few seconds, and when the engine asks for it).
     */
    ended?: boolean
    /** What happens to the saved state and the folder before the next start. */
    then?(item: DownloadItem, dir: string): void
  }
  /** One start; with `stop` it is paused at that moment. Undefined: not done yet. */
  async function start(v: ReturnType<typeof video>, stop?: Stop, limiter = fakeLimiter(0)): Promise<TaskResult | undefined> {
    let begun = (): void => {}
    const first = new Promise<void>((r) => (begun = r))
    const cb: Recorder = recorder(() => begun())
    const states = [copy(v.item.engineState)]
    /** The states before this one cannot be what is on the disk. */
    let written = 0
    const { onEngineState } = cb
    cb.onEngineState = (state) => {
      onEngineState(state)
      states.push(copy(state))
    }
    cb.saveNow = async () => void (written = states.length - 1)
    const task = engine.start(v.item, { settings: S, limiter }, cb)
    task.done.then(begun, begun)
    const keep = (which: number): void => void (v.item.engineState = states[which])
    if (!stop) return await task.done.finally(() => keep(states.length - 1))
    await first
    await wait(stop.after)
    const last = states.length - 1
    await task.pause()
    const r = await task.done.catch((e: unknown) => {
      if (EngineError.is(e) && e.code === 'paused') return undefined
      throw e
    })
    if (r) return r
    keep(!stop.ended ? states.length - 1 : Math.max(written, last - Math.floor(Math.random() * Math.max(1, last - written + 1))))
    stop.then?.(v.item, v.dir)
    return undefined
  }

  /** Lets a video through with these stops on the way, and looks at it. */
  async function through(stops: Stop[], o: { limiter?: () => ReturnType<typeof fakeLimiter>; list?: string; right?: Buffer } = {}): Promise<ReturnType<typeof video>> {
    const v = video(o.list)
    let r: TaskResult | undefined
    for (const stop of [...stops, undefined]) if ((r = await start(v, stop, o.limiter?.()))) break
    const what = `${v.id} (${stops.map((s) => `${Math.round(s.after)} ms${s.ended ? ', ended' : ''}`).join('; ')})`
    const file = readFileSync(r!.filePath)
    const right = o.right ?? (await outOf(ALL))
    expect(file.equals(right), `${what}: ${file.length} bytes instead of ${right.length}`).toBe(true)
    expect(r!.missingPieces, what).toBeUndefined()
    expect(readdirSync(v.dir), what).toEqual(['parca.mp4'])
    return v
  }
  const some = (max: number, more: Partial<Stop> = {}): Stop[] => Array.from({ length: 1 + Math.floor(Math.random() * 3) }, () => ({ after: Math.random() * max, ...more }))
  async function many(each: (i: number) => Promise<unknown>): Promise<void> {
    let next = 0
    await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (next < VIDEOS) await each(next++) }))
  }
  const LONG = 60_000 + VIDEOS * 15_000

  it('not paused', async () => {
    const v = await through([])
    for (const piece of ALL) expect(times(v.id, piece), String(piece)).toBe(1)
  }, 60_000)

  it('paused at any moments; hardly anything comes twice', async () => {
    let again = 0
    await many(async () => {
      const v = await through(some(700))
      again += asked.filter((x) => x.startsWith(`${v.id} `)).length - PIECES
    })
    // The pieces that were on their way at a pause.
    expect(again / VIDEOS).toBeLessThan(25)
  }, LONG)

  it('Yakala is ended at any moments: it goes on from what it saved last', async () => {
    await many(() => through(some(700, { ended: true })))
  }, LONG)

  /** Windows has been started again since. (For the other videos that are on their way too, and they have to live with it.) */
  const wentDown = (item: DownloadItem): void => {
    windows.started = Date.now()
    const { joined } = item.engineState as unknown as Partial<JoinedInState>
    if (joined) joined.up += 1_000_000
  }
  /** It went down by itself: files have their full size, and zeros where nobody had flushed them. */
  const cut: Stop['then'] = (item, dir) => {
    const { joined } = item.engineState as unknown as Partial<JoinedInState>
    for (const name of readdirSync(dir)) {
      const data = readFileSync(join(dir, name))
      const j = joined?.files[name.replace(/\.part$/, '')]
      const on = /-Frag\d+/.test(name) ? 0 : (joined?.parts[name] ?? (j?.whole ? j.from?.bytes : j?.bytes) ?? 0)
      writeFileSync(join(dir, name), data.fill(0, Math.min(on, data.length)))
    }
    wentDown(item)
  }
  it('a power cut: what was not on the disk for certain is zeros', async () => {
    await many(() => through(some(700, { ended: true, then: cut })))
  }, LONG)

  it('picture and sound in two files: paused, ended, and cut off at any moments', async () => {
    const whole = video('av.mpd')
    const { filePath } = (await start(whole))!
    expect(await partsOf(filePath)).toHaveLength(PIECES)
    const right = readFileSync(filePath)
    const ways: Array<Partial<Stop>> = [{}, { ended: true }, { ended: true, then: cut }]
    await many((i) => through(some(1400, ways[i % 3]), { list: 'av.mpd', right }))
  }, LONG)

  it('paused, and Windows was shut down as always: nothing that is there is doubted', async () => {
    let again = 0
    await many(async () => {
      const v = await through(some(700, { then: wentDown }))
      again += asked.filter((x) => x.startsWith(`${v.id} `)).length - PIECES
    })
    expect(again / VIDEOS).toBeLessThan(25)
  }, LONG)

  it('the speed limit changes all the time: yt-dlp is started again for each', async () => {
    await many(async () => {
      const limiter = fakeLimiter(0)
      const timer = setInterval(() => limiter.setLimit(Math.random() < 0.3 ? 0 : 1_000_000 + Math.random() * 20_000_000), 700)
      try {
        await through(some(900), { limiter: () => limiter })
      } finally {
        clearInterval(timer)
      }
    })
  }, LONG)

  it('pieces fail now and then, at once, while those before them are on their way', async () => {
    const bad = new Map<string, number>()
    wrong = (piece, id) => {
      const key = `${id} ${piece}`
      if (Math.random() > 0.08 || (bad.get(key) ?? 0) > 3) return undefined
      bad.set(key, (bad.get(key) ?? 0) + 1)
      return ([404, 403, 500, 'gone', 'empty'] as const)[Math.floor(Math.random() * 5)]
    }
    await many(async () => {
      const v = video()
      let r: TaskResult | undefined
      // The queue or the person tries again, and pauses it.
      for (let i = 0; !r && i < 20; i++) {
        r = await start(v, i < 4 && Math.random() < 0.5 ? { after: Math.random() * 700 } : undefined).catch((e: unknown) => {
          if (EngineError.is(e) && ['network', 'pieces-refused', 'login-required', 'not-found', 'unknown'].includes(e.code)) return undefined
          throw e
        })
      }
      expect(r, v.id).toBeDefined()
      // Every piece comes in the end: an empty one, or a 404 that a look found twice in a row, may be left out, and that is said.
      const file = readFileSync(r!.filePath)
      const missing = r!.missingPieces ?? 0
      if (!missing) expect(file.equals(await outOf(ALL)), v.id).toBe(true)
      else expect(await partsOf(r!.filePath), v.id).toHaveLength(PIECES - missing)
      expect(readdirSync(v.dir), v.id).toEqual(['parca.mp4'])
    })
  }, LONG * 2)

  /** Which seconds of the picture are in the file: all of their 10 frames, once. */
  async function partsOf(file: string): Promise<number[]> {
    const { execFileSync } = await import('node:child_process')
    const { tool } = await import('./helpers/media')
    const out = execFileSync(tool('ffprobe')!, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file], { encoding: 'utf8' })
    const at = out.split(/\r?\n/).map(Number.parseFloat).filter(Number.isFinite)
    const second = at.map((t) => Math.floor(t - Math.min(...at) + 0.01) + 1)
    const full = [...new Set(second)].filter((s) => second.filter((x) => x === s).length === 10)
    if (full.length * 10 !== at.length) throw new Error(`${at.length} frames in ${full.length} whole seconds`)
    return full
  }

  it('a piece is refused at once while the ones before it are slow: none of them is lost', async () => {
    let no = 0
    wrong = (piece) => (piece === 13 && ++no <= 11 ? 404 : undefined)
    ms = (piece) => (piece >= 6 && piece < 13 ? 2500 : 10)
    await through([])
    expect(no).toBeGreaterThan(11)
  }, 60_000)

  it('yt-dlp was ended before its last step: the file is put in order, and nothing is fetched again', async () => {
    const v = video()
    const all = Buffer.concat(pieces)
    await start(v, { after: 200 })
    asked = []
    for (const name of readdirSync(v.dir)) rmSync(join(v.dir, name))
    const state = v.item.engineState as unknown as JoinedInState
    writeFileSync(join(v.dir, `${state.work}.mp4`), all)
    state.joined.files = { [`${state.work}.mp4`]: { n: PIECES, bytes: all.length, whole: true } }
    const r = await start(v)
    expect(readFileSync(r!.filePath).equals(await outOf(ALL))).toBe(true)
    expect(asked).toEqual([])
  }, 60_000)

  // 1.0.5 deleted a piece as soon as it was in the file and noted, and had nothing but yt-dlp's note: that names the last piece
  // in the file, or how many had come, whether they were in it or not. Its files had the video's name.
  it.each([
    ['none waits', 0, [], 'goes on'],
    ['the note counts the one that waits too', 1, [1], 'goes on'],
    ['the note names the last one, a later one has come', 0, [2], 'begins again'],
    ['the note counts some, but more of them wait than it can have counted', 1, [1, 2], 'begins again'],
    ['the last one is in the file and was not deleted yet', 0, [0, 1], 'goes on'],
    ['the last one is in the file and was not noted yet', -1, [0, 1, 2, 3], 'goes on'],
    ['the note cannot be read', NaN, [], 'begins again']
  ])('what 1.0.5 left: %s', async (_, note, waiting, then) => {
    const v = video()
    ms = () => 200
    expect(await start(v, { after: 500 })).toBeUndefined()
    const { joined, work, ...old } = v.item.engineState as unknown as JoinedInState
    const n = joined.files[`${work}.mp4`].n
    expect(n).toBeGreaterThan(0)
    expect(n).toBeLessThan(PIECES - 8)
    for (const name of readdirSync(v.dir)) {
      if (/-Frag\d+/.test(name)) rmSync(join(v.dir, name))
      else renameSync(join(v.dir, name), join(v.dir, name.replace(work, old.base)))
    }
    for (const w of waiting) writeFileSync(join(v.dir, `parca.mp4.part-Frag${n + w}`), pieces[n + w - 1])
    writeFileSync(join(v.dir, 'parca.mp4.ytdl'), Number.isNaN(note) ? '' : JSON.stringify({ downloader: { current_fragment: { index: n + note }, extra_state: {} } }))
    v.item.engineState = old as unknown as Record<string, unknown>
    const asked = [1, ...waiting.map((w) => n + w)].map((piece) => times(v.id, piece))
    const r = await start(v)
    expect(readFileSync(r!.filePath).equals(await outOf(ALL))).toBe(true)
    // Nobody knows what is in the file: from the beginning, and what waits is used all the same. When it goes on, the first one after
    // that is asked for again on purpose: it shows that yt-dlp goes on in the right place.
    const again = waiting.map((w) => Number(then === 'goes on' && w === 1))
    expect([1, ...waiting.map((w) => n + w)].map((piece, i) => times(v.id, piece) - asked[i])).toEqual([then === 'goes on' ? 0 : 1, ...again])
  }, 60_000)

  it('DASH, with a format id that is no word: paused, gone on with, and nothing is left in the folder', async () => {
    const v = video('x.mpd')
    ms = () => 300
    expect(await start(v, { after: 350 })).toBeUndefined()
    expect(readdirSync(v.dir).length).toBeGreaterThan(1)
    const r = await start(v)
    expect(readdirSync(v.dir)).toEqual(['parca.mp4'])
    expect(await partsOf(r!.filePath)).toHaveLength(20)
    expect(asked.length).toBeLessThan(21 + 9)
  }, 60_000)

  it('canceled: nothing of it stays in the folder', async () => {
    const v = video()
    ms = () => 200
    expect(await start(v, { after: 300 })).toBeUndefined()
    expect(readdirSync(v.dir).length).toBeGreaterThan(1)
    writeFileSync(join(v.dir, 'parca.notlarim.docx'), 'x')
    await engine.discard(v.item)
    expect(readdirSync(v.dir)).toEqual(['parca.notlarim.docx'])
  }, 60_000)

  it('the pieces do not take up the space of the video a second time', async () => {
    const v = video()
    const size = pieces.reduce((sum, p) => sum + p.length, 0)
    let most = 0
    const timer = setInterval(() => {
      most = Math.max(most, readdirSync(v.dir).reduce((sum, name) => sum + (/\.temp\./.test(name) ? 0 : (statSync(join(v.dir, name), { throwIfNoEntry: false })?.size ?? 0)), 0))
    }, 20)
    ms = () => 300
    await start(v)
    clearInterval(timer)
    expect(most / size).toBeLessThan(1.5)
  }, 60_000)
})

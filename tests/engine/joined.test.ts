/**
 * Which pieces of a video are in its file (src/main/engine/ytdlp/joined.ts), without yt-dlp: its files are put into a folder
 * as it leaves them, and a stand-in for its downloader goes on from there. joined-offline.test.ts does it with the real one.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { spawn, type ChildProcess } from 'node:child_process'
import { createCipheriv } from 'node:crypto'
import { once } from 'node:events'
import { appendFileSync, constants, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { crc32 } from 'node:zlib'
import type { Logger } from '../../src/main/contracts'

/** When Windows was started last. */
const windows = vi.hoisted(() => ({ started: 0 }))
vi.mock('node:os', async (original) => ({ ...(await original<typeof import('node:os')>()), uptime: () => (Date.now() - windows.started) / 1000 }))

/** What was done to the files, in order, and how much is being done now; how much of each of them had been flushed by then. */
const disk = vi.hoisted(() => ({
  did: [] as string[],
  going: 0,
  flushed: new Map<string, number>(),
  canFlush: true,
  /** When a file was changed last, by its path (0: the drive does not know such a time). */
  changed: new Map<string, number>(),
  /** Windows does not say anything about this file, with this code. */
  silent: undefined as undefined | ((name: string) => string | undefined),
  /** Called when a file has been asked for its size, when one is to be flushed, and when one is held by another program. */
  asked: undefined as undefined | ((name: string) => void),
  flushing: undefined as undefined | (() => Promise<void>),
  busy: undefined as undefined | (() => void)
}))
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  const { statSync: statNow } = await import('node:fs')
  const { basename: nameOf } = await import('node:path')
  const counted = <T>(act: () => Promise<T>): Promise<T> => (disk.going++, act().finally(() => void disk.going--))
  const noted = async <T>(what: string, act: () => Promise<T>): Promise<T> => {
    try {
      const r = await counted(act)
      disk.did.push(what)
      return r
    } catch (e) {
      const { code } = e as NodeJS.ErrnoException
      disk.did.push(`${what}: ${code}`)
      if (code === 'EBUSY') disk.busy?.()
      throw e
    }
  }
  return {
    ...real,
    readdir: (path: string) => counted(() => real.readdir(path)),
    readFile: (path: string, encoding: 'utf8') => counted(() => real.readFile(path, encoding)),
    stat: async (path: string) => {
      const code = disk.silent?.(nameOf(path))
      const s = await noted(`ask ${nameOf(path)}`, () => (code ? Promise.reject(Object.assign(new Error(code), { code })) : real.stat(path)))
      disk.asked?.(nameOf(path))
      const at = disk.changed.get(path)
      return at === undefined ? s : Object.assign(s, { ctimeMs: at, ...(at ? { birthtimeMs: at } : {}) })
    },
    rm: (path: string, o: object) => noted(`delete ${nameOf(path)}`, () => real.rm(path, o)),
    rename: (path: string, to: string) => noted(`name ${nameOf(path)} ${nameOf(to)}`, () => real.rename(path, to)),
    truncate: (path: string, bytes: number) => noted(`cut ${nameOf(path)} ${bytes}`, () => real.truncate(path, bytes)),
    writeFile: (path: string, text: string) => noted(`write ${nameOf(path)}`, () => real.writeFile(path, text)),
    open: async (path: string, flags: string) => {
      const fh = await noted(`open ${nameOf(path)}`, () => real.open(path, flags))
      const datasync = fh.datasync.bind(fh)
      fh.datasync = () =>
        noted(`flush ${nameOf(path)}`, async () => {
          if (!disk.canFlush) throw Object.assign(new Error('not here'), { code: 'EINVAL' })
          const { size } = statNow(path)
          await disk.flushing?.()
          await datasync()
          disk.flushed.set(path, size)
        })
      for (const what of ['read', 'stat', 'close'] as const) {
        const act = (fh[what] as (...a: unknown[]) => Promise<unknown>).bind(fh)
        Object.assign(fh, { [what]: (...a: unknown[]) => counted(() => act(...a)) })
      }
      return fh
    }
  }
})

import { ownFilesIn } from '../../src/main/engine/ytdlp/files'
import { isSubtitles, joined, JoinedPieces, parseJoined, wentDown, type Gap, type Joined, type JoinedState } from '../../src/main/engine/ytdlp/joined'

const TMP = join(__dirname, '..', '..', 'test-output', 'engine-unit-joined')
const BASE = 'Video.yakala-3f9c2a'
const MP4 = `${BASE}.mp4`
/** One of two formats that are put together. */
const F1 = `${BASE}.f1.mp4`
const TWO = ['1', '2']
const SECOND = 1000
const HOUR = 3600 * SECOND

let folders = 0
const fresh = (): string => {
  const dir = join(TMP, String(++folders))
  mkdirSync(dir, { recursive: true })
  return dir
}
/** Programs of this test that are still running. */
const others = new Set<ChildProcess>()
/** States that said more than was on the disk. */
let untrue: string[] = []

rmSync(TMP, { recursive: true, force: true })
afterAll(() => rmSync(TMP, { recursive: true, force: true, maxRetries: 5 }))
beforeEach(() => {
  windows.started = Date.now() - HOUR
  Object.assign(disk, { did: [], canFlush: true, silent: undefined, asked: undefined, flushing: undefined, busy: undefined })
  disk.flushed.clear()
  disk.changed.clear()
  untrue = []
})
afterEach(() => {
  for (const p of others) p.kill()
  others.clear()
  vi.useRealTimers()
  expect(untrue).toEqual([])
})

/* ------------------------------------------------------------------------------------ */
/* A video, and yt-dlp's files of it                                                      */
/* ------------------------------------------------------------------------------------ */

/** Pieces of which no two begin or end alike, all of them longer than what is compared (4096 bytes). Always the same. */
const PIECES = Array.from({ length: 8 }, (_, i) => createCipheriv('aes-128-ctr', Buffer.alloc(16, i + 1), Buffer.alloc(16)).update(Buffer.alloc(5000 + 700 * i)))
const ALL = PIECES.map((_, i) => i + 1)
const out = (...pieces: number[]): Buffer => Buffer.concat(pieces.map((n) => PIECES[n - 1]))
const upTo = (n: number): Buffer => out(...ALL.slice(0, n))
const WHOLE = upTo(8)
/** The same in fMP4: the first piece is its header, which is short. */
const box = (type: string, inside: Buffer): Buffer => Buffer.concat([Buffer.from([0, 0, (inside.length + 8) >> 8, (inside.length + 8) & 255]), Buffer.from(type), inside])
const HEADER = Buffer.concat([box('ftyp', PIECES[0].subarray(0, 20)), box('moov', PIECES[0].subarray(20, 700))])
const FMP4 = [HEADER, ...PIECES.slice(1)]
/** As it is saved when the first `n` are in the file. */
const first = (n: number): Joined => ({ n, bytes: upTo(n).length, plain: true })
/** How the file begins. */
const HEAD = crc32(WHOLE.subarray(0, 4096))

interface Files {
  of: readonly Buffer[]
  dir: string
  name: string
  path: string
  part: string
  note: string
  frag(n: number): string
  /** These pieces are in it, one after another. */
  has(...pieces: number[]): Files
  /** These are there, each in its own file. */
  waits(...pieces: number[]): Files
  /** Of this one only the beginning. */
  began(piece: number): Files
  /** The note names this piece; a text is the note itself. */
  says(note: number | string): Files
  /** yt-dlp has given it its name. */
  done(): Files
}

function filesOf(dir: string, name = MP4, of: readonly Buffer[] = PIECES): Files {
  const path = join(dir, name)
  const part = `${path}.part`
  const note = `${path}.ytdl`
  const frag = (n: number): string => `${part}-Frag${n}`
  const f: Files = {
    ...{ of, dir, name, path, part, note, frag },
    has: (...pieces) => (writeFileSync(part, Buffer.concat(pieces.map((n) => of[n - 1]))), f),
    waits: (...pieces) => (pieces.forEach((n) => writeFileSync(frag(n), of[n - 1])), f),
    began: (n) => (writeFileSync(`${frag(n)}.part`, of[n - 1].subarray(0, 1000)), f),
    says: (x) => (writeFileSync(note, typeof x === 'string' ? x : `{"downloader": {"current_fragment": {"index": ${x}}, "fragment_count": 8}}`), f),
    done: () => (rmSync(note, { force: true }), renameSync(part, path), f)
  }
  return f
}

const there = (dir: string): string[] => readdirSync(dir).sort()
const inFile = (f: Files): Buffer => (existsSync(f.part) ? readFileSync(f.part) : Buffer.alloc(0))
/** The pieces that are there, each in its own file. */
const waiting = (f: Files): number[] => ALL.filter((n) => existsSync(f.frag(n)))
const noted = (f: Files): unknown => (JSON.parse(readFileSync(f.note, 'utf8')) as { downloader: { current_fragment: { index: unknown } } }).downloader.current_fragment.index
/** Changed so long ago. `written`: what it says of when it was written, if that is something else. */
const ago = (ms: number, ...paths: string[]): void => paths.forEach((p) => changed(p, ms))
function changed(path: string, ms: number, written = ms): void {
  utimesSync(path, new Date(), new Date(Date.now() - written))
  disk.changed.set(path, Date.now() - ms)
}

/**
 * What yt-dlp's downloader makes of that (fragment.py, with --keep-fragments): the pieces after the one that its note names,
 * at the end of what is there. One that is in the folder is used, the others are asked for. Of a video in fMP4 the header comes
 * first, also when it is in the file (hls.py).
 */
function goesOn(f: Files): { asked: number[]; made: Buffer } {
  const before = inFile(f)
  let n = 0
  try {
    n = Number(noted(f))
  } catch {
    // ".ytdl file is corrupt", or there is none
  }
  // "Inconsistent state of incomplete fragment download"
  if (!before.length) n = 0
  const rest = [...(n && f.of === FMP4 ? [1] : []), ...ALL.slice(n)]
  return { asked: rest.filter((p) => !existsSync(f.frag(p))), made: Buffer.concat([before, ...rest.map((p) => (existsSync(f.frag(p)) ? readFileSync(f.frag(p)) : f.of[p - 1]))]) }
}

/** Without what does no harm: the header of fMP4 once more. */
function oneHeader(b: Buffer): Buffer {
  for (let at: number; (at = b.lastIndexOf(HEADER)) > 0; ) b = Buffer.concat([b.subarray(0, at), b.subarray(at + HEADER.length)])
  return b
}
const isWhole = (b: Buffer, f: Files): boolean => oneHeader(b).equals(Buffer.concat(f.of))

/** yt-dlp goes on: the video is whole, and only these are asked for. */
function comesOut(f: Files, asked: number[], what = ''): void {
  const r = goesOn(f)
  expect(isWhole(r.made, f), `${what}: whole`).toBe(true)
  expect(r.asked, `${what}: asked for`).toEqual(asked)
}

/* ------------------------------------------------------------------------------------ */
/* A download of it                                                                       */
/* ------------------------------------------------------------------------------------ */

interface Download {
  pieces: JoinedPieces
  /** As it was handed out last, and before that. */
  state: JoinedState
  before: JoinedState
  /** How often yt-dlp was to be ended. */
  stopped: number
  /** How often the folder was listed. */
  listed: number
}

const copy = (s: JoinedState): JoinedState => JSON.parse(JSON.stringify(s)) as JoinedState
/** As it is saved at a pause; with `open`: it was the last one before a crash. */
const saved = (files: Record<string, Joined> = {}, more: Partial<JoinedState> = {}): JoinedState => ({ files, parts: {}, at: Date.now(), up: Math.floor((Date.now() - windows.started) / 1000), ...more })

function download(dir: string, o: { state?: JoinedState; formats?: string[]; everyMs?: number; savesMs?: number; hls?: boolean; fromFirst?: boolean } = {}): Download {
  const say = (message: string): void => void disk.did.push(`say ${message}`)
  /** How much of a file is said to be on the disk. */
  const sure = (j: Joined): number => (j.whole ? j.from : j)?.bytes ?? 0
  for (const [name, j] of Object.entries(o.state?.files ?? {})) disk.flushed.set(join(dir, `${name}.part`), sure(j))
  const d = { state: o.state, before: o.state, stopped: 0, listed: 0 } as Download
  d.pieces = new JoinedPieces({
    files: () => {
      d.listed++
      return ownFilesIn(dir, BASE)
    },
    isVideo: (name) => /^\.(?:mp4|mkv|mp3)$/.test(name.slice(BASE.length)),
    isFormat: (name) => !!o.formats?.some((id) => name.startsWith(`${BASE}.f${id}.`)),
    isHls: () => !!o.hls,
    fromFirst: () => !!o.fromFirst,
    stop: () => void d.stopped++,
    state: o.state && parseJoined(copy(o.state)),
    save: (state) => {
      d.before = d.state
      d.state = copy(state)
      const files = Object.entries(state.files)
      disk.did.push(`save ${files.map(([name, j]) => `${name} ${j.n}${j.whole ? ' whole' : ''}`).join(', ') || 'nothing'}${state.open ? ', open' : ''}`)
      for (const [name, j] of files) if (disk.canFlush && sure(j) > (disk.flushed.get(join(dir, `${name}.part`)) ?? 0)) untrue.push(`${name}: ${sure(j)} bytes`)
    },
    saved: () => new Promise<void>((r) => (o.savesMs ? setTimeout(r, o.savesMs) : r())).then(() => void disk.did.push('saved')),
    log: { debug: say, info: say, warn: say, error: say } as unknown as Logger,
    everyMs: o.everyMs ?? 1
  })
  return d
}

/** Without what was only read or said. */
const did = (): string[] => disk.did.filter((x) => !/^(?:ask|open|say) /.test(x))
const until = (seen: () => boolean): Promise<void> => expect.poll(seen, { interval: 2 }).toBe(true)
/** The folder has been looked at a few times more. */
async function looks(d: Download): Promise<void> {
  const { listed } = d
  await until(() => d.listed > listed + 8)
}
/** Nothing is being done to the files any more: what had begun is over. (One thing follows another in the same turn of the event loop.) */
async function quiet(): Promise<void> {
  do await new Promise((r) => setImmediate(r))
  while (disk.going)
}

/** Another program has this file open and shares it with nobody (UV_FS_O_EXLOCK). Until it is ended, which the result does. */
async function held(path: string): Promise<() => void> {
  // As soon as it can: a look at the folder may have it open right now, or a virus scanner.
  const open = `require('node:fs').openSync(process.argv[1], ${constants.O_RDONLY | 0x10000000})`
  const program = `const hold = () => { try { ${open}; process.stdout.write('has it') } catch { setTimeout(hold, 1) } }; hold(); setInterval(() => {}, 1000)`
  const p = spawn(process.execPath, ['-e', program, path], { windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] })
  others.add(p)
  await once(p.stdout, 'data')
  return () => void p.kill()
}

/* ------------------------------------------------------------------------------------ */

describe('what is in a file follows from the sizes', () => {
  const NOTHING: Joined = { n: 0, bytes: 0 }
  const sizes = (...all: number[]): Map<number, number> => new Map(all.map((size, i) => [i + 1, size]))
  const FOUR = sizes(1000, 1100, 1200, 1300)

  it.each<[string, number, Joined | undefined]>([
    ['nothing yet', 0, { n: 0, bytes: 0 }],
    ['one piece', 1000, { n: 1, bytes: 1000, plain: true }],
    ['three', 3300, { n: 3, bytes: 3300, plain: true }],
    ['all', 4600, { n: 4, bytes: 4600, plain: true }],
    ['the third is just being written', 2600, undefined],
    ['more than all of them', 4601, undefined]
  ])('%s', (_, size, is) => expect(joined(size, NOTHING, FOUR)).toEqual(is))

  it('goes on from what is known already, and keeps what is known of it', () => {
    const from: Joined = { n: 5, bytes: 50_000, head: 7, out: 2 }
    const pieces = new Map([
      [6, 1000],
      [7, 1100]
    ])
    expect(joined(50_000, from, pieces)).toEqual(from)
    expect(joined(51_000, from, pieces)).toEqual({ ...from, n: 6, bytes: 51_000, plain: true })
    expect(joined(52_100, from, pieces)).toEqual({ ...from, n: 7, bytes: 52_100, plain: true })
    expect(joined(49_999, from, pieces)).toBeUndefined()
  })

  it('a piece that is not there is not in the file, nor is one after it', () => {
    const pieces = new Map([
      [1, 1000],
      [3, 1200]
    ])
    expect(joined(1000, NOTHING, pieces)).toEqual({ n: 1, bytes: 1000, plain: true })
    expect(joined(2200, NOTHING, pieces)).toBeUndefined()
    expect(joined(1000, NOTHING, new Map())).toBeUndefined()
  })

  it('encrypted pieces are 1 to 16 bytes longer than what of them is in the file', () => {
    const pieces = sizes(16_000, 17_600, 19_200)
    for (let padding = 1; padding <= 16; padding++) {
      expect(joined(16_000 - padding, NOTHING, pieces)).toEqual({ n: 1, bytes: 16_000 - padding })
      expect(joined(52_800 - 3 * padding, NOTHING, pieces)).toEqual({ n: 3, bytes: 52_800 - 3 * padding })
    }
    expect(joined(16_000 - 17, NOTHING, pieces)).toBeUndefined()
    expect(joined(52_800 - 49, NOTHING, pieces)).toBeUndefined()
    expect(joined(15_990 + 17_590, { n: 1, bytes: 15_990 }, pieces)).toEqual({ n: 2, bytes: 33_580 })
  })

  it('says nothing when more than one sum fits', () => {
    // An empty piece, and one that is as small as what may be missing of the others.
    expect(joined(1000, NOTHING, sizes(1000, 0, 1200))).toBeUndefined()
    expect(joined(992, NOTHING, sizes(1000, 16, 1200))).toBeUndefined()
    // To the byte is better than nearly.
    expect(joined(1000, NOTHING, sizes(1000, 16, 1200))).toEqual({ n: 1, bytes: 1000, plain: true })
  })

  it('pieces that were in it to the byte once are so always: a little less, and the last one is just being written', () => {
    expect(joined(2095, { n: 1, bytes: 1000 }, FOUR)).toEqual({ n: 2, bytes: 2095 })
    expect(joined(2095, { n: 1, bytes: 1000, plain: true }, FOUR)).toBeUndefined()
    expect(joined(2100, { n: 1, bytes: 1000, plain: true }, FOUR)).toEqual({ n: 2, bytes: 2100, plain: true })
  })

  it('the header of fMP4 comes before them once more', () => {
    const from: Joined = { n: 1, bytes: 1000, plain: true, head: 7 }
    for (const [size, is] of [
      [1000, from],
      [1700, { ...from, bytes: 1700 }],
      [2800, { ...from, n: 2, bytes: 2800 }],
      [4000, { ...from, n: 3, bytes: 4000 }],
      // Without it.
      [2100, undefined]
    ] as const)
      expect(joined(size, from, FOUR, 700)).toEqual(is)
    // Encrypted as well.
    const coded: Joined = { n: 1, bytes: 1000 }
    expect(joined(1000 + 700 - 9, coded, FOUR, 700)).toEqual({ n: 1, bytes: 1691 })
    expect(joined(1000 + 1800 - 25, coded, FOUR, 700)).toEqual({ n: 2, bytes: 2775 })
    expect(joined(1000 + 1800 - 33, coded, FOUR, 700)).toBeUndefined()
  })
})

describe('what is saved', () => {
  const FULL: JoinedState = {
    files: {
      [`${BASE}.f1.mp4`]: { n: 12, bytes: 4_000_000, plain: true, head: 123, out: 2, noLast: true, resumes: true },
      [`${BASE}.f2.m4a`]: { n: 9, bytes: 90_000, head: 5, whole: true, from: { n: 7, bytes: 70_000, head: 5 } },
      [`${BASE}.f3.mp4`]: { n: 0, bytes: 0 }
    },
    parts: { [`${BASE}.f4.m4a.part`]: 5000 },
    at: 1_790_000_000_000,
    up: 3600,
    open: true,
    look: `${BASE}.f1.mp4`,
    failed: true
  }
  const { open: _, look: __, failed: ___, ...PAUSED } = FULL

  it('is read back as it was', () => {
    expect(parseJoined(copy(FULL))).toStrictEqual(FULL)
    expect(parseJoined(copy(PAUSED))).toStrictEqual(PAUSED)
    expect(parseJoined({ files: {}, at: 5, up: 1 })).toStrictEqual({ files: {}, parts: {}, at: 5, up: 1 })
  })

  it.each([undefined, null, 'x', 5, [], {}, { ...FULL, files: undefined }, { ...FULL, files: 'x' }, { ...FULL, files: null }])('%j is nothing', (raw) => expect(parseJoined(raw)).toBeUndefined())

  it.each([-1, 1.5, NaN, '5', null, undefined])('nor is one without its time: %s', (bad) => {
    expect(parseJoined({ ...FULL, at: bad })).toBeUndefined()
    expect(parseJoined({ ...FULL, up: bad })).toBeUndefined()
  })

  const one = (j: unknown): Joined | undefined => parseJoined({ files: { [MP4]: j, other: { n: 1, bytes: 5 } }, at: 5, up: 1 })?.files[MP4]

  it('a file without its numbers is left out, the others stay', () => {
    for (const j of [null, 'x', 5, [], {}, { n: 3 }, { bytes: 3 }, { n: -1, bytes: 5 }, { n: 1.5, bytes: 5 }, { n: '3', bytes: 5 }, { n: 3, bytes: -5 }, { n: 3, bytes: null }, { n: 3, bytes: 2 ** 53 }])
      expect(one(j), JSON.stringify(j)).toBeUndefined()
    expect(parseJoined({ files: { [MP4]: null, other: { n: 1, bytes: 5 } }, at: 5, up: 1 })?.files).toStrictEqual({ other: { n: 1, bytes: 5 } })
  })

  it('what else is known of a file is left out by itself', () => {
    const three = { n: 3, bytes: 5000 }
    for (const bad of [{ plain: 1 }, { plain: 'true' }, { head: -1 }, { head: 'x' }, { out: 0 }, { out: -1 }, { out: 1.5 }, { out: 3 }, { noLast: true }, { resumes: 1 }, { resumes: 1.5 }, { resumes: 'x' }, { whole: 1 }, { whole: 'true' }, { from: { n: 1, bytes: 5 } }])
      expect(one({ ...three, ...bad }), JSON.stringify(bad)).toStrictEqual(three)
    const whole = { ...three, whole: true as const }
    for (const from of [null, 'x', {}, { n: 1 }, { n: 1, bytes: -1 }, { n: 1, bytes: 5001 }, whole]) expect(one({ ...whole, from }), JSON.stringify(from)).toStrictEqual(whole)
  })

  it('so are the lengths of files that come in one go, and the rest', () => {
    expect(parseJoined({ ...PAUSED, parts: { a: 5, b: -1, c: '5', d: null, e: 1.5 } })).toStrictEqual({ ...PAUSED, parts: { a: 5 } })
    for (const parts of [undefined, null, 'x', 5]) expect(parseJoined({ ...PAUSED, parts })).toStrictEqual({ ...PAUSED, parts: {} })
    expect(parseJoined({ ...PAUSED, open: 'true', look: 5, failed: 1 })).toStrictEqual(PAUSED)
  })

  it('no piece has no bytes', () => expect(one({ n: 0, bytes: 100 })?.bytes ?? 0).toBe(0))
})

describe('Windows went down while yt-dlp was running', () => {
  /** Saved an hour after Windows had started. */
  const s: JoinedState = { files: {}, parts: {}, at: 100 * HOUR, up: 3600, open: true }
  it.each<[string, number, number, boolean]>([
    ['a minute later', 60 * SECOND, 3660, false],
    ['a night later, in which the computer slept (Windows counts that)', 8 * HOUR, 9 * 3600, false],
    ['the clock was put right by two seconds', 62 * SECOND, 3660, false],
    ['Windows was started anew a minute later', 60 * SECOND, 20, true],
    ['days later', 70 * HOUR, 600, true],
    // Nobody can tell that from a start of Windows. To be wrong there costs a few pieces.
    ['the clock was set forward by an hour', HOUR, 3660, true],
    ['the clock was set back by an hour', -HOUR, 3660, true]
  ])('%s', (_, later, up, is) => {
    expect(wentDown(s, s.at + later, up)).toBe(is)
    // After a pause nothing was running.
    expect(wentDown({ ...s, open: undefined }, s.at + later, up)).toBe(false)
  })
})

/** How yt-dlp leaves a file when it is ended at the wrong moment. Piece 3 and those after it are in the folder, too. */
const FAULTS: Array<[string, (f: Files) => void]> = [
  ['its note names a later piece than the file has', (f) => f.has(1, 2, 3).waits(3, 4, 5, 7).says(6)],
  ['it was ended between writing and noting', (f) => f.has(1, 2, 3, 4).waits(3, 4, 5).says(3)],
  ['it was ended while it wrote the note', (f) => f.has(1, 2, 3, 4).waits(3, 4, 5).says('')],
  ['a piece was refused while one before it was written', (f) => f.has(1, 2, 3).waits(3, 4).says(4)]
]

describe('before yt-dlp goes on', () => {
  it.each(FAULTS)('%s: the file is cut back to what is known, and nothing is fetched twice', async (_, leave) => {
    const alone = filesOf(fresh())
    leave(alone)
    expect(goesOn(alone).made.equals(WHOLE), 'left to itself').toBe(false)

    for (const known of [undefined, 0, 1, 2, 3]) {
      const f = filesOf(fresh())
      leave(f)
      // Those that are known to be in the file have gone.
      f.waits(...[1, 2].filter((n) => n > (known ?? 0)))
      if (known === 3) rmSync(f.frag(3))
      const were = waiting(f)
      await download(f.dir, { state: saved(known === undefined ? {} : { [MP4]: first(known) }, { open: true }) }).pieces.settle()
      expect(inFile(f).equals(upTo(known ?? 0))).toBe(true)
      expect(known ? noted(f) : existsSync(f.note)).toBe(known || false)
      expect(waiting(f)).toEqual(were)
      comesOut(f, ALL.filter((n) => n > (known ?? 0) && !were.includes(n)), `${known} known`)
    }
  })

  it('a file that is shorter than it should be is begun again, with the pieces that are there', async () => {
    const f = filesOf(fresh()).has(1, 2).waits(4, 5).says(3)
    await download(f.dir, { state: saved({ [MP4]: first(3) }) }).pieces.settle()
    expect(there(f.dir)).toEqual([`${MP4}.part-Frag4`, `${MP4}.part-Frag5`])
    comesOut(f, [1, 2, 3, 6, 7, 8])
  })

  it('a file of which Windows does not say how long it is, is not one that is gone', async () => {
    const f = filesOf(fresh()).has(1, 2, 3).waits(1, 4).says(3)
    const was = there(f.dir)
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    for (const open of [false, true]) {
      const d = download(f.dir, { state: saved({ [MP4]: first(3) }, open ? { open, at: Date.now() - HOUR } : {}) })
      // Windows was started since then: everything is asked how old it is.
      if (open) windows.started = Date.now() - SECOND
      disk.silent = () => 'EPERM'
      const said = d.pieces.settle().then(
        () => 'all right',
        (e: NodeJS.ErrnoException) => e.code
      )
      let is: string | undefined
      void said.then((x) => (is = x))
      while (!is) await vi.advanceTimersByTimeAsync(1000).then(() => new Promise((r) => setImmediate(r)))
      expect(is).toBe('EPERM')
      expect(there(f.dir)).toEqual(was)
      expect(inFile(f).equals(upTo(3))).toBe(true)
      expect(d.state.files).toEqual({ [MP4]: first(3) })
    }
    // For a moment only: it is waited for.
    windows.started = Date.now() - HOUR
    let times = 0
    disk.silent = () => (++times % 3 ? 'EBUSY' : undefined)
    const d = download(f.dir, { state: saved({ [MP4]: first(3) }) })
    let done = false
    const settled = d.pieces.settle().finally(() => (done = true))
    while (!done) await vi.advanceTimersByTimeAsync(1000).then(() => new Promise((r) => setImmediate(r)))
    await settled
    expect(times).toBeGreaterThan(3)
    comesOut(f, [5, 6, 7, 8])
  })

  it('flushes, saves, waits for that, and only then deletes the pieces that are in the file', async () => {
    const f = filesOf(fresh())
    for (const open of [false, true]) {
      f.has(1, 2, 3, 4).waits(2, 3, 4, 5).began(1).says(4)
      disk.did = []
      await download(f.dir, { savesMs: 20, state: saved({ [MP4]: first(3) }, open ? { open } : {}) }).pieces.settle()
      expect(did()).toEqual([
        `cut ${MP4}.part ${upTo(3).length}`,
        `write ${MP4}.ytdl`,
        `flush ${MP4}.part`,
        `save ${MP4} 3, open`,
        // After a crash too: what the list says by then is of a file that was cut back, or of one that is gone.
        'saved',
        `delete ${MP4}.part-Frag1.part`,
        `delete ${MP4}.part-Frag2`,
        `delete ${MP4}.part-Frag3`
      ])
      expect(there(f.dir)).toEqual([`${MP4}.part`, `${MP4}.part-Frag4`, `${MP4}.part-Frag5`, `${MP4}.ytdl`])
    }
  })

  it('a drive that cannot flush (some network drives) is no reason to stop', async () => {
    const f = filesOf(fresh()).has(1, 2, 3).waits(4).says(3)
    const d = download(f.dir, { state: saved({ [MP4]: first(3) }) })
    disk.canFlush = false
    await d.pieces.settle()
    expect(did()).toContain(`flush ${MP4}.part: EINVAL`)
    expect(d.state.files[MP4]).toMatchObject(first(3))
  })

  // It was ended between the last byte and the name, or another program had it open then. yt-dlp asks for what comes after the last
  // byte, the server says that there is no such thing (HTTP 416), and that would be taken for a piece that the site does not have.
  it('a piece that has begun goes on a byte before its end: it may be all there but for its name', async () => {
    const f = filesOf(fresh()).has(1, 2).waits(3).began(5).says(2)
    writeFileSync(`${f.frag(4)}.part`, PIECES[3])
    writeFileSync(`${f.frag(6)}.part`, '')
    const free = await held(`${f.frag(5)}.part`)
    await download(f.dir, { state: saved({ [MP4]: first(2) }) }).pieces.settle()
    free()
    expect(readFileSync(`${f.frag(4)}.part`).equals(PIECES[3].subarray(0, -1))).toBe(true)
    // One that is held stays as it is: nothing has to wait for that.
    expect([5, 6].map((n) => statSync(`${f.frag(n)}.part`).size)).toEqual([1000, 0])
  })

  it('a second time nothing changes any more', async () => {
    const left: Array<(f: Files) => void> = [
      ...FAULTS.map(([, leave]) => leave),
      (f) => f.has(...ALL).waits(...ALL.slice(2)).done(),
      (f) => f.has(1, 2, 3, 3, 5).waits(3, 5).done(),
      (f) => f.waits(4).says(3)
    ]
    const all = (dir: string): string[] => there(dir).map((name) => `${name} ${readFileSync(join(dir, name)).toString('hex')}`)
    for (const leave of left) {
      const f = filesOf(fresh())
      leave(f)
      const d = download(f.dir, { state: saved({ [MP4]: first(2) }, { open: true }) })
      await d.pieces.settle()
      const was = all(f.dir)
      const { files, parts } = d.state
      disk.did = []
      // In the same start, and in the next one.
      for (const again of [d, download(f.dir, { state: d.state })]) {
        await again.pieces.settle()
        expect(all(f.dir)).toEqual(was)
        expect(again.state).toMatchObject({ files, parts })
      }
      expect(did().filter((x) => /^(?:cut|name) |^delete .*Frag/.test(x))).toEqual([])
    }
  })

  describe('what Yakala 1.0.5 left has only its note', () => {
    it.each<[string, (f: Files) => void, number]>([
      ['the note is right', (f) => f.has(1, 2, 3).says(3), 3],
      ['it is ahead of the file, and the next piece waits', (f) => f.has(1, 2, 3).waits(4, 5).says(5), 3],
      ['it is ahead of the file, and the next piece has begun', (f) => f.has(1, 2, 3).waits(5).began(4).says(4), 3],
      ['a later piece waits: does it name the last one in the file, or does it count that one too?', (f) => f.has(1, 2, 3).waits(5).says(3), 0],
      ['more of them wait than it can have counted', (f) => f.has(1, 2, 3).waits(4, 5).says(4), 0],
      ['the note is empty', (f) => f.has(1, 2, 3).waits(5).says(''), 0],
      ['the note is cut off', (f) => f.has(1, 2, 3).waits(5).says('{"downloader": {"current_fra'), 0],
      ['the note is zeros', (f) => f.has(1, 2, 3).waits(5).says('\0'.repeat(60)), 0],
      ['the note has no number', (f) => f.has(1, 2, 3).waits(5).says('{"downloader": {"current_fragment": {"index": "3"}}}'), 0],
      ['there is no note', (f) => f.has(1, 2, 3).waits(5), 0],
      ['there is a note, and no file', (f) => f.waits(4).says(3), 0],
      ['the file is empty', (f) => f.has().waits(1, 2).says(0), 0]
    ])('%s', async (_, leave, n) => {
      const f = filesOf(fresh())
      leave(f)
      const were = waiting(f)
      const d = download(f.dir)
      disk.flushed.set(f.part, upTo(n).length)
      await d.pieces.settle()
      expect(d.state.files).toEqual({ [MP4]: n ? { n, bytes: upTo(n).length, head: HEAD } : { n: 0, bytes: 0 } })
      comesOut(f, ALL.filter((p) => p > n && !were.includes(p)))
    })

    it('a finished file is believed, whatever is left of its pieces', async () => {
      const f = filesOf(fresh()).has(1, 2, 3).waits(4).began(6).done()
      const d = download(f.dir)
      await d.pieces.settle()
      expect(there(f.dir)).toEqual([MP4])
      expect(d.state.files).toEqual({})
    })

    it('a piece that is in the file already, and was not deleted or not noted yet', async () => {
      for (const note of [3, 2]) {
        const f = filesOf(fresh()).has(1, 2, 3).waits(3, 4).says(note)
        await download(f.dir).pieces.settle()
        comesOut(f, [5, 6, 7, 8], String(note))
      }
    })

    it('YouTube: all pieces but the last one have 10 MiB, so the length of the file says how many it has', async () => {
      const f = filesOf(fresh()).has().waits(5).says(4)
      truncateSync(f.part, 3 * (10 << 20))
      disk.flushed.set(f.part, 3 * (10 << 20))
      const d = download(f.dir)
      await d.pieces.settle()
      expect(d.state.files[MP4]).toMatchObject({ n: 3, bytes: 3 * (10 << 20) })
      expect(noted(f)).toBe(3)
    })
  })
})

describe('a file that has its name already', () => {
  it('one of several formats with all of its pieces stays as it is', async () => {
    const f = filesOf(fresh(), F1).has(...ALL).waits(4, 5, 6, 7, 8).done()
    const d = download(f.dir, { formats: TWO, state: saved({ [F1]: first(3) }, { open: true }) })
    await d.pieces.settle()
    expect(there(f.dir)).toEqual([F1])
    expect(d.state.files).toEqual({ [F1]: { ...first(8), whole: true, from: first(3) } })
  })

  it('a video of one file with all of its pieces: yt-dlp finishes it once more, its last step comes only then', async () => {
    const f = filesOf(fresh()).has(...ALL).waits(4, 5, 6, 7, 8).done()
    const d = download(f.dir, { state: saved({ [MP4]: first(3) }, { open: true }) })
    await d.pieces.settle()
    expect(there(f.dir)).toEqual([`${MP4}.part`, `${MP4}.ytdl`])
    expect(d.state.files[MP4]).toMatchObject(first(8))
    expect(d.state.files[MP4]?.whole).toBeUndefined()
    comesOut(f, [])
  })

  it('once that is known, yt-dlp may have rewritten it: it stays as it is', async () => {
    const f = filesOf(fresh())
    writeFileSync(f.path, 'as ffmpeg has made it')
    const d = download(f.dir, { state: saved({ [MP4]: { ...first(8), whole: true, from: first(5) } }, { open: true }) })
    await d.pieces.settle()
    expect(there(f.dir)).toEqual([MP4])
    expect(readFileSync(f.path, 'utf8')).toBe('as ffmpeg has made it')
    expect(d.state.files[MP4]?.whole).toBe(true)
  })

  it.each<[string, string[] | undefined]>([
    [MP4, undefined],
    [F1, TWO]
  ])('with an earlier piece in the place of one that did not come it is cut off there: %s', async (name, formats) => {
    // Nothing had been saved of it, a part of what is right, all of that. The same when the piece has come by now.
    for (const known of [0, 2, 5])
      for (const came of [false, true]) {
        const f = filesOf(fresh(), name).has(1, 2, 3, 4, 5, 2, 7, 8).waits(...ALL.filter((n) => n > known && (n !== 6 || came))).done()
        const d = download(f.dir, { formats, state: saved(known ? { [name]: { ...first(known), head: HEAD } } : {}, { open: true }) })
        await d.pieces.settle()
        expect(inFile(f).equals(upTo(5)), `${known} known`).toBe(true)
        expect(d.state.files[name]).toEqual({ ...first(5), head: HEAD })
        comesOut(f, came ? [] : [6], `${known} known`)
      }
  })

  it('when it ends before pieces that are there it goes on at its end', async () => {
    const f = filesOf(fresh(), F1).has(1, 2, 3, 4, 5).waits(4, 5, 7, 8).done()
    await download(f.dir, { formats: TWO, state: saved({ [F1]: first(3) }, { open: true }) }).pieces.settle()
    comesOut(f, [6])
  })

  it('one that was rewritten before anybody knew that it has all of its pieces is made again', async () => {
    const f = filesOf(fresh()).waits(4, 5, 6, 7, 8)
    writeFileSync(f.path, Buffer.alloc(60_000, 'as ffmpeg has made it'))
    await download(f.dir, { state: saved({ [MP4]: { ...first(3), head: HEAD } }, { open: true }) }).pieces.settle()
    expect(there(f.dir)).toEqual([4, 5, 6, 7, 8].map((n) => `${MP4}.part-Frag${n}`))
    comesOut(f, [1, 2, 3])
  })

  it('the pieces of a format that is found whole go after the state that says so', async () => {
    const f = filesOf(fresh(), F1).has(...ALL).waits(4, 5, 6, 7, 8).done()
    await download(f.dir, { formats: TWO, state: saved({ [F1]: first(3) }, { open: true }) }).pieces.settle()
    expect(did().indexOf(`save ${F1} 8 whole, open`)).toBeLessThan(did().indexOf(`delete ${F1}.part-Frag4`))
  })
})

describe('files that are not joined like that', () => {
  it('subtitles in pieces are fetched from the beginning', async () => {
    for (const ext of ['vtt', 'srt', 'ass', 'ssa', 'ttml', 'dfxp', 'srv1', 'srv3', 'json3', 'lrc', 'SBV']) expect(isSubtitles(`Video.en.${ext}`), ext).toBe(true)
    for (const ext of ['mp4', 'm4a', 'vtt.part', 'srvx']) expect(isSubtitles(`Video.en.${ext}`), ext).toBe(false)
    const f = filesOf(fresh(), `${BASE}.en.vtt`).has(1, 2).waits(1, 2, 3).began(4).says(2)
    const d = download(f.dir, { state: saved({}, { open: true }) })
    await d.pieces.settle()
    expect(there(f.dir)).toEqual([])
    expect(d.state.files).toEqual({})
    // Finished ones stay.
    f.has(1, 2, 3).waits(1, 2, 3).done()
    await d.pieces.settle()
    expect(there(f.dir)).toEqual([f.name])
  })

  it('a file that comes in one go goes on a byte before its end; its length is saved', async () => {
    const dir = fresh()
    writeFileSync(join(dir, `${BASE}.f2.m4a.part`), upTo(2))
    writeFileSync(join(dir, `${BASE}.f3.m4a`), upTo(1))
    // Whatever lies beside a finished one: without a piece, and with nothing saved of it, it came in one go.
    filesOf(dir, `${BASE}.f3.m4a`).says(5).began(6)
    filesOf(dir, F1).has(1, 2, 3).waits(3, 4).says(3)
    const d = download(dir, { formats: ['1', '2', '3'], state: saved({ [F1]: first(2) }, { open: true }) })
    await d.pieces.settle()
    expect(readFileSync(join(dir, `${BASE}.f2.m4a.part`)).equals(upTo(2).subarray(0, -1))).toBe(true)
    expect(readFileSync(join(dir, `${BASE}.f3.m4a`)).equals(upTo(1))).toBe(true)
    expect(there(dir).filter((name) => name.startsWith(`${BASE}.f3`))).toEqual([`${BASE}.f3.m4a`])
    expect(d.state.parts).toEqual({ [`${BASE}.f2.m4a.part`]: upTo(2).length - 1 })
    expect(Object.keys(d.state.files)).toEqual([F1])
  })

  it('files of another download are not looked at', async () => {
    const f = filesOf(fresh()).has(1).waits(1, 2).says(1)
    const theirs = ['Video.notes.docx', 'Video (2).mp4.part', 'Other.mp4.part-Frag1', 'Other.mp4.ytdl']
    for (const name of theirs) writeFileSync(join(f.dir, name), name)
    await download(f.dir, { state: saved({ [MP4]: first(1) }) }).pieces.settle()
    for (const name of theirs) expect(readFileSync(join(f.dir, name), 'utf8')).toBe(name)
  })
})

describe('after a power cut', () => {
  /** Saved 30 s before Windows went down, and that was 10 s ago. What changed within a minute before this state, or after it, may be zeros. */
  const cut = (files: Record<string, Joined> = {}, parts: Record<string, number> = {}): JoinedState => {
    windows.started = Date.now() - 10 * SECOND
    return { files, parts, at: Date.now() - 40 * SECOND, up: 5000, open: true }
  }
  const OLD = 102 * SECOND
  const YOUNG = 98 * SECOND
  const zeros = (path: string, from = 0): void => writeFileSync(path, Buffer.concat([readFileSync(path).subarray(0, from), Buffer.alloc(statSync(path).size - from)]))

  it('a file ends where it had been flushed, young pieces are fetched again, older ones are used', async () => {
    const f = filesOf(fresh()).has(1, 2, 3, 4).waits(4, 5, 6).began(7).says(4)
    zeros(f.part, upTo(3).length)
    for (const n of [4, 6]) zeros(f.frag(n))
    ago(YOUNG, f.frag(4), f.frag(6), `${f.frag(7)}.part`)
    ago(OLD, f.frag(5))
    const d = download(f.dir, { state: cut({ [MP4]: first(3) }) })
    await d.pieces.settle()
    expect(inFile(f).equals(upTo(3))).toBe(true)
    expect(there(f.dir)).toEqual([`${MP4}.part`, `${MP4}.part-Frag5`, `${MP4}.ytdl`])
    // That was it: at the next start what has come since then is used.
    f.waits(4)
    await download(f.dir, { state: d.state }).pieces.settle()
    comesOut(f, [6, 7, 8])
  })

  it('when only Yakala had ended, or yt-dlp had not been running, they are all used', async () => {
    for (const state of [() => saved({ [MP4]: first(3) }, { open: true }), () => ({ ...cut({ [MP4]: first(3) }), open: undefined })]) {
      const f = filesOf(fresh()).has(1, 2, 3, 4).waits(4, 5, 6).says(4)
      await download(f.dir, { state: state() }).pieces.settle()
      comesOut(f, [7, 8])
    }
  })

  it.each<[string, Joined | undefined, number]>([
    ['it was known to be whole', { ...first(8), whole: true, from: first(5) }, 5],
    ['nobody had seen that yet', first(5), 5],
    ['nothing had been saved of it', undefined, 0]
  ])('a format that had just been finished goes back to what had been flushed of it: %s', async (_, j, flushed) => {
    const f = filesOf(fresh(), F1).has(...ALL).waits(6, 7, 8).done()
    zeros(f.path, upTo(flushed).length)
    for (const n of [6, 7, 8]) zeros(f.frag(n))
    ago(YOUNG, f.path, f.frag(6), f.frag(7), f.frag(8))
    await download(f.dir, { formats: TWO, state: cut(j && { [F1]: j }) }).pieces.settle()
    expect(inFile(f).equals(upTo(flushed))).toBe(true)
    comesOut(f, ALL.slice(flushed))
  })

  it('one that had been finished before that stays', async () => {
    const f = filesOf(fresh(), F1).has(...ALL).done()
    ago(OLD, f.path)
    await download(f.dir, { formats: TWO, state: cut({ [F1]: { ...first(8), whole: true, from: first(5) } }) }).pieces.settle()
    expect(there(f.dir)).toEqual([F1])
  })

  it('a video of one file that had just been finished is cut back, or made again when yt-dlp had rewritten it', async () => {
    // Also when nobody has noted how it begins.
    for (const head of [HEAD, undefined]) {
      const whole: Joined = { ...first(8), head, whole: true, from: { ...first(5), head } }
      const f = filesOf(fresh()).has(...ALL).done()
      zeros(f.path, upTo(5).length)
      ago(YOUNG, f.path)
      await download(f.dir, { state: cut({ [MP4]: whole }) }).pieces.settle()
      comesOut(f, [6, 7, 8])

      const g = filesOf(fresh())
      writeFileSync(g.path, Buffer.alloc(50_000))
      ago(YOUNG, g.path)
      await download(g.dir, { state: cut({ [MP4]: whole }) }).pieces.settle()
      expect(there(g.dir)).toEqual([])
    }
  })

  it('files that come in one go go on before the place up to which they had been flushed', async () => {
    const dir = fresh()
    const ages = { [`${BASE}.f2.m4a.part`]: YOUNG, [`${BASE}.f3.m4a.part`]: YOUNG, [`${BASE}.f4.m4a.part`]: OLD, [`${BASE}.f5.m4a.part`]: YOUNG }
    for (const [name, age] of Object.entries(ages)) {
      writeFileSync(join(dir, name), upTo(2))
      ago(age, join(dir, name))
    }
    const d = download(dir, { formats: ['2', '3', '4', '5'], state: cut({}, { [`${BASE}.f2.m4a.part`]: 5000, [`${BASE}.f4.m4a.part`]: 5000, [`${BASE}.f5.m4a.part`]: 999_999 }) })
    await d.pieces.settle()
    const are = { [`${BASE}.f2.m4a.part`]: 4999, [`${BASE}.f4.m4a.part`]: upTo(2).length - 1, [`${BASE}.f5.m4a.part`]: upTo(2).length - 1 }
    expect(Object.fromEntries(there(dir).map((name) => [name, statSync(join(dir, name)).size]))).toEqual(are)
    expect(d.state.parts).toEqual(are)
  })

  it('what else had just been finished is made again, whenever that was', async () => {
    const dir = fresh()
    const ages = { [`${BASE}.mp4`]: YOUNG, [`${BASE}.f2.m4a`]: YOUNG, [`${BASE}.en.vtt`]: OLD, [`${BASE}.f3.m4a`]: OLD, [`${BASE}.mkv`]: 0 }
    for (const [name, age] of Object.entries(ages)) {
      writeFileSync(join(dir, name), name)
      ago(age, join(dir, name))
    }
    await download(dir, { formats: ['2', '3'], state: cut() }).pieces.settle()
    expect(there(dir)).toEqual([`${BASE}.en.vtt`, `${BASE}.f3.m4a`])
  })

  it('what ffmpeg makes has the age of what it was made of, whenever that was: the time of the last change counts', async () => {
    const dir = fresh()
    const [sound, whole] = [`${BASE}.f2.m4a`, `${BASE}.mp4`].map((name) => join(dir, name))
    for (const path of [sound, whole]) writeFileSync(path, 'x')
    changed(sound, OLD, 300 * SECOND)
    changed(whole, YOUNG, 300 * SECOND)
    await download(dir, { formats: ['2'], state: cut() }).pieces.settle()
    expect(there(dir)).toEqual([`${BASE}.f2.m4a`])
  })

  it('a drive that does not know that time (exFAT): only what nothing but yt-dlp’s downloader writes is believed by its age', async () => {
    const dir = fresh()
    const names = [`${BASE}.f2.m4a`, `${BASE}.en.vtt`, `${BASE}.mp4`]
    for (const name of names) {
      writeFileSync(join(dir, name), 'x')
      changed(join(dir, name), 0, OLD)
      disk.changed.set(join(dir, name), 0)
    }
    await download(dir, { formats: ['2'], state: cut() }).pieces.settle()
    expect(there(dir)).toEqual([`${BASE}.f2.m4a`])
  })

  it('the list says that a file begins anew before a piece comes to it: with the old state it would be found again', async () => {
    const f = filesOf(fresh()).has(1, 2, 3).says(3)
    rmSync(f.part)
    disk.did.length = 0
    await download(f.dir, { state: cut({ [MP4]: first(3) }) }).pieces.settle()
    expect(did().slice(-2)).toEqual([`save ${MP4} 0, open`, 'saved'])
  })

  // (A virus scanner looks at such files when Windows has started.)
  it('a young piece that another program holds for a moment goes as well', async () => {
    const f = filesOf(fresh()).has(1, 2, 3).waits(4).says(3)
    zeros(f.frag(4))
    disk.busy = await held(f.frag(4))
    await download(f.dir, { state: cut({ [MP4]: first(3) }) }).pieces.settle()
    expect(goesOn(f).made.equals(WHOLE)).toBe(true)
  })
})

describe('while yt-dlp runs', () => {
  it('a piece goes after the state that has it, and that says only what had been flushed', async () => {
    const f = filesOf(fresh())
    const d = download(f.dir)
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    disk.did = []
    f.has(1, 2).waits(1, 2, 3, 4).says(4)
    await until(() => !existsSync(f.frag(2)))
    f.has(1, 2, 3, 4).waits(6)
    await until(() => !existsSync(f.frag(4)))
    await looks(d)
    // The ones that are not in the file stay, whatever the note says, and so does the first one.
    expect(waiting(f)).toEqual([1, 6])
    const order = did()
    const at = (x: string): number => (expect(order).toContain(x), order.indexOf(x))
    expect(at(`flush ${MP4}.part`)).toBeLessThan(at(`save ${MP4} 2, open`))
    expect(at(`save ${MP4} 2, open`)).toBeLessThan(at(`delete ${MP4}.part-Frag2`))
    expect(at(`save ${MP4} 4, open`)).toBeLessThan(Math.min(at(`delete ${MP4}.part-Frag3`), at(`delete ${MP4}.part-Frag4`)))

    // The last state: everything is on the disk, what waits as well.
    disk.did = []
    await keptUp(true)
    expect(d.state).toMatchObject({ files: { [MP4]: first(4) }, parts: {} })
    expect(d.state.open).toBeUndefined()
    expect(did().at(-1)).toBe(`save ${MP4} 4`)
    expect(did().slice(-5, -1).sort()).toEqual([`flush ${MP4}.part`, `flush ${MP4}.part-Frag1`, `flush ${MP4}.part-Frag6`, `flush ${MP4}.ytdl`])
  })

  it('a piece that is just being written is not in the file yet', async () => {
    const f = filesOf(fresh()).has(1).waits(1).says(1)
    const d = download(f.dir, { state: saved({ [MP4]: first(1) }) })
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    f.waits(2, 3)
    appendFileSync(f.part, PIECES[1].subarray(0, 5690))
    await looks(d)
    expect(waiting(f)).toEqual([1, 2, 3])
    appendFileSync(f.part, PIECES[1].subarray(5690))
    await until(() => !existsSync(f.frag(2)))
    expect(waiting(f)).toEqual([1, 3])
    await keptUp(true)
    expect(d.state.files[MP4]).toMatchObject(first(2))
  })

  it('encrypted pieces go, too', async () => {
    const f = filesOf(fresh())
    const d = download(f.dir)
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    const decrypted = Buffer.concat([1, 2, 3].map((n) => PIECES[n - 1].subarray(0, -n)))
    f.waits(1, 2, 3, 4)
    writeFileSync(f.part, decrypted)
    await until(() => !existsSync(f.frag(3)))
    expect(waiting(f)).toEqual([1, 4])
    await keptUp(true)
    expect(d.state.files[MP4]).toEqual({ n: 3, bytes: decrypted.length, head: HEAD })
    // What is known of it is kept after a crash, and the next piece is used.
    appendFileSync(f.part, 'the beginning of the next')
    await download(f.dir, { state: { ...d.state, open: true } }).pieces.settle()
    expect(inFile(f).equals(decrypted)).toBe(true)
    expect(noted(f)).toBe(3)
    expect(waiting(f)).toEqual([1, 4])
  })

  it('an encrypted piece that lacks only its last bytes is in the file when it does not grow any more', async () => {
    const f = filesOf(fresh())
    const d = download(f.dir)
    await d.pieces.settle()
    const decrypted = Buffer.concat([PIECES[0].subarray(0, -5), PIECES[1].subarray(0, -5)])
    f.waits(1, 2, 3)
    writeFileSync(f.part, decrypted.subarray(0, -8))
    // The rest is written while the folder is being looked at.
    disk.asked = (name) => {
      if (name !== `${MP4}.part`) return
      disk.asked = undefined
      setTimeout(() => appendFileSync(f.part, decrypted.subarray(-8)), 5)
    }
    const keptUp = d.pieces.follow()
    await until(() => !existsSync(f.frag(2)))
    await keptUp(true)
    expect(d.state.files[MP4]).toMatchObject({ n: 2, bytes: decrypted.length })
  })

  /** As it is in the file: decrypted, without what filled it up. */
  const decrypted = (n: number): Buffer => {
    const b = Buffer.from(PIECES[n - 1].subarray(0, -5))
    return b.map((x) => x ^ 255) as Buffer
  }

  it('the first pieces are clear, the others encrypted (HLS): those go as well', async () => {
    const f = filesOf(fresh()).waits(1, 2, 3, 4, 5, 6)
    const d = download(f.dir)
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    f.has(1, 2)
    await until(() => !existsSync(f.frag(2)))
    for (const n of [3, 4]) {
      appendFileSync(f.part, decrypted(n))
      await until(() => !existsSync(f.frag(n)))
    }
    // An advertisement in the middle.
    appendFileSync(f.part, PIECES[4])
    await until(() => !existsSync(f.frag(5)))
    appendFileSync(f.part, decrypted(6))
    await keptUp(true)
    expect(d.state.files[MP4]).toEqual({ n: 6, bytes: upTo(6).length - 15, head: HEAD })
  })

  it('a clear piece that lacks only its last bytes is being written, however long it stands still', async () => {
    const f = filesOf(fresh()).waits(1, 2, 3, 4)
    const d = download(f.dir)
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    f.has(1, 2)
    await until(() => !existsSync(f.frag(2)))
    appendFileSync(f.part, PIECES[2].subarray(0, -5))
    await looks(d)
    expect(waiting(f)).toEqual([1, 3, 4])
    await keptUp(true)
    expect(d.state.files[MP4]).toMatchObject(first(2))
    await d.pieces.settle()
    comesOut(f, [5, 6, 7, 8])
  })

  it('a finished file is asked for its size once and never opened; its pieces go when it is saved that it has them all', async () => {
    const f = filesOf(fresh(), F1).has(1).waits(1).says(1)
    const d = download(f.dir, { formats: TWO, savesMs: 20, state: saved({ [F1]: first(1) }) })
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    f.has(...ALL).waits(...ALL).done()
    disk.did = []
    await until(() => !waiting(f).length)
    await looks(d)
    expect(disk.did.filter((x) => new RegExp(`^(?:ask|open|flush) ${F1}$`).test(x))).toEqual([`ask ${F1}`])
    const order = did()
    expect(order.indexOf(`save ${F1} 8 whole, open`)).toBeGreaterThan(-1)
    expect(order.indexOf('saved')).toBeGreaterThan(order.indexOf(`save ${F1} 8 whole, open`))
    expect(order.findIndex((x) => x.startsWith('delete '))).toBeGreaterThan(order.indexOf('saved'))
    await keptUp(true)
    expect(d.state.files[F1]).toMatchObject({ ...first(8), whole: true, from: { n: 1 } })
  })

  it('that it is whole is not taken back by a state that was on its way', async () => {
    const f = filesOf(fresh(), F1)
    const d = download(f.dir, { formats: TWO })
    await d.pieces.settle()
    // The disk takes its time for the first two pieces, and meanwhile yt-dlp writes the others.
    let begun = false
    let over = (): void => {}
    disk.flushing = () => ((begun = true), new Promise((r) => (over = r)))
    const keptUp = d.pieces.follow()
    f.has(1, 2).waits(...ALL)
    await until(() => begun)
    f.has(...ALL).done()
    await until(() => !waiting(f).length)
    const { state } = d
    disk.flushing = undefined
    over()
    await until(() => d.state !== state)
    await keptUp(true)
    expect(did().filter((x) => x.startsWith('save ')).slice(1)).not.toContain(`save ${F1} 2, open`)
    expect(d.state.files[F1]).toMatchObject({ n: 8, whole: true })
  })

  // This one was taken for what comes before the video. If it took that back, nothing would say that the file has all its pieces
  // until the folder is looked at again, and they are gone by then.
  it('nor by one that was taken before the file was there', async () => {
    const f = filesOf(fresh())
    const d = download(f.dir)
    await d.pieces.settle()
    let over: undefined | (() => void)
    disk.flushing = () => new Promise((r) => (over = r))
    const keptUp = d.pieces.follow()
    writeFileSync(join(f.dir, `${BASE}.en.vtt.part`), 'in one go')
    await until(() => !!over)
    f.has(...ALL).waits(...ALL).done()
    await until(() => !waiting(f).length)
    const { state } = d
    disk.flushing = undefined
    over?.()
    await until(() => d.state !== state)
    await keptUp(true)
    const saves = did().filter((x) => x.startsWith('save '))
    expect(saves).toContain(`save ${MP4} 8 whole, open`)
    expect(saves.slice(saves.indexOf(`save ${MP4} 8 whole, open`))).not.toContain('save nothing, open')
  })

  it('a finished file that is not whole: yt-dlp is ended when a piece did not come, and the pieces stay', async () => {
    const f = filesOf(fresh())
    const d = download(f.dir)
    await d.pieces.settle()
    let keptUp = d.pieces.follow()
    f.has(1, 2, 3, 4, 3, 6, 7, 8).waits(1, 2, 3, 4, 6, 7, 8).done()
    await looks(d)
    // As long as yt-dlp does not complain it can be that only the sizes do not add up.
    expect(d.stopped).toBe(0)
    expect(d.pieces.hasFailed).toBe(false)
    d.pieces.pieceFailed()
    expect(d.pieces.hasFailed).toBe(true)
    await until(() => d.stopped > 0)
    expect(waiting(f)).toEqual([1, 2, 3, 4, 6, 7, 8])
    await keptUp(true)
    await d.pieces.settle()
    expect(d.pieces.hasFailed).toBe(false)
    comesOut(f, [5])

    // The next run brings it, and the same file is whole.
    keptUp = d.pieces.follow()
    f.waits(5).has(...ALL).done()
    await until(() => !waiting(f).length)
    await keptUp(true)
    expect(d.state.files[MP4]).toMatchObject({ n: 8, whole: true })
  })

  it('what yt-dlp says is heard at once, however seldom the folder is looked at', async () => {
    const f = filesOf(fresh(), F1)
    const sound = filesOf(f.dir, `${BASE}.f2.m4a`).has(1, 2).says(2)
    writeFileSync(join(f.dir, `${BASE}.f3.m4a.part`), upTo(1))
    const d = download(f.dir, { formats: ['1', '2', '3'], everyMs: HOUR, state: saved({ [sound.name]: first(2) }) })
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    f.has(...ALL).waits(...ALL).done()
    d.pieces.fileDone()
    await until(() => !waiting(f).length)
    // What was known of the others still is.
    expect(d.state).toMatchObject({ files: { [F1]: { n: 8, whole: true }, [sound.name]: first(2) }, parts: { [`${BASE}.f3.m4a.part`]: upTo(1).length - 1 } })

    sound.has(1, 1).waits(1).done()
    d.pieces.pieceFailed()
    await until(() => d.stopped > 0)
    expect(waiting(sound)).toEqual([1])

    // What has begun by then is over when the result of follow() is.
    const { listed } = d
    d.pieces.fileDone()
    await keptUp(false)
    expect(d.listed).toBeGreaterThanOrEqual(listed + 2)
    expect(disk.going).toBe(0)
  })

  it('at the end it is saved how all of them stand, also what nobody has seen yet', async () => {
    const f = filesOf(fresh(), F1)
    const sound = filesOf(f.dir, `${BASE}.f2.m4a`)
    const d = download(f.dir, { formats: ['1', '2', '3'], everyMs: HOUR })
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    f.has(1, 2, 3).waits(1, 2, 3, 5).says(4)
    sound.has(...ALL).waits(...ALL).done()
    writeFileSync(join(f.dir, `${BASE}.f3.m4a.part`), upTo(2))
    await keptUp(true)
    expect(d.state).toEqual({
      ...{ files: { [F1]: { ...first(3), head: HEAD }, [sound.name]: { ...first(8), whole: true } }, parts: { [`${BASE}.f3.m4a.part`]: upTo(2).length } },
      ...{ at: expect.any(Number) as number, up: expect.any(Number) as number }
    })
    expect(disk.flushed.get(sound.path)).toBe(WHOLE.length)
  })

  it('what was only seen in one run is not believed in the next', async () => {
    const f = filesOf(fresh())
    const d = download(f.dir, { everyMs: HOUR })
    await d.pieces.settle()
    let keptUp = d.pieces.follow()
    f.has(1, 2, 3).waits(1, 2, 3, 4)
    d.pieces.fileDone()
    await quiet()
    // yt-dlp is ended while it writes the next one: the sizes do not say what is in the file.
    appendFileSync(f.part, PIECES[3].subarray(0, 1000))
    await keptUp(true)
    await d.pieces.settle()
    comesOut(f, [5, 6, 7, 8])
    keptUp = d.pieces.follow()
    f.has(1)
    d.pieces.fileDone()
    await keptUp(true)
    expect(d.state.files[MP4]).toEqual({ ...first(1), head: HEAD })
  })

  it('how a file begins is noted when all of that is known', async () => {
    const f = filesOf(fresh())
    const d = download(f.dir, { everyMs: HOUR })
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    const short = PIECES[0].subarray(0, 1000)
    for (const path of [f.part, f.frag(1)]) writeFileSync(path, short)
    d.pieces.fileDone()
    await quiet()
    appendFileSync(f.part, Buffer.alloc(5000, 'what does not follow'))
    d.pieces.fileDone()
    await keptUp(true)
    expect(d.state.files[MP4]).toEqual({ n: 1, bytes: 1000, plain: true })
  })

  it('subtitles in pieces are left to it', async () => {
    const f = filesOf(fresh(), `${BASE}.en.vtt`)
    const d = download(f.dir)
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    f.has(1, 2).waits(1, 2, 3).says(2)
    const video = filesOf(f.dir).has(1, 2).waits(1, 2).says(2)
    await until(() => !existsSync(video.frag(2)))
    expect(waiting(f)).toEqual([1, 2, 3])
    await keptUp(true)
    expect(Object.keys(d.state.files)).toEqual([MP4])
  })

  it('how long the files are that come in one go is saved after a flush', async () => {
    const dir = fresh()
    const path = join(dir, `${BASE}.f2.m4a.part`)
    const d = download(dir, { formats: TWO })
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    for (const n of [1, 3]) {
      writeFileSync(path, upTo(n))
      await until(() => d.state.parts[`${BASE}.f2.m4a.part`] === upTo(n).length)
      expect(disk.flushed.get(path)).toBe(upTo(n).length)
      expect(d.state.open).toBe(true)
    }
    await keptUp(true)
    expect(d.state.files).toEqual({})
    expect(d.state.parts).toEqual({ [`${BASE}.f2.m4a.part`]: upTo(3).length })
  })

  it('when nothing is new it is said again after half a minute: so what is a minute older than a state is on the disk', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const f = filesOf(fresh()).has(1).waits(1).says(1)
    const d = download(f.dir, { state: saved({ [MP4]: first(1) }) })
    await d.pieces.settle()
    const { state } = d
    const keptUp = d.pieces.follow()
    vi.setSystemTime(state.at + 25 * SECOND)
    await looks(d)
    await looks(d)
    expect(d.state).toBe(state)
    vi.setSystemTime(state.at + 31 * SECOND)
    await until(() => d.state !== state)
    expect(d.state).toEqual({ ...state, at: expect.any(Number) as number, up: state.up + 31 })
    expect(d.state.at).toBeGreaterThanOrEqual(state.at + 31 * SECOND)
    await keptUp(false)
  })

  it('of a download that is to be deleted nothing more is saved', async () => {
    const f = filesOf(fresh()).has(1).waits(1).says(1)
    const d = download(f.dir, { state: saved({ [MP4]: first(1) }) })
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    f.has(1, 2).waits(2)
    disk.did = []
    await keptUp(false)
    expect(did().filter((x) => !x.startsWith('flush'))).toEqual([])
  })

  it('knows which files pieces are written to, until it is told to forget them', async () => {
    const f = filesOf(fresh(), F1).has(1).waits(1).says(1)
    const d = download(f.dir, { formats: TWO, state: saved({ [F1]: first(1) }) })
    await d.pieces.settle()
    filesOf(f.dir, `${BASE}.f2.m4a`).waits(1)
    writeFileSync(join(f.dir, MP4), 'put together')
    const known = (): Promise<boolean[]> => Promise.all([F1, `${BASE}.f2.m4a`, MP4].map((name) => d.pieces.knows(join(f.dir, name))))
    expect(await known()).toEqual([true, true, false])
    for (const name of [F1, `${BASE}.f2.m4a`]) rmSync(join(f.dir, `${name}.part-Frag1`))
    d.pieces.forget()
    expect(d.state).toEqual({ files: {}, parts: {}, open: true, at: expect.any(Number) as number, up: expect.any(Number) as number })
    expect(await known()).toEqual([false, false, false])
  })

  // "Without it [open] everything that was there had been flushed."
  it('a state does not call that flushed which was held by another program', async () => {
    const f = filesOf(fresh()).has(1).waits(1).says(1)
    const d = download(f.dir, { state: saved({ [MP4]: first(1) }) })
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    f.has(1, 2).waits(2)
    await held(f.part)
    await keptUp(true)
    const said = untrue
    untrue = []
    expect(said).toEqual([])
    expect(d.state.open).toBe(true)
  })

  // A state is taken of all files, and then those are flushed that end in ".part". One that has got its name since the last state is
  // not among them: what was said of it before stays. (It needs a state in the moment before the folder is looked at; in a look, and
  // with a file that is not whole, every state is like that.)
  it('nor what was written to a file that has got its name since then', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    const f = filesOf(fresh(), F1)
    const d = download(f.dir, { formats: TWO, everyMs: SECOND })
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    const second = async (): Promise<void> => (vi.advanceTimersByTime(SECOND), quiet())
    f.has(1, 2, 3).waits(...ALL)
    // Every second the folder is looked at, every other second a state is due.
    for (let i = 0; i < 3; i++) await second()
    f.has(...ALL).done()
    await second()
    await keptUp(false)
    const said = untrue
    untrue = []
    expect(said).toEqual([])
  })
})

/** In HLS yt-dlp asks for the header of a video in fMP4 at every start, and writes it into the file, also when it goes on there (hls.py). */
describe('a video in fMP4 goes on: its header comes once more', () => {
  const of = (...pieces: number[]): Buffer => Buffer.concat(pieces.map((n) => FMP4[n - 1]))
  const known = (n: number): Joined => ({ n, bytes: of(...ALL.slice(0, n)).length, plain: true })
  /** Paused when the first three were in the file; the fifth waits, and the header, which stays. */
  const paused = (dir = fresh(), name = MP4): Files => filesOf(dir, name, FMP4).has(1, 2, 3).waits(1, 5).says(3)

  it('the pieces go when they are in the file, the header when the file has its name', async () => {
    const f = paused()
    const d = download(f.dir, { state: saved({ [MP4]: known(3) }) })
    await d.pieces.settle()
    expect(waiting(f)).toEqual([1, 5])
    const keptUp = d.pieces.follow()
    appendFileSync(f.part, HEADER)
    await looks(d)
    // yt-dlp has written it, and reads the next one now.
    expect(waiting(f)).toEqual([1, 5])
    f.waits(4)
    appendFileSync(f.part, FMP4[3])
    await until(() => !existsSync(f.frag(4)))
    appendFileSync(f.part, FMP4[4])
    await until(() => !existsSync(f.frag(5)))
    await looks(d)
    expect(waiting(f)).toEqual([1])
    f.waits(6, 7, 8)
    appendFileSync(f.part, of(6, 7, 8))
    f.done()
    await until(() => !waiting(f).length)
    await keptUp(true)
    expect(d.state.files[MP4]).toMatchObject({ n: 8, whole: true, bytes: of(...ALL, 1).length })
  })

  it('so it is when all of that happens between two looks', async () => {
    for (const [name, formats] of [
      [MP4, undefined],
      [F1, TWO]
    ] as const) {
      const f = paused(fresh(), name)
      const d = download(f.dir, { formats: formats && [...formats], state: saved({ [name]: known(3) }) })
      await d.pieces.settle()
      const keptUp = d.pieces.follow()
      f.waits(4, 6, 7, 8)
      appendFileSync(f.part, of(1, 4, 5, 6, 7, 8))
      f.done()
      disk.did = []
      await until(() => !waiting(f).length)
      // It is not opened, whatever there is to know.
      expect(disk.did).not.toContain(`open ${name}`)
      await keptUp(true)
      expect(d.state.files[name]).toMatchObject({ n: 8, whole: true, bytes: of(...ALL, 1).length })
    }
  })

  it('paused again and again', async () => {
    const f = filesOf(fresh(), MP4, FMP4)
    let d = download(f.dir)
    for (const brings of [[1], [], [2, 3], [4], [], [5, 6]]) {
      await d.pieces.settle()
      const keptUp = d.pieces.follow()
      const on = (d.state.files[MP4]?.n ?? 0) > 0
      f.waits(...brings)
      appendFileSync(f.part, Buffer.concat([...(on ? [HEADER] : []), of(...brings)]))
      await keptUp(true)
      d = download(f.dir, { state: d.state })
    }
    expect(d.state).toMatchObject({ files: { [MP4]: { n: 6 } } })
    await d.pieces.settle()
    expect(waiting(f)).toEqual([1])
    expect(noted(f)).toBe(6)
    comesOut(f, [7, 8])
  })

  it('a piece that does not come after that can be left out', async () => {
    const f = paused()
    const d = download(f.dir, { state: saved({ [MP4]: known(3) }) })
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    f.waits(4, 8)
    appendFileSync(f.part, of(1, 4, 5))
    await keptUp(true)
    const [six] = await d.pieces.gaps()
    expect(six).toEqual({ name: MP4, piece: 6, next: true, after: [8], brought: true })
    d.pieces.leaveOut(six, 7)
    await d.pieces.settle()
    expect(oneHeader(goesOn(f).made).equals(of(1, 2, 3, 4, 5, 8))).toBe(true)
  })

  it('when the sizes do not say it, the pieces after the header are compared', async () => {
    const f = paused()
    const d = download(f.dir, { state: saved({ [MP4]: known(3) }) })
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    f.waits(4)
    appendFileSync(f.part, Buffer.concat([of(1, 4, 5), Buffer.from('something else')]))
    await keptUp(true)
    expect(await d.pieces.gaps()).toEqual([{ name: MP4, piece: 6, next: true, after: [], brought: false }])
    await d.pieces.settle()
    comesOut(f, [6, 7, 8])
  })

  it('what Yakala 1.0.5 left does not have it any more: it comes with the others', async () => {
    const f = paused()
    for (const n of [1, 5]) rmSync(f.frag(n))
    const d = download(f.dir)
    await d.pieces.settle()
    expect(noted(f)).toBe(3)
    const keptUp = d.pieces.follow()
    f.waits(1, 4, 5)
    appendFileSync(f.part, of(1, 4))
    await until(() => !existsSync(f.frag(4)))
    expect(waiting(f)).toEqual([1, 5])
    await keptUp(true)
  })

  it('encrypted ones: each of them, and the header, is a little longer than what is in the file', async () => {
    const decrypted = (n: number): Buffer => FMP4[n - 1].subarray(0, -(n % 16) || undefined)
    const inIt = (...pieces: number[]): Buffer => Buffer.concat(pieces.map(decrypted))
    const f = paused()
    writeFileSync(f.part, inIt(1, 2, 3))
    const d = download(f.dir, { state: saved({ [MP4]: { n: 3, bytes: inIt(1, 2, 3).length } }) })
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    f.waits(4)
    appendFileSync(f.part, inIt(1, 4))
    await until(() => !existsSync(f.frag(4)))
    appendFileSync(f.part, inIt(5))
    await until(() => !existsSync(f.frag(5)))
    expect(waiting(f)).toEqual([1])
    await keptUp(true)
    expect(d.state.files[MP4]).toMatchObject({ n: 5, bytes: inIt(1, 2, 3, 1, 4, 5).length })
  })

  it('what begins like the file, and is as long as its first piece, is no header without being one', async () => {
    // All of the same length, as YouTube's are; and each begins as they all do.
    const pieces = ALL.map((n) => Buffer.concat([Buffer.alloc(5000, '\0the same everywhere'), PIECES[n - 1]]).subarray(0, 9000))
    const f = filesOf(fresh(), MP4, pieces).has(1, 2).waits(1, 3, 4).says(2)
    const d = download(f.dir, { state: saved({ [MP4]: { n: 2, bytes: 18_000, plain: true } }) })
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    appendFileSync(f.part, pieces[2])
    await until(() => !existsSync(f.frag(3)))
    appendFileSync(f.part, pieces[3])
    await until(() => !existsSync(f.frag(4)))
    await keptUp(true)
    expect(d.state.files[MP4]).toMatchObject({ n: 4, bytes: 36_000 })
  })
})

/**
 * In HLS all pieces can be ranges of one file, and only the first says where it begins: the others follow the one before. Going on,
 * yt-dlp does not count what is in the file already, and asks for the beginning of that file again (hls.py).
 */
describe('a list in which yt-dlp cannot go on (HLS)', () => {
  /** Paused when the first three were in the file. */
  const paused = (of?: readonly Buffer[]): Files => filesOf(fresh(), MP4, of).has(1, 2, 3).waits(1, 4, 5).began(6).says(3)
  const state = (more: Partial<Joined> = {}): JoinedState => saved({ [MP4]: { ...first(3), ...more } })

  it('the first piece after a start that goes on is fetched anew, until one was right', async () => {
    const f = paused()
    let d = download(f.dir, { hls: true, state: state() })
    await d.pieces.settle()
    expect(waiting(f)).toEqual([1, 5])
    const keptUp = d.pieces.follow()
    await looks(d)
    expect(d.state.files[MP4].resumes).toBe(4)
    f.has(1, 2, 3, 4).waits(4)
    await until(() => !existsSync(f.frag(4)))
    await keptUp(true)
    expect(d.state.files[MP4]).toEqual({ ...first(4), head: HEAD, resumes: true })
    expect([d.stopped, d.pieces.hasToBegin]).toEqual([0, false])
    // The next time nothing is.
    d = download(f.dir, { hls: true, state: d.state })
    await d.pieces.settle()
    expect(waiting(f)).toEqual([1, 5])
  })

  it('also what there is of it', async () => {
    const f = paused()
    for (const n of [4, 5]) rmSync(f.frag(n))
    f.began(4)
    await download(f.dir, { hls: true, state: state() }).pieces.settle()
    expect(there(f.dir).filter((name) => name.includes('Frag'))).toEqual([1, '6.part'].map((n) => `${MP4}.part-Frag${n}`))
  })

  it('in DASH, where every piece has its own address, none is fetched twice', async () => {
    const f = paused()
    await download(f.dir, { state: state() }).pieces.settle()
    expect(waiting(f)).toEqual([1, 4, 5])
  })

  it.each<[string, readonly Buffer[]]>([
    ['MPEG-TS', PIECES],
    ['fMP4', FMP4]
  ])('it is the beginning of the file: yt-dlp is ended, and nothing of that is believed (%s)', async (_, of) => {
    const all = Buffer.concat(of)
    for (const finished of [false, true]) {
      const f = paused(of)
      const known = { n: 3, bytes: statSync(f.part).size, plain: true as const }
      const d = download(f.dir, { hls: true, state: saved({ [MP4]: known }) })
      await d.pieces.settle()
      const keptUp = d.pieces.follow()
      // As long as the fourth, and the one after it.
      let at = 0
      for (const n of finished ? [4, 6, 7, 8] : [4]) {
        writeFileSync(f.frag(n), all.subarray(at, at + of[n - 1].length))
        at += of[n - 1].length
      }
      appendFileSync(f.part, Buffer.concat([...(of === FMP4 ? [HEADER] : []), ...(finished ? [4, 5, 6, 7, 8] : [4]).map((n) => readFileSync(f.frag(n)))]))
      if (finished) f.done()
      await until(() => d.stopped > 0)
      await keptUp(true)
      expect(d.pieces.hasToBegin).toBe(true)
      expect(d.state.files[MP4]).toMatchObject(known)
      expect(waiting(f)).toContain(4)
    }
  })

  it.each(['a run', 'a look'])('it is found at the end of %s, and at the next start when Yakala ended before that', async (which) => {
    for (const crashed of [false, true]) {
      const f = paused().waits(6, 7, 8)
      rmSync(`${f.frag(6)}.part`)
      const d = download(f.dir, { hls: true, state: state() })
      await d.pieces.settle(which === 'a look' ? { name: MP4, piece: 4, after: true, stallMs: 30 * SECOND, anew: true } : undefined)
      const keptUp = crashed ? undefined : d.pieces.follow()
      // As long as the fourth, and what comes after it. The others were there: in a moment it is finished.
      writeFileSync(f.frag(4), WHOLE.subarray(0, PIECES[3].length))
      if (which === 'a look') writeFileSync(f.frag(5), WHOLE.subarray(PIECES[3].length, PIECES[3].length + PIECES[4].length))
      appendFileSync(f.part, Buffer.concat([4, 5, 6, 7, 8].map((n) => readFileSync(f.frag(n)))))
      f.done()
      await keptUp?.(true)
      const next = keptUp ? d : download(f.dir, { hls: true, state: d.state })
      if (!keptUp) await next.pieces.settle()
      expect(next.pieces.hasToBegin).toBe(true)
      expect(next.state.files[MP4]).toMatchObject(first(3))
    }
  })

  // The note is Yakala's: a later yt-dlp may read it differently. Then the first piece comes after the third.
  it.each(['HLS', 'DASH'])('yt-dlp does not take the note, and puts all pieces after those that are there: it has to begin anew (%s)', async (kind) => {
    for (const seen of [true, false]) {
      const f = paused()
      const d = download(f.dir, { hls: kind === 'HLS', state: state() })
      await d.pieces.settle()
      const keptUp = d.pieces.follow()
      rmSync(`${f.frag(6)}.part`)
      f.waits(...ALL)
      appendFileSync(f.part, WHOLE)
      f.done()
      if (seen) await until(() => d.stopped > 0)
      await keptUp(true)
      expect(d.pieces.hasToBegin).toBe(true)
    }
  })

  it('a format that went on has been put together, and is gone before its size is known: that is none of it', async () => {
    const f = filesOf(fresh(), F1).has(1, 2, 3).waits(4, 5).says(3)
    const d = download(f.dir, { formats: TWO, state: saved({ [F1]: first(3) }) })
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    f.waits(6, 7, 8)
    disk.silent = (name) => (name === F1 ? 'ENOENT' : undefined)
    f.has(...ALL).done()
    await looks(d)
    rmSync(f.path)
    await keptUp(true)
    expect([d.stopped, d.pieces.hasToBegin]).toEqual([0, false])
  })

  it('what ffmpeg has made of a video that went on is none of that', async () => {
    const f = paused()
    const d = download(f.dir, { state: state() })
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    // It was finished and is another file, before anybody looked.
    const other = join(fresh(), 'other.mp4')
    writeFileSync(other, WHOLE.subarray(100))
    for (const path of [`${f.frag(6)}.part`, f.part, f.note]) rmSync(path)
    f.waits(6, 7, 8)
    renameSync(other, f.path)
    await looks(d)
    await keptUp(true)
    expect([d.stopped, d.pieces.hasToBegin]).toEqual([0, false])
  })

  it('a first run proves nothing, whatever it has got', async () => {
    const f = filesOf(fresh())
    let d = download(f.dir, { hls: true })
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    f.has(1, 2, 3).waits(1, 2, 3, 4).says(3)
    await until(() => d.state.files[MP4].n === 3)
    const before = copy(d.state)
    await keptUp(false)
    // It gets the others, and is finished; Yakala does not see it any more.
    f.waits(5, 6, 7, 8).has(...ALL).done()
    d = download(f.dir, { hls: true, state: before })
    await d.pieces.settle()
    expect([d.pieces.hasToBegin, d.state.files[MP4].resumes]).toEqual([false, undefined])
    comesOut(f, [])
  })

  it('from then on it begins with the first one at every start, and all of them stay until it is finished', async () => {
    const f = filesOf(fresh())
    let d = download(f.dir, { hls: true, fromFirst: true })
    for (const n of [2, 4, 7]) {
      await d.pieces.settle()
      expect(inFile(f).length).toBe(0)
      expect(existsSync(f.note)).toBe(false)
      const keptUp = d.pieces.follow()
      f.has(...ALL.slice(0, n)).waits(...ALL.slice(0, n + 1)).says(n)
      await looks(d)
      expect(waiting(f)).toEqual(ALL.slice(0, n + 1))
      await keptUp(true)
      d = download(f.dir, { hls: true, fromFirst: true, state: d.state })
    }
    await d.pieces.settle()
    comesOut(f, [])
    const keptUp = d.pieces.follow()
    f.has(...ALL).done()
    await until(() => !waiting(f).length)
    await keptUp(true)
    expect(d.state.files[MP4]).toMatchObject({ ...first(8), whole: true })
    // Its last step has not been made: for that it is not fetched again.
    await download(f.dir, { hls: true, fromFirst: true, state: d.state }).pieces.settle()
    expect(noted(f)).toBe(8)
    expect(inFile(f).equals(WHOLE)).toBe(true)
  })
})

describe('whatever moment it is ended at', () => {
  /** The folder and what was saved, as they were then. */
  interface Moment {
    after: string
    files: Map<string, Buffer>
    /** How much of each file had been flushed. */
    flushed: Map<string, number>
    state: JoinedState
    before: JoinedState
    came: ReadonlySet<number>
  }

  it.each<[string, string, string[] | undefined]>([
    ['a video of one file', MP4, undefined],
    ['one of two formats', F1, TWO]
  ])('%s is whole after a crash and after a power cut', async (_, name, formats) => {
    const f = filesOf(fresh(), name)
    const d = download(f.dir, { formats })
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    const came = new Set<number>()
    const moments: Moment[] = []
    const moment = (after: string): void => {
      const files = new Map<string, Buffer>()
      for (const file of there(f.dir)) {
        try {
          files.set(file, readFileSync(join(f.dir, file)))
        } catch (e) {
          // It is being deleted: the state has it.
          if (!/Frag\d+$/.test(file)) throw e
        }
      }
      const flushed = new Map([...disk.flushed].map(([path, size]) => [path.slice(f.dir.length + 1), size]))
      moments.push({ ...{ after, files, flushed, state: d.state, before: d.before }, came: new Set(came) })
    }

    // Several connections: the pieces do not come in order, and the note counts those that came, not those in the file.
    let last = 0
    writeFileSync(f.part, '')
    for (const [i, n] of [2, 1, 3, 5, 6, 4, 8, 7].entries()) {
      if (i) rmSync(`${f.frag(n)}.part`)
      f.waits(n)
      came.add(n)
      // The next one is on its way.
      if (i < 7) f.began([1, 3, 5, 6, 4, 8, 7][i])
      while (came.has(last + 1)) {
        appendFileSync(f.part, PIECES[last++])
        moment(`${last} was written`)
        f.says('')
        moment(`the note of ${last} was begun`)
        f.says(came.size)
        moment(`${last} was noted`)
        if (last === 3 || last === 6) await until(() => !existsSync(f.frag(last)))
      }
    }
    f.done()
    disk.flushed.set(f.path, disk.flushed.get(f.part) ?? 0)
    moment('it has its name')
    await until(() => !waiting(f).length)
    moment('its pieces are gone')
    await keptUp(true)
    // Pieces did go on the way, and others waited.
    expect(moments.some(({ files }) => files.has(`${name}.part`) && !files.has(`${name}.part-Frag2`) && files.has(`${name}.part-Frag5`))).toBe(true)

    /** The next start: the video is whole. What yt-dlp asks for. */
    const next = async (what: string, state: JoinedState, files: Map<string, Buffer>): Promise<number[]> => {
      const g = filesOf(fresh(), name)
      for (const [file, bytes] of files) writeFileSync(join(g.dir, file), bytes)
      await download(g.dir, { formats, state }).pieces.settle()
      // A finished format is not touched any more.
      const { asked, made } = existsSync(g.path) ? { asked: [], made: readFileSync(g.path) } : goesOn(g)
      expect(made.equals(WHOLE), what).toBe(true)
      return asked
    }
    await Promise.all(
      moments.flatMap(({ after, files, state, before, came }) => [
        // Yakala was ended, too. What had come is not asked for again …
        next(`a crash after ${after}`, state, files).then((asked) => expect(asked.filter((n) => came.has(n)), after).toEqual([])),
        // … unless the last state had not been written yet.
        next(`a crash after ${after}, with the state before`, before, files)
      ])
    )
    // The power went. Every file has its size, and zeros where it had not been flushed.
    windows.started = Date.now()
    await Promise.all(
      moments.map(({ after, files, flushed, state }) => {
        const left = new Map([...files].map(([file, b]) => [file, Buffer.concat([b.subarray(0, flushed.get(file) ?? 0), Buffer.alloc(b.length)]).subarray(0, b.length)]))
        return next(`a power cut after ${after}`, { ...state, up: 5 * 3600 }, left)
      })
    )
  })
})

describe('a piece that does not come', () => {
  /** One run of yt-dlp that leaves this behind, and where its files stand then. */
  async function run(d: Download, leave: () => void): Promise<Gap[]> {
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    leave()
    await keptUp(true)
    return d.pieces.gaps()
  }

  // Then it is the pieces that the site does not give, and not the video (whyNotAll() in missing.ts).
  it('has the site given any of the video?', async () => {
    const f = filesOf(fresh())
    const d = download(f.dir)
    const subtitles = filesOf(f.dir, `${BASE}.tr.vtt`)
    await run(d, () => (subtitles.waits(1, 2), f.began(1)))
    expect(await d.pieces.gaveSome()).toBe(false)
    await run(d, () => f.waits(3))
    expect(await d.pieces.gaveSome()).toBe(true)
    // Also when all that came is in the file, and no piece is there any more.
    const g = filesOf(fresh()).has(1, 2, 3).says(3)
    const e = download(g.dir, { state: saved({ [MP4]: first(3) }) })
    await run(e, () => {})
    expect(waiting(g)).toEqual([])
    expect(await e.pieces.gaveSome()).toBe(true)
  })

  it('is the first that an unfinished file waits for; what the run brought after it is told apart from what was there', async () => {
    const f = filesOf(fresh())
    const d = download(f.dir)
    expect(await run(d, () => f.has(1, 2, 3).waits(1, 2, 3, 5, 6).says(3))).toEqual([{ name: MP4, piece: 4, next: true, after: [5, 6], brought: true }])
    expect(await run(d, () => {})).toEqual([{ name: MP4, piece: 4, next: true, after: [5, 6], brought: false }])
    expect(await run(d, () => f.waits(8))).toEqual([{ name: MP4, piece: 4, next: true, after: [5, 6, 8], brought: true }])
    // Those before it are not all in the file yet.
    expect(await run(d, () => f.waits(4))).toEqual([{ name: MP4, piece: 7, next: false, after: [8], brought: false }])
    // From the beginning, in another way: now nothing was there before.
    for (const name of there(f.dir)) rmSync(join(f.dir, name))
    d.pieces.forget()
    expect(await run(d, () => f.has(1, 2, 3).waits(1, 2, 3, 5).says(3))).toEqual([{ name: MP4, piece: 4, next: true, after: [5], brought: true }])
  })

  it('when the sizes do not say it, only those are in the file that are the same in it from beginning to end', async () => {
    const four = PIECES[3]
    for (const after of [four.subarray(0, 5000), Buffer.concat([Buffer.alloc(1000), four.subarray(1000), Buffer.from('more')])]) {
      const f = filesOf(fresh()).has(1, 2)
      const d = download(f.dir, { state: saved({ [MP4]: first(2) }) })
      const gaps = await run(d, () => {
        f.waits(3, 4, 6)
        appendFileSync(f.part, Buffer.concat([PIECES[2], after]))
      })
      expect(gaps).toEqual([{ name: MP4, piece: 5, next: false, after: [6], brought: true }])
      await d.pieces.settle()
      expect(inFile(f).equals(upTo(3))).toBe(true)
      comesOut(f, [5, 7, 8])
    }
  })

  it('what yt-dlp wrote in its place is not believed, with the name of a finished file neither', async () => {
    for (const finished of [false, true]) {
      const f = filesOf(fresh())
      const d = download(f.dir)
      const gaps = await run(d, () => {
        f.has(1, 2, 3, 3, 5, 6).waits(1, 2, 3, 5, 6).says(6)
        if (finished) f.done()
      })
      expect(gaps).toEqual([{ name: MP4, piece: 4, next: true, after: [5, 6], brought: true }])
      expect(existsSync(f.path)).toBe(false)
      await d.pieces.settle()
      comesOut(f, [4, 7, 8])
    }
  })

  // It takes a moment to end yt-dlp. By then it may have put the formats together and deleted them: a short video, a busy computer.
  // When the download is paused just then, or Yakala is gone, nobody looks at what it has made until the next start.
  it.each([
    ['paused', true, false],
    ['crashed', true, false],
    ['paused, and all pieces came', false, true]
  ])('nor is the video that it has made in that run: %s', async (ended, failed, stays) => {
    const f = filesOf(fresh(), F1)
    const made = join(f.dir, MP4)
    const d = download(f.dir, { formats: TWO, everyMs: HOUR })
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    f.has(1, 2, 3, 4).waits(1, 2, 3, 4, 6, 7, 8)
    if (failed) d.pieces.pieceFailed()
    else f.waits(5)
    await quiet()
    if (failed) expect(did().at(-1)).toBe('saved')
    const { state } = d
    writeFileSync(made, 'picture and sound')
    rmSync(f.part)
    await keptUp(ended !== 'crashed')
    const next = download(f.dir, { formats: TWO, state: ended === 'crashed' ? state : d.state })
    await next.pieces.settle()
    expect(existsSync(made)).toBe(stays)
    expect(next.state).not.toHaveProperty('failed')
  })

  it('none is missing in a file that is whole, or that comes in one go, or in subtitles', async () => {
    const f = filesOf(fresh(), F1)
    const d = download(f.dir, { formats: TWO })
    const gaps = await run(d, () => {
      f.has(...ALL).waits(...ALL).done()
      writeFileSync(join(f.dir, `${BASE}.f2.m4a.part`), 'in one go')
      filesOf(f.dir, `${BASE}.en.vtt`).has(1).waits(1, 3).says(1)
    })
    expect(gaps).toEqual([])
  })

  it('is left out: the file goes on after it, and it is counted', async () => {
    const f = filesOf(fresh())
    const d = download(f.dir)
    const [four] = await run(d, () => f.has(1, 2, 3).waits(1, 2, 3, 5).says(3))
    d.pieces.leaveOut(four, 4)
    const [six] = await run(d, () => {
      expect(noted(f)).toBe(4)
      expect(inFile(f).equals(upTo(3))).toBe(true)
      f.has(1, 2, 3, 5).waits(8).says(5)
    })
    expect(six).toEqual({ name: MP4, piece: 6, next: true, after: [8], brought: true })
    d.pieces.leaveOut(six, 7)
    expect(d.pieces.leftOut()).toBe(3)

    // Also in the next start.
    await d.pieces.settle()
    const again = download(f.dir, { state: d.state })
    await again.pieces.settle()
    expect([again.pieces.leftOut(), again.pieces.leftOut(MP4), again.pieces.leftOut(`${BASE}.f2.m4a`)]).toEqual([3, 3, 0])
    expect(goesOn(f)).toEqual({ asked: [], made: out(1, 2, 3, 5, 8) })
    const keptUp = again.pieces.follow()
    f.has(1, 2, 3, 5, 8).done()
    await until(() => !waiting(f).length)
    await keptUp(true)
    expect(again.state.files[MP4]).toMatchObject({ n: 8, out: 3, whole: true })
  })

  it('is not left out when the file does not stand right before it', async () => {
    const f = filesOf(fresh())
    const d = download(f.dir)
    // Without its beginning nothing plays.
    const [one] = await run(d, () => f.has().waits(2, 3).says(0))
    expect(one).toEqual({ name: MP4, piece: 1, next: false, after: [2, 3], brought: true, first: true })
    expect(() => d.pieces.leaveOut(one, 1)).toThrow('piece 1')
    const [four] = await run(d, () => f.has(1, 2, 3).waits(1, 5).says(3))
    expect(four).toMatchObject({ piece: 4, next: true })
    for (const [gap, to] of [
      [four, 3],
      [{ ...four, next: false }, 4],
      [{ ...four, piece: 5 }, 5],
      [{ ...four, name: F1 }, 4]
    ] as const)
      expect(() => d.pieces.leaveOut(gap, to)).toThrow('does not follow')
    expect(d.pieces.leftOut()).toBe(0)
  })

  // ffmpeg lets every file begin at 0: without its first second the sound would be a second early to the end.
  it.each<[string, Buffer, boolean]>([
    ['the header of fMP4', HEADER, true],
    ['the header of WebM', Buffer.concat([Buffer.from('1a45dfa3', 'hex'), PIECES[0].subarray(0, 400)]), true],
    ['a header and the first second in one (fMP4)', Buffer.concat([HEADER, box('moof', PIECES[0].subarray(0, 100)), box('mdat', PIECES[0].subarray(0, 4000))]), false],
    ['a header and the first second in one (WebM)', Buffer.concat([Buffer.from('1a45dfa3', 'hex'), PIECES[0].subarray(0, 400), Buffer.from('1f43b675', 'hex'), PIECES[0]]), false],
    ['MPEG-TS', PIECES[0], false]
  ])('the second one is the first of the video when there is only a header before it: %s', async (_, one, isFirst) => {
    for (const inFile of [true, false]) {
      const f = filesOf(fresh(), MP4, [one, ...PIECES.slice(1)])
      const d = download(f.dir)
      const [gap] = await run(d, () => (inFile ? f.has(1) : f).waits(1, 3).says(inFile ? 1 : 0))
      expect(gap).toEqual({ name: MP4, piece: 2, next: inFile, after: [3], brought: true, ...(isFirst ? { first: true } : {}) })
    }
    // Not the third.
    const f = filesOf(fresh(), MP4, [one, ...PIECES.slice(1)])
    expect((await run(download(f.dir), () => f.has(1, 2).waits(1, 2, 4).says(2)))[0]).toEqual({ name: MP4, piece: 3, next: true, after: [4], brought: true })
  })

  // What it is only the finished video tells (ending.ts).
  it('the last one of a DASH video may be none: then it is not counted any more', async () => {
    const f = filesOf(fresh(), F1)
    const d = download(f.dir, { formats: TWO })
    const [four] = await run(d, () => f.has(1, 2, 3).waits(1, 2, 3, 5, 6, 7).says(3))
    d.pieces.leaveOut(four, 4)
    expect(d.pieces.lacksLast).toBe(false)
    const [eight] = await run(d, () => f.has(1, 2, 3, 5, 6, 7).says(7))
    expect(eight).toMatchObject({ piece: 8, next: true })
    d.pieces.leaveOut(eight, 8, true)
    await d.pieces.settle()
    // It is still known in the next start.
    const again = download(f.dir, { formats: TWO, state: d.state })
    await again.pieces.settle()
    expect([again.pieces.lacksLast, again.pieces.leftOut()]).toEqual([true, 2])
    again.pieces.lastIsNone()
    expect([again.pieces.lacksLast, again.pieces.leftOut()]).toEqual([false, 1])
    expect(again.state.files[F1]).toMatchObject({ n: 8, out: 1 })
    expect(again.state.files[F1]).not.toHaveProperty('noLast')

    const only = download(f.dir, { formats: TWO, state: saved({ [F1]: { ...first(8), out: 1, noLast: true, whole: true, from: first(3) } }) })
    only.pieces.lastIsNone()
    expect([only.pieces.lacksLast, only.pieces.leftOut(), only.state.files[F1].out]).toEqual([false, 0, undefined])
  })

  // The row says how many pieces are missing in a video (missing.ts). yt-dlp deletes the formats once it has put them together, and
  // goes on to write the title into the result: a pause or a crash then does not change what the row says.
  it('is still counted when the formats have been put together', async () => {
    const dir = fresh()
    writeFileSync(join(dir, MP4), 'picture and sound, without the title')
    const d = download(dir, { formats: TWO, state: saved({ [F1]: { ...first(8), out: 2, whole: true, from: first(3) }, [`${BASE}.f2.m4a`]: { ...first(8), whole: true, from: first(3) } }) })
    expect(d.pieces.leftOut()).toBe(2)
    await d.pieces.settle()
    expect(d.pieces.leftOut()).toBe(2)
  })

  // ffmpeg can be done before the folder is looked at again: nobody has seen that the last format was whole, and nobody has deleted its
  // pieces. Or another program had one of them open when they were.
  it.each([
    ['before anybody saw that the last one was whole', false, [5, 6, 7, 8]],
    ['and one of their pieces could not be deleted', true, [8]]
  ])('%s: the same', async (_, saw, stay) => {
    const f = filesOf(fresh(), F1)
    const d = download(f.dir, { formats: TWO, everyMs: saw ? 1 : HOUR })
    const [four] = await run(d, () => f.has(1, 2, 3).waits(1, 2, 3, 5).says(3))
    d.pieces.leaveOut(four, 4)
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    f.has(1, 2, 3, 5, 6, 7, 8).waits(5, 6, 7, 8).done()
    if (saw) await until(() => !waiting(f).length)
    writeFileSync(join(f.dir, MP4), 'picture and sound, without the title')
    rmSync(f.path)
    f.waits(...stay)
    await keptUp(true)
    expect(d.pieces.leftOut()).toBe(1)

    const again = download(f.dir, { formats: TWO, state: d.state })
    await again.pieces.settle()
    expect(again.pieces.leftOut()).toBe(1)
    // The video is not touched, and what is left of the formats goes.
    expect(there(f.dir)).toEqual([MP4])
    expect(readFileSync(join(f.dir, MP4), 'utf8')).toBe('picture and sound, without the title')
    // As often as it is stopped.
    const third = download(f.dir, { formats: TWO, state: again.state })
    await third.pieces.settle()
    expect(third.pieces.leftOut()).toBe(1)
  })
})

describe('a look: is there a piece after the one that does not come?', () => {
  const STALL = 30 * SECOND
  /** The first three are in the file, 4 does not come, 6 and 7 have come before. */
  async function look(): Promise<{ f: Files; d: Download; keptUp: (last: boolean) => Promise<void> }> {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    const f = filesOf(fresh()).has(1, 2, 3).waits(6, 7).says(3)
    const d = download(f.dir, { state: saved({ [MP4]: first(3) }) })
    await d.pieces.settle({ name: MP4, piece: 4, after: true, stallMs: STALL, anew: true })
    expect(d.state).toMatchObject({ look: MP4, open: true })
    return { f, d, keptUp: d.pieces.follow() }
  }
  /** Time goes by until the look is ended, `ms` of it at most; in each half of a second the folder is looked at once. */
  async function passes(d: Download, ms: number): Promise<void> {
    for (const end = Date.now() + ms; Date.now() < end && !d.stopped; ) {
      vi.advanceTimersByTime(500)
      await quiet()
    }
  }

  it('when the site has said no to the piece, what there is of it goes first: it may be of something else', async () => {
    const left = async (anew: boolean): Promise<string[]> => {
      const f = filesOf(fresh()).has(1, 2, 3).began(4).began(5).says(3)
      await download(f.dir, { state: saved({ [MP4]: first(3) }) }).pieces.settle({ name: MP4, piece: 4, after: true, stallMs: STALL, anew })
      return there(f.dir).filter((name) => name.includes('Frag'))
    }
    const [four, five] = [4, 5].map((n) => `${MP4}.part-Frag${n}.part`)
    expect([await left(true), await left(false)]).toEqual([[five], [four, five]])
  })

  // When all that the site has was there before, no other could come and show that it gives us something now.
  it('the next one that is there is asked for once more; not when only the piece itself is', async () => {
    const left = async (after: boolean): Promise<number[]> => {
      const f = filesOf(fresh()).has(1, 2, 3).waits(1, 6, 7).says(3)
      await download(f.dir, { state: saved({ [MP4]: first(3) }) }).pieces.settle({ name: MP4, piece: 4, after, stallMs: STALL, anew: true })
      return waiting(f)
    }
    expect([await left(true), await left(false)]).toEqual([
      [1, 7],
      [1, 6, 7]
    ])
    const { f, d, keptUp } = await look()
    d.pieces.begins()
    await passes(d, 5 * SECOND)
    expect(d.stopped).toBe(0)
    f.waits(6)
    await passes(d, STALL)
    expect(d.stopped).toBeGreaterThan(0)
    await keptUp(true)
    expect(await d.pieces.gaps()).toEqual([{ name: MP4, piece: 4, next: true, after: [6, 7], brought: true }])
  })

  it('one comes: it is ended, and the gap stays', async () => {
    const { f, d, keptUp } = await look()
    d.pieces.begins()
    // What had been there before is no answer.
    await passes(d, 5 * SECOND)
    expect(d.stopped).toBe(0)
    // It goes on without 4, and the file has what does not follow.
    f.waits(5).has(1, 2, 3, 5).says(5)
    await passes(d, STALL)
    expect(d.stopped).toBeGreaterThan(0)
    await keptUp(true)
    expect(await d.pieces.gaps()).toEqual([{ name: MP4, piece: 4, next: true, after: [5, 7], brought: true }])
    await d.pieces.settle()
    expect(d.state.look).toBeUndefined()
    comesOut(f, [4, 6, 8])
  })

  it('none comes: it is ended when nothing has changed for so long since yt-dlp began to ask', async () => {
    const { f, d, keptUp } = await look()
    // It may read the page as long as it likes.
    await passes(d, 2 * STALL)
    expect(d.stopped).toBe(0)
    d.pieces.begins()
    await passes(d, STALL - 5 * SECOND)
    expect(d.stopped).toBe(0)
    // Something moves.
    f.began(5)
    await passes(d, STALL - 5 * SECOND)
    expect(d.stopped).toBe(0)
    // A computer that slept did not wait.
    vi.setSystemTime(Date.now() + 8 * HOUR)
    await passes(d, 2 * SECOND)
    expect(d.stopped).toBe(0)
    await passes(d, HOUR)
    expect(d.stopped).toBeGreaterThan(0)
    await keptUp(true)
    expect(await d.pieces.gaps()).toEqual([{ name: MP4, piece: 4, next: true, after: [7], brought: false }])
  })

  it('the piece itself comes: yt-dlp goes on to the end, and then it is no finished file', async () => {
    const { f, d, keptUp } = await look()
    d.pieces.begins()
    // At the second try.
    d.pieces.pieceFailed()
    f.waits(4).has(1, 2, 3, 4).says(4)
    await passes(d, 2 * SECOND)
    await until(() => d.state.files[MP4].n === 4)
    f.waits(5, 6, 8).has(...ALL).done()
    await passes(d, STALL)
    expect(d.stopped).toBe(0)
    await keptUp(true)
    expect((await d.pieces.gaps()).filter(({ piece }) => piece === 4)).toEqual([])
    expect(inFile(f).equals(WHOLE)).toBe(true)
    await d.pieces.settle()
    comesOut(f, [])
  })

  it('it is paused, or Yakala ends: what it wrote is not believed at the next start', async () => {
    for (const ended of ['paused', 'crashed', 'finished', 'finished, and nobody has noted how it begins'] as const) {
      const { f, d, keptUp } = await look()
      d.pieces.begins()
      f.waits(5, 6).has(1, 2, 3, 5, 6).says(6)
      const finished = ended.startsWith('finished')
      if (finished) f.waits(8).has(1, 2, 3, 5, 6, 7, 8).done()
      await keptUp(ended !== 'crashed')
      expect(d.state).toMatchObject({ look: MP4, files: { [MP4]: first(3) } })
      expect(d.state.open).toBe(ended === 'crashed' ? true : undefined)
      vi.useRealTimers()
      const state = copy(d.state)
      if (ended.endsWith('begins')) delete state.files[MP4].head
      const next = download(f.dir, { state })
      await next.pieces.settle()
      expect(next.state.look).toBeUndefined()
      comesOut(f, finished ? [4] : [4, 8], ended)
    }
  })
})

// "Please wait", "sign in": a page with "200 OK". yt-dlp takes it for the piece.
describe('a page comes instead of a piece', () => {
  const PAGE = Buffer.from('<!doctype html>\n<title>Lütfen bekleyin</title>\n<p>Çok fazla istek geldi.</p>\n')

  /** It is in the folder as a piece when a run begins: does it go? */
  async function goes(piece: Buffer, name = MP4): Promise<boolean> {
    const f = filesOf(fresh(), name).has(1, 2)
    writeFileSync(f.frag(4), piece)
    await download(f.dir, { state: saved({ [name]: first(2) }) }).pieces.settle()
    return !existsSync(f.frag(4))
  }

  it.each<[string, Buffer]>([
    ['a page', PAGE],
    ['with a mark before it', Buffer.concat([Buffer.from('efbbbf', 'hex'), PAGE])],
    ['a list', Buffer.from('{"code":403,"message":"giriş yapılmadı","data":null}')],
    ['a word', Buffer.from('error')],
    ['a letter is cut through where the look ends', Buffer.from(`${'x'.repeat(31)}üüüü`)],
    ['other letters', Buffer.from('请稍候，您的请求过于频繁。请稍候，您的请求过于频繁。')],
    ['empty lines before it', Buffer.concat([Buffer.from('\r\n\r\n\t '), PAGE])]
  ])('it goes: %s', async (_, text) => expect(await goes(text)).toBe(true))

  it.each<[string, Buffer]>([
    ['MPEG-TS', Buffer.concat([Buffer.from('474011100042f0250001c10000ff01ff0001fc80144812010646466d', 'hex'), Buffer.from('peg service')])],
    ['fMP4, of the kind that begins with "styp"', box('styp', Buffer.from('msdh\0\0\0\0msdhmsix'))],
    ['fMP4', box('moof', PIECES[0].subarray(0, 300))],
    ['WebM', Buffer.concat([Buffer.from('1f43b675', 'hex'), PIECES[0]])],
    ['AAC', Buffer.concat([Buffer.from('fff15080', 'hex'), PIECES[0]])],
    ['AAC with the time before it', Buffer.concat([Buffer.from('ID3\x04\0\0\0\0\0?PRIV', 'latin1'), Buffer.from('com.apple.streaming.transportStreamTimestamp')])],
    ['FLV', Buffer.from('FLV\x01\x05\0\0\0\x09\0\0\0\0', 'latin1')],
    ['a picture', Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')],
    ['encrypted', PIECES[0]],
    ['a text longer than any page', Buffer.alloc((1 << 20) + 1, 'x')]
  ])('it stays: %s', async (_, piece) => expect(await goes(piece)).toBe(false))

  it('it stays: subtitles, which are texts', async () => {
    const f = filesOf(fresh(), `${BASE}.tr.vtt`)
    const d = download(f.dir)
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    writeFileSync(f.frag(1), 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nMerhaba\n')
    await looks(d)
    await keptUp(true)
    expect([d.stopped, existsSync(f.frag(1)), d.pieces.pages.size]).toEqual([0, true, 0])
  })

  it('yt-dlp is ended, and what it has written of it is cut off again', async () => {
    const f = filesOf(fresh())
    const d = download(f.dir)
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    f.has(1, 2).waits(1, 2, 4)
    writeFileSync(f.frag(3), PAGE)
    appendFileSync(f.part, PAGE)
    await until(() => d.stopped > 0)
    await keptUp(true)
    expect([...d.pieces.pages]).toEqual([[MP4, [3]]])
    expect(d.pieces.hasFailed).toBe(true)
    expect(await d.pieces.gaps()).toEqual([{ name: MP4, piece: 3, next: true, after: [4], brought: true }])
    await d.pieces.settle()
    expect(inFile(f).equals(upTo(2))).toBe(true)
    expect(d.pieces.pages.size).toBe(0)
    comesOut(f, [3, 5, 6, 7, 8])
  })

  it('it had finished the file before anybody looked', async () => {
    const f = filesOf(fresh())
    const d = download(f.dir, { everyMs: HOUR })
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    f.waits(1, 2, 4, 5, 6, 7, 8)
    writeFileSync(f.frag(3), PAGE)
    writeFileSync(f.path, Buffer.concat([upTo(2), PAGE, ...PIECES.slice(3)]))
    await keptUp(true)
    expect([...d.pieces.pages]).toEqual([[MP4, [3]]])
    expect(await d.pieces.gaps()).toEqual([{ name: MP4, piece: 3, next: true, after: [4, 5, 6, 7, 8], brought: true }])
    await d.pieces.settle()
    comesOut(f, [3])
  })

  it('a look goes on after one, also for those after it; after ten of them it is over', async () => {
    const f = filesOf(fresh()).has(1, 2, 3).says(3)
    const d = download(f.dir, { state: saved({ [MP4]: first(3) }) })
    await d.pieces.settle({ name: MP4, piece: 4, after: true, stallMs: HOUR, anew: true })
    const keptUp = d.pieces.follow()
    d.pieces.begins()
    for (let n = 4; n < 14; n++) writeFileSync(f.frag(n), PAGE)
    await looks(d)
    expect(d.stopped).toBe(0)
    writeFileSync(f.frag(14), PAGE)
    await until(() => d.stopped > 0)
    await keptUp(true)
    expect(d.pieces.pages.get(MP4)).toHaveLength(11)
    expect(await d.pieces.gaps()).toEqual([{ name: MP4, piece: 4, next: true, after: [], brought: false }])
    // When it is only about the piece itself, one says all.
    await d.pieces.settle({ name: MP4, piece: 4, after: false, stallMs: HOUR, anew: true })
    const over = d.pieces.follow()
    const before = d.stopped
    writeFileSync(f.frag(4), PAGE)
    await until(() => d.stopped > before)
    await over(true)
    expect([...d.pieces.pages]).toEqual([[MP4, [4]]])
  })

  // Pages are small: in the second until anybody sees the first one yt-dlp can be through the rest of the picture and all of the sound.
  it.each(['yt-dlp is ended then', 'Yakala is gone by then'])('instead of every piece of a file, which has got its name (%s): it is none', async (how) => {
    const f = filesOf(fresh(), F1)
    let d = download(f.dir, { formats: TWO, everyMs: HOUR })
    await d.pieces.settle()
    const { state } = d
    const keptUp = d.pieces.follow()
    for (const n of ALL) writeFileSync(f.frag(n), PAGE)
    writeFileSync(f.path, Buffer.concat(ALL.map(() => PAGE)))
    if (how.startsWith('yt-dlp')) {
      await keptUp(true)
      expect(await d.pieces.gaps()).toEqual([{ name: F1, piece: 1, next: false, after: [], brought: false, first: true }])
    } else {
      d = download(f.dir, { formats: TWO, state })
      await keptUp(false)
    }
    await d.pieces.settle()
    expect(there(f.dir)).toEqual([])
  })

  it.each<[string, string, string[] | undefined]>([['the video', MP4, undefined], ['one of two formats', F1, TWO]])('instead of a file that comes in one go (%s): it is none, and the site did not give it', async (_, name, formats) => {
    const dir = fresh()
    const d = download(dir, { formats })
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    writeFileSync(join(dir, name), PAGE)
    // These are what they should be.
    writeFileSync(join(dir, `${BASE}.f2.m4a`), 'ID3\x04\0\0\0\0\0')
    writeFileSync(join(dir, `${BASE}.tr.srt`), '1\n00:00:00,000 --> 00:00:01,000\nMerhaba\n')
    await keptUp(true)
    expect([there(dir), d.pieces.hasFailed, [...d.pieces.pages]]).toEqual([[`${BASE}.f2.m4a`, `${BASE}.tr.srt`], true, [[name, [1]]]])
  })

  // That one was read when the run began, and was a piece then.
  it('instead of one that was there and is asked for once more, in a look: the site gives us nothing', async () => {
    const f = filesOf(fresh()).has(1, 2, 3).waits(6, 7).says(3)
    const d = download(f.dir, { state: saved({ [MP4]: first(3) }) })
    await d.pieces.settle({ name: MP4, piece: 4, after: true, stallMs: HOUR, anew: true })
    const keptUp = d.pieces.follow()
    d.pieces.begins()
    for (const n of [4, 5, 6, 8]) writeFileSync(f.frag(n), PAGE)
    await looks(d)
    await keptUp(true)
    expect([d.stopped, d.pieces.pages.get(MP4)]).toEqual([0, [4, 5, 6, 8]])
    expect(await d.pieces.gaps()).toEqual([{ name: MP4, piece: 4, next: true, after: [7], brought: false }])
  })

  it('instead of one that was there and is asked for once more, at a start that goes on (HLS): it is not in the video', async () => {
    const f = filesOf(fresh()).has(1, 2, 3).waits(1, 4, 5).says(3)
    const d = download(f.dir, { hls: true, state: saved({ [MP4]: first(3) }) })
    await d.pieces.settle()
    const keptUp = d.pieces.follow()
    writeFileSync(f.frag(4), PAGE)
    appendFileSync(f.part, Buffer.concat([PAGE, PIECES[4]]))
    await looks(d)
    await keptUp(true)
    await d.pieces.settle()
    comesOut(f, [4, 6, 7, 8])
  })
})

describe.skipIf(process.platform !== 'win32')('a file that another program holds for a moment', () => {
  const state = (name = MP4): JoinedState => saved({ [name]: { ...first(3), head: HEAD } }, { open: true })
  it.each<[string, (f: Files) => string, (f: Files) => Files, number[]]>([
    [`cut ${F1}.part ${upTo(3).length}`, (f) => f.part, (f) => f.has(1, 2, 3, 4).waits(4).says(3), [5, 6, 7, 8]],
    [`write ${F1}.ytdl`, (f) => f.note, (f) => f.has(1, 2, 3).says(5), [4, 5, 6, 7, 8]],
    [`delete ${F1}.part`, (f) => f.part, (f) => f.has(1, 2).says(2), ALL],
    [`delete ${F1}.ytdl`, (f) => f.note, (f) => f.says(2), ALL],
    [`name ${F1} ${F1}.part`, (f) => f.path, (f) => f.has(1, 2, 3, 3, 5).waits(5).done(), [4, 6, 7, 8]]
  ])('%s is tried again', async (what, which, leave, asked) => {
    const f = leave(filesOf(fresh(), F1))
    disk.busy = await held(which(f))
    await download(f.dir, { formats: TWO, state: state(F1) }).pieces.settle()
    expect(disk.did.filter((x) => x.endsWith(': EBUSY')).at(0)).toBe(`${what}: EBUSY`)
    expect(did().filter((x) => x.startsWith(what)).at(-1)).toBe(what)
    comesOut(f, asked)
  })

  it('a finished file that is not whole is not thrown away for that', async () => {
    const f = filesOf(fresh()).has(1, 2, 3, 3, 5).waits(5).done()
    disk.busy = await held(f.path)
    await download(f.dir, { state: state() }).pieces.settle()
    comesOut(f, [4, 6, 7, 8])
  })

  it('one that stays held is an error, and nothing is said about it', async () => {
    const f = filesOf(fresh()).has(1, 2, 3, 4).waits(4).says(3)
    await held(f.part)
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    const d = download(f.dir, { state: state() })
    const before = d.state
    let error: NodeJS.ErrnoException | undefined
    void d.pieces.settle().catch((e: NodeJS.ErrnoException) => (error = e))
    while (!error) {
      await new Promise((r) => setImmediate(r))
      vi.advanceTimersByTime(50)
    }
    expect(error.code).toBe('EBUSY')
    expect(did()).toEqual(Array<string>(7).fill(`cut ${MP4}.part ${upTo(3).length}: EBUSY`))
    expect(d.state).toBe(before)
  })

  it('a piece that is in the file and held is no error: it goes the next time', async () => {
    const f = filesOf(fresh()).has(1, 2, 3).waits(3, 4).says(3)
    const free = await held(f.frag(3))
    const d = download(f.dir, { state: state() })
    await d.pieces.settle()
    expect(waiting(f)).toEqual([3, 4])
    const keptUp = d.pieces.follow()
    free()
    await until(() => !existsSync(f.frag(3)))
    await keptUp(true)
    expect(waiting(f)).toEqual([4])
  })
})

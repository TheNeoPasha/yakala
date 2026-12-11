/**
 * What a download's files are called: a name of its own while it works, the video's at the very end (files.ts, finish.ts,
 * download.ts). Two videos can have one name (every Reel of an account has), a file of the person's own can get it meanwhile,
 * and 1.0.5 used it from the start. A stand-in for yt-dlp does with the folder what each case says; with the real one:
 * hands-same-title.test.ts, hands-others.test.ts, hands-last-step.test.ts.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type { DownloadItem, DownloadRequest } from '../../src/shared/types'
import type { RunHandle, RunOptions, RunResult } from '../../src/main/engine/ytdlp/run'

/** What yt-dlp is given: the beginning of its files' names, and a way to say something (a warning on stderr). */
interface Run {
  base: string
  say(line: string): void
  /** Ends when the download is paused or canceled. */
  stopped: Promise<void>
}
type Step = (run: Run) => void | string[] | Promise<void | string[]>
const steps: Step[] = []
const bases: string[] = []
/** What was not as expected in a step. */
const wrong: unknown[] = []
afterEach(() => {
  if (wrong.length) throw wrong.splice(0)[0]
})

vi.mock('../../src/main/engine/ytdlp/run', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/engine/ytdlp/run')>()),
  run(o: RunOptions): RunHandle {
    const base = o.args[o.args.indexOf('-o') + 1].replace(/\.%\(ext\)s$/, '').replaceAll('%%', '%')
    bases.push(basename(base))
    let kill = (): void => {}
    let killed = false
    const stopped = new Promise<void>((r) => (kill = r))
    const end = (errors: string[] = []): RunResult => ({ code: killed ? null : errors.length ? 1 : 0, signal: null, stdout: '', stderrTail: errors, timedOut: false, aborted: false, killed, durationMs: 5 })
    const step = steps.shift()
    const done = Promise.resolve().then(async () => {
      try {
        return end((await step?.({ base, say: (line) => (line.startsWith('WARNING:') ? o.onStderrLine : o.onStdoutLine)?.(line), stopped })) ?? [])
      } catch (e) {
        wrong.push(e)
        throw e
      }
    })
    return {
      pid: undefined,
      done,
      kill: async () => {
        killed = true
        kill()
      }
    }
  }
}))

/** What is on the disk for certain, and when the list was saved. */
const order: string[] = []
vi.mock('../../src/main/engine/ytdlp/files', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/main/engine/ytdlp/files')>()
  return { ...real, toDisk: (path: string) => real.toDisk(path).then(() => void order.push(`disk ${basename(path)}`)) }
})

const { createMediaTask, deleteFilesOf, parseMediaState } = await import('../../src/main/engine/ytdlp/download')
const { freeBase, isWorkName, newWorkName } = await import('../../src/main/engine/ytdlp/files')
const { giveName } = await import('../../src/main/engine/ytdlp/finish')
const { createRateLimiter } = await import('../../src/main/core/limiter')
const { DEFAULT_SETTINGS } = await import('../../src/shared/constants')

const root = mkdtempSync(join(tmpdir(), 'yk-names-'))
afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }))
let dir = ''
let n = 0
beforeEach(() => {
  dir = join(root, `d${++n}`)
  mkdirSync(dir)
  steps.length = 0
  bases.length = 0
  order.length = 0
})
const put = (...names: string[]): void => names.forEach((name) => writeFileSync(join(dir, name), name))
const there = (): string[] => readdirSync(dir).sort()
/** Every file has in it what it is. */
const read = (name: string): string => readFileSync(join(dir, name), 'utf8')

const reservations = new Map<string, number>()
const logs: string[] = []
const log = { debug() {}, info: (...a: unknown[]) => void logs.push(a.join(' ')), warn() {}, error() {}, child: () => log }
const deps = {
  binaries: {
    ready: async () => ({ ytdlp: 'yt-dlp.exe' }),
    current: () => ({ ytdlp: 'yt-dlp.exe' }),
    track: () => () => {},
    processEnv: () => ({}),
    commonArgs: () => ({ jsRuntimeArgs: [], cacheDir: '' })
  },
  log,
  tempDir: root,
  reserve: (_dir: string, base: string) => {
    const b = base.toLowerCase()
    reservations.set(b, (reservations.get(b) ?? 0) + 1)
    return () => void (reservations.get(b) === 1 ? reservations.delete(b) : reservations.set(b, (reservations.get(b) ?? 1) - 1))
  },
  reserved: () => new Set(reservations.keys())
} as unknown as Parameters<typeof createMediaTask>[0]

/** A row of the list. */
function row(o: { state?: Record<string, unknown>; request?: Partial<DownloadRequest>; bytes?: number; filePath?: string; kind?: 'file' } = {}): DownloadItem {
  const id = `r${++n}`
  const request = { url: `https://site.test/${id}`, qualityId: 'best', formatSelector: '1+2/b', source: 'app' as const, ...o.request }
  return { id, kind: o.kind ?? 'media', status: 'queued', request, title: 'Video by ada', outputDir: dir, progress: { downloadedBytes: o.bytes ?? 0 }, createdAt: 1, updatedAt: 1, engineState: o.state, filePath: o.filePath } as DownloadItem
}
/** What 1.0.5 left in the list of an unfinished download. */
const of105 = (createdAt: number, more: Record<string, unknown> = {}): Record<string, unknown> => ({ v: 1, engine: 'ytdlp', outputDir: dir, base: 'Video by ada', selector: '1+2/b', formatIds: ['1', '2'], createdAt, ...more })

const BESIDE = { enabled: true, langs: ['tr', 'pt-br'], embed: false, auto: false }

function start(item: DownloadItem, rows: DownloadItem[] = []): { done: Promise<string>; stop(how: 'pause' | 'cancel'): Promise<void>; saves: number } {
  const me = { saves: 0 }
  const cb = {
    ...{ onProgress() {}, onStatus() {}, onMeta() {} },
    onEngineState: (s: Record<string, unknown>) => void (item.engineState = JSON.parse(JSON.stringify(s))),
    saveNow: async () => {
      me.saves++
      order.push('saved')
    }
  }
  const task = createMediaTask(deps, item, { settings: { ...DEFAULT_SETTINGS, downloadDir: dir, subtitles: BESIDE }, limiter: createRateLimiter(0), others: () => [...rows, item] }, cb)
  const done = task.done.then((r) => basename(r.filePath), (e: { code?: string }) => `${e.code}`)
  return Object.assign(me, { done, stop: (how: 'pause' | 'cancel') => task[how]() })
}

const FORMAT = (ext = 'mp4'): string => `YKF {"format_id": "1+2", "ext": "${ext}"}`
/** A whole download: the file, and subtitles beside it. */
const whole = (what: string, ext = 'mp4', subtitles = false): Step => ({ base, say }) => {
  say(FORMAT(ext))
  writeFileSync(`${base}.${ext}`, what)
  if (subtitles) writeFileSync(`${base}.tr.srt`, `${what} tr`)
  say(`YKDONE ${JSON.stringify(`${base}.${ext}`)}`)
}

describe('the working name', () => {
  it('has as much of the title as there is room for, and an end that only this download has', () => {
    const a = newWorkName('Video by ada', 150)
    expect(a).toMatch(/^Video by ada\.yakala-[\da-f]{6}$/)
    expect(isWorkName(a)).toBe(true)
    expect(newWorkName('Video by ada', 150)).not.toBe(a)
    for (const max of [40, 60, 150]) {
      const long = newWorkName('Çok uzun bir başlık 🎬 '.repeat(12), max)
      expect(long.length).toBeLessThanOrEqual(max)
      expect(long).toMatch(/^Çok uzun.*[^\s.]\.yakala-[\da-f]{6}$/u)
    }
    for (const name of ['Video by ada', 'a.yakala-12345', 'a.yakala-1234567', 'a.yakala-12345g', 'a.yakala-123456.mp4', 'a yakala-123456']) expect(isWorkName(name), name).toBe(false)
  })

  it('a saved one is only believed when it is one', () => {
    const state = (work: unknown) => parseMediaState({ ...of105(1), work, made: { from: `${work}.mp4`, name: 'Video by ada.mp4', size: 5 } })
    expect(state('Video by ada.yakala-3f9c2a')).toMatchObject({ work: 'Video by ada.yakala-3f9c2a', made: { name: 'Video by ada.mp4' } })
    for (const work of ['Video by ada', '..\\Video by ada.yakala-3f9c2a', 'C:\\x.yakala-3f9c2a', 'x/y.yakala-3f9c2a', 5, undefined]) {
      expect(state(work), String(work)).not.toHaveProperty('work')
      expect(state(work), String(work)).not.toHaveProperty('made')
    }
    // a finished file that is not this download's, or a name that is none
    for (const made of [{ from: 'Video by ada.mp4', name: 'x.mp4', size: 5 }, { from: 'a.yakala-3f9c2a.mp4', name: '..\\x.mp4', size: 5 }, { from: 'a.yakala-3f9c2a.mp4', name: 'x.mp4' }, 'x']) {
      expect(parseMediaState({ ...of105(1), work: 'a.yakala-3f9c2a', made })).not.toHaveProperty('made')
    }
  })
})

describe('the name in the end', () => {
  it('is free: no finished file has it, nor subtitles; the downloads at work do not count', () => {
    put('Video by ada.yakala-3f9c2a.f1.mp4.part', 'Video by ada 2.mp4', 'Video by ada.yakala-notlar.txt')
    expect(freeBase(dir, 'Video by ada')).toBe('Video by ada (2)') // "….yakala-notlar.txt" is the person's own
    rmSync(join(dir, 'Video by ada.yakala-notlar.txt'))
    expect(freeBase(dir, 'Video by ada')).toBe('Video by ada')
    put('VIDEO BY ADA.tr.srt')
    expect(freeBase(dir, 'Video by ada')).toBe('Video by ada (2)')
    expect(freeBase(dir, 'Video by ada', new Set(['video by ada (2)', 'video by ada (3)']))).toBe('Video by ada (4)')
    // its own is its own, although it is spoken for
    expect(freeBase(dir, 'Başka', new Set(['başka']))).toBe('Başka')
  })

  const naming = (from: string, kept: unknown[] = []) => ({
    dir,
    made: { from: `${from}.mp4`, name: 'Video by ada.mp4', size: `${from}.mp4`.length },
    besides: async () => there().filter((f) => f.startsWith(`${from}.`) && f.endsWith('.srt')).map((f): [string, string] => [join(dir, f), f.slice(from.length)]),
    reserved: new Set<string>(),
    keep: async (made: unknown) => void kept.push(made, there())
  })
  const A = 'Video by ada.yakala-aaaaaa'
  const B = 'Video by ada.yakala-bbbbbb'

  it('somebody else has it by now: the other one is saved before anything is called that', async () => {
    put(`${A}.mp4`, `${A}.tr.srt`, 'Video by ada.mp4')
    const kept: unknown[] = []
    const before = there()
    expect(await giveName(naming(A, kept))).toBe(join(dir, 'Video by ada (2).mp4'))
    expect(kept).toEqual([{ from: `${A}.mp4`, name: 'Video by ada (2).mp4', size: 30 }, before])
    expect(there()).toEqual(['Video by ada (2).mp4', 'Video by ada (2).tr.srt', 'Video by ada.mp4'])
    expect([read('Video by ada (2).mp4'), read('Video by ada.mp4')]).toEqual([`${A}.mp4`, 'Video by ada.mp4'])
  })

  it('a crash after the video got it: its subtitles get it too', async () => {
    put(`${A}.mp4`, `${A}.tr.srt`, `${A}.en.srt`)
    renameSync(join(dir, `${A}.mp4`), join(dir, 'Video by ada.mp4'))
    expect(await giveName(naming(A))).toBe(join(dir, 'Video by ada.mp4'))
    expect(there()).toEqual(['Video by ada.en.srt', 'Video by ada.mp4', 'Video by ada.tr.srt'])
  })

  it('it is gone, or what has the name is something else: there is nothing to give a name', async () => {
    expect(await giveName(naming(A))).toBeUndefined()
    put('Video by ada.mp4')
    expect(await giveName(naming(A))).toBeUndefined()
    expect(read('Video by ada.mp4')).toBe('Video by ada.mp4')
  })

  it('two videos of one name are done in the same moment: both are there', async () => {
    put(`${A}.mp4`, `${A}.tr.srt`, `${B}.mp4`, `${B}.tr.srt`)
    const [a, b] = await Promise.all([giveName(naming(A)), giveName(naming(B))])
    expect([a, b].map((p) => basename(p as string))).toEqual(['Video by ada.mp4', 'Video by ada (2).mp4'])
    expect([read('Video by ada.mp4'), read('Video by ada.tr.srt'), read('Video by ada (2).mp4'), read('Video by ada (2).tr.srt')]).toEqual([`${A}.mp4`, `${A}.tr.srt`, `${B}.mp4`, `${B}.tr.srt`])
  })
})

describe('a download', () => {
  it('its name is in the list before its first file, and nothing has the video’s name before the end', async () => {
    const item = row()
    const d = start(item)
    steps.push(({ base, say }) => {
      expect(d.saves).toBeGreaterThan(0)
      expect(item.engineState).toMatchObject({ base: 'Video by ada', work: basename(base) })
      writeFileSync(`${base}.f1.mp4.part`, 'x')
      expect(there()).toEqual([`${basename(base)}.f1.mp4.part`])
      rmSync(`${base}.f1.mp4.part`)
      return whole('a', 'mp4', true)({ base, say, stopped: Promise.resolve() })
    })
    expect(await d.done).toBe('Video by ada.mp4')
    expect(there()).toEqual(['Video by ada.mp4', 'Video by ada.tr.srt'])
  })

  it('it is called finished when it and its subtitles are on the disk', async () => {
    steps.push(whole('one', 'mp4', true))
    expect(await start(row()).done).toBe('Video by ada.mp4')
    const work = bases[0]
    expect(order.slice(order.indexOf(`disk ${work}.mp4`))).toEqual([`disk ${work}.mp4`, `disk ${work}.tr.srt`, 'saved', 'disk Video by ada.mp4'])
  })

  it('a file of the person’s own gets the name meanwhile: theirs stays, the video gets a number', async () => {
    steps.push((run) => {
      put('Video by ada.mp4')
      return whole('a', 'mp4', true)(run)
    })
    expect(await start(row()).done).toBe('Video by ada (2).mp4')
    expect([read('Video by ada.mp4'), read('Video by ada (2).mp4'), read('Video by ada (2).tr.srt')]).toEqual(['Video by ada.mp4', 'a', 'a tr'])
  })

  it('a refused one, then another of the same name: when the first is tried again, each has its own', async () => {
    steps.push(() => ['ERROR: [x] 1: HTTP Error 404: Not Found'], whole('b'), whole('a'))
    const a = row()
    expect(await start(a).done).not.toMatch(/mp4/)
    expect(await start(row()).done).toBe('Video by ada.mp4')
    expect(await start(a).done).toBe('Video by ada (2).mp4')
    expect([read('Video by ada.mp4'), read('Video by ada (2).mp4')]).toEqual(['b', 'a'])
    expect(new Set(bases).size).toBe(2)
  })

  it.each([
    ['an MP3', 'm4a', 'mp3'],
    ['an MKV', 'mp4', 'mkv']
  ])('paused while %s is made of it: what is there of that is made again', async (_, from, to) => {
    const item = row()
    steps.push(
      async ({ base, say, stopped }) => {
        say(FORMAT(from))
        writeFileSync(`${base}.${from}`, 'source')
        writeFileSync(`${base}.${to}`, 'hal')
        paused = d.stop('pause')
        await stopped
      },
      ({ base, say }) => {
        // yt-dlp would take that one for the finished file.
        expect(there()).toEqual([`${basename(base)}.${from}`])
        say(FORMAT(from))
        writeFileSync(`${base}.${to}`, `whole of ${readFileSync(`${base}.${from}`, 'utf8')}`)
        rmSync(`${base}.${from}`)
        say(`YKDONE ${JSON.stringify(`${base}.${to}`)}`)
      }
    )
    let paused: Promise<void> | undefined
    const d = start(item)
    expect(await d.done).toBe('paused')
    await paused
    expect(await start(item).done).toBe(`Video by ada.${to}`)
    expect(read(`Video by ada.${to}`)).toBe('whole of source')
    expect(there()).toHaveLength(1)
  })

  it('ffmpeg fails in the middle of it, and yt-dlp is started again: the same', async () => {
    steps.push(
      ({ base, say }) => {
        say(FORMAT('m4a'))
        writeFileSync(`${base}.m4a`, 'source')
        writeFileSync(`${base}.mp3`, 'hal')
        return ['ERROR: Postprocessing: audio conversion failed: Conversion failed!']
      },
      ({ base, say }) => {
        expect(existsSync(`${base}.mp3`)).toBe(false)
        return whole('a', 'mp3')({ base, say, stopped: Promise.resolve() })
      }
    )
    const item = row()
    expect(await start(item).done).toBe('unknown')
    expect(await start(item).done).toBe('Video by ada.mp3')
    expect(read('Video by ada.mp3')).toBe('a')
  })

  it.each([
    ['m4a', false], // written where it lies
    ['mp3', true] // a copy of it is made first
  ])('ended while the cover was written into an %s: kept: %s', async (ext, kept) => {
    const item = row()
    let paused: Promise<void> | undefined
    const found: string[][] = []
    steps.push(
      async ({ base, say, stopped }) => {
        say(FORMAT('m4a'))
        writeFileSync(`${base}.${ext}`, 'sound')
        say('YKPP {"status": "started", "postprocessor": "EmbedThumbnail"}')
        paused = d.stop('pause')
        await stopped
      },
      (run) => {
        found.push(there().map((f) => f.slice(basename(run.base).length)))
        return whole('a', ext)(run)
      }
    )
    const d = start(item)
    expect(await d.done).toBe('paused')
    await paused
    expect(item.engineState).toMatchObject({ covering: true })
    expect(await start(item).done).toBe(`Video by ada.${ext}`)
    expect(found).toEqual([kept ? [`.${ext}`] : []])
  })

  it.each([
    ['as they were', {}, ['pt-BR.vtt', 'tr.srt']],
    ['to all there are', { langs: ['all'] }, ['pt-BR.vtt', 'tr.srt']],
    ['off', { enabled: false }, []],
    ['into the video', { embed: true }, ['pt-BR.vtt']],
    ['to one language', { langs: ['pt-br'] }, ['pt-BR.vtt']]
  ])('the subtitles are switched while it waits (%s): what is there of others does not stay beside the video', async (_, now, stay) => {
    const item = row({ request: { subtitles: BESIDE } })
    let paused: Promise<void> | undefined
    const found: string[][] = []
    steps.push(
      async ({ base, say, stopped }) => {
        // yt-dlp makes an .srt of what the site gives, when they are to lie beside it. A language is written as the site does it.
        for (const end of ['tr.srt', 'pt-BR.vtt', 'f1.mp4.part']) writeFileSync(`${base}.${end}`, 'x')
        say(FORMAT())
        paused = d.stop('pause')
        await stopped
      },
      (run) => {
        found.push(there().filter((f) => !f.endsWith('.part')).map((f) => f.slice(basename(run.base).length + 1)))
        return whole('a')(run)
      }
    )
    const d = start(item)
    expect(await d.done).toBe('paused')
    await paused
    item.request.subtitles = { ...BESIDE, ...now }
    expect(await start(item).done).toBe('Video by ada.mp4')
    expect(found).toEqual([stay])
    expect(there()).toEqual(['mp4', ...stay].map((end) => `Video by ada.${end}`).sort())
  })

  // The site sends a page as the cover, or nothing.
  it.each(['mp3', 'm4a'])('the cover is none, and cannot be put into an %s: it comes without one', async (ext) => {
    const step = (why: string): Step => ({ base, say }) => {
      say(FORMAT('m4a'))
      for (const end of [ext, `temp.${ext}`, 'jpg']) writeFileSync(`${base}.${end}`, end)
      say('YKPP {"status": "started", "postprocessor": "EmbedThumbnail"}')
      return [`ERROR: Postprocessing: ${why}`]
    }
    // That is about this computer: when there is room again it gets its cover.
    steps.push(step('Error opening output files: No space left on device'))
    expect(await start(row()).done).toBe('disk-full')
    for (const f of there()) rmSync(join(dir, f))
    steps.push(step('Conversion failed!'))
    expect(await start(row()).done).toBe(`Video by ada.${ext}`)
    expect([there(), read(`Video by ada.${ext}`)]).toEqual([[`Video by ada.${ext}`], ext])
  })

  // Another program has them open, a virus scanner for example. With a real one: hands-held.test.ts.
  it.each([
    ['they are in the video', []],
    ['an .srt was made of them', ['tr.srt']]
  ])('subtitles that yt-dlp has no use for any more and cannot delete (%s) do not get the video’s name', async (_, beside) => {
    steps.push(({ base, say }) => {
      say(FORMAT())
      for (const end of ['mp4', 'tr.vtt', ...beside]) writeFileSync(`${base}.${end}`, 'x')
      say(`WARNING: Unable to delete file ${base}.tr.vtt`)
      say(`YKDONE ${JSON.stringify(`${base}.mp4`)}`)
    })
    expect(await start(row()).done).toBe('Video by ada.mp4')
    expect(there()).toEqual(['mp4', ...beside].map((end) => `Video by ada.${end}`))
  })

  it('what it has not finished is gone with it, nothing else', async () => {
    const mine = ['Video by ada.mp4', 'Video by ada.srt', 'Video by ada.yakala-00000.mp4', 'Video by ada.yakala-0000000.mp4']
    const item = row()
    let canceled: Promise<void> | undefined
    const d = start(item)
    steps.push(async ({ base, say, stopped }) => {
      say(FORMAT())
      put(...mine)
      for (const end of ['f1.mp4.part', 'f1.mp4.ytdl', 'f1.mp4.part-Frag7', 'tr.vtt', 'jpg', 'what-ever.else']) writeFileSync(`${base}.${end}`, 'x')
      canceled = d.stop('cancel')
      await stopped
    })
    expect(await d.done).toBe('canceled')
    await canceled
    expect(there()).toEqual([...mine].sort())
  })
})

/**
 * Yakala is gone in the middle (a crash, "End task"), and yt-dlp with it, but not the ffmpeg that yt-dlp had started: it goes on
 * writing, and nobody else may delete the file until it is done. The real one: hands-orphan.test.ts.
 */
describe.skipIf(process.platform !== 'win32')('an ffmpeg from the last time is still writing', () => {
  /** Another program holds the file as ffmpeg does. */
  const held = async (name: string): Promise<{ over(): Promise<void> }> => {
    const script = `$f = [IO.File]::Open('${join(dir, name).replaceAll("'", "''")}', 'Open', 'ReadWrite', 'ReadWrite'); 'held'; [Console]::In.ReadLine(); $f.Close()`
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    const ended = new Promise<void>((r) => p.once('exit', () => r()))
    await new Promise<void>((r) => p.stdout.once('data', () => r()))
    return {
      over: () => {
        p.stdin.end('\n')
        return ended
      }
    }
  }
  const work = 'Video by ada.yakala-3f9c2a'
  const state = (more: Record<string, unknown> = {}): Record<string, unknown> => ({ ...of105(1), work, joined: { files: {}, parts: {}, at: 1, up: 1 }, ...more })

  it.each([
    ['picture and sound are put together', [`${work}.f1.mp4`, `${work}.f2.m4a`, `${work}.temp.mp4`], `${work}.temp.mp4`, {}],
    ['an MP3 is made', [`${work}.m4a`, `${work}.mp3`], `${work}.mp3`, { ext: 'm4a' }]
  ])('%s: it is waited for, and what it has made is made again', async (_, files, writing, more) => {
    put(...files)
    const ffmpeg = await held(writing)
    const found: string[][] = []
    steps.push(async (run) => {
      found.push(there())
      for (const name of files) rmSync(join(dir, name), { force: true })
      await whole('one')(run)
    })
    const d = start(row({ state: state(more) }))
    await new Promise((r) => setTimeout(r, 4000))
    expect([bases.length, there()]).toEqual([0, files.toSorted()])
    await ffmpeg.over()
    expect(await d.done).toBe('Video by ada.mp4')
    expect(found).toEqual([files.filter((name) => name !== writing).toSorted()])
  }, 30_000)

  it('it is paused meanwhile, or taken off the list: that does not wait, and then nothing of it stays', async () => {
    put(`${work}.f1.mp4`, `${work}.temp.mp4`)
    const ffmpeg = await held(`${work}.temp.mp4`)
    const item = row({ state: state() })
    const d = start(item)
    await new Promise((r) => setTimeout(r, 1000))
    await d.stop('pause')
    expect(await d.done).toBe('paused')
    expect(there()).toEqual([`${work}.f1.mp4`, `${work}.temp.mp4`])
    await deleteFilesOf(item, parseMediaState(item.engineState)!, [item])
    expect(there()).toEqual([`${work}.temp.mp4`])
    await ffmpeg.over()
    for (let i = 0; there().length && i < 100; i++) await new Promise((r) => setTimeout(r, 100))
    expect([there(), bases]).toEqual([[], []])
  }, 30_000)

  // Windows ends yt-dlp with all that it has started, but not what it starts in this very moment.
  it('the download is cancelled when yt-dlp has just started it: what it writes from then on does not stay', async () => {
    put(`${work}.f1.mp4`, `${work}.f2.m4a`)
    const ffmpeg = await held(`${work}.f1.mp4`)
    const item = row({ state: state() })
    const deleted = deleteFilesOf(item, parseMediaState(item.engineState)!, [item])
    await new Promise((r) => setTimeout(r, 500))
    put(`${work}.temp.mp4`)
    await ffmpeg.over()
    await deleted
    for (let i = 0; there().length && i < 100; i++) await new Promise((r) => setTimeout(r, 100))
    expect(there()).toEqual([])
  }, 30_000)
})

// It can only be another file by now: what is there of it is longer than that. (It had all of its bytes and only lacked its name: joined.ts.)
describe('the server says that a file that comes in one go does not have what comes next (HTTP 416)', () => {
  const REFUSED = ['ERROR: unable to download video data: HTTP Error 416: Requested Range Not Satisfiable']
  const work = 'Video by ada.yakala-3f9c2a'
  const state = (): Record<string, unknown> => ({ ...of105(1), work, joined: { files: {}, parts: { [`${work}.mp4.part`]: 9 }, at: 1, up: 1 } })

  it('it begins again from nothing', async () => {
    put(`${work}.mp4.part`)
    const found: string[][] = []
    steps.push(
      () => (found.push(there()), REFUSED),
      async (run) => (found.push(there()), whole('the one from now')(run))
    )
    const d = start(row({ state: state() }))
    expect([await d.done, read('Video by ada.mp4'), found]).toEqual(['Video by ada.mp4', 'the one from now', [[`${work}.mp4.part`], []]])
  })

  it('once: then it is an error', async () => {
    steps.push(() => REFUSED, () => REFUSED)
    expect([await start(row({ state: state() })).done, bases.length]).toEqual(['network', 2])
  })

  // yt-dlp asks once more at once, and not for all of it as it thinks: what comes then is the rest, and has the file's name (chosen.ts).
  const rest = ({ base, say }: Parameters<Step>[0], known?: 'known'): void => {
    for (const line of ['YKF {"format_id": "b", "ext": "mp4"}', 'YKRF []']) say(line)
    if (!known) say('YKP "b" {"status": "downloading", "downloaded_bytes": 4000, "total_bytes": 10000}')
    writeFileSync(`${base}.mp4`, 'the rest')
    say('YKP "b" {"status": "finished", "downloaded_bytes": 6000, "total_bytes": 6000}')
    say(`YKDONE ${JSON.stringify(`${base}.mp4`)}`)
  }

  it('it says so once, and gives the rest: that is not the video, it begins again from nothing', async () => {
    put(`${work}.mp4.part`)
    const found: string[][] = []
    steps.push(
      (run) => (rmSync(`${run.base}.mp4.part`), rest(run, 'known')),
      async (run) => (found.push(there()), whole('all of it')(run))
    )
    const d = start(row({ state: { ...state(), chosen: [{ id: 'b', is: [], bytes: 10_000 }] } }))
    expect([await d.done, read('Video by ada.mp4'), found]).toEqual(['Video by ada.mp4', 'all of it', [[]]])
  })

  it('that happens twice: it is an error, and the next start begins from nothing', async () => {
    const item = row()
    const found: string[][] = []
    steps.push((run) => rest(run), (run) => rest(run), async (run) => (found.push(there()), whole('all of it')(run)))
    expect([await start(item).done, bases.length]).toEqual(['network', 2])
    expect([await start(item).done, read('Video by ada.mp4'), found]).toEqual(['Video by ada.mp4', 'all of it', [[]]])
  })
})

// "Please wait" with "200 OK": yt-dlp takes it for the file, and is done with it.
describe('a page comes instead of a file that comes in one go', () => {
  const PAGE = '<!doctype html><title>Bir dakika</title>'
  const found: string[][] = []

  it('it is not called the video, and the next start fetches that', async () => {
    const item = row()
    steps.push(whole(PAGE), (run) => (found.push(there()), whole('the video')(run)))
    expect(await start(item).done).toBe('pieces-refused')
    expect([await start(item).done, read('Video by ada.mp4'), found.pop()]).toEqual(['Video by ada.mp4', 'the video', []])
  })

  it('it was the sound: the picture is there, and is not fetched once more', async () => {
    const item = row()
    const parts = 'YKRF [{"format_id": "1", "ext": "mp4", "protocol": "https"}, {"format_id": "2", "ext": "m4a", "protocol": "https"}]'
    const comes = (id: string, bytes: number): string => `YKP "${id}" {"status": "downloading", "downloaded_bytes": ${bytes}, "total_bytes": ${bytes}}`
    steps.push(
      ({ base, say }) => {
        for (const line of [FORMAT(), parts, comes('1', 5000), comes('2', PAGE.length)]) say(line)
        writeFileSync(`${base}.f1.mp4`, 'picture')
        writeFileSync(`${base}.f2.m4a`, PAGE)
        return ['ERROR: Postprocessing: Error opening input files: Invalid data found when processing input']
      },
      (run) => {
        found.push(there().map((f) => f.slice(basename(run.base).length)))
        for (const line of [FORMAT(), parts, comes('2', 300)]) run.say(line)
        rmSync(`${run.base}.f1.mp4`)
        return whole('both')(run)
      }
    )
    expect(await start(item).done).toBe('pieces-refused')
    expect([await start(item).done, read('Video by ada.mp4'), found.pop()]).toEqual(['Video by ada.mp4', 'both', ['.f1.mp4']])
  })
})

describe('what 1.0.5 left unfinished, under the video’s name', () => {
  const ends = ['f1.mp4', 'f2.m4a.part', 'tr.vtt', 'webp']
  const half = ends.map((end) => `Video by ada.${end}`)
  const found: string[][] = []
  /** yt-dlp finds `there` of its own files. */
  const seen = (what: string): Step => (run) => {
    found.push(there().filter((f) => f.startsWith(`${basename(run.base)}.`)).map((f) => f.slice(basename(run.base).length + 1)))
    return whole(what)(run)
  }
  beforeEach(() => void (found.length = 0))

  it('goes on, with a name of its own', async () => {
    put(...half, 'Video by ada.notlar.docx')
    const item = row({ state: of105(5) })
    steps.push(seen('a'))
    expect(await start(item, [row({ state: of105(6, { base: 'Video by can' }) })]).done).toBe('Video by ada (2).mp4') // "Video by ada.notlar.docx" has the name
    expect(found).toEqual([ends])
    expect(bases[0]).toMatch(/^Video by ada\.yakala-/)
    expect(there()).toEqual(['Video by ada (2).mp4', 'Video by ada (2).tr.vtt', 'Video by ada.notlar.docx'])
  })

  it('a finished video has the name: it is not taken for this one, and neither are the subtitles beside it', async () => {
    put('Video by ada.mp4', 'Video by ada.tr.srt', 'Video by ada.jpg', 'Video by ada.f1.mp4.part')
    const item = row({ state: of105(5) })
    steps.push(seen('a'))
    expect(await start(item).done).toBe('Video by ada (2).mp4')
    expect(found).toEqual([['f1.mp4.part']])
    for (const f of ['Video by ada.mp4', 'Video by ada.tr.srt', 'Video by ada.jpg']) expect(read(f)).toBe(f)
  })

  it('it had no file, and the next one of that name is not finished: that one’s files are not touched', async () => {
    put(...half)
    const a = row({ state: of105(5) })
    const b = row({ state: of105(6), bytes: 900 })
    steps.push(seen('a'), seen('b'))
    expect(await deleteFilesOf(a, parseMediaState(a.engineState)!, [a, b])).toEqual([])
    expect(await start(a, [b]).done).toBe('Video by ada (2).mp4')
    for (const f of half) expect(read(f)).toBe(f)
    expect(await start(b, [a]).done).toBe('Video by ada.mp4')
    expect(found).toEqual([[], ends])
    expect([read('Video by ada (2).mp4'), read('Video by ada.mp4')]).toEqual(['a', 'b'])
  })

  it('the first one was tried again while the next one had files: nobody knows whose they are, so they are fetched anew', async () => {
    put(...half)
    const b = row({ state: of105(6), bytes: 900 })
    steps.push(seen('b'))
    expect(await start(b, [row({ state: of105(5), bytes: 700 })]).done).toBe('Video by ada.mp4')
    expect(found).toEqual([[]])
  })

  it('a file download has the same name: its file stays', async () => {
    put('Video by ada.mp4.part', 'Video by ada.f1.mp4.part')
    const file = row({ kind: 'file', filePath: join(dir, 'Video by ada.mp4') })
    const item = row({ state: of105(5) })
    steps.push(seen('a'))
    await start(item, [file]).done
    expect(found).toEqual([['f1.mp4.part']])
    expect(read('Video by ada.mp4.part')).toBe('Video by ada.mp4.part')
  })

  // Many videos are called after the file that was uploaded.
  it('another one is called like it and has an ending in its name ("Video by ada.mp4"): its files are not taken for this one’s', async () => {
    const theirs = ['mp4', 'srt', 'tr.srt', 'jpg', 'temp.mp4', 'mp4.part', 'mp4.part-Frag7', 'f1.mp4.part'].map((end) => `Video by ada.mp4.${end}`)
    const mine = [...half, 'Video by ada.rm.vtt', 'Video by ada.f1.mp4.part-Frag7', 'Video by ada.f1.mp4.ytdl']
    const item = row({ state: of105(5) })
    put(...mine, ...theirs)
    expect((await deleteFilesOf(item, parseMediaState(item.engineState)!, [item])).map((p) => basename(p)).sort()).toEqual([...mine].sort())
    put(...half)
    steps.push(seen('a'))
    await start(item).done
    expect(found).toEqual([ends])
    for (const f of theirs) expect(read(f)).toBe(f)
  })

  it('a crash while its files get the new name: the next start gives it to the rest; or a cancel takes both', async () => {
    const w = 'Video by ada.yakala-3f9c2a'
    const state = of105(5, { work: w, adopting: true })
    for (const how of ['goes on', 'is canceled']) {
      put(`${w}.f1.mp4`, 'Video by ada.f2.m4a.part', 'Video by ada.tr.vtt')
      const item = row({ state })
      if (how === 'is canceled') {
        await deleteFilesOf(item, parseMediaState(state)!, [item])
        expect(there()).toEqual(['Video by ada.mp4', 'Video by ada.tr.vtt'])
        continue
      }
      steps.push(seen('a'))
      expect(await start(item).done).toBe('Video by ada.mp4')
      expect(found).toEqual([['f1.mp4', 'f2.m4a.part', 'tr.vtt']])
      expect(item.engineState).not.toHaveProperty('adopting')
    }
  })

  it('it is taken off the list: what is certainly its own goes, a finished file stays', async () => {
    const more = ['Video by ada.f2.m4a.ytdl', 'Video by ada.f2.m4a.part-Frag12.part', 'Video by ada.temp.mp4']
    put(...half, ...more)
    const item = row({ state: of105(5) })
    const state = parseMediaState(item.engineState)!
    expect((await deleteFilesOf(item, state, [item])).map((p) => basename(p)).sort()).toEqual([...half, ...more].sort())
    put(...half, 'Video by ada.mp4')
    await deleteFilesOf(item, state, [item])
    expect(there()).toEqual(['Video by ada.mp4', 'Video by ada.tr.vtt', 'Video by ada.webp'])
  })
})

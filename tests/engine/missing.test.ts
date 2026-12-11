/**
 * A piece that a site does not give (src/main/engine/ytdlp/missing.ts): the table in its header, row by row, and its limits. The
 * words are yt-dlp 2026.11.23's own, from its source; missing-offline.test.ts does it with the real one. At the end the engine
 * itself, for the last pieces, with a stand-in for yt-dlp.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DownloadItem } from '../../src/shared/types'
import type { TaskResult } from '../../src/main/contracts'
import type { RunHandle, RunOptions, RunResult } from '../../src/main/engine/ytdlp/run'
import type { Gap } from '../../src/main/engine/ytdlp/joined'
import { alike, answerOf, countRefusal, fewMissing, Heard, lastMissing, mostMissing, parseRefused, whyNotAll, worthALook, type Answer, type Found } from '../../src/main/engine/ytdlp/missing'

const WORDS: Record<number, string> = { 403: 'Forbidden', 404: 'Not Found', 429: 'Too Many Requests', 500: 'Internal Server Error', 503: 'Service Unavailable' }
const http = (status: number): string => `HTTP Error ${status}: ${WORDS[status] ?? 'Something'}`
const TIMEOUT = '<HTTPConnection(host="cdn.example", port=80) at 0x1c>: Read timed out. (read timeout=20.0)'

/** The end of a run in which a piece did not come (stderr; the first message has a "\r" in it, which makes two lines of it). */
const gaveUp = (why: string, after = 10): string[] => ['ERROR: ', `[download] Got error: ${why}. Giving up after ${after} retries`]
const without = (piece: number): string => `ERROR: fragment ${piece} not found, unable to continue`

describe('what the site did instead of giving a piece', () => {
  it.each<[string, string[], Answer | undefined]>([
    ['it said no', [...gaveUp(http(404)), without(12)], 404],
    ['it has a fault', [...gaveUp(http(503)), without(12)], 503],
    ['it gave nothing', ['ERROR: Did not get any data blocks', without(12)], 'empty'],
    ['it did not answer', [...gaveUp(TIMEOUT), without(12)], 'none'],
    ['only the first word is there', gaveUp(TIMEOUT), 'none'],
    ['only the last one is', [without(12)], 'none'],
    ['there were warnings before it', [`WARNING: [download] Got error: ${http(429)}. Retrying (1/3)...`, ...gaveUp(http(403)), without(3)], 403],
    // No piece: the page, the disk, the last step, and a run that did not complain.
    ['the page was refused', [`ERROR: [generic] Unable to download webpage: ${http(404)} (caused by <HTTPError 404: Not Found>)`], undefined],
    ['subtitles were refused, that is a warning', [`WARNING: Unable to download video subtitles for 'tr': ${http(429)}`], undefined],
    ['the disk is full', ['ERROR: unable to write data: [Errno 28] No space left on device'], undefined],
    ['the folder is closed', ['ERROR: unable to open for writing: [Errno 13] Permission denied: "Video.mp4.part"'], undefined],
    ['ffmpeg failed', ['ERROR: Postprocessing: Conversion failed!'], undefined],
    ['nothing was said', [], undefined]
  ])('%s', (_, stderr, answer) => expect(answerOf(stderr)).toBe(answer))

  it('"too many requests" and the like to one connection count for all of them', () => {
    for (const status of [401, 407, 408, 425, 429, 451, 511])
      for (const stderr of [
        [...gaveUp(http(status)), ...gaveUp(http(404)), without(12)],
        [...gaveUp(http(404)), ...gaveUp(http(status)), ...gaveUp(http(503)), without(12)]
      ])
        expect(answerOf(stderr), String(status)).toBe(status)
  })
})

describe('when it is time for a look', () => {
  const at = (name: string, piece: number, more: Partial<Gap> = {}): Gap => ({ name, piece, next: true, after: [], brought: false, ...more })
  /** The first run of which that is so, when all of them end at the same piece with this answer. */
  const after = (answer: Answer, more?: Partial<Gap>): number | undefined => [1, 2, 3, 4, 5, 100].find((times) => worthALook(at('v', 2, more), times, answer))

  it.each<[string, Answer[], number | undefined]>([
    ['"too many requests", "sign in", "not for your country", "too early" …: never, that is about us or about now', [401, 407, 408, 425, 429, 451, 511], undefined],
    ['no, for this piece: at once', [400, 402, 403, 404, 406, 410, 416, 418], 1],
    ['empty: at once', ['empty'], 1],
    ['an error of its own: after the third time', [500, 502, 503, 504, 520, 599], 3],
    ['no answer: after the fourth', ['none'], 4]
  ])('%s', (_, answers, times) => {
    for (const answer of answers) expect(after(answer), String(answer)).toBe(times)
  })

  it('never for the first piece: without its beginning nothing plays', () => {
    for (const answer of [404, 503, 'empty', 'none'] as const) expect(after(answer, { first: true }), String(answer)).toBeUndefined()
    expect(after(404)).toBe(1)
  })

  it('the runs that end at the same piece are counted, for each file by itself', () => {
    const one = countRefusal(undefined, at('v', 12))
    expect(one).toEqual({ v: { piece: 12, times: 1 } })
    const two = countRefusal(countRefusal(one, at('v', 12)), at('a', 12))
    expect(two).toEqual({ v: { piece: 12, times: 2 }, a: { piece: 12, times: 1 } })
    // It got further: from one again.
    expect(countRefusal(two, at('v', 13))).toEqual({ v: { piece: 13, times: 1 }, a: { piece: 12, times: 1 } })
    expect(one).toEqual({ v: { piece: 12, times: 1 } })
  })

  it('what is saved of that is read back, whatever else is there', () => {
    const refused = { 'Video.f1.mp4': { piece: 12, times: 2 }, 'Video.f2.m4a': { piece: 1, times: 1 } }
    expect(parseRefused(JSON.parse(JSON.stringify(refused)))).toStrictEqual(refused)
    for (const bad of [null, 5, 'x', {}, { piece: 12 }, { times: 1 }, { piece: 0, times: 1 }, { piece: 12, times: 0 }, { piece: 1.5, times: 1 }, { piece: '12', times: 1 }, { piece: 12, times: null }])
      expect(parseRefused({ bad, 'Video.f1.mp4': { piece: 12, times: 2 } }), JSON.stringify(bad)).toStrictEqual({ 'Video.f1.mp4': { piece: 12, times: 2 } })
    for (const nothing of [undefined, null, 5, 'x', [], {}, { bad: null }]) expect(parseRefused(nothing)).toBeUndefined()
  })
})

const skips = (piece: number): string => `[download] fragment not found; Skipping fragment ${piece} ...`
/**
 * What a look says on stdout about a piece that does not come: that it asks again (after a "no" twice, when the server has a fault
 * or does not answer once), and then that it goes on without it.
 */
const said = (piece: number, answer: Exclude<Answer, 'page'>): string[] => {
  if (answer === 'empty') return [skips(piece)]
  if (answer === 'none' || answer >= 500) return [`[download] Got error: ${answer === 'none' ? TIMEOUT : http(answer)}. Retrying (1/1)...`, skips(piece)]
  return [...[1, 2].map((n) => `[download] Got error: ${http(answer)}. Retrying fragment ${piece} (${n}/2)...`), skips(piece)]
}
/** It asked for all of these in vain, one after another. (A page is a piece for it: joined.ts finds that one.) */
function hears(...answers: Array<[number, Answer]>): Heard {
  const heard = new Heard()
  for (const [piece, answer] of answers)
    if (answer === 'page') heard.set(piece, answer)
    else for (const line of said(piece, answer)) heard.line(line)
  return heard
}

describe('what a look hears', () => {
  it('what the site said to each piece that it asked for in vain', () => {
    const heard = hears([12, 404], [13, 'empty'], [14, 503], [15, 'none'], [16, 429])
    expect([...heard]).toEqual([
      [12, 404],
      [13, 'empty'],
      [14, 503],
      [15, 'none'],
      [16, 429]
    ])
    expect([...hears([12, 'empty'], [13, 404])]).toEqual([
      [12, 'empty'],
      [13, 404]
    ])
  })

  it.each([
    ['[hlsnative] Total fragments: 60', 60],
    ['[dashsegments] Total fragments: 7', 7],
    ['[hlsnative] Total fragments: 58 (not including 2 ad)', 58],
    ['[hlsnative] Total fragments: unknown (live)', undefined]
  ])('how many there are: %s', (line, total) => {
    const heard = hears([12, 404])
    expect(heard.total).toBeUndefined()
    heard.line(line)
    expect(heard.total).toBe(total)
    expect([...heard]).toEqual([[12, 404]])
  })

  it('nothing of one that came in the end, and nothing else that yt-dlp says', () => {
    const heard = new Heard()
    const lines = ['[hlsnative] Downloading m3u8 manifest', '[hlsnative] Total fragments: 60', '[download] Destination: E:\\Video.mp4', said(12, 503)[0], 'YKP {"status": "downloading", "fragment_index": 12}', ...said(13, 404)]
    for (const line of lines) heard.line(line)
    expect([...heard]).toEqual([[13, 404]])
  })
})

/** yt-dlp's words are about the video or the person when the site gave some of its pieces, and not all. */
describe('what is told when only some of them came', () => {
  const words = { code: 'not-found', message: 'This page or video does not exist (HTTP 404)' } as const
  it.each<[Answer, string, string]>([
    [404, 'pieces-refused', 'HTTP 404'],
    [403, 'pieces-refused', 'HTTP 403'],
    ['empty', 'pieces-refused', 'an empty answer'],
    ['page', 'pieces-refused', 'a web page instead'],
    // About us, or about now.
    [429, 'rate-limited', ''],
    [401, 'login-required', ''],
    // What yt-dlp says is right then.
    [503, 'not-found', 'HTTP 404'],
    ['none', 'not-found', 'HTTP 404'],
    [408, 'not-found', 'HTTP 404']
  ])('%s', (answer, code, text) => {
    const r = whyNotAll(answer, words)
    expect(r.code).toBe(code)
    expect(r.message).toContain(text)
  })
})

describe('what is left out after a look', () => {
  const TOTAL = 60
  const gap = (piece: number, after: number[] = [], brought = after.length > 0): Gap => ({ ...{ name: 'Video.mp4', piece, next: true }, after, brought })
  const left = (found: Partial<Found> & { gap: Gap }): number | undefined => lastMissing({ times: 4, answer: 404, heard: hears([found.gap.piece, 404]), total: TOTAL, atEnd: false, counted: false, ...found })

  it('one after it has come: the site does not have this piece', () => {
    expect(left({ gap: gap(12, [13]) })).toBe(12)
    // Also when nobody knows how many there are.
    expect(left({ gap: gap(12, [13]), total: undefined })).toBe(12)
  })

  it('nor those up to there that it refused in the same way', () => {
    const heard = hears([12, 404], [13, 404], [14, 'empty'], [15, 403])
    expect(left({ gap: gap(12, [16]), heard })).toBe(15)
    expect(left({ gap: gap(12, [14, 16]), heard })).toBe(13)
  })

  it.each<[string, Answer, Answer, boolean]>([
    ['no to both', 404, 410, true],
    ['no, and empty', 404, 'empty', true],
    ['no, and a page', 404, 'page', true],
    ['a page to both', 'page', 'page', true],
    ['a page, then a fault', 'page', 503, false],
    ['a page, then "too many requests"', 'page', 429, false],
    ['a fault of its own, then a no', 503, 404, true],
    ['the same fault', 503, 500, true],
    ['no answer to both', 'none', 'none', true],
    ['a no, then a fault: that one is asked for again', 404, 503, false],
    ['a no, then no answer', 404, 'none', false],
    ['a fault, then no answer', 503, 'none', false],
    ['no answer, then a fault', 'none', 503, false],
    ['a no, then "too many requests"', 404, 429, false],
    ['a fault, then "sign in"', 503, 401, false]
  ])('the next one is left out, too: %s', (_, answer, next, too) => {
    const heard = hears([12, answer], [13, next])
    expect(left({ gap: gap(12, [14]), answer, heard })).toBe(too ? 13 : 12)
  })

  it('one that was not asked for is not left out', () => {
    expect(left({ gap: gap(12, [15]), heard: hears([12, 404], [14, 404]) })).toBe(12)
  })

  it('none has come: the site refuses the video, or us, and nothing is left out', () => {
    const all = hears(...Array.from({ length: 49 }, (_, i): [number, Answer] => [12 + i, 404]))
    expect(left({ gap: gap(12), heard: all, atEnd: true })).toBeUndefined()
    expect(left({ gap: gap(12), heard: all })).toBeUndefined()
    // Those that had come before the look prove nothing.
    expect(left({ gap: gap(12, [13, 14], false), atEnd: false })).toBeUndefined()
  })

  it('at the very end a few are left out without one that comes after them', () => {
    const last = (from: number): Heard => hears(...Array.from({ length: TOTAL + 1 - from }, (_, i): [number, Answer] => [from + i, 404]))
    expect(fewMissing(TOTAL)).toBe(3)
    expect(left({ gap: gap(60), heard: last(60), atEnd: true })).toBe(60)
    expect(left({ gap: gap(58), heard: last(58), atEnd: true })).toBe(60)
    expect(left({ gap: gap(57), heard: last(57), atEnd: true })).toBeUndefined()
    // One that was there before is none of them.
    expect(left({ gap: gap(57, [59], false), heard: hears([57, 404], [58, 404], [60, 404]), atEnd: true })).toBe(58)
    // It ended before it had asked for all of them, or nobody knows how many there are.
    expect(left({ gap: gap(60), heard: last(60), atEnd: false })).toBeUndefined()
    expect(left({ gap: gap(60), heard: last(60), atEnd: true, total: undefined })).toBeUndefined()
    // yt-dlp does not count all of them (not the one with the format's beginning): the last one that is known counts.
    expect(left({ gap: gap(61), heard: hears([61, 404]), atEnd: true })).toBe(61)
    expect(left({ gap: gap(59, [62], false), heard: last(59).set(61, 404), atEnd: true })).toBe(61)
    expect(left({ gap: gap(58, [62], false), heard: last(58).set(61, 404), atEnd: true })).toBeUndefined()
  })

  // Pieces of a second, and a length of 2.02 s: yt-dlp asks for a third one. So a video of any length has to do without it (ending.ts).
  it('when only the length says how many there are the last one may be none, however few they are', () => {
    for (const total of [2, 3, 4, 9]) {
      const end = { gap: gap(total), heard: hears([total, 404]), total, atEnd: true }
      expect(left({ ...end, counted: true }), String(total)).toBe(total)
      expect(left(end), String(total)).toBe(total < 4 ? undefined : total)
      expect(left({ ...end, counted: true, atEnd: false }), String(total)).toBeUndefined()
    }
    expect(left({ gap: gap(3), heard: hears([3, 404], [4, 404]), total: 4, atEnd: true, counted: true })).toBeUndefined()
  })

  it('how many may be missing in all, and how many without proof', () => {
    expect([undefined, 0, 12, 40, 43, 44, 60, 400].map((total) => mostMissing(total))).toEqual([10, 10, 10, 10, 10, 11, 15, 100])
    expect([0, 3, 4, 8, 12, 60, 79, 80, 100, 1000].map(fewMissing)).toEqual([0, 0, 1, 2, 3, 3, 3, 4, 5, 50])
    for (let total = 0; total < 500; total++) expect(fewMissing(total)).toBeLessThanOrEqual(Math.min(total / 4, mostMissing(total)))
  })

  // yt-dlp does not say to which piece a refusal belongs, so the last one counts: there is a look when the server had a fault with the
  // piece that the video waits for, and said no to another one at the same time.
  it('a fault of the server is none of its "no"s: only after the third time, whatever it said to another piece', () => {
    const answer = answerOf([...gaveUp(http(503)), ...gaveUp(http(404)), without(5)]) as Answer
    expect(worthALook(gap(5), 1, answer)).toBe(true)
    const after = (times: number, now: Answer): number | undefined => left({ gap: gap(5, [6]), times, answer, heard: hears([5, now]) })
    expect([1, 2, 3, 4].map((times) => after(times, 503))).toEqual([undefined, undefined, 5, 5])
    expect([1, 2, 3, 4].map((times) => after(times, 'none'))).toEqual([undefined, undefined, undefined, 5])
    expect([1, 4].map((times) => after(times, 429))).toEqual([undefined, undefined])
    expect(after(1, 'empty')).toBe(5)
  })

  it('once more before it is left out: the same has to be the matter with it', () => {
    const of = (first: Answer, ...then: Array<Answer | undefined>): boolean[] => then.map((a) => alike(first, a))
    expect(of(404, 404, 410, 'empty', 503, 'none', 429, 401, undefined)).toEqual([true, true, true, false, false, false, false, false])
    expect(of(503, 503, 500, 404, 'none', 429, undefined)).toEqual([true, true, true, false, false, false])
    expect(of('none', 'none', 404, 503, 429, undefined)).toEqual([true, true, false, false, false])
  })
})

/** Does the site give this piece now? And which ones it was asked for (a stand-in for yt-dlp asks, over one connection). */
let gives: (piece: number) => boolean = () => true
let asked: number[] = []
const LAST = 12
const piece = (n: number): Buffer => Buffer.alloc(5000 + n * 700, 128 + n)
vi.mock('../../src/main/engine/ytdlp/run', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/engine/ytdlp/run')>()),
  run(o: RunOptions): RunHandle {
    const file = o.args[o.args.indexOf('-o') + 1].replace('%(ext)s', 'mp4')
    const [part, note] = [`${file}.part`, `${file}.ytdl`]
    let killed = false
    const end = (errors: string[] = []): RunResult => {
      for (const line of errors) o.onStderrLine?.(line)
      return { code: killed ? null : errors.length ? 1 : 0, signal: null, stdout: '', stderrTail: errors, timedOut: false, aborted: false, killed, durationMs: 5 }
    }
    const done = (async () => {
      o.onStdoutLine?.('YKF {"format_id": "hls", "ext": "mp4", "protocol": "m3u8_native"}')
      o.onStdoutLine?.(`[hlsnative] Total fragments: ${LAST}`)
      const { index = 0 } = existsSync(note) ? (JSON.parse(readFileSync(note, 'utf8')) as { downloader: { current_fragment: { index?: number } } }).downloader.current_fragment : {}
      for (let n = index + 1; n <= LAST; n++) {
        await new Promise((r) => setTimeout(r, 5))
        if (killed) return end()
        if (!existsSync(`${part}-Frag${n}`)) {
          asked.push(n)
          if (!gives(n)) {
            if (o.args.includes('--abort-on-unavailable-fragments')) return end([...gaveUp(http(403)), without(n)])
            for (const line of said(n, 403)) o.onStdoutLine?.(line)
            continue
          }
          writeFileSync(`${part}-Frag${n}`, piece(n))
        }
        appendFileSync(part, piece(n))
        writeFileSync(note, `{"downloader": {"current_fragment": {"index": ${n}}}}`)
      }
      rmSync(note)
      renameSync(part, file)
      o.onStdoutLine?.(`YKDONE ${JSON.stringify(file)}`)
      return end()
    })()
    return { pid: undefined, done, kill: async () => void (killed = true) }
  }
}))
const { createMediaTask } = await import('../../src/main/engine/ytdlp/download')
const { createRateLimiter } = await import('../../src/main/core/limiter')
const { DEFAULT_SETTINGS } = await import('../../src/shared/constants')

// None comes after the last ones, so that cannot show that the site gives us something now. What it gave before can.
describe('the last ones do not come', () => {
  const root = mkdtempSync(join(tmpdir(), 'yk-missing-'))
  afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }))
  const log = { debug() {}, info() {}, warn() {}, error() {}, child: () => log }
  const deps = {
    binaries: { ready: async () => ({ ytdlp: 'yt-dlp.exe' }), current: () => ({ ytdlp: 'yt-dlp.exe' }), track: () => () => {}, processEnv: () => ({}), commonArgs: () => ({ jsRuntimeArgs: [], cacheDir: '' }) },
    ...{ log, tempDir: root, reserve: () => () => {}, reserved: () => new Set(), joinedEveryMs: 5, lookStallMs: 2000 }
  } as unknown as Parameters<typeof createMediaTask>[0]
  let item: DownloadItem
  beforeEach(() => {
    asked = []
    const outputDir = mkdtempSync(join(root, 'd'))
    const request = { url: 'https://site.test/v', qualityId: 'best', formatSelector: 'b', source: 'app' }
    item = { id: 'v', kind: 'media', status: 'queued', request, title: 'Video', outputDir, progress: { downloadedBytes: 0 }, createdAt: 1, updatedAt: 1 } as unknown as DownloadItem
  })
  const start = (): Promise<TaskResult> => {
    const cb = { onProgress() {}, onStatus() {}, onMeta() {}, onEngineState: (s: Record<string, unknown>) => void (item.engineState = JSON.parse(JSON.stringify(s)) as Record<string, unknown>) }
    return createMediaTask(deps, item, { settings: { ...DEFAULT_SETTINGS, downloadDir: root }, limiter: createRateLimiter(0) }, cb).done
  }
  const isWhole = (r: TaskResult, upTo = LAST): boolean => readFileSync(r.filePath).equals(Buffer.concat(Array.from({ length: upTo }, (_, i) => piece(i + 1))))

  it('it gives the others: they are not there, and the result says so', async () => {
    gives = (n) => n < 10
    const r = await start()
    expect([r.missingPieces, isWhole(r, 9), readdirSync(item.outputDir)]).toEqual([3, true, ['Video.mp4']])
  })

  it('by now it gives nothing at all: an error; when it gives them again the rest comes, and nothing is missing', async () => {
    let refuses = false
    gives = (n) => !(refuses ||= n === 10)
    await expect(start()).rejects.toMatchObject({ code: 'pieces-refused' })
    await expect(start()).rejects.toMatchObject({ code: 'pieces-refused' })
    gives = () => true
    asked = []
    const r = await start()
    expect([r.missingPieces, isWhole(r), readdirSync(item.outputDir), asked]).toEqual([undefined, true, ['Video.mp4'], [10, 11, 12]])
  })
})

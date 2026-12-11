/**
 * Sites that are not as tidy as the server of joined-offline.test.ts and missing-offline.test.ts, with the real yt-dlp and a
 * server on this computer (helpers/strange.ts). Every case says what is right; those that fail show what is not (c55901d).
 * The finished file is compared packet by packet (checksums) with what ffmpeg makes of the pieces that the site has.
 *
 * YAKALA_TIMES=n     so many videos for each kind
 * YAKALA_SEED=n      the same random moments once more (the seed is printed)
 * YAKALA_OLD=<src>   another version's engine, to see what is new
 */
import { existsSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Engine } from '../../src/main/contracts'
import type { DownloadRequest } from '../../src/shared/types'
import { haveBinaries } from './helpers/media'
import {
  ALL, cleanUp, dash, Downloads, engineWith, KINDS, lacking, longer, m3u8, makeMedia, many, note, one, outcome, page, plain, range, rng, SEED, SETTINGS, StrangeServer, template, TIMES, two,
  type Act, type Ask, type Kind, type KindName, type Lacking, type ListPiece, type Media, type Rng, type Site, type Track, type Video
} from './helpers/strange'

interface Job {
  name: string
  kind: Kind
  /** What the finished file must be like, when that is not `kind`. */
  like?: Kind
  site?: Partial<Site>
  lacks?: Lacking
  pauses?: number[]
  n?: number
  tries?: number
  request?: Partial<DownloadRequest>
  between?(v: Video, starts: number): void | Promise<void>
  /** More that must be so. */
  check?(v: Video, got: Awaited<ReturnType<Downloads['through']>>): string[]
}

describe.skipIf(!haveBinaries())('videos from strange sites', () => {
  let engine: Engine
  let media: Media
  const server = new StrangeServer()
  beforeAll(async () => {
    media = await makeMedia()
    await server.open()
    engine = await engineWith(undefined, 'fast', server.log)
    note(`=== seed ${SEED}`)
  }, 300_000)
  afterAll(async () => {
    await engine?.dispose()
    server.close()
    cleanUp()
  })

  const refuse = (l: Lacking, answer: Act = 404) => (a: Ask): Act => (a.piece !== undefined && lacking(l, a.track!).includes(a.piece) ? answer : undefined)

  let cases = 0
  /** All of these must be right: the ones that are not, a line for each. */
  async function right(jobs: Job[]): Promise<void> {
    const d = new Downloads(engine, server, `case${++cases}x`)
    const bad: string[] = []
    await many(jobs.length, async (i) => {
      const j = jobs[i]
      const act = j.site?.act ?? refuse(j.lacks ?? [])
      const v = d.video({ ms: () => 30, ...j.kind.site, ...j.site, act }, j.kind.list, j.request)
      const got = await d.through(v, { pauses: j.pauses, tries: j.tries ?? 3, settings: SETTINGS({ connections: j.n ?? 8 }), between: (n) => j.between?.(v, n) })
      const o = await outcome(v, j.like ?? j.kind, got, j.lacks)
      const more = j.check?.(v, got) ?? []
      const line = `${j.name}${j.pauses?.length ? ` [paused ${j.pauses}]` : ''}: ${o.text}${more.length ? `; ${more.join('; ')}` : ''}`
      note(line)
      if (o.faults.length || more.length) bad.push(line)
    })
    note(`tally ${expect.getState().currentTestName}: ${bad.length} of ${jobs.length} not right, seed ${SEED}`)
    expect(bad, `seed ${SEED}`).toEqual([])
  }
  /** A video of which the site does not have these, and that must not be made without them. */
  async function noVideo(kinds: readonly KindName[], lacks: Lacking, answer?: Act): Promise<void> {
    const d = new Downloads(engine, server, `case${++cases}x`)
    const all = await Promise.all(
      kinds.map(async (k) => {
        const kind = KINDS[k](media)
        const v = d.video({ ...kind.site, act: refuse(lacks, answer) }, kind.list)
        const got = await d.through(v, { tries: 1 })
        return { k, made: got.r?.filePath, errors: got.errors.map((e) => e.split(':')[0]), named: readdirSync(v.dir).filter((n) => n === `${v.id}.mp4`) }
      })
    )
    note(`${expect.getState().currentTestName}: ${JSON.stringify(all)}`)
    expect(all).toEqual(kinds.map((k) => ({ k, made: undefined, errors: ['pieces-refused', 'pieces-refused'], named: [] })))
  }
  const each = <T,>(of: readonly T[], make: (x: T, r: Rng, i: number) => Job, times = TIMES): Job[] => {
    const r = rng(SEED)
    return of.flatMap((x) => Array.from({ length: times }, (_, i) => make(x, r, i)))
  }

  /**
   * yt-dlp gives a piece its name when it has the last byte ("….part-Frag30.part" → "….part-Frag30"). Ended between the two (a
   * pause, a new share of the speed limit, a look that has its answer, a crash) it asks for the bytes after the last one when it
   * goes on, and is told that there are none (416). It means to ask again without a range then, but the request before has put
   * its range into the headers that both share (http.py 113-116 and 153): 416 again, for every try of every start.
   */
  const unnamed = (v: Video): void => {
    const waiting = readdirSync(v.dir).filter((n) => /\.part-Frag\d+$/.test(n)).sort((a, b) => Number(/\d+$/.exec(a)![0]) - Number(/\d+$/.exec(b)![0]))
    const last = waiting[waiting.length - 1]
    if (last) return renameSync(join(v.dir, last), join(v.dir, `${last}.part`))
    // With one connection none waits: the piece after the last one in the file.
    const [name, j] = Object.entries((v.item.engineState as { joined?: { files: Record<string, { n: number }> } }).joined?.files ?? {})[0]
    const track = KINDS.ts(media).tracks[0]
    writeFileSync(join(v.dir, `${name}.part-Frag${j.n + 1}.part`), track.pieces[j.n])
  }
  it('a piece that has all of its bytes, but not its name yet, when yt-dlp is ended', async () => {
    await right(
      each(
        [['ts', 1], ['ts', 4], ['ts', 8], ['fmp4', 8], ['ts apart', 8], ['aes', 8], ['dash list', 8]] as Array<[KindName, number]>,
        ([k, n]) => ({
          name: `${k}, -N ${n}`,
          kind: KINDS[k](media),
          n,
          pauses: [700],
          // The eleventh piece hangs, the first time: the ones after it wait in the folder.
          site: { act: (a) => (n > 1 && a.piece === 11 && a.nth === 1 ? 'never' : undefined) },
          between: (v, starts) => void (starts === 1 && unnamed(v))
        }),
        2
      )
    )
  }, 900_000)

  /**
   * HLS in fMP4 (EXT-X-MAP: most of today's HLS). After a pause, and after every piece that was left out, yt-dlp fetches the header
   * again and writes it into the file once more (hls.py 233-263). From then on the sizes do not add up: Yakala does not know any
   * more where the file stands, and no piece after it can be left out (missing.ts) nor a joined one deleted (joined.ts).
   */
  it('HLS in fMP4: two pieces missing, not one after the other', async () => {
    await right(each(['fmp4', 'fmp4 apart', 'fmp4 ranges', 'aes fmp4'] as KindName[], (k) => ({ name: `${k} without 20 and 40`, kind: KINDS[k](media), lacks: [20, 40] }), 2))
  }, 900_000)
  it('HLS in fMP4: one piece missing, after a pause', async () => {
    await right(each(['fmp4', 'fmp4 apart', 'fmp4 ranges'] as KindName[], (k, r) => ({ name: `${k} without 40`, kind: KINDS[k](media), lacks: [40], pauses: [100 + Math.floor(r() * 300)], n: 4, site: { ms: () => 60 } })))
  }, 900_000)

  /** The same header: it is deleted as a piece that is in the file already (keepUp), before yt-dlp has read it. */
  it('HLS in fMP4: going on after a pause ends with "No such file or directory"', async () => {
    await right(
      each(['fmp4', 'fmp4 apart'] as KindName[], (k, r) => ({
        name: k,
        kind: KINDS[k](media),
        pauses: [Math.floor(r() * 500), Math.floor(r() * 500)],
        site: { ms: () => 200 },
        check: (_, got) => got.errors.filter((e) => /Errno 2/.test(e)).map((e) => `an error for nothing: ${e.slice(0, 80)}`)
      }), 5 * TIMES)
    )
  }, 1_800_000)

  /** `plain` is said of a file when its first pieces are in it as they came; the ones after them can be encrypted all the same. */
  it('the first pieces are clear, the others encrypted (AES-128): one piece missing', async () => {
    await right(each(['clear, then aes', 'aes fmp4', 'aes fmp4 apart'] as KindName[], (k) => ({ name: `${k} without 20`, kind: KINDS[k](media), lacks: [20] })))
  }, 900_000)

  /**
   * All pieces are ranges of one file, and only the first says where it begins: the others follow the one before (the standard
   * has it so, and packagers write it). After a pause yt-dlp counts from the beginning of the file again (hls.py 212-231: what is
   * in the file already is skipped before its length is added).
   */
  it('HLS with byte ranges of which only the first has an offset: paused', async () => {
    await right(each(['ranges, first', 'fmp4 ranges, first'] as KindName[], (k, r) => ({ name: k, kind: KINDS[k](media), pauses: [100 + Math.floor(r() * 400)], n: [1, 4, 8][Math.floor(r() * 3)], site: { ms: () => 60 } })))
  }, 900_000)
  /** It cannot go on after a piece either. (The pieces are one file on the server: that one of them is missing hardly ever happens.) */
  it('HLS with byte ranges of which only the first has an offset: one piece missing', () => noVideo(['ranges, first', 'fmp4 ranges, first'], [20]), 900_000)

  /**
   * MPEG-TS with picture and sound in one file: ffmpeg closes a jump of more than 10 s in the timestamps, of each stream by
   * itself. The sound of a gap of 10 s is that long, the picture is not (or the other way round): they are 10 s apart to the end.
   * KEEP_GAP is only used for formats that are fetched apart.
   */
  it('MPEG-TS: a gap of ten seconds', async () => {
    const long = (by: number): Kind => {
      const m = longer(media.tm, by, 'long')
      return one(m, plain(m, { seconds: by }))
    }
    await right([
      { name: 'one piece of 10 s', kind: long(10), lacks: [3] },
      { name: 'two pieces of 5 s', kind: long(5), lacks: [3, 4] },
      { name: 'ten pieces of 1 s', kind: KINDS.ts(media), lacks: range(21, 30) },
      { name: 'ten pieces of 1 s, encrypted', kind: KINDS.aes(media), lacks: range(21, 30) }
    ])
  }, 900_000)

  /**
   * "None comes: the site refuses the video, or us: an error, and nothing is left out" (missing.ts). But when it stops refusing
   * in the middle of a look, the pieces that the look has asked for before are called missing, and are not asked for again.
   */
  it('a site that refuses everything for a while, and has everything', async () => {
    const until = (asked: number, says: Act) => {
      let last = false
      let over = false
      return (a: Ask): Act => {
        over ||= last
        if (a.piece === 20 && a.nth === asked) last = true
        return !over && a.piece !== undefined && a.piece >= 20 ? says : undefined
      }
    }
    // 11 tries of the first run, 3 of the look: with the real waits that is 35 s. Then it gives again.
    await right(each([403, 404] as const, (says) => ({ name: `everything from piece 20 on is refused (${says}) until that one was asked for 14 times`, kind: KINDS.ts(media), site: { act: until(14, says) } }), 2))
  }, 900_000)

  /** Is it the last one? How many there are is only heard from a run that fetches something: not when all the others are there. */
  it('the last piece is missing: paused before', async () => {
    await right(each(['ts', 'ts apart', 'aes', 'dash list', 'fmp4'] as KindName[], (k) => ({ name: `${k} without 60`, kind: KINDS[k](media), lacks: [60], pauses: [1500], site: { act: (a) => (a.piece !== 60 ? undefined : a.nth === 1 ? 'never' : 404) } }), 2))
  }, 900_000)
  it('the last piece is missing: an error of the server, or no answer', async () => {
    await right(each([500, 'gone'] as Act[], (says) => ({ name: `ts without 60 (${String(says)})`, kind: KINDS.ts(media), lacks: [60], site: { act: refuse([60], says) }, tries: 8 }), 2))
  }, 900_000)

  /**
   * DASH with a duration for all pieces (SegmentTemplate, no timeline): how many there are is the length of the video divided by
   * it, rounded up. A video a few milliseconds longer than its pieces (the sound mostly is) has one that no site has. 1.0.5
   * finishes these videos: nothing is missing in them.
   */
  it('DASH: a last piece that is none', async () => {
    const short = (n: number): Kind => {
      const cut = (t: Track): Track => ({ ...t, pieces: t.pieces.slice(0, n) })
      return dash({ ...media, dv: cut(media.dv), da: cut(media.da) }, template, { seconds: n + 0.02 })
    }
    await right([
      ...range(1, 2).map((): Job => ({ name: '60 pieces, 60.02 s', kind: dash(media, template, { seconds: 60.02 }) })),
      ...range(1, 2).map((): Job => ({ name: '60 pieces, 60.02 s', kind: dash(media, template, { seconds: 60.02 }), pauses: [1500], site: { act: (a) => (a.piece === 61 && a.nth === 1 ? 'never' : undefined) } })),
      ...[1, 2, 3, 5].map((n): Job => ({ name: `${n} pieces, ${n}.02 s`, kind: short(n) }))
    ])
  }, 900_000)

  /** When every piece that the site has is there before the first look, none can come that proves anything. */
  it('more missing than a few, and all of the others are there', async () => {
    await right(each(['ts', 'fmp4', 'aes iv', 'dash list'] as KindName[], (k) => ({ name: `${k} without every tenth`, kind: KINDS[k](media), lacks: [5, 15, 25, 35, 45, 55] }), 2))
  }, 900_000)

  /** ffmpeg lets both begin at 0: the sound would be a second early to the end. So nothing is left out there. */
  it('the first piece of the sound is missing', () => noVideo(['dash list', 'fmp4 apart', 'ts apart'], { a: [1] }), 900_000)

  /** What comes with "200 OK" is the piece, whatever it is. */
  it('once, a page comes instead of a piece', async () => {
    await right(each(['ts', 'fmp4', 'aes', 'dash list'] as KindName[], (k) => ({ name: `${k}, a page for piece 20 once`, kind: KINDS[k](media), site: { act: (a) => (a.piece === 20 && a.nth === 1 ? page() : undefined) } }), 2))
  }, 900_000)
  it('a page comes instead of a piece every time', async () => {
    await right(each(['ts', 'fmp4', 'dash list'] as KindName[], (k) => ({ name: `${k}, always a page for piece 20`, kind: KINDS[k](media), lacks: [20], site: { act: (a) => (a.piece === 20 ? page() : undefined) } }), 2))
  }, 900_000)
  // yt-dlp cannot decrypt a page and ends at it: nobody sees whether the site gives the others.
  it('a page comes instead of an encrypted piece every time', () => noVideo(['aes'], [20], page()), 900_000)
  it('from one piece on only pages come', () => noVideo(['ts', 'fmp4 apart', 'aes', 'dash list'], range(20, 61), page()), 900_000)

  /** Pieces have numbers only: those of another list, or of another quality, go on where the first ones end. */
  it('after a pause the list is cut differently', async () => {
    const m = media.tm
    const whole = plain(m)
    const pairs = longer(m, 2, 'pair')
    const ad = (n: number): string => m3u8([...range(0, n - 1).map((i): ListPiece => ({ name: `tqm${i}.ts` })), ...m.pieces.map((_, i): ListPiece => ({ name: `tm${i}.ts`, before: i === 0 ? ['#EXT-X-DISCONTINUITY'] : [] }))])
    const lists: Array<[string, string, string]> = [
      ['pieces twice as long', whole.list, plain(pairs, { seconds: 2 }).list],
      ['pieces half as long', plain(pairs, { seconds: 2 }).list, whole.list]
    ]
    void ad
    const files = { ...whole.files, ...plain(pairs).files }
    await right(
      each(lists, ([name, first, then], r) => {
        let starts = 1
        return { name, kind: one(m, whole), pauses: [Math.floor(r() * 400)], site: { ms: () => 200, files: { ...files, 'v.m3u8': () => (starts > 1 ? then : first) } }, between: () => void starts++ }
      })
    )
  }, 900_000)
  it('after a pause the site has another quality', async () => {
    const variant = (name: string, w: number, h: number, b: number): string => `#EXT-X-STREAM-INF:BANDWIDTH=${b},RESOLUTION=${w}x${h},CODECS="avc1.42c00b,mp4a.40.2"\n${name}\n`
    const low = `#EXTM3U\n${variant('low.m3u8', 160, 90, 200_000)}`
    const both = `${low}${variant('high.m3u8', 320, 180, 600_000)}`
    await right(
      each([[media.tm, media.tqm, true], [media.tm, media.tqm, false], [media.fm, media.fqm, true], [media.fm, media.fqm, false]] as Array<[Track, Track, boolean]>, ([t, q, better], r) => {
        let starts = 1
        const s: Site = { files: { ...plain(t).files, ...plain(q).files, 'high.m3u8': plain(t).list, 'low.m3u8': plain(q).list } }
        const kind: Kind = { site: s, list: 'm.m3u8', tracks: [t] }
        return {
          name: `${t.id}, the better one is ${better ? 'only there later' : 'gone later'}`,
          kind,
          // It goes on with the first one, and begins again when that is gone.
          like: { ...kind, tracks: [q] },
          pauses: [Math.floor(r() * 400)],
          site: { ms: () => 200, files: { ...s.files, 'm.m3u8': () => (starts > 1 === better ? both : low) } },
          between: () => void starts++
        }
      }, 2)
    )
  }, 900_000)

  void ALL
  void existsSync
  void two
})

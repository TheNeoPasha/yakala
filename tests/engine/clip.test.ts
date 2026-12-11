/**
 * A part of a video, the pure half: the index of a file and of a playlist, which pieces a part needs, the ffmpeg
 * command of the cut and what is wrong with a cut, subtitles, names, the saved state, yt-dlp's arguments and errors.
 * No programs, no network.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../../src/shared/constants'
import type { Settings } from '../../src/shared/types'
import { buildDownloadArgs, type DownloadArgsInput } from '../../src/main/engine/ytdlp/args'
import { chapterFile, cutArgs, faults, lacking, shiftCues, type Edge } from '../../src/main/engine/ytdlp/clip/cut'
import { clipFileName } from '../../src/main/engine/ytdlp/clip/name'
import { covering, readIndex, type FileIndex } from '../../src/main/engine/ytdlp/clip/pieces'
import { lengthOf, PART_TUNING, pieceKind, planPart, type Answer, type Ask, type PartPlan, type PlanInput } from '../../src/main/engine/ytdlp/clip/plan'
import { parseMediaPlaylist, shortPlaylist, type MediaPlaylist } from '../../src/main/engine/ytdlp/clip/playlist'
import { parseMediaState } from '../../src/main/engine/ytdlp/download'
import { mapPartError } from '../../src/main/engine/ytdlp/errors'
import { isOwnedName } from '../../src/main/engine/ytdlp/files'
import { buildChapters, buildMedia } from '../../src/main/engine/ytdlp/qualities'
import type { YtFormat, YtInfo } from '../../src/main/engine/ytdlp/types'

/** Always the same numbers, so that a failure can be repeated. */
const dice = (seed: number): (() => number) => () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648

/* ------------------------------------------------------------------ files with an index */

const u32 = (...n: number[]): Buffer => {
  const b = Buffer.alloc(n.length * 4)
  n.forEach((x, i) => b.writeUInt32BE(x, i * 4))
  return b
}
const box = (type: string, body: Buffer): Buffer => Buffer.concat([u32(body.length + 8), Buffer.from(type, 'latin1'), body])
/** An MP4 made of pieces: ftyp, moov, one sidx, then the pieces (only their sizes matter here). */
function indexedMp4(pieces: Array<[bytes: number, seconds: number]>, o: { v1?: boolean; first?: number; moov?: number } = {}): Buffer {
  const refs = pieces.flatMap(([bytes, s]) => [bytes, s * 1000, 0x90000000])
  // earliest presentation time (`first`), then the offset of the first piece
  const times = o.v1 ? u32(0, o.first ?? 0, 0, 0) : u32(o.first ?? 0, 0)
  const count = Buffer.alloc(4)
  count.writeUInt16BE(pieces.length, 2)
  const sidx = box('sidx', Buffer.concat([Buffer.from([o.v1 ? 1 : 0, 0, 0, 0]), u32(1, 1000), times, count, u32(...refs)]))
  return Buffer.concat([box('ftyp', Buffer.alloc(16)), box('moov', Buffer.alloc(o.moov ?? 700)), sidx])
}
const el = (id: string, body: Buffer): Buffer => {
  const size = Buffer.alloc(8)
  size.writeUInt32BE(0x01000000, 0)
  size.writeUInt32BE(body.length, 4)
  return Buffer.concat([Buffer.from(id, 'hex'), size, body])
}
/** A WebM with its Cues before the first Cluster. `cues`: [seconds, position in the Segment]. */
function indexedWebm(cues: Array<[number, number]>, total: number): { file: Buffer; clusters: number } {
  const info = el('1549a966', el('2ad7b1', u32(1_000_000)))
  const points = (base: number): Buffer => el('1c53bb6b', Buffer.concat(cues.map(([s, at]) => el('bb', Buffer.concat([el('b3', u32(s * 1000)), el('b7', Buffer.concat([el('f7', Buffer.from([1])), el('f1', u32(base + at))]))])))))
  const head = el('1a45dfa3', Buffer.from([0x42, 0x86, 0x81, 0x01]))
  const before = info.length + points(0).length
  const size = Buffer.alloc(8)
  size.writeUInt32BE(0x01000000, 0)
  size.writeUInt32BE(total, 4)
  const start = Buffer.concat([head, Buffer.from('18538067', 'hex'), size])
  return { file: Buffer.concat([start, info, points(before), Buffer.from('1f43b675', 'hex'), size]), clusters: start.length + before }
}

describe('the index at the front of a file', () => {
  it('MP4: sidx, both versions; the index itself is not part of the header', () => {
    for (const v1 of [false, true]) {
      const buf = indexedMp4([[1000, 5], [2000, 5], [500, 2]], { v1, first: 4000 })
      const i = readIndex(buf, 'mp4', 1e6) as FileIndex
      expect(i.headEnd).toBe(24 + 708 - 1)
      expect(i.pieces).toEqual([
        { start: buf.length, end: buf.length + 999, time: 0, duration: 5 },
        { start: buf.length + 1000, end: buf.length + 2999, time: 5, duration: 5 },
        { start: buf.length + 3000, end: buf.length + 3499, time: 10, duration: 2 }
      ])
    }
  })

  it('MP4: asks for more while the index is cut off, and knows files that have none', () => {
    const buf = indexedMp4([[1000, 5], [2000, 5]])
    expect(readIndex(buf.subarray(0, 60), 'mp4', 1e6)).toEqual({ need: 24 + 708 + 8 })
    expect(readIndex(buf.subarray(0, buf.length - 10), 'mp4', 1e6)).toEqual({ need: buf.length })
    expect(readIndex(Buffer.concat([box('ftyp', Buffer.alloc(16)), box('mdat', Buffer.alloc(50))]), 'mp4', 1e6)).toBeUndefined()
    // the tables of a whole video: no pieces follow
    expect(readIndex(Buffer.concat([box('ftyp', Buffer.alloc(16)), u32(5_000_000), Buffer.from('moov', 'latin1')]), 'mp4', 1e8)).toBeUndefined()
    // an index of indexes
    const nested = indexedMp4([[1000, 5]])
    nested.writeUInt32BE(0x80000000 + 1000, nested.length - 12)
    expect(readIndex(nested, 'mp4', 1e6)).toBeUndefined()
  })

  it('WebM: Cues before the first Cluster', () => {
    const cues: Array<[number, number]> = [[0, 0], [5, 1000], [10, 3000]]
    const { file, clusters } = indexedWebm(cues, 50_000)
    const i = readIndex(file, 'webm', 1e9) as FileIndex
    expect(i.headEnd).toBe(clusters - 1)
    expect(i.pieces.map((p) => [p.start - clusters, p.time, p.duration])).toEqual([[0, 0, 5], [1000, 5, 5], [3000, 10, Infinity]])
    expect(i.pieces[0].end).toBe(i.pieces[1].start - 1)
    expect(readIndex(file.subarray(0, 70), 'webm', 1e9)).toMatchObject({ need: expect.any(Number) })
    expect(readIndex(Buffer.from('not a webm file, whatever its name says'), 'webm', 1e9)).toBeUndefined()
  })

  it('a hostile one: never an exception, never a piece outside the file or before the one ahead of it', () => {
    const size = 60_000
    // pieces past the end of the file
    expect(readIndex(indexedMp4([[1000, 5], [2_000_000_000, 5]]), 'mp4', size)).toBeUndefined()
    const webm = indexedWebm([[0, 0], [5, 1000], [10, 3000]], 50_000).file
    const random = dice(7)
    let read = 0
    for (const [ext, good] of [['mp4', indexedMp4([[1000, 5], [2000, 5], [500, 2]])], ['mp4', indexedMp4([[1000, 5], [2000, 5]], { v1: true })], ['webm', webm]] as Array<[string, Buffer]>) {
      for (let n = 0; n < 4000; n++) {
        const b = Buffer.from(good)
        for (let k = 0; k <= random() * 4; k++) b[Math.floor(random() * b.length)] = random() < 0.4 ? 0xff : Math.floor(random() * 256)
        const i = readIndex(random() < 0.2 ? b.subarray(0, Math.floor(random() * b.length)) : b, ext, size)
        if (!i) continue
        if ('need' in i) {
          expect(Number.isSafeInteger(i.need)).toBe(true)
          continue
        }
        read++
        let after = i.headEnd
        for (const p of i.pieces) {
          if (!(p.start > after && p.end >= p.start && p.end < size && p.time >= 0 && p.duration >= 0)) throw new Error(`${ext} ${n}: ${JSON.stringify(p)} after ${after}`)
          after = p.end
        }
      }
    }
    expect(read).toBeGreaterThan(100)
  })

  it('which pieces a part needs', () => {
    const p = [0, 5, 10, 15].map((time) => ({ time, duration: 5 }))
    expect(covering(p, 6, 11)).toEqual([1, 2])
    expect(covering(p, 5, 10)).toEqual([1, 1])
    expect(covering(p, 0, 3)).toEqual([0, 0])
    expect(covering(p, 18, 999)).toEqual([3, 3])
    expect(covering(p, 20, 30)).toBeUndefined()
  })
})

/* ------------------------------------------------------------------ playlists */

describe('HLS media playlists', () => {
  const list = (...lines: string[]): string => ['#EXTM3U', '#EXT-X-VERSION:6', '#EXT-X-TARGETDURATION:6', ...lines].join('\n')

  it('shortened to the first segment and those of the part: absolute addresses, byte ranges with their offsets', () => {
    const p = parseMediaPlaylist(
      list('#EXT-X-MAP:URI="init.mp4"', ...[0, 1, 2, 3].flatMap((i) => ['#EXTINF:6.0,', `#EXT-X-BYTERANGE:100${i === 0 ? '@40' : ''}`, 'all.m4s?a=1&b=2']), '#EXT-X-ENDLIST'),
      'https://cdn.test/v/index.m3u8?token=x'
    ) as MediaPlaylist
    expect(p.segments.map((s) => [s.time, s.range])).toEqual([[0, '100@40'], [6, '100@140'], [12, '100@240'], [18, '100@340']])
    expect(shortPlaylist(p, [2, 2])).toBe(
      ['#EXTM3U', '#EXT-X-VERSION:6', '#EXT-X-TARGETDURATION:6', '#EXT-X-PLAYLIST-TYPE:VOD', '#EXT-X-MEDIA-SEQUENCE:0', '#EXT-X-MAP:URI="https://cdn.test/v/init.mp4"', '#EXTINF:6,', '#EXT-X-BYTERANGE:100@40', 'https://cdn.test/v/all.m4s?a=1&b=2', '#EXTINF:6,', '#EXT-X-BYTERANGE:100@240', 'https://cdn.test/v/all.m4s?a=1&b=2', '#EXT-X-ENDLIST', ''].join('\n')
    )
    // the part begins with the first segment: it is there once
    expect(shortPlaylist(p, [0, 1]).match(/#EXTINF/g)).toHaveLength(2)
  })

  it('AES-128 without an IV: the IV is the segment’s own number, written out', () => {
    const p = parseMediaPlaylist(list('#EXT-X-MEDIA-SEQUENCE:7', '#EXT-X-KEY:METHOD=AES-128,URI="k.bin"', '#EXTINF:6,', 'a.ts', '#EXTINF:6,', 'b.ts', '#EXTINF:6,', 'c.ts', '#EXT-X-ENDLIST'), 'https://cdn.test/v/i.m3u8') as MediaPlaylist
    const keys = shortPlaylist(p, [2, 2]).split('\n').filter((l) => l.startsWith('#EXT-X-KEY'))
    expect(keys).toEqual(['07', '09'].map((n) => `#EXT-X-KEY:METHOD=AES-128,URI="https://cdn.test/v/k.bin",IV=0x${n.padStart(32, '0')}`))
  })

  it('a header is encrypted with the key line before it, and only with that one', () => {
    const key = '#EXT-X-KEY:METHOD=AES-128,URI="https://cdn.test/k",IV=0x01'
    const order = (...lines: string[]): string[] => shortPlaylist(parseMediaPlaylist(list(...lines, '#EXTINF:6,', 'a', '#EXTINF:6,', 'b', '#EXT-X-ENDLIST'), 'https://cdn.test/i') as MediaPlaylist, [1, 1]).split('\n').filter((l) => /KEY|MAP|^http/.test(l))
    const map = '#EXT-X-MAP:URI="https://cdn.test/init"'
    expect(order(key, '#EXT-X-MAP:URI="init"')).toEqual([key, map, 'https://cdn.test/a', 'https://cdn.test/b'])
    expect(order('#EXT-X-MAP:URI="init"', key)).toEqual([map, key, 'https://cdn.test/a', 'https://cdn.test/b'])
    expect(order(key, '#EXT-X-MAP:URI="init"', '#EXT-X-KEY:METHOD=NONE')).toEqual([key, map, '#EXT-X-KEY:METHOD=NONE', 'https://cdn.test/a', 'https://cdn.test/b'])
  })

  it('those that cannot be shortened', () => {
    const at = 'https://cdn.test/i.m3u8'
    const one = (...lines: string[]) => parseMediaPlaylist(list(...lines, '#EXT-X-ENDLIST'), at)
    expect(one('#EXTINF:6,', 'a.ts', '#EXT-X-DISCONTINUITY', '#EXTINF:6,', 'b.ts')).toBe('discontinuity')
    expect(parseMediaPlaylist(list('#EXTINF:6,', 'a.ts'), at)).toBe('live')
    expect(one('#EXT-X-MAP:URI="a"', '#EXTINF:6,', 'a', '#EXT-X-MAP:URI="b"', '#EXTINF:6,', 'b')).toBe('other')
    expect(parseMediaPlaylist('<html>', at)).toBe('other')
    // encryption that yt-dlp leaves to ffmpeg, and advertisements that it leaves out by their markers
    expect(one('#EXT-X-KEY:METHOD=SAMPLE-AES,URI="k"', '#EXTINF:6,', 'a')).toBe('other')
    expect(one('#EXTINF:6,', 'a', '#UPLYNK-SEGMENT:x,ad', '#EXTINF:6,', 'b')).toBe('other')
    // one before the first segment changes nothing
    expect(typeof one('#EXT-X-DISCONTINUITY', '#EXTINF:6,', 'a.ts')).toBe('object')
  })

  it('a hostile one: no address of this computer, no numbers that make no sense, no endless list', () => {
    const at = 'https://cdn.test/i.m3u8'
    const one = (...lines: string[]) => parseMediaPlaylist(list(...lines, '#EXT-X-ENDLIST'), at)
    for (const url of ['file:///C:/Windows/win.ini', 'data:video/mp2t;base64,AAAA', 'ftp://x/y', 'http://']) expect(one('#EXTINF:6,', url), url).toBe('other')
    expect(one('#EXT-X-KEY:METHOD=AES-128,URI="file:///C:/k"', '#EXTINF:6,', 'a')).toBe('other')
    expect(one('#EXT-X-MAP:URI="file:///C:/k"', '#EXTINF:6,', 'a')).toBe('other')
    for (const n of ['-5', '1e9', 'NaN', '']) expect(one(`#EXTINF:${n},`, 'a'), n).toBe('other')
    expect(one('a.ts')).toBe('other')
    for (const r of ['0', '-4@0', 'x', '99999999999999999999']) expect(one('#EXTINF:6,', `#EXT-X-BYTERANGE:${r}`, 'a'), r).toBe('other')
    expect(parseMediaPlaylist(`#EXTM3U\n${'#EXTINF:1,\na\n'.repeat(200_001)}#EXT-X-ENDLIST`, at)).toBe('other')
    // a line break cannot be smuggled in: what is written out is one line each
    const p = one('#EXT-X-MAP:URI="a\r#EXT-X-KEY:x"', '#EXTINF:6,', 'b') as MediaPlaylist | string
    if (typeof p !== 'string') expect(shortPlaylist(p, [0, 0]).split('\n').filter((l) => l.startsWith('#EXT-X-KEY'))).toEqual([])
  })
})

/* ------------------------------------------------------------------ the plan */

const MB = 1_000_000
/** 10 minutes, pieces of 5 s (picture, 1 MB each) and 10 s (sound, 160 kB each). */
const videoFile = indexedMp4(Array.from({ length: 120 }, () => [MB, 5] as [number, number]))
const soundFile = indexedMp4(Array.from({ length: 60 }, () => [160_000, 10] as [number, number]))
const youtube = (): YtInfo => ({
  id: 'v',
  extractor_key: 'Youtube',
  duration: 600,
  formats: [
    { format_id: '140', ext: 'm4a', protocol: 'https', container: 'm4a_dash', vcodec: 'none', acodec: 'mp4a.40.2', filesize: soundFile.length + 60 * 160_000, url: 'https://v.test/a?id=1', available_at: 1_790_000_000 },
    { format_id: '137', ext: 'mp4', protocol: 'http_dash_segments', container: 'mp4_dash', vcodec: 'avc1', acodec: 'none', filesize: videoFile.length + 120 * MB, url: 'https://v.test/v?id=1', fragments: [{ url: 'x' }] }
  ],
  requested_formats: [{}],
  requested_downloads: [{}]
} as unknown as YtInfo)

/** What the site answers: the front of each file (or `say`), and how often it was asked. */
const site = (say?: (a: Ask) => Answer): { read: PlanInput['read']; asked: Ask[][] } => {
  const asked: Ask[][] = []
  return {
    asked,
    async read(asks) {
      asked.push([...asks])
      return asks.map((a) => (say ? say(a) : { body: (a.url.includes('/a?') ? soundFile : videoFile).subarray(0, a.bytes), url: a.url }))
    }
  }
}
const plan = async (i: Partial<PlanInput>) => planPart({ json: youtube(), ids: ['137', '140'], clip: { start: 84, end: 114 }, tuning: PART_TUNING, read: site().read, ...i })
const part = async (i: Partial<PlanInput>): Promise<PartPlan> => {
  const r = await plan(i)
  if (!('part' in r)) throw new Error(r.whole)
  return r.part
}
const urlsOf = (f: YtFormat | undefined): string[] => (f?.fragments as Array<{ url: string }>).map((x) => x.url)
/** The bytes a format asks for, as runs. */
const spans = (f: YtFormat | undefined): Array<[number, number]> => {
  const out: Array<[number, number]> = []
  for (const u of urlsOf(f)) {
    const [a, b] = /range=(\d+)-(\d+)$/.exec(u)!.slice(1).map(Number)
    const l = out[out.length - 1]
    if (l && l[1] === a - 1) l[1] = b
    else out.push([a, b])
  }
  return out
}

describe('what is fetched for a part', () => {
  it('YouTube: header, first piece and the part’s pieces of each format, as ranges in the address', async () => {
    const s = site()
    const p = await part({ read: s.read })
    // both fronts in one go, 64 KiB and 8 bytes for each second, not before YouTube hands the file out
    expect(s.asked).toEqual([
      [
        { url: 'https://v.test/v?id=1&range=0-70335', headers: undefined, availableAt: undefined, bytes: 70336 },
        { url: 'https://v.test/a?id=1&range=0-70335', headers: undefined, availableAt: 1_790_000_000, bytes: 70336 }
      ]
    ])
    const [v, a] = [videoFile.length, soundFile.length]
    const f = p.info.formats?.[0] as YtFormat
    expect(f).toMatchObject({ format_id: '137', protocol: 'http_dash_segments', filesize: 732 + 8 * MB })
    expect(urlsOf(f)[0]).toBe('https://v.test/v?id=1&range=0-731')
    expect(spans(f)).toEqual([[0, 731], [v, v + MB - 1], [v + 16 * MB, v + 23 * MB - 1]])
    // the sound from where the picture’s first piece begins
    expect(spans(p.info.formats?.[1])).toEqual([[0, 731], [a, a + 160_000 - 1], [a + 8 * 160_000, a + 12 * 160_000 - 1]])
    expect(p).toMatchObject({ ids: ['137', '140'], hls: false, holes: { gap: [5, 80], more: ['video', 'audio'] }, bytes: 732 * 2 + 8 * MB + 5 * 160_000 })
    expect(p.info).not.toHaveProperty('requested_formats')
    expect(p.info).not.toHaveProperty('requested_downloads')
  })

  it('the same bytes after a new look at the page are recognised, others are not', async () => {
    const { what } = await part({})
    const moved = youtube()
    for (const f of moved.formats as YtFormat[]) f.url = `${f.url}&sig=new`
    expect((await part({ json: moved })).what).toBe(what)
    // another file by now (its size), another part, another format
    const other = youtube()
    const longer = indexedMp4(Array.from({ length: 121 }, () => [MB, 5] as [number, number]))
    ;(other.formats as YtFormat[])[1].filesize = longer.length + 121 * MB
    const read = site((a) => ({ body: (a.url.includes('/a?') ? soundFile : longer).subarray(0, a.bytes), url: a.url })).read
    expect((await part({ json: other, read })).what).not.toBe(what)
    expect((await part({ clip: { start: 84, end: 116 } })).what).not.toBe(what)
    expect((await part({ ids: ['137'] })).what).not.toBe(what)
  })

  it('some seconds more on both sides when the pieces did not have the part', async () => {
    const at = videoFile.length
    expect(spans((await part({ margin: 12 })).info.formats?.[0]).at(-1)).toEqual([at + 14 * MB, at + 26 * MB - 1])
    expect((await part({ margin: 12 })).holes.gap).toEqual([5, 70])
    // nothing before the beginning, nothing after the end
    expect((await part({ clip: { start: 3, end: 20 }, margin: 12 })).holes).toEqual({ more: ['video', 'audio'] })
    expect((await part({ clip: { start: 500, end: 595 }, margin: 12 })).holes.more).toEqual([])
  })

  it('to the end, and past it', async () => {
    const end = async (clip: { start: number; end?: number }) => spans((await part({ clip })).info.formats?.[0]).at(-1)![1]
    expect(await end({ start: 500 })).toBe(videoFile.length + 120 * MB - 1)
    expect(await end({ start: 500, end: 9999 })).toBe(videoFile.length + 120 * MB - 1)
  })

  it('sound that is over before the part begins: its last piece, so that the file has a sound track', async () => {
    const json = youtube()
    const short = indexedMp4([[160_000, 10], [160_000, 10], [160_000, 10]])
    ;(json.formats as YtFormat[])[0].filesize = short.length + 480_000
    const read = site((a) => ({ body: (a.url.includes('/a?') ? short : videoFile).subarray(0, a.bytes), url: a.url })).read
    const p = await part({ json, read })
    expect(spans(p.info.formats?.[1])).toEqual([[0, 731], [short.length, short.length + 159_999], [short.length + 320_000, short.length + 479_999]])
    expect(p.holes.more).toEqual(['video'])
  })

  it('ten hours: the index is read in the first go, and a longer one in a second', async () => {
    const n = 7200
    const long = indexedMp4(Array.from({ length: n }, () => [MB, 5] as [number, number]))
    const json = { id: 'l', extractor_key: 'Youtube', duration: n * 5, formats: [{ format_id: '137', ext: 'mp4', protocol: 'https', container: 'mp4_dash', vcodec: 'avc1', acodec: 'none', filesize: long.length + n * MB, url: 'https://v.test/v?id=1' }] } as unknown as YtInfo
    const answer = (file: Buffer) => site((a) => ({ body: file.subarray(0, a.bytes), url: a.url }))
    const s = answer(long)
    const p = await part({ json, ids: ['137'], clip: { start: 30_000, end: 30_060 }, read: s.read })
    expect(s.asked).toHaveLength(1)
    expect(spans(p.info.formats?.[0]).at(-1)).toEqual([long.length + 6000 * MB, long.length + 6012 * MB - 1])
    const dense = indexedMp4(Array.from({ length: 36_000 }, () => [200_000, 1] as [number, number]))
    const t = answer(dense)
    await part({ json: { ...json, formats: [{ ...json.formats![0], filesize: dense.length + 36_000 * 200_000 }] } as YtInfo, ids: ['137'], clip: { start: 30_000, end: 30_060 }, read: t.read })
    expect(t.asked.map((x) => x[0].bytes)).toEqual([65_536 + 8 * 36_000, 2 * (65_536 + 8 * 36_000)])
  })

  it('the whole instead, and why', async () => {
    const why = async (i: Partial<PlanInput>, change?: (j: YtInfo) => void) => {
      const json = youtube()
      change?.(json)
      const r = await plan({ json, ...i })
      return 'whole' in r ? r.whole : 'part'
    }
    const fs = (j: YtInfo): YtFormat[] => j.formats as YtFormat[]
    expect(await plan({ clip: { start: 10, end: 600 } })).toEqual({ whole: expect.stringMatching(/hardly more than the part/), asked: true })
    // …but not when it has been begun in pieces
    expect(await why({ clip: { start: 10, end: 600 }, going: true })).toBe('part')
    expect(await why({ ids: ['137', '999'] })).toMatch(/not listed/)
    expect(await why({ ids: ['HD 720+1', '140'] }, (j) => (fs(j)[1].format_id = 'HD 720+1'))).toMatch(/cannot name/)
    expect(await why({}, (j) => delete (j as { duration?: number }).duration)).toMatch(/length is not known/)
    expect(await why({}, (j) => (fs(j)[1].container = undefined))).toMatch(/only as a whole/)
    expect(await why({}, (j) => (fs(j)[1].protocol = 'm3u8'))).toMatch(/only as a whole/)
    expect(await why({ read: site(() => ({ body: Buffer.concat([box('ftyp', Buffer.alloc(16)), box('mdat', Buffer.alloc(90))]), url: 'x' })).read })).toMatch(/no index/)
    expect(await why({ read: site(() => ({ body: videoFile.subarray(0, 100), url: 'x' })).read })).toMatch(/not at the front/)
    expect(await why({ clip: { start: 700 } })).toMatch(/no piece covers/)
    // the network's own errors pass through
    await expect(plan({ read: async () => { throw new Error('offline') } })).rejects.toThrow('offline')
  })

  it('another site’s single indexed files: Range headers, through yt-dlp’s HLS downloader', async () => {
    const json = youtube()
    json.extractor_key = 'Facebook'
    for (const f of json.formats as YtFormat[]) Object.assign(f, { protocol: 'https', container: undefined, fragments: undefined, filesize: undefined, http_headers: { Referer: 'https://x.test/' } })
    const s = site()
    const p = await part({ json, read: s.read })
    expect(s.asked[0][0]).toMatchObject({ url: 'https://v.test/v?id=1', headers: { Referer: 'https://x.test/', Range: 'bytes=0-70335' }, bytes: 70336 })
    const f = p.info.formats?.[0] as YtFormat
    expect(f.protocol).toBe('m3u8_native')
    expect(f.hls_media_playlist_data).toContain('#EXT-X-BYTERANGE:732@0\nhttps://v.test/v?id=1\n')
    expect(f.http_headers).toEqual({ Referer: 'https://x.test/' })
    // a server without ranges would send the whole file for every piece
    expect(await plan({ json, read: site(() => undefined).read })).toEqual({ whole: expect.stringMatching(/only whole files/) })
  })

  it('DASH: the header, the first fragment and the part’s; the length from the fragments', async () => {
    const fragments = [{ url: 'init' }, ...Array.from({ length: 60 }, (_x, i) => ({ url: `f${i}`, duration: 10 }))]
    const json = { id: 'd', extractor_key: 'Generic', formats: [{ format_id: 'v', ext: 'mp4', protocol: 'http_dash_segments', vcodec: 'avc1', acodec: 'mp4a', tbr: 2000, fragments }] } as unknown as YtInfo
    expect(lengthOf(json)).toBe(600)
    const s = site()
    const p = await part({ json, ids: ['v'], read: s.read })
    expect(s.asked).toEqual([])
    expect(urlsOf(p.info.formats?.[0])).toEqual(['init', 'f0', 'f8', 'f9', 'f10', 'f11'])
    expect(p).toMatchObject({ hls: false, holes: { gap: [10, 80], more: ['video', 'audio'] } })
    // another header on the way (a second period): its pieces need that one, so the whole
    const two = structuredClone(json)
    ;(two.formats as YtFormat[])[0].fragments = [...fragments.slice(0, 30), { url: 'init2' }, ...fragments.slice(30)] as YtFormat['fragments']
    expect(await plan({ json: two, ids: ['v'] })).toMatchObject({ whole: expect.stringMatching(/only as a whole/) })
  })

  it('HLS: the playlist shortened and handed over; a running or patched-together one is fetched whole', async () => {
    const text = ['#EXTM3U', ...Array.from({ length: 100 }, (_x, i) => `#EXTINF:6,\ns${i}.ts`), '#EXT-X-ENDLIST'].join('\n')
    const json = { id: 'h', extractor_key: 'Generic', duration: 600, formats: [{ format_id: '0', ext: 'mp4', protocol: 'm3u8_native', url: 'https://cdn.test/i.m3u8', tbr: 2000 }] } as unknown as YtInfo
    // the addresses in it count from where it really came from
    const say = (body: string) => site(() => ({ body: Buffer.from(body), url: 'https://cdn2.test/i.m3u8' })).read
    const p = await part({ json, ids: ['0'], read: say(text) })
    expect((p.info.formats?.[0] as YtFormat).hls_media_playlist_data!.match(/^https.*$/gm)).toEqual([0, 14, 15, 16, 17, 18].map((i) => `https://cdn2.test/s${i}.ts`))
    expect(p).toMatchObject({ hls: true, holes: { gap: [6, 84], more: ['video', 'audio'] } })
    expect(await plan({ json, ids: ['0'], read: say(text.replace('s50.ts', 's50.ts\n#EXT-X-DISCONTINUITY')) })).toMatchObject({ whole: expect.stringMatching(/start anew/) })
    expect(await plan({ json, ids: ['0'], read: say(text.replace('#EXT-X-ENDLIST', '')) })).toMatchObject({ whole: expect.stringMatching(/still running/) })
  })

  it.each([
    // Pieces of raw sound have no times: with a gap in it, it would be played too early.
    ['a1.aac', 'none', undefined, 'all'],
    ['a1.128.mp3?Policy=x', 'none', undefined, 'all'],
    ['a1.ac3', 'none', undefined, 'all'],
    // Nobody knows what these are.
    ['piece/1?s=.ts', 'none', undefined, 'all'],
    // A bare playlist does not say that it has no picture.
    ['a1.mp3', undefined, undefined, 'all'],
    ['a1.ts', 'none', undefined, 'some'],
    ['a1.TS?x=.aac', 'none', undefined, 'some'],
    ['a1.m4s', 'none', '#EXT-X-MAP:URI="head.mp4"', 'some'],
    ['piece/1', 'avc1', undefined, 'some'],
    ['a1.jpg', undefined, undefined, 'some']
  ] as const)('HLS pieces like %s (picture: %s): which are fetched', async (name, vcodec, map, which) => {
    const text = ['#EXTM3U', ...(map ? [map] : []), ...Array.from({ length: 100 }, (_x, i) => `#EXTINF:6,\n${name.replace('1', String(i + 1))}`), '#EXT-X-ENDLIST'].join('\n')
    const json = { id: 'h', extractor_key: 'Generic', duration: 600, formats: [{ format_id: '0', ext: 'mp4', protocol: 'm3u8_native', url: 'https://cdn.test/i.m3u8', tbr: 2000, vcodec }] } as unknown as YtInfo
    const p = await part({ json, ids: ['0'], read: site(() => ({ body: Buffer.from(text), url: 'https://cdn.test/i.m3u8' })).read })
    expect((p.info.formats?.[0] as YtFormat).hls_media_playlist_data!.match(/^https.*$/gm)).toHaveLength(which === 'all' ? 100 : 6)
    expect(p.holes).toEqual(which === 'all' ? { more: [] } : { gap: [6, 84], more: vcodec === 'none' ? ['audio'] : ['video', 'audio'] })
  })

  it('nothing of it asks the network itself: that is yt-dlp’s, with its proxy and its cookies', () => {
    const dir = join(__dirname, '..', '..', 'src', 'main', 'engine', 'ytdlp')
    const files = [...readdirSync(join(dir, 'clip')).map((f) => join(dir, 'clip', f)), join(dir, 'download.ts')]
    expect(files.length).toBeGreaterThan(6)
    for (const f of files) expect(readFileSync(f, 'utf8'), f).not.toMatch(/http\/(?:net|fetcher|probe)\b|Dispatcher|undici|node:(?:https?|net|tls)'|\bfetch\(|from 'electron'/)
  })
})

/* ------------------------------------------------------------------ the cut */

describe('the cut', () => {
  const av = [{ index: 0, codec_type: 'video' }, { index: 1, codec_type: 'audio' }]
  const tail = (a: string[]): string => a.join(' ').replace('-hide_banner -loglevel error -nostdin -y ', '')

  it('picture from its keyframe, sound and subtitles from the same moment, nothing re-encoded', () => {
    const c = cutArgs({ input: 'in.mp4', temp: 'out.mp4', start: 84, end: 114, video: 0, key: 79.5, next: 85, streams: av })
    expect(c.key).toBe(79.5)
    expect(tail(c.args)).toBe(
      '-itsoffset 0.5 -ss 80 -i in.mp4 -ss 79.5 -i in.mp4 -map 0:0 -map 1:a? -map 1:s? -map_metadata 0 -map_chapters -1 -t 34.5 -c copy -copypriorss:a 0 -copypriorss:s 0 -movflags +faststart out.mp4'
    )
    expect(c.args.filter((_a, i) => c.args[i - 1]?.startsWith('-c')).every((a) => a === 'copy' || a === '0')).toBe(true)
  })

  it('close keyframes: the seek lands between them; to the end: no length; MKV: no MP4 flags', () => {
    const c = cutArgs({ input: 'in.mkv', temp: 'out.mkv', start: 84, video: 0, key: 84, next: 84.4, streams: av, chapters: 'out.info' })
    expect(tail(c.args)).toBe('-itsoffset 0.2 -ss 84.2 -i in.mkv -ss 84 -i in.mkv -f ffmetadata -i out.info -map 0:0 -map 1:a? -map 1:s? -map_metadata 0 -map_chapters 2 -c copy -copypriorss:a 0 -copypriorss:s 0 out.mkv')
  })

  it('an MKV’s cover is attached again', () => {
    const c = cutArgs({ input: 'in.mkv', temp: 'out.mkv', start: 84, end: 90, video: 0, key: 80, next: 85, streams: av, cover: { file: 'c.jpg', type: 'image/jpeg', name: 'cover.jpg' } })
    expect(tail(c.args)).toContain('-attach c.jpg -metadata:s:t mimetype=image/jpeg -metadata:s:t filename=cover.jpg out.mkv')
  })

  it('sound only: exactly where asked, with its cover; FLAC is written anew, which loses nothing', () => {
    const streams = [{ index: 0, codec_type: 'audio' }, { index: 1, codec_type: 'video', disposition: { attached_pic: 1 } }]
    const c = cutArgs({ input: 'in.m4a', temp: 'out.m4a', start: 84.5, end: 114, streams })
    expect(c.key).toBe(84.5)
    expect(tail(c.args)).toBe('-ss 84.5 -i in.m4a -i in.m4a -map 0:a -map 1:1 -disposition:v:0 attached_pic -map_metadata 0 -map_chapters -1 -t 29.5 -c copy -copypriorss:a 0 -movflags +faststart out.m4a')
    expect(tail(cutArgs({ input: 'in.flac', temp: 'out.flac', start: 0, streams }).args)).toBe('-ss 0 -i in.flac -i in.flac -map 0:a -map 1:1 -disposition:v:0 attached_pic -map_metadata 0 -map_chapters -1 -c copy -c:a flac out.flac')
  })

  it('the part’s chapters: moved, trimmed, none that is a blink long; one alone says nothing', () => {
    const c = [{ start: 0, end: 30, title: 'Giriş' }, { start: 30, end: 50, title: 'a=b; #1' }, { start: 50, end: 80, title: 'Son' }]
    const read = (text: string | undefined) => [...(text ?? '').matchAll(/START=(\d+)\nEND=(\d+)\ntitle=(.*)/g)].map((m) => [Number(m[1]), Number(m[2]), m[3]])
    expect(read(chapterFile(c, 30, 60))).toEqual([[0, 20000, 'a\\=b\\; \\#1'], [20000, 30000, 'Son']])
    // the keyframe is 0.2 s before the chapter
    expect(read(chapterFile(c, 29.8, 60))).toEqual([[0, 20200, 'a\\=b\\; \\#1'], [20200, 30200, 'Son']])
    expect(read(chapterFile(c, 25, undefined)).map((x) => x.slice(0, 2))).toEqual([[0, 5000], [5000, 25000], [25000, 55000]])
    expect(chapterFile(c, 32, 45)).toBeUndefined()
    expect(chapterFile(c, 30, 50.2)).toBeUndefined()
    expect(chapterFile([], 0, 5)).toBeUndefined()
    expect(chapterFile(c, 30, 60)).toMatch(/^;FFMETADATA1\n\[CHAPTER\]\nTIMEBASE=1\/1000\n/)
    // a title cannot become a chapter of its own
    const evil = chapterFile([{ start: 0, end: 10, title: 'a\n[CHAPTER]\nSTART=1' }, { start: 10, end: 20, title: 'b' }], 0, 20) as string
    expect(evil).toContain('title=a\\\n[CHAPTER]\\\nSTART\\=1\n')
  })

  it('subtitles next to the video begin with it', () => {
    const srt = `${String.fromCharCode(0xfeff)}1\r\n00:01:15,000 --> 00:01:19,000\r\nönce\r\n\r\n2\r\n00:01:19,000 --> 00:01:21,000\r\nbaşta\r\n\r\n3\r\n00:01:50,000 --> 00:01:58,000\r\niki\r\nsatır\r\n\r\n4\r\n00:02:00,000 --> 00:02:01,000\r\nsonra\r\n`
    expect(shiftCues(srt, 79.5, 114, 'srt')).toBe('1\n00:00:00,000 --> 00:00:01,500\nbaşta\n\n2\n00:00:30,500 --> 00:00:34,500\niki\nsatır\n')
    expect(shiftCues('WEBVTT\n\nNOTE x\n\na\n01:20.000 --> 01:21.500 align:start\nmerhaba', 80, undefined, 'vtt')).toBe('WEBVTT\n\nNOTE x\n\na\n00:00:00.000 --> 00:00:01.500 align:start\nmerhaba\n')
    expect(shiftCues(srt, 300, undefined, 'srt')).toBe('')
  })
})

describe('what is wrong with a cut, in numbers', () => {
  const video = (first: number, last: number, more: Partial<Edge> = {}): Edge => ({ kind: 'video', codec: 'h264', first, last, end: last + 0.033, packet: 0.033, head: { at: first, key: true, hidden: false }, ...more })
  const sound = (first: number | undefined, last?: number, more: Partial<Edge> = {}): Edge => ({ kind: 'audio', codec: 'aac', first, last, end: last === undefined ? undefined : last + 0.021, packet: 0.021, ...more })
  // the stretch from the keyframe at 80 to 114 in the video, and the same cut out
  const source = [video(80, 113.97), sound(80.01, 113.98)]
  const right = [video(0, 33.97), sound(0.01, 33.98)]

  it('nothing with a right one, also where the video itself is not tidy', () => {
    expect(faults(source, right, 80)).toEqual([])
    // sound that begins later than the picture, or is over before the part is: as far off as in the video
    expect(faults([video(80, 113.97), sound(88, 95)], [video(0, 33.97), sound(8, 15)], 80)).toEqual([])
    expect(faults([video(80, 113.97), sound(undefined)], [video(0, 33.97)], 80)).toEqual([])
    // pictures that follow the keyframe and are shown before it (HEVC): those are at 0, the keyframe a little later
    expect(faults(source, [video(0, 34.07, { head: { at: 0.1, key: true, hidden: false } }), sound(0.11, 34.08)], 80)).toEqual([])
    // long packets: an Opus file with a packet of 0.12 s
    expect(faults([sound(80.05, 113.9, { packet: 0.12 })], [sound(0.16, 34, { packet: 0.12 })], 80)).toEqual([])
    // subtitles come when they come
    expect(faults([...source, { kind: 'subtitle', codec: 'subrip', first: 83, last: 110, packet: 2 }], [...right, { kind: 'subtitle', codec: 'subrip', first: 2, last: 30, packet: 2 }], 80)).toEqual([])
  })

  it('a picture that does not begin with its keyframe at 0, or is too long or too short', () => {
    expect(faults(source, [right[1]], 80)).toEqual(['the picture is missing'])
    expect(faults(source, [video(0, 33.97, { head: { at: 0, key: false, hidden: false } }), right[1]], 80)).toEqual(['the picture begins with no keyframe'])
    expect(faults(source, [video(0, 33.97, { head: { at: 0, key: true, hidden: true } }), right[1]], 80)).toEqual(['the picture begins with a hidden keyframe'])
    expect(faults(source, [video(0.5, 34.47), sound(0.51, 34.48)], 80)).toEqual(['the picture begins at 0.5 s instead of 0'])
    expect(faults(source, [video(0, 31), right[1]], 80)).toEqual(['the last picture is at 31 s instead of 33.97 s'])
    expect(faults(source, [video(0, 36), right[1]], 80)).toEqual(['the last picture is at 36 s instead of 33.97 s'])
  })

  it('sound in another place, too short, missing, or another one', () => {
    expect(faults(source, [right[0], sound(0.31, 34.28)], 80)).toEqual(['sound (aac): 0.31 s to 34.28 s instead of 0.01 s to 33.98 s'])
    expect(faults(source, [right[0], sound(0.01, 33.6)], 80)).toEqual(['sound (aac): 0.01 s to 33.6 s instead of 0.01 s to 33.98 s'])
    expect(faults(source, [right[0]], 80)).toEqual(['sound (aac): missing instead of 0.01 s to 33.98 s'])
    expect(faults(source, [right[0], sound(0.01, 33.98, { codec: 'ac3' })], 80)).toEqual(['sound (aac): missing instead of 0.01 s to 33.98 s'])
    // two languages: each of them, in any order
    const two = [video(80, 113.97), sound(80.01, 113.98), sound(90, 113.98)]
    expect(faults(two, [right[0], sound(10, 33.98), sound(0.01, 33.98)], 80)).toEqual([])
    expect(faults(two, [right[0], sound(0.01, 33.98)], 80)).toEqual(['sound (aac): missing instead of 10 s to 33.98 s'])
    expect(faults([...source, { kind: 'subtitle', codec: 'subrip', first: 83, last: 110, packet: 2 }], right, 80)).toEqual([expect.stringMatching(/^subtitles \(subrip\): missing/)])
  })

  it('pieces that do not have all of the part ask for more of them, the video’s own end does not', () => {
    const holes = { gap: [5, 75] as [number, number], more: ['video', 'audio'] as Array<'video' | 'audio'> }
    expect(lacking(source, holes, 80, 114)).toBeUndefined()
    expect(lacking([video(80, 110), sound(80, 113.98)], holes, 80, 114)).toBe('the picture ends at 110.033 s instead of 114 s')
    expect(lacking([video(80, 113.97), sound(80, 110)], holes, 80, 114)).toBe('the sound ends at 110.021 s instead of 114 s')
    expect(lacking([video(80, 113.97), sound(84, 113.98)], holes, 80, 114)).toBe('the sound begins at 84 s instead of 80 s')
    expect(lacking([video(80, 113.97), sound(undefined)], holes, 80, 114)).toBe('the sound begins at nothing instead of 80 s')
    // all of its last piece is there: it is over, not missing
    expect(lacking([video(80, 110), sound(80, 109)], { ...holes, more: [] }, 80, 114)).toBeUndefined()
    expect(lacking([video(80, 113.97), sound(undefined)], { ...holes, more: ['video'] }, 80, 114)).toBeUndefined()
    // from the beginning there is no gap the sound could lie in
    expect(lacking([video(0, 9.97), sound(3, 9.98)], { more: holes.more }, 0, 10)).toBeUndefined()
  })
})

/* ------------------------------------------------------------------ names, state, arguments, errors */

describe('files and state', () => {
  it('names', () => {
    expect(clipFileName('Başlık: deneme', { start: 80, end: 110 }, 754, 150)).toBe('Başlık - deneme (1.20-1.50)')
    expect(clipFileName('Başlık', { start: 80 }, 3723.4, 150)).toBe('Başlık (1.20-1.02.03)')
    expect(clipFileName('Başlık', { start: 80 }, undefined, 150)).toBe('Başlık (1.20)')
    expect(clipFileName('Başlık', { start: 80, end: 110, chapter: 'Yemek: tarif / 2' }, 754, 150)).toBe('Başlık - Yemek - tarif - 2')
    const long = clipFileName('x'.repeat(300), { start: 80, end: 110 }, 754, 100)
    expect(long).toHaveLength(100)
    expect(long.endsWith(' (1.20-1.50)')).toBe(true)
  })

  it('names in a deep folder: what makes the part another file is never cut off', () => {
    for (const max of [35, 40, 60, 120]) {
      const a = clipFileName('Uzun bir başlık, çok uzun '.repeat(9), { start: 80, end: 110, chapter: 'Birinci bölüm, o da uzun '.repeat(9) }, 754, max)
      expect(a.length, String(max)).toBeLessThanOrEqual(max)
      expect(a).toMatch(/^Uzun bir.* - Birinci bö/)
      expect(clipFileName('x'.repeat(300), { start: 36_000.123, end: 43_200.456 }, 90_000, max)).toMatch(/^x{7,} \(10\.00\.00,123-12\.00\.00,456\)$/)
    }
    // a title made of signs, a title that is a device of Windows
    expect(clipFileName('Başlık', { start: 80, end: 110, chapter: '???' }, 754, 150)).toBe('Başlık (1.20-1.50)')
    expect(clipFileName('a', { start: 80, end: 110, chapter: '..\\..\\Windows\\x' }, 754, 150)).toBe('a - -..-Windows-x')
  })

  it('every file of a running part is recognised as its own, nothing else', () => {
    const w = 'Başlık (1.20-1.50).yakala-3f9c2a'
    const own = ['f137.mp4', 'f137.mp4.part', 'f137.mp4.part-Frag12.part', 'f137.mp4.ytdl', 'f140.m4a', 'mp4', 'temp.mp4', 'temp.temp.mp4', 'temp.info', 'temp.jpg', 'tr.srt', 'temp.tr.srt']
    for (const n of own) expect(isOwnedName(`${w}.${n}`, w), n).toBe(true)
    // the finished file, the same part once more, somebody's own files
    for (const n of ['Başlık (1.20-1.50).mp4', 'Başlık (1.20-1.50).tr.srt', 'Başlık.mp4', 'Başlık (1.20-1.50).yakala-3f9c2b.mp4', w, `${w}0.mp4`]) expect(isOwnedName(n, w), n).toBe(false)
  })

  it('the saved state of a part is checked like the rest of it', () => {
    const w = 'b.yakala-3f9c2a'
    const state = { v: 1, engine: 'ytdlp', outputDir: 'C:\\x', base: 'b', work: w, selector: '137+140/b', createdAt: 1 }
    const of = (part: unknown) => parseMediaState({ ...state, part })?.part
    const good = {
      how: 'pieces',
      what: '[["137",100,[0,5]]]',
      margin: 12,
      fetched: { name: `${w}.mp4`, holes: { gap: [5, 80], more: ['video'] }, raw: true, trimmed: false },
      cut: { from: `${w}.temp.mp4`, name: 'b.mp4', size: 5 }
    }
    expect(of(JSON.parse(JSON.stringify(good)))).toEqual(good)
    expect(of({ how: 'whole' })).toEqual({ how: 'whole' })
    // names that are not this download's, or no names: nothing of them is opened, renamed or deleted
    for (const name of ['b.mp4', 'b.yakala-3f9c2b.mp4', `..\\${w}.mp4`, `C:\\x\\${w}.mp4`, `${w}.mp4:x`, w, '', 5]) expect(of({ fetched: { name } }), String(name)).toEqual({})
    for (const cut of [{ ...good.cut, from: 'x.mp4' }, { ...good.cut, name: '..\\x.mp4' }, { ...good.cut, size: '5' }]) expect(of({ cut })).toEqual({})
    expect(of({ how: 'x', what: 5, margin: -1, fetched: { name: `${w}.mp4`, holes: { gap: [1], more: ['video', 'x'] } } })).toEqual({ fetched: { name: `${w}.mp4`, holes: { more: ['video'] }, raw: false, trimmed: false } })
    expect(parseMediaState(state)).not.toHaveProperty('part')
    // 1.0.5 knew no parts
    expect(parseMediaState({ ...state, work: undefined, part: good })).not.toHaveProperty('part')
  })
})

describe('yt-dlp’s arguments', () => {
  const args = (patch: Partial<DownloadArgsInput>, s: Partial<Settings> = {}): string[] =>
    buildDownloadArgs({ url: 'https://x.test/v', settings: { ...DEFAULT_SETTINGS, embedChapters: true, ...s }, outputDir: 'C:\\D', base: 'b.part', jsRuntimeArgs: [], cacheDir: 'C:\\c', ...patch })
  const ppa = (a: string[]): string[] => a.filter((_x, i) => a[i - 1] === '--ppa')
  const value = (a: string[], flag: string): string | undefined => (a.includes(flag) ? a[a.indexOf(flag) + 1] : undefined)

  it('a whole video is asked for as before; a part never with --download-sections', () => {
    const whole = args({ qualityId: 'best' })
    expect(ppa(whole).some((x) => /ExtractAudio|dts_delta/.test(x))).toBe(false)
    expect(whole).not.toContain('--remux-video')
    for (const clip of [{ start: 84, end: 114, pieces: true }, { start: 84 }]) {
      for (const qualityId of ['best', 'audio', 'audio-mp3']) expect(args({ qualityId, clip }).join(' ')).not.toMatch(/--download-sections|--force-keyframes|--recode|-c:v/)
    }
  })

  it('a piece that cannot be fetched ends the run; the gap in an MPEG-TS stays', () => {
    expect(value(args({ qualityId: 'best', clip: { start: 84, end: 114, pieces: true } }), '--fragment-retries')).toBe('3')
    expect(value(args({ qualityId: 'best', clip: { start: 84, end: 114 } }), '--fragment-retries')).toBe('10')
    expect(args({ qualityId: 'best', clip: { start: 84, end: 114, pieces: true } })).toContain('--abort-on-unavailable-fragments')
    expect(args({ qualityId: 'best', clip: { start: 84, end: 114 } })).toContain('--abort-on-unavailable-fragments')
    expect(ppa(args({ qualityId: 'best', clip: { start: 84, end: 114, pieces: true, hls: true } }))).toContain('ffmpeg:-dts_delta_threshold 1000000')
    expect(ppa(args({ qualityId: 'best', clip: { start: 84, end: 114, pieces: true } }))).not.toContain('ffmpeg:-dts_delta_threshold 1000000')
  })

  it('a gap of many hours: an MP4 whose picture counts in 90,000 ticks a second could not hold it', () => {
    const long = { start: 24_000, end: 24_030, pieces: true }
    expect(ppa(args({ qualityId: 'best', clip: { ...long, hls: true } }))).toEqual(['ffmpeg:-dts_delta_threshold 1000000 -video_track_timescale 30000'])
    expect(ppa(args({ qualityId: 'best', clip: long }))).toEqual(['ffmpeg:-video_track_timescale 30000'])
    expect(ppa(args({ qualityId: 'best', clip: { start: 24_000 } }))).toEqual([])
    expect(ppa(args({ qualityId: 'audio', clip: { ...long, hls: true } }))).toContain('ExtractAudio+ffmpeg_o:-dts_delta_threshold 1000000 -ss 24000 -t 30')
  })

  it('containers in which ffmpeg does not land on a keyframe are copied into MKV first', () => {
    const remux = value(args({ qualityId: 'best', clip: { start: 84 } }), '--remux-video')
    expect(remux?.split('/')).toEqual(expect.arrayContaining(['ts>mkv', 'flv>mkv', 'wmv>mkv']))
    expect(remux).not.toMatch(/mp4|webm|mkv>/)
    expect(value(args({ qualityId: 'best', clip: { start: 84 } }, { container: 'mkv' }), '--remux-video')).toBe('mkv')
    expect(args({ qualityId: 'audio', clip: { start: 84 } })).not.toContain('--remux-video')
  })

  it('sound that ExtractAudio rewrites is cut there', () => {
    expect(ppa(args({ qualityId: 'audio', clip: { start: 84.5, end: 114 } }))).toContain('ExtractAudio+ffmpeg_o:-ss 84.5 -t 29.5')
    expect(ppa(args({ qualityId: 'audio-mp3', clip: { start: 84, pieces: true, hls: true } }))).toContain('ExtractAudio+ffmpeg_o:-dts_delta_threshold 1000000 -ss 84')
    expect(args({ qualityId: 'audio', clip: { start: 84 } })).toContain('--no-embed-chapters')
    expect(args({ qualityId: 'best', clip: { start: 84 } })).toContain('--embed-chapters')
  })

  it('a whole of which nothing is known has a limit that the server’s answer is held against', () => {
    expect(value(args({ qualityId: 'best', clip: { start: 84, mostBytes: 314_572_800 } }), '--max-filesize')).toBe('314572800')
    expect(args({ qualityId: 'best', clip: { start: 84 } })).not.toContain('--max-filesize')
  })
})

describe('why a run for a part failed', () => {
  // As yt-dlp 2026.11.23 says it, with the '\r' that the line splitter cuts at.
  const pieces = (status: string): string[] => ['ERROR: ', `[download] Got error: ${status}. Giving up after 3 retries`, 'ERROR: fragment 3 not found, unable to continue']
  const code = (lines: string[]): string => mapPartError(lines, 1).code

  it('a status is the site’s answer, whatever yt-dlp’s last line says', () => {
    expect(code(pieces('HTTP Error 403: Forbidden'))).toBe('login-required')
    expect(code(pieces('HTTP Error 429: Too Many Requests'))).toBe('rate-limited')
    expect(code(pieces('HTTP Error 404: Not Found'))).toBe('not-found')
    expect(mapPartError(pieces('HTTP Error 416: Range Not Satisfiable'), 1)).toEqual({ code: 'unknown', message: 'The site refused it (HTTP 416)' })
    expect(code(['ERROR: unable to download video data: HTTP Error 400: Bad Request'])).toBe('unknown')
    // several connections: yt-dlp falls over its own feet after the refusals
    expect(code([...pieces('HTTP Error 403: Forbidden').slice(0, 2), 'Traceback (most recent call last):', 'ValueError: write to closed file', "[PYI-1:ERROR] Failed to execute script '__main__' due to unhandled exception!"])).toBe('login-required')
  })

  it('a broken connection and a broken server stay what they are, and a warning is not the reason', () => {
    expect(code(pieces("('Connection aborted.', RemoteDisconnected('Remote end closed connection without response'))"))).toBe('network')
    expect(code(pieces('HTTP Error 503: Service Unavailable'))).toBe('network')
    expect(code(pieces('HTTP Error 408: Request Timeout'))).toBe('network')
    expect(code(['ERROR: Did not get any data blocks', 'ERROR: fragment 3 not found, unable to continue'])).toBe('network')
    // a piece that is missing is not a video that is gone
    expect(code(['ERROR: fragment 3 not found, unable to continue'])).toBe('unknown')
    expect(code(["WARNING: Unable to download video subtitles for 'tr': HTTP Error 429: Too Many Requests", ...pieces('timed out')])).toBe('network')
    expect(code(['ERROR: unable to write data: [Errno 28] No space left on device'])).toBe('disk-full')
  })
})

describe('what the dialog is told', () => {
  const S = { ...DEFAULT_SETTINGS }
  it('chapters, when there are at least two', () => {
    const json = { duration: 100, chapters: [{ start_time: 0, end_time: 40, title: ' Giriş \n 1 ' }, null, { start_time: 40, end_time: 90 }, { start_time: 90, title: 'Son' }, { start_time: 100, end_time: 120, title: 'sonra' }] } as unknown as YtInfo
    expect(buildChapters(json, 100)).toEqual([
      { start: 0, end: 40, title: 'Giriş 1' },
      { start: 40, end: 90, title: '2' },
      { start: 90, end: 100, title: 'Son' }
    ])
    expect(buildChapters({ chapters: [{ start_time: 0, end_time: 40, title: 'x' }] } as unknown as YtInfo, 100)).toBeUndefined()
    expect(buildChapters({ chapters: null } as unknown as YtInfo, 100)).toBeUndefined()
  })

  it('their titles are one line that nobody can turn around', () => {
    const override = String.fromCharCode(0x202e)
    const title = (t: unknown): string | undefined => buildChapters({ chapters: [{ start_time: 0, end_time: 40, title: t }, { start_time: 40, end_time: 90, title: 'b' }] } as unknown as YtInfo, 100)?.[0].title
    expect(title(`gpj.${override}exe${String.fromCharCode(0)} x${String.fromCharCode(27)}[31m`)).toBe('gpj.exe x [31m')
    expect(title(override)).toBe('1')
    expect(title(5)).toBe('1')
    // 200 characters, and no half of a sign at the end
    const long = title(`${'a'.repeat(199)}${String.fromCodePoint(0x1f3ac)}`) as string
    expect(long).toBe('a'.repeat(199))
  })

  it('which qualities may have to be downloaded whole for a part', () => {
    expect(pieceKind((youtube().formats as YtFormat[])[0], true)).toBe('bytes')
    expect(pieceKind((youtube().formats as YtFormat[])[0], false)).toBeUndefined()
    expect(buildMedia(youtube(), S).info.qualities.some((q) => q.wholeFirst)).toBe(false)
    const mp4 = (filesize?: number): YtInfo => ({ id: 'x', title: 'x', extractor_key: 'X', duration: 600, formats: [{ format_id: '0', ext: 'mp4', protocol: 'https', vcodec: 'avc1', acodec: 'mp4a', width: 1280, height: 720, filesize, url: 'https://x.test/v.mp4' }] }) as unknown as YtInfo
    expect(buildMedia(mp4(200 * MB), S).info.qualities[0].wholeFirst).toBe(true)
    expect(buildMedia(mp4(), S).info.qualities[0].wholeFirst).toBe(true)
    // nobody minds 10 MB
    expect(buildMedia(mp4(10 * MB), S).info.qualities[0]).not.toHaveProperty('wholeFirst')
    expect(buildMedia(mp4(200 * MB), S).info.formats[0].wholeFirst).toBe(true)
  })
})

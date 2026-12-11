import { afterAll, afterEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { chmodSync, closeSync, constants, existsSync, mkdirSync, openSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { baseBudget, decideBase, deleteOwnedFiles, isOwnedName, newWorkName, toDisk } from '../../src/main/engine/ytdlp/files'
import { LineSplitter, RingBuffer } from '../../src/main/engine/ytdlp/lines'
import { buildPlaylist, entryUrl, itemOf, linkKey, looksLikeList, namesVideoInPlaylist, withItem } from '../../src/main/engine/ytdlp/playlist'
import { readFileSync } from 'node:fs'
import type { YtInfo } from '../../src/main/engine/ytdlp/types'
import { youtubeChannelTab } from '../../src/main/engine/ytdlp/probe'

const TMP = join(__dirname, '..', '..', 'test-output', 'engine-unit-files')
afterAll(() => rmSync(TMP, { recursive: true, force: true }))
const fresh = (n: string): string => {
  const d = join(TMP, n)
  rmSync(d, { recursive: true, force: true })
  mkdirSync(d, { recursive: true })
  return d
}

describe('owned files', () => {
  const base = 'Çalışma İstanbul (2)'
  it.each([
    [`${base}.mp4`, true],
    [`${base}.mkv`, true],
    [`${base}.f137.mp4`, true],
    [`${base}.f251-drc.webm.part`, true],
    [`${base}.fhls-fastly_skyfire-2644.mp4.part-Frag12`, true],
    [`${base}.fhls-fastly_skyfire-2644.mp4.part-Frag12.part`, true],
    [`${base}.f137.mp4.ytdl`, true],
    [`${base}.temp.mkv`, true],
    [`${base}.en.vtt`, true],
    [`${base}.pt-BR.srt`, true],
    [`${base}.webp`, true],
    [`${base}.png`, true],
    [`${base}.mp4.part`, true],
    [`ÇALıŞMA İSTANBUL (2).mp4`, true], // Windows is case-insensitive, as NTFS folds: 'ı' stays 'ı' …
    [`ÇALIŞMA İSTANBUL (2).mp4`, false], // … so 'I' is another letter, and this another download's file
    [`${base}.notes.docx`, false],
    [`${base}.final.mov`, true], // structurally a format-id intermediate; bounded by formatIds below
    [`${base}.docx`, false],
    [`${base}`, false],
    [`${base}x.mp4`, false],
    [`${base} (3).mp4`, false],
    [`Other.mp4`, false]
  ])('%s → %s', (name, owned) => expect(isOwnedName(name, base)).toBe(owned))

  it('with the real format ids, only those f<id> tokens count', () => {
    const ids = new Set(['137', '251-drc'])
    expect(isOwnedName(`${base}.final.mov`, base, ids)).toBe(false)
    expect(isOwnedName(`${base}.f137.mp4.part`, base, ids)).toBe(true)
    expect(isOwnedName(`${base}.f251-DRC.webm`, base, ids)).toBe(true)
    expect(isOwnedName(`${base}.f140.m4a`, base, ids)).toBe(false)
    expect(isOwnedName(`${base}.mp4`, base, ids)).toBe(true)
  })

  it('real format ids may have any characters (DASH and HLS manifests name them)', () => {
    const ids = new Set(['video=4500000', 'hls-2.5M', 'audio_tr.1-a:b', '1'])
    for (const id of ids)
      for (const end of ['.mp4', '.mp4.part', '.mp4.part-Frag12', '.mp4.part-Frag12.part', '.mp4.ytdl', '.temp.mp4']) {
        expect(isOwnedName(`${base}.f${id}${end}`, base, ids), id + end).toBe(true)
        expect(isOwnedName(`${base}.f${id.toUpperCase()}${end}`, base, ids), id + end).toBe(true)
      }
    // Only these, whole, and with yt-dlp's endings.
    for (const name of ['video=4500001.mp4', 'video=450000.mp4', 'hls-2.mp4', 'hls-2.5.mp4', 'hls-2.5M.docx', 'hls-2.5Mx.mp4', '1.2.mp4', '2.mp4'])
      expect(isOwnedName(`${base}.f${name}`, base, ids), name).toBe(false)
    // Before yt-dlp has named them only ids of letters, digits, "_" and "-" are known by their looks.
    expect(isOwnedName(`${base}.fvideo=4500000.mp4`, base)).toBe(false)
    expect(isOwnedName(`${base}.fhls-2.5M.mp4`, base)).toBe(false)
  })

  it('also when one of them begins like another', () => {
    for (const ids of [['1.2', '1'], ['1', '1.2']]) expect(isOwnedName(`${base}.f1.2.mp4.part`, base, new Set(ids)), ids.join(' and ')).toBe(true)
  })

  it('every ending of video and sound that yt-dlp writes: the pieces of such a file are recognised too', () => {
    // MEDIA_EXTENSIONS and _UnsafeExtensionError.ALLOWED_EXTENSIONS of yt-dlp 2026.11.23, without playlists, moving pictures and
    // music as notes (asx, mng, swf, it, mid, mod, xm).
    const video = '3g2 3gp f4v mk3d divx mpg ogv m4v wmv avi flv mkv mov mp4 webm ismv m2t m2ts m2v m4s mp2v mp4v mpe mpeg mpeg1 mpeg2 mpeg4 mxf ogm qt rm ts vid vob vp9 unknown_video'
    const sound = 'aac ape asf f4a f4b m4b m4r oga ogx spx vorbis wma weba aiff alac flac m4a mka mp3 ogg opus wav 3ga ac3 adts aif au dts isma mpga mp1 mp2 mp4a mpa ra shn'
    for (const ext of `${video} ${sound}`.split(' '))
      for (const name of [`${base}.${ext}`, `${base}.f1.${ext}.part`, `${base}.${ext}.part-Frag7`]) {
        expect(isOwnedName(name, base), name).toBe(true)
        expect(isOwnedName(name, base, new Set(['1'])), name).toBe(true)
      }
  })

  // DASH has subtitles as MP4 files too (wvtt, stpp), SmoothStreaming as "ismt". yt-dlp leaves their pieces (--keep-fragments).
  it('so are the pieces of subtitles, whatever kind of file they are, by the name that a download has while it works', () => {
    const work = newWorkName(base, 100)
    for (const end of ['.vtt', '.ttml', '.mp4', '.ismt']) expect(isOwnedName(`${work}.tr${end}.part-Frag7`, work, new Set(['1'])), end).toBe(true)
  })

  it('deleteOwnedFiles removes partials and never foreign files', async () => {
    const d = fresh('delete')
    const names = ['V.f137.mp4.part', 'V.f251.webm', 'V.f137.mp4.ytdl', 'V.temp.mkv', 'V.en.vtt', 'V.webp', 'V.notes.docx', 'Video.mp4', 'V (2).mp4']
    for (const n of names) writeFileSync(join(d, n), 'x')
    const removed = await deleteOwnedFiles(d, 'V')
    expect(removed).toHaveLength(6)
    expect(readdirSync(d).sort()).toEqual(['V (2).mp4', 'V.notes.docx', 'Video.mp4'])
  })

  it('keep list protects a file', async () => {
    const d = fresh('keep')
    writeFileSync(join(d, 'V.mp4'), 'x')
    writeFileSync(join(d, 'V.f1.mp4.part'), 'x')
    await deleteOwnedFiles(d, 'V', [join(d, 'V.mp4')])
    expect(readdirSync(d)).toEqual(['V.mp4'])
  })

  it('names are one file exactly when NTFS says so: cancelling "ışık" never deletes another download’s "IŞIK.mp4"', async () => {
    const d = fresh('ntfs')
    // Asked of the disk itself: which spellings open the finished file of another download.
    writeFileSync(join(d, 'IŞIK.mp4'), 'another download, finished')
    for (const base of ['ışık', 'işik', 'IŞıK', 'Işık', 'IŞIK'])
      expect(isOwnedName('IŞIK.mp4', base), base).toBe(existsSync(join(d, `${base}.mp4`)))
    writeFileSync(join(d, 'ışık.f137.mp4.part'), 'partial')
    const removed = await deleteOwnedFiles(d, 'ışık')
    expect(removed.map((p) => p.slice(d.length + 1))).toEqual(['ışık.f137.mp4.part'])
    expect(readdirSync(d)).toEqual(['IŞIK.mp4'])
  })
})

describe('a file is on the disk before it is called finished', () => {
  /** Every question to the disk to write down a file; with `answers` it is not asked, and this is what it says. */
  const disk = async (answers?: () => Promise<void>): Promise<MockInstance<() => Promise<void>>> => {
    vi.restoreAllMocks()
    const fh = await open(join(fresh('handle'), 'x'), 'w')
    const spy = vi.spyOn(Object.getPrototypeOf(fh) as { datasync(): Promise<void> }, 'datasync')
    await fh.close()
    return answers ? spy.mockImplementation(answers) : spy
  }
  const error = (code: string): Error => Object.assign(new Error(code), { code })
  const video = (): string => {
    const path = join(fresh('disk'), 'V.mp4')
    writeFileSync(path, 'video')
    return path
  }
  afterEach(() => vi.restoreAllMocks())

  it('it is flushed, and nobody holds it afterwards', async () => {
    const path = video()
    const asked = await disk()
    await toDisk(path)
    expect(asked).toHaveBeenCalledTimes(1)
    await expect(asked.mock.results[0].value).resolves.toBeUndefined()
    // UV_FS_O_EXLOCK: shared with nobody, an error while it is open anywhere.
    if (process.platform === 'win32') closeSync(openSync(path, constants.O_RDONLY | 0x10000000))
    expect(readFileSync(path, 'utf8')).toBe('video')
  })

  it('one that is gone, or that may not be written to, is left as it is', async () => {
    await toDisk(join(fresh('disk'), 'V.mp4'))
    const path = video()
    chmodSync(path, 0o444)
    await toDisk(path)
    chmodSync(path, 0o666)
    expect(readFileSync(path, 'utf8')).toBe('video')
  })

  it('a disk that is full or broken is an error; a drive that cannot be asked is none', async () => {
    const path = video()
    for (const code of ['ENOSPC', 'EDQUOT', 'EIO']) {
      await disk(() => Promise.reject(error(code)))
      await expect(toDisk(path), code).rejects.toMatchObject({ code })
    }
    for (const code of ['EINVAL', 'ENOTSUP', 'ENOSYS', 'EPERM', 'EACCES', 'EISDIR']) {
      const asked = await disk(() => Promise.reject(error(code)))
      await toDisk(path)
      expect(asked, code).toHaveBeenCalledTimes(1)
    }
  })

  it('a slow disk is waited for, but not without end', async () => {
    const path = video()
    const asked: Array<{ yes: () => void; no: (e: Error) => void }> = []
    await disk(() => new Promise((yes, no) => void asked.push({ yes, no })))
    let over = false
    const first = toDisk(path).then(() => (over = true))
    await expect.poll(() => asked, { interval: 2 }).toHaveLength(1)
    await toDisk(path, 10)
    expect(over).toBe(false)
    asked[0].yes()
    await first
    // What it says when nobody waits any more is no error of the program either (vitest would show it).
    asked[1].no(error('ENOSPC'))
    await new Promise((r) => setImmediate(r))
  })
})

describe('base names', () => {
  it('sanitizes, keeps Turkish and emoji, avoids collisions and in-flight reservations', () => {
    const d = fresh('base')
    expect(decideBase(d, 'Kedi: "Mırnav" <3> / sonu?', 'x')).toBe("Kedi - 'Mırnav' 3 - sonu")
    writeFileSync(join(d, 'Video 🎬 ğüş.f137.mp4.part'), 'x')
    expect(decideBase(d, 'Video 🎬 ğüş', 'x')).toBe('Video 🎬 ğüş (2)')
    expect(decideBase(d, 'Fresh', 'x', new Set(['fresh']))).toBe('Fresh (2)')
    expect(decideBase(d, '', 'Fallback title')).toBe('Fallback title')
    expect(decideBase(d, 'con', 'x')).toBe('_con')
  })
  it('length budget keeps full paths under MAX_PATH', () => {
    const long = 'C:\\' + 'a'.repeat(150)
    expect(baseBudget(long)).toBe(Math.max(40, 259 - long.length - 1 - 32))
    expect(baseBudget('C:\\Users\\me\\Downloads\\Yakala')).toBe(150)
    const b = decideBase(fresh('budget'), 'x'.repeat(400), 'y')
    expect(b.length).toBeLessThanOrEqual(150)
  })
})

describe('LineSplitter', () => {
  it('UTF-8 sequences split across chunks (Turkish, emoji)', () => {
    const out: string[] = []
    const s = new LineSplitter((l) => out.push(l))
    const bytes = Buffer.from('ilk satır\nÇalışma ğüşiöç İ 🎬\nson')
    for (let i = 0; i < bytes.length; i++) s.push(bytes.subarray(i, i + 1)) // one byte at a time
    s.end()
    expect(out).toEqual(['ilk satır', 'Çalışma ğüşiöç İ 🎬', 'son'])
  })
  it('CRLF (also across chunk boundaries) and bare CR', () => {
    const out: string[] = []
    const s = new LineSplitter((l) => out.push(l))
    s.push(Buffer.from('a\r'))
    s.push(Buffer.from('\nb\r\nc\rd\n'))
    s.end()
    expect(out).toEqual(['a', 'b', 'c', 'd'])
  })
  it('ring buffer keeps the tail', () => {
    const r = new RingBuffer(3)
    for (const x of ['1', '2', '3', '4', '5']) r.push(x)
    expect(r.toArray()).toEqual(['3', '4', '5'])
  })
})

describe('playlists', () => {
  const FIX = join(__dirname, '..', 'fixtures', 'ytdlp')
  const load = (n: string): YtInfo => JSON.parse(readFileSync(join(FIX, `${n}.json`), 'utf8')) as YtInfo

  it('a post with several videos: a row whose only address is the page’s own gets its place behind it, as yt-dlp counts', () => {
    const post = 'https://www.instagram.com/p/X/'
    const entries = [
      { id: 'a', _type: 'video', webpage_url: post, playlist_index: 1 },
      { id: 'a', _type: 'video', webpage_url: post, playlist_index: 1 }, // the same once more
      { id: 'c', webpage_url: `${post}#t=3`, playlist_index: 4 },
      { id: 'd', url: 'https://cdn.test/d.mp4', webpage_url: post, playlist_index: 5 }, // has an address of its own: its file’s …
      { id: 'e', webpage_url: 'https://www.instagram.com/p/Y/', playlist_index: 6 }, // … or its page’s
      { id: 'f', _type: 'url', url: 'https://player.vimeo.com/video/1', playlist_index: 7 },
      { id: 'g', webpage_url: post }, // no place is known
      { id: 'h', _type: 'playlist', entries: [{ id: 'i', webpage_url: post, playlist_index: 2 }] } // a list in the list
    ]
    const rows = (input: string): string[] => buildPlaylist({ _type: 'playlist', id: 'X', webpage_url: post, entries } as unknown as YtInfo, input).entries.map((e) => e.url)
    // With its id: when the post has changed since, another video at that place is not taken for it.
    expect(rows(post)).toEqual([`${post}#yakala-video=1:a`, `${post}#yakala-video=4:c`, 'https://cdn.test/d.mp4', 'https://www.instagram.com/p/Y/', 'https://player.vimeo.com/video/1', post, post])
    // The link that was asked for is the one that gave this list, whatever the page calls itself.
    expect(rows('https://www.instagram.com/p/X/?img_index=2#top')[1]).toBe('https://www.instagram.com/p/X/?img_index=2#top&yakala-video=4:c')
    // A row's link that has become a list itself: the place in that one stands instead of the old one.
    expect(rows(`${post}#yakala-video=7:old`)[0]).toBe(`${post}#yakala-video=1:a`)
  })

  it('the place behind a link is taken off again, and only ours', () => {
    for (const page of ['https://a.test/p/1', 'https://a.test/p/1?x=2', 'https://a.test/#/watch/5', 'https://a.test/#']) {
      expect(itemOf(withItem(page, 12))).toEqual({ page, item: 12 })
      expect(itemOf(withItem(page, 3, '3170245873957262581'))).toEqual({ page, item: 3, id: '3170245873957262581' })
      expect(itemOf(withItem(withItem(page, 3, 'Ab_-9'), 5, 'x'))).toEqual({ page, item: 5, id: 'x' })
    }
    // An id that could not stand there as it is is left out: then only the place counts.
    for (const id of ['a b', 'a:b', 'a#b', 'x'.repeat(81), '']) expect(withItem('https://a.test/p', 2, id)).toBe('https://a.test/p#yakala-video=2')
    for (const url of ['https://a.test/?a=1&yakala-video=2', 'https://a.test/#yakala-video=0', 'https://a.test/#yakala-video=2&x', 'https://a.test/#yakala-video=12345', 'https://a.test/#xyakala-video=2', 'https://a.test/#yakala-video=2:', 'https://a.test/#yakala-video=2:a.b', 'nothing'])
      expect(itemOf(url)).toEqual({ page: url })
    expect(linkKey('https://A.test/p#yakala-video=2:Xy')).toBe('https://a.test/p#yakala-video=2:Xy')
    expect(linkKey('https://A.test/p#yakala-video=2')).toBe('https://a.test/p#yakala-video=2')
    expect(linkKey('https://a.test/p#top&yakala-video=2')).toBe(linkKey('https://a.test/p#yakala-video=2'))
    expect(linkKey('https://a.test/p#top')).toBe('https://a.test/p')
  })

  it('YouTube uploads playlist (flat): full URLs, titles, durations, thumbnails', () => {
    const p = buildPlaylist(load('youtube-playlist'), 'https://www.youtube.com/playlist?list=UUpVm7bg6pXKo1Pr6k5kxG9A')
    expect(p.title).toBe('Uploads from National Geographic')
    expect(p.site).toBe('YouTube')
    expect(p.entries).toHaveLength(5)
    expect(p.count).toBeGreaterThan(5)
    for (const e of p.entries) {
      expect(e.url).toMatch(/^https:\/\/www\.youtube\.com\/(watch\?v=|shorts\/)/)
      expect(e.title.length).toBeGreaterThan(0)
    }
    expect(p.entries.map((e) => e.index)).toEqual([1, 2, 3, 4, 5])
  })

  it('HTML-escaped entry titles are decoded (Vimeo channel listings, captured 2026-11-06)', () => {
    const titles = [
      'Permanence- Veritus Milller &amp; Ronnie',
      '&iexcl;PIKA! [The Itch]',
      'Them That&#039;s Not',
      '&quot;Everything Disappears, It Remains&quot;',
      'Ya&#287;mur &#x15F;ark&#305;s&#305; &ccedil;&ouml;l',
      'AT&T keeps &unknown; and a lone & ampersand'
    ]
    const p = buildPlaylist(
      { _type: 'playlist', id: 'staffpicks', title: 'Vimeo Staff Picks &amp; More', entries: titles.map((t, i) => ({ url: `https://vimeo.com/channels/staffpicks/${i + 1}`, title: t })) },
      'https://vimeo.com/channels/staffpicks'
    )
    expect(p.title).toBe('Vimeo Staff Picks & More')
    expect(p.entries.map((e) => e.title)).toEqual([
      'Permanence- Veritus Milller & Ronnie',
      '¡PIKA! [The Itch]',
      "Them That's Not",
      '"Everything Disappears, It Remains"',
      'Yağmur şarkısı çöl',
      'AT&T keeps &unknown; and a lone & ampersand'
    ])
  })

  it('Bilibili multi-part video', () => {
    const p = buildPlaylist(load('bilibili-multi'), 'https://www.bilibili.com/video/BV1bK411W797')
    expect(p.entries.length).toBeGreaterThan(10)
    expect(p.entries.every((e) => e.url.startsWith('https://'))).toBe(true)
  })

  it('entry URL fallbacks and unavailable entries', () => {
    expect(entryUrl({ url: 'jNQXAC9IVRw', ie_key: 'Youtube' })).toBe('https://www.youtube.com/watch?v=jNQXAC9IVRw')
    expect(entryUrl({ id: 'abc', ie_key: 'Generic' })).toBeUndefined()
    const p = buildPlaylist({ _type: 'playlist', id: 'p', title: 'T', entries: [{ id: 'x1234567890', ie_key: 'Youtube', title: '[Private video]' }, null, { url: 'https://v/1', title: 'ok' }] }, 'https://list')
    expect(p.entries.map((e) => [e.title, !!e.unavailable])).toEqual([
      ['[Private video]', true],
      ['ok', false]
    ])
  })

  it('nested playlists (channel tabs) are flattened and de-duplicated', () => {
    const p = buildPlaylist(
      {
        _type: 'playlist',
        id: 'UC1',
        title: 'Kanal',
        entries: [
          { _type: 'playlist', title: 'Kanal - Videos', entries: [{ _type: 'url', ie_key: 'Youtube', id: 'aaaaaaaaaaa', url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa', title: 'A' }] },
          {
            _type: 'playlist',
            title: 'Kanal - Shorts',
            entries: [
              { _type: 'url', ie_key: 'Youtube', id: 'bbbbbbbbbbb', url: 'https://www.youtube.com/shorts/bbbbbbbbbbb', title: 'B' },
              { _type: 'url', ie_key: 'Youtube', id: 'aaaaaaaaaaa', url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa', title: 'A' }
            ]
          }
        ]
      },
      'https://www.youtube.com/@kanal'
    )
    expect(p.entries.map((e) => [e.title, e.index])).toEqual([
      ['A', 1],
      ['B', 2]
    ])
  })

  it('YouTube channel roots map to their Videos tab', () => {
    expect(youtubeChannelTab('https://www.youtube.com/@NatGeo')).toBe('https://www.youtube.com/@NatGeo/videos')
    expect(youtubeChannelTab('https://m.youtube.com/channel/UCpVm7bg6pXKo1Pr6k5kxG9A/')).toBe('https://www.youtube.com/channel/UCpVm7bg6pXKo1Pr6k5kxG9A/videos')
    expect(youtubeChannelTab('https://www.youtube.com/@NatGeo/shorts')).toBeUndefined()
    expect(youtubeChannelTab('https://www.youtube.com/watch?v=x')).toBeUndefined()
    expect(youtubeChannelTab('https://vimeo.com/@x')).toBeUndefined()
  })

  it('watch?v=…&list=… detection', () => {
    expect(namesVideoInPlaylist('https://www.youtube.com/watch?v=jNQXAC9IVRw&list=PL123')).toBe(true)
    expect(namesVideoInPlaylist('https://youtu.be/jNQXAC9IVRw?list=PL123')).toBe(true)
    expect(namesVideoInPlaylist('https://www.youtube.com/playlist?list=PL123')).toBe(false)
    expect(namesVideoInPlaylist('https://www.youtube.com/watch?v=jNQXAC9IVRw')).toBe(false)
    expect(looksLikeList('https://www.youtube.com/@NatGeo')).toBe(true)
    expect(looksLikeList('https://www.youtube.com/watch?v=x')).toBe(false)
  })
})

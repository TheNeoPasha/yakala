import { afterAll, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { baseBudget, decideBase, deleteOwnedFiles, isOwnedName } from '../../src/main/engine/ytdlp/files'
import { LineSplitter, RingBuffer } from '../../src/main/engine/ytdlp/lines'
import { buildPlaylist, entryUrl, looksLikeList, namesVideoInPlaylist } from '../../src/main/engine/ytdlp/playlist'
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

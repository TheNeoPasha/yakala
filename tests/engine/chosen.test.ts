/** Which formats the files of an unfinished video are of, and whether the next start may go on in them (src/main/engine/ytdlp/chosen.ts). */
import { describe, expect, it } from 'vitest'
import { chosenOf, goesOnWith, onlyItsRest, parseChosen, sameAgain, sameFormat, withKnown, withLength, type Chosen } from '../../src/main/engine/ytdlp/chosen'
import type { FormatInfo } from '../../src/main/engine/ytdlp/progress'

const PICTURE: FormatInfo = { format_id: '137', ext: 'mp4', protocol: 'https', width: 1920, height: 1080, vcodec: 'avc1.640028', acodec: 'none', filesize: 5000 }
const SOUND: FormatInfo = { format_id: '140', ext: 'm4a', protocol: 'https', vcodec: 'none', acodec: 'mp4a.40.2', filesize: 300 }
const HLS: FormatInfo = { format_id: 'hls-720', ext: 'mp4', protocol: 'm3u8_native', width: 1280, height: 720, vcodec: 'avc1.4d401f', acodec: 'mp4a.40.2', filesize: null }

describe('what yt-dlp says before it downloads', () => {
  it('one format, or several that are put together', () => {
    expect(chosenOf(HLS, [])).toEqual([{ id: 'hls-720', hls: true, is: ['mp4', 1280, 720, 'avc1.4d401f', 'mp4a.40.2', null] }])
    expect(chosenOf({ format_id: '137+140' }, [PICTURE, SOUND])).toEqual([
      { id: '137', apart: true, is: ['mp4', 1920, 1080, 'avc1.640028', 'none', 5000] },
      { id: '140', apart: true, is: ['m4a', null, null, 'none', 'mp4a.40.2', 300] }
    ])
    expect(chosenOf(undefined, [])).toEqual([])
  })

  it('in how many pieces it comes is heard later; without pieces, how many bytes', () => {
    const [c] = chosenOf(HLS, [])
    const status = 'downloading'
    expect(withLength(c, { status, fragment_count: 60, total_bytes: 123 })).toEqual({ ...c, pieces: 60 })
    expect(withLength(c, { status, total_bytes: 123 })).toEqual({ ...c, bytes: 123 })
    // A piece of it.
    expect(withLength(c, { status, total_bytes: 123, fragment_index: 4 })).toEqual(c)
    for (const p of [{}, { fragment_count: 0 }, { fragment_count: null, total_bytes: 1.5 }]) expect(withLength(c, { status, ...p })).toEqual(c)
  })

  // Of one that comes in pieces it says how long the file has become: another time there is less in it, or the header twice.
  it('what it says at the end is the size of the file, not of the format', () => {
    const [c] = chosenOf(HLS, [])
    expect(withLength(c, { status: 'finished', total_bytes: 123 })).toEqual(c)
    expect(withLength({ ...c, pieces: 60 }, { status: 'finished', total_bytes: 123 })).toEqual({ ...c, pieces: 60 })
  })

  // After "416" yt-dlp asks for all of it, and gets what comes after that (names.test.ts).
  it('only the rest of a file came: it has less than there is', () => {
    const c = { ...chosenOf({}, [SOUND])[0], bytes: 100_000 }
    const end = { status: 'finished', downloaded_bytes: 60_000, total_bytes: 60_000 }
    expect(onlyItsRest(c, end)).toBe(true)
    // All of it, or a little less than the server said when it packed it; pieces; not the end; it was there before.
    for (const p of [{ ...end, downloaded_bytes: 100_000 }, { ...end, downloaded_bytes: 99_950 }, { ...end, fragment_count: 3 }, { ...end, status: 'downloading' }, { ...end, downloaded_bytes: null }])
      expect(onlyItsRest(c, p)).toBe(false)
    expect(onlyItsRest({ ...c, bytes: undefined }, end)).toBe(false)
  })
})

describe('can the next start go on in the files?', () => {
  const [hls] = chosenOf(HLS, [])
  const [picture, sound] = chosenOf({}, [PICTURE, SOUND])

  it.each<[string, Chosen, Chosen, boolean]>([
    ['the same', hls, { ...hls }, true],
    ['another id', hls, { ...hls, id: 'hls-480' }, false],
    ['the same id, another size', hls, { ...hls, is: ['mp4', 854, 480, hls.is[3], hls.is[4], null] }, false],
    ['now it says how many bytes it has', hls, { ...hls, is: [...hls.is.slice(0, 5), 777] }, true],
    ['other bytes than before', picture, { ...picture, is: [...picture.is.slice(0, 5), 5001] }, false],
    ['its name was for itself, now it is one of two', hls, { ...hls, apart: true }, false],
    ['as many pieces', { ...hls, pieces: 60 }, { ...hls, pieces: 60 }, true],
    ['more pieces', { ...hls, pieces: 60 }, { ...hls, pieces: 61 }, false],
    ['nobody knows yet how many', { ...hls, pieces: 60 }, hls, true],
    ['another length', { ...sound, bytes: 300 }, { ...sound, bytes: 301 }, false],
    ['1.0.5 only kept the id', { id: 'hls-720', is: [] }, hls, true]
  ])('%s', (_, was, now, is) => {
    expect(sameFormat(was, now)).toBe(is)
    expect(goesOnWith([was], [now])).toBe(is)
  })

  it('all that there are files of must be among them', () => {
    expect(goesOnWith([], [picture, sound])).toBe(true)
    expect(goesOnWith([picture], [picture, sound])).toBe(true)
    expect(goesOnWith([picture, sound], [sound, picture])).toBe(true)
    expect(goesOnWith([picture, sound], [picture])).toBe(false)
    expect(goesOnWith([picture, sound], [])).toBe(false)
  })

  // The next start names the format before it says how many pieces there are: with that the number of before would be gone, and a
  // list that is cut differently by now taken for the same.
  it('what was known of them stays known', () => {
    const was = [{ ...hls, pieces: 60 }]
    const named = withKnown(was, chosenOf(HLS, []))
    expect(named).toEqual(was)
    expect(goesOnWith(named, [withLength(named[0], { fragment_count: 30 })])).toBe(false)
    // What it does not say this time, too.
    const [less] = chosenOf({ ...PICTURE, filesize: null, width: null }, [])
    expect(withKnown([{ ...picture, apart: undefined }], [less])[0].is).toEqual(picture.is)
    expect(withKnown([], [hls])).toEqual([hls])
    expect(withKnown([{ id: 'hls-720', is: [] }], [hls])).toEqual([hls])
    expect(withKnown([{ ...picture, pieces: 9 }], [picture, sound])).toEqual([{ ...picture, pieces: 9 }, sound])
  })

  it('the same formats are asked for first', () => {
    expect(sameAgain([picture, sound], 'bv*+ba/b')).toBe('137+140/bv*+ba/b')
    for (const none of [undefined, [], [{ ...hls, id: 'a/b' }]]) expect(sameAgain(none, 'bv*+ba/b')).toBe('bv*+ba/b')
  })
})

describe('kept with the list', () => {
  const all: Chosen[] = [
    { ...chosenOf({}, [PICTURE])[0], pieces: 12 },
    { ...chosenOf({}, [{ ...HLS, format_id: 'a' }])[0], bytes: 7 }
  ]
  it('comes back as it was', () => expect(parseChosen(JSON.parse(JSON.stringify(all)), undefined)).toEqual(all))

  it('what is not one of these is left out', () => {
    for (const raw of [undefined, null, 'x', 5, {}]) expect(parseChosen(raw, undefined)).toBeUndefined()
    for (const raw of [[], [null], [{}], [{ id: 5, is: [] }], [{ id: '', is: [] }], [{ id: 'a' }]]) expect(parseChosen(raw, undefined)).toBeUndefined()
    expect(parseChosen([{ id: 'a', apart: 1, hls: 'yes', is: [{}, 'x'.repeat(200), 1, 2, 3, 4, 5, 6], pieces: -1, bytes: '5' }], undefined)).toEqual([{ id: 'a', is: [null, 'x'.repeat(100), 1, 2, 3, 4] }])
    expect(parseChosen(Array.from({ length: 50 }, () => all[0]), undefined)).toHaveLength(20)
  })

  it('1.0.5 kept the ids: of several nobody knows which of them have files', () => {
    expect(parseChosen(undefined, ['137'])).toEqual([{ id: '137', is: [] }])
    expect(parseChosen(undefined, ['137', '140'])).toBeUndefined()
    expect(parseChosen(undefined, [])).toBeUndefined()
  })
})

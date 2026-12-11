/** Whether the last piece of a DASH video is missing, or none (src/main/engine/ytdlp/ending.ts). strange-offline.test.ts does it with the real yt-dlp. */
import { describe, expect, it } from 'vitest'
import type { Edge } from '../../src/main/engine/ytdlp/clip/cut'
import { goesToEnd, manifestLength } from '../../src/main/engine/ytdlp/ending'

describe('the length that a manifest names', () => {
  const mpd = (length: string): string => `<?xml version="1.0"?>\n<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" maxSegmentDuration="PT2S" ${length} minBufferTime="PT4S">\n<Period id="0" duration="PT9S">`

  it.each<[string, number | undefined]>([
    ['mediaPresentationDuration="PT60.02S"', 60.02],
    ['mediaPresentationDuration="PT1H2M3.5S"', 3723.5],
    ["mediaPresentationDuration='PT12M'", 720],
    ['mediaPresentationDuration = " P1DT1H "', 90_000],
    ['mediaPresentationDuration="P0DT0H3M30.000S"', 210],
    ['mediaPresentationDuration="P0Y0M0DT0H3M30.000S"', 210],
    ['mediaPresentationDuration="PT0S"', undefined],
    ['mediaPresentationDuration="60"', undefined],
    ['mediaPresentationDuration="P1Y"', undefined],
    ['', undefined]
  ])('%s', (length, is) => expect(manifestLength(mpd(length))).toBe(is))

  it('a page is no manifest', () => expect(manifestLength('<html>sign in</html>')).toBeUndefined())
})

describe('does a video go on to its end?', () => {
  const to = (kind: Edge['kind'], end?: number): Edge => ({ kind, codec: 'x', packet: 0.02, end })

  it.each<[string, Edge[], number, boolean]>([
    ['the sound a little longer than the picture', [to('video', 60), to('audio', 60.02)], 60.02, true],
    ['a length in whole seconds', [to('video', 59.6), to('audio', 59.58)], 60, true],
    ['the last second of the picture is not there', [to('video', 59), to('audio', 60.02)], 60.02, false],
    ['nor that of the sound', [to('video', 60), to('audio', 59)], 60, false],
    ['only the sound', [to('audio', 60)], 60, true],
    ['subtitles end when nobody speaks any more', [to('video', 60), to('subtitle', 12)], 60, true],
    ['one that has nothing', [to('video', 60), to('audio')], 60, false],
    ['nothing at all', [], 60, false]
  ])('%s', (_, streams, length, is) => expect(goesToEnd(streams, length)).toBe(is))
})

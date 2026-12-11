/**
 * "200 OK", and something else comes: a page ("please wait"), or nothing, where the pieces, a whole file or the cover should be.
 * yt-dlp takes it for what it asked for, and is done with it. In the end all of the video is there, and nothing else (joined.ts,
 * chosen.ts, download.ts). One page instead of one piece: strange-offline.test.ts; instead of one of the subtitles:
 * missing-offline.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readdirSync } from 'node:fs'
import type { DownloadRequest, Settings } from '../../src/shared/types'
import { begin, difference, end, openLab, PIECES, until, type Ended, type Lab, type Video } from './helpers/hands'
import { haveBinaries } from './helpers/media'

const PAGE = Buffer.from('<!doctype html><title>Bir dakika</title><p>Lütfen bekleyin')
const NOTHING = Buffer.alloc(0)

interface Kind {
  list: string
  settings?: Partial<Settings>
  request?: Partial<DownloadRequest>
}
const MP3: Partial<DownloadRequest> = { qualityId: 'audio-mp3', formatSelector: 'ba/b' }
const M4A: Partial<DownloadRequest> = { qualityId: 'audio-m4a', formatSelector: 'ba[ext=m4a]/ba/b' }
const PLAIN: Partial<Settings> = { embedThumbnail: false, embedMetadata: false, embedChapters: false }

describe.skipIf(!haveBinaries())('something else comes (real yt-dlp)', () => {
  let lab: Lab
  /** What comes instead of a file, by the video: at its request number `at`, or always. */
  const instead = new Map<string, { file: string; what: Buffer; at?: number; asked: number }>()
  beforeAll(async () => {
    lab = await openLab('hands-pages', {
      // The folder is looked at as seldom as in real life.
      deps: { joinedEveryMs: undefined },
      extra: (file: string, v: Video) => {
        const it = instead.get(v.id)
        return it?.file === file && (!it.at || ++it.asked === it.at) ? { type: 'text/html', data: it.what } : undefined
      }
    })
  }, 120_000)
  afterAll(async () => await lab?.close())

  /** Until it is finished, and then it has to be like one that nothing happened to. */
  async function comes(v: Video, { list, settings, request }: Kind, starts: number): Promise<void> {
    const right = await end(begin(lab, lab.video({ list, request, rules: { ms: () => 10 } }), { settings }))
    const said: string[] = []
    let last: Ended = { ms: 0 }
    for (let i = 0; i < starts && !last.result; i++) {
      last = await end(begin(lab, v, { settings }))
      if (last.error) said.push(`${last.error.code}: ${last.error.message}`)
    }
    expect(last.result, said.join('\n')).toBeDefined()
    expect(await difference(last.result!.filePath, right.result!.filePath, request ? { sound: 'only' } : {})).toBeUndefined()
    expect([last.result!.missingPieces, readdirSync(v.dir).length]).toEqual([undefined, 1])
  }

  // They are small: yt-dlp is through the rest of the picture and all of the sound before anybody sees the first one.
  it.concurrent.each([
    ['DASH', 1, 'page-av.mpd.html'],
    ['DASH', 8, 'page-av.mpd.html'],
    ['HLS', 8, 'page-master.m3u8.html'],
    ['HLS', 16, 'page-master.m3u8.html']
  ])('for a while all pieces are pages (%s, %i connections)', async (_, connections, list) => {
    let left = 2 * PIECES + 10
    const v = lab.video({ list, rules: { ms: () => 10, wrong: (_file, piece) => (piece && left-- > 0 ? 'page' : undefined) } })
    await comes(v, { list, settings: { connections } }, 12)
  }, 120_000)

  it.concurrent.each<[string, Kind & { file: string; at: number }]>([
    // The first request of a link to a file only asks what it is.
    ['the video', { list: 'page-whole.mp4.html', file: 'whole.mp4', at: 2 }],
    ['the video, and nothing is added to it', { list: 'page-whole.mp4.html', file: 'whole.mp4', at: 2, settings: PLAIN }],
    ['the picture', { list: 'page-apart.mpd.html', file: 'picture.mp4', at: 1 }],
    ['the sound', { list: 'page-apart.mpd.html', file: 'sound.m4a', at: 1 }],
    ['the sound alone', { list: 'page-apart.mpd.html', file: 'sound.m4a', at: 1, request: MP3 }]
  ])('a file that comes in one go is a page, once: %s', async (_, { file, at, ...kind }) => {
    const v = lab.video(kind)
    instead.set(v.id, { file, at, what: PAGE, asked: 0 })
    await comes(v, kind, 2)
    const all = kind.request ? lab.media.apart['sound.m4a'].length : lab.media.whole.length
    expect(v.sent / all).toBeLessThan(1.2)
  }, 120_000)

  // This server knows ranges of the page as well: it has nothing so far behind ("416"). yt-dlp's next request gets the rest of the video.
  it.concurrent.each<[string, Kind]>([
    ['the video', { list: 'page-whole.mp4.html' }],
    ['the video, and nothing is added to it', { list: 'page-whole.mp4.html', settings: PLAIN }]
  ])('a file that comes in one go is gone on with after a pause, and is a page then, once: %s', async (_, kind) => {
    const all = lab.media.whole.length
    const v = lab.video({ ...kind, rules: { speed: all / 2 } })
    const run = begin(lab, v, { settings: kind.settings })
    expect(await until(run, () => v.sent > all / 3)).toBe(true)
    await run.task.pause()
    await end(run)
    v.rules.speed = undefined
    instead.set(v.id, { file: 'whole.mp4', at: 2, what: PAGE, asked: 0 })
    await comes(v, kind, 1)
  }, 120_000)

  it.concurrent.each<[string, Buffer, Kind]>([
    ['a page, in an MP3', PAGE, { list: 'page-master.m3u8.html', request: MP3 }],
    ['nothing, in an MP3', NOTHING, { list: 'page-master.m3u8.html', request: MP3 }],
    ['a page, in an M4A', PAGE, { list: 'page-master.m3u8.html', request: M4A }],
    ['nothing, in an MKV', NOTHING, { list: 'page-master.m3u8.html', settings: { container: 'mkv' } }]
  ])('the cover is %s: it comes without one', async (_, what, kind) => {
    const v = lab.video({ ...kind, rules: { ms: () => 10 } })
    instead.set(v.id, { file: 'cover.jpg', what, asked: 0 })
    await comes(v, kind, 1)
  }, 120_000)
})

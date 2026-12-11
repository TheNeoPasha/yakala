/**
 * A page that has several videos behind it and no address for each: an Instagram post, a tweet, an article with two players. For
 * yt-dlp it is a list, also with --no-playlist. Each row of it gets its own video. Of the page's own address comes the first one;
 * the download must neither go on with the next nor take that for another choice of formats and begin anew, again and again.
 */
import { afterAll, beforeAll, expect, it } from 'vitest'
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { Engine } from '../../src/main/contracts'
import type { DownloadRequest } from '../../src/shared/types'
import { createEngineWith } from '../../src/main/engine/ytdlp/facade'
import { fakeHttpEngine, fakeLimiter, mediaItem, recorder, settings, testLog } from './helpers/engine'
import { BUNDLED_BIN, haveBinaries, makeTestMedia, ROOT } from './helpers/media'

const BASE = join(ROOT, 'test-output', 'engine-several')
const there = haveBinaries()
let site: Server
let engine: Engine
let origin = ''
let video: Buffer
const asked = new Map<string, number>()

const file = (id: number, more: string): string => `<Representation id="${id}" ${more}><BaseURL>/${id}.mp4</BaseURL></Representation>`
/** Picture and sound on their own: otherwise the probe would have the file’s address for each of them. */
const manifest = (id: number): string =>
  `<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011" mediaPresentationDuration="PT10S"><Period>
<AdaptationSet contentType="video" mimeType="video/mp4">${file(id, 'bandwidth="900000" width="640" height="360" codecs="avc1.42c00d"')}</AdaptationSet>
<AdaptationSet contentType="audio" mimeType="audio/mp4">${file(id + 1, 'bandwidth="128000" codecs="mp4a.40.2"')}</AdaptationSet>
</Period></MPD>`
const player = (id: number): string => `<video><source type="application/dash+xml" src="/${id}.mpd"></video>`

beforeAll(async () => {
  if (!there) return
  video = readFileSync((await makeTestMedia(join(ROOT, 'test-output', 'engine-media'))).h264)
  site = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname
    asked.set(path, (asked.get(path) ?? 0) + 1)
    const id = Number(/^\/(\d+)\./.exec(path)?.[1])
    const [type, body] = path.endsWith('.mp4')
      ? ['video/mp4', video]
      : path.endsWith('.mpd')
        ? ['application/dash+xml', Buffer.from(manifest(id))]
        : ['text/html', Buffer.from(`<!doctype html><title>Two</title>${player(1000)}${player(2000)}`)]
    res.writeHead(200, { 'content-type': type as string, 'content-length': body.length }).end(req.method === 'HEAD' ? undefined : body)
  })
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r))
  origin = `http://127.0.0.1:${(site.address() as AddressInfo).port}`
  rmSync(BASE, { recursive: true, force: true })
  mkdirSync(join(BASE, 'out'), { recursive: true })
  engine = createEngineWith({ userDataDir: join(BASE, 'userdata'), bundledBinDir: BUNDLED_BIN, tempDir: join(BASE, 'tmp'), log: testLog }, { httpEngine: fakeHttpEngine() })
  expect((await engine.init(() => {})).state).toBe('ready')
}, 180_000)

afterAll(async () => {
  await engine?.dispose()
  site?.close()
  rmSync(BASE, { recursive: true, force: true })
})

/** The rows' links, as the list gives them. */
const rows: string[] = []
const row = (n: number): string => rows[n - 1]
/** What was asked for, of the first and of the second video. */
const came = (): boolean[] => ['/1000.mp4', '/2000.mp4'].map((p) => asked.has(p))

let folder = 0
async function download(request: Partial<DownloadRequest> & { url: string }): Promise<string[]> {
  asked.clear()
  const dir = join(BASE, 'out', String(++folder))
  mkdirSync(dir, { recursive: true })
  const task = engine.start(mediaItem({ qualityId: 'best', source: 'app', ...request }, dir, { title: 'Two' }), { settings: settings(), limiter: fakeLimiter() }, recorder())
  const late = setTimeout(() => void task.cancel(), 25_000)
  const { filePath } = await task.done.finally(() => clearTimeout(late))
  expect(readdirSync(dir).map((n) => join(dir, n))).toEqual([filePath])
  return [...asked.keys()]
}

it.skipIf(!there)('each row of the page has an address of its own', async () => {
  for (const noPlaylist of [undefined, true]) {
    const r = await engine.probe({ url: `${origin}/two.html`, noPlaylist }, settings())
    expect(r).toMatchObject({ type: 'playlist', playlist: { url: `${origin}/two.html`, entries: [{ index: 1 }, { index: 2 }] } })
    const urls = r.type === 'playlist' ? r.playlist.entries.map((e) => e.url) : []
    urls.forEach((u, i) => expect(u).toMatch(new RegExp(`^${origin}/two\\.html#yakala-video=${i + 1}:[\\w-]+$`)))
    rows.splice(0, rows.length, ...urls)
  }
})

it.skipIf(!there)('the page itself: the first video, once, and that is all', async () => {
  await download({ url: `${origin}/two.html`, formatSelector: 'bv*+ba/b' })
  expect(came()).toEqual([true, false])
  expect(asked.get('/1000.mp4')).toBe(1)
}, 60_000)

it.skipIf(!there).each([1, 2])('row %i, as the list gives it to the queue: that video and no other', async (n) => {
  await download({ url: row(n), noPlaylist: true, playlist: { id: 'two', title: 'Two', index: n, count: 2 } })
  expect(came()).toEqual([n === 1, n === 2])
}, 60_000)

it.skipIf(!there)('a row that is looked at first (a chosen quality, an AI connection): its own qualities, and the page is not read again', async () => {
  const r = await engine.probe({ url: row(2), noPlaylist: true }, settings())
  // What the AI connection is told about it is the row's link too.
  expect(r, JSON.stringify(r.type === 'error' ? r.error : r.type)).toMatchObject({ type: 'video', info: { url: row(2), webpageUrl: row(2) } })
  const info = r.type === 'video' ? r.info : undefined
  const paths = await download({ url: row(2), formatSelector: info?.qualities[0].formatSelector, qualityId: info?.qualities[0].id })
  expect(came()).toEqual([false, true])
  expect(paths).not.toContain('/two.html')
}, 60_000)

it.skipIf(!there)('a part of a row', async () => {
  await download({ url: row(2), clip: { start: 2, end: 5 } })
  expect(came()).toEqual([false, true])
}, 60_000)

/** A row whose video is not on the page any more: it says so, and nothing comes. */
async function gone(url: string): Promise<void> {
  expect(await engine.probe({ url, noPlaylist: true }, settings())).toMatchObject({ type: 'error', error: { code: 'not-found', message: 'This video is not on the page any more' } })
  asked.clear()
  const dir = join(BASE, 'out', String(++folder))
  mkdirSync(dir, { recursive: true })
  const task = engine.start(mediaItem({ url, qualityId: 'best', source: 'app' }, dir, { title: 'Two' }), { settings: settings(), limiter: fakeLimiter() }, recorder())
  await expect(task.done).rejects.toMatchObject({ code: 'not-found', message: 'This video is not on the page any more' })
  expect([came(), readdirSync(dir)]).toEqual([[false, false], []])
}

it.skipIf(!there)('a row whose place is past the end of the list now', () => gone(`${origin}/two.html#yakala-video=3`), 60_000)

it.skipIf(!there)('a row whose place has another video now', () => gone(`${origin}/two.html#yakala-video=2:another`), 60_000)

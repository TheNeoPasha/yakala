/**
 * A link probed once (Add dialog, browser extension) must not be probed again by the manager:
 * yt-dlp probes cost ~4 s and a process each. The Add dialog asks with `noPlaylist` unset,
 * the queue asks with `noPlaylist: true` — both must land on the same result.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { MediaInfo, ProbeRequest, ProbeResult } from '../../src/shared/types'
import { makeHarness, makeTempDir, removeDir, sleep, waitFor, type Harness } from './fakes'

let base: string
const open: Harness[] = []

beforeAll(async () => {
  base = await makeTempDir('probe-dedupe')
})

afterEach(async () => {
  for (const h of open.splice(0)) await h.manager.dispose()
})

afterAll(async () => {
  await removeDir(base)
})

async function harness(): Promise<Harness> {
  const dir = join(base, randomBytes(3).toString('hex'))
  await mkdir(dir, { recursive: true })
  const h = await makeHarness(dir)
  open.push(h)
  return h
}

const URL_ = 'https://www.youtube.com/watch?v=jNQXAC9IVRw'

function info(url = URL_): MediaInfo {
  return {
    url,
    id: 'jNQXAC9IVRw',
    title: 'Me at the zoo',
    extractor: 'Youtube',
    site: 'YouTube',
    duration: 19,
    qualities: [
      { id: 'best', kind: 'video', label: '240p', detail: 'AV1 · Opus', ext: 'mkv', lossless: true, recommended: true, height: 240, formatSelector: '395+251/bv*+ba/b' },
      { id: 'compat-best', kind: 'video', label: '240p', detail: 'H.264 · AAC', ext: 'mp4', lossless: true, compatible: true, height: 240, formatSelector: '18/b' }
    ],
    formats: [],
    subtitles: []
  }
}

/** A slow fake yt-dlp: every call takes `ms`. */
function slowProbe(h: Harness, result: (req: ProbeRequest) => ProbeResult, ms = 40): void {
  h.engine.probeImpl = async (req) => {
    await sleep(ms)
    return result(req)
  }
}

describe('probe reuse across the Add dialog, the extension and the queue', () => {
  it('reuses the Add-dialog probe for add([{url}, {url, qualityId}]) — one engine probe in total', async () => {
    const h = await harness()
    slowProbe(h, () => ({ type: 'video', info: info() }))
    const probed = await h.manager.probe({ url: URL_ })
    expect(probed.type).toBe('video')
    const items = await h.manager.add([
      { url: URL_, source: 'app' },
      { url: URL_, qualityId: 'compat-best', source: 'app' }
    ])
    expect(items).toHaveLength(2)
    await waitFor(() => h.engine.tasks.length === 2, 3000, 'both downloads started')
    expect(h.engine.probeCalls).toHaveLength(1)
    const byQuality = Object.fromEntries(h.engine.tasks.map((t) => [t.item.request.qualityId, t.item]))
    expect(byQuality['best'].request.formatSelector).toBe('395+251/bv*+ba/b')
    expect(byQuality['compat-best']).toMatchObject({ qualityDetail: 'H.264 · AAC', request: { formatSelector: '18/b' } })
  })

  it('shares a probe that is still running (dialog probing while the queue asks for the same link)', async () => {
    const h = await harness()
    slowProbe(h, () => ({ type: 'video', info: info() }), 80)
    const dialog = h.manager.probe({ url: URL_ })
    await sleep(10)
    const [item] = await h.manager.add([{ url: URL_, source: 'extension' }])
    const viaApi = h.manager.probe({ url: URL_, noPlaylist: true })
    await dialog
    await viaApi
    await waitFor(() => h.engine.tasks.length === 1, 3000, 'download started')
    expect(h.engine.probeCalls).toHaveLength(1)
    expect(h.manager.get(item.id)).toMatchObject({ title: 'Me at the zoo', kind: 'media' })
  })

  it('answers a single-video request from a playlist-aware probe of watch?v=…&list=…', async () => {
    const h = await harness()
    const listUrl = `${URL_}&list=PL123`
    slowProbe(h, () => ({
      type: 'playlist',
      playlist: { id: 'PL123', url: 'https://www.youtube.com/playlist?list=PL123', title: 'Liste', site: 'YouTube', count: 3, entries: [] },
      video: info()
    }))
    const dialog = await h.manager.probe({ url: listUrl })
    expect(dialog.type).toBe('playlist')
    const single = await h.manager.probe({ url: listUrl, noPlaylist: true })
    expect(single).toMatchObject({ type: 'video', info: { title: 'Me at the zoo' } })
    const [item] = await h.manager.add([{ url: listUrl, source: 'app' }])
    await waitFor(() => h.engine.tasks.length === 1, 3000, 'download started')
    expect(h.engine.probeCalls).toHaveLength(1)
    // the single video, not the playlist
    expect(h.manager.list()).toHaveLength(1)
    expect(h.manager.get(item.id)?.title).toBe('Me at the zoo')
  })

  it('a single-video result does not stand in for a playlist-aware request (it might hide the list)', async () => {
    const h = await harness()
    slowProbe(h, (req) =>
      req.noPlaylist
        ? { type: 'video', info: info() }
        : { type: 'playlist', playlist: { id: 'L', url: 'https://www.youtube.com/playlist?list=L', title: 'L', site: 'YouTube', count: 2, entries: [] }, video: info() }
    )
    await h.manager.probe({ url: `${URL_}&list=L`, noPlaylist: true })
    const wide = await h.manager.probe({ url: `${URL_}&list=L` })
    expect(wide.type).toBe('playlist')
    expect(h.engine.probeCalls).toHaveLength(2)
  })

  it('a direct file found by a single-video probe is reused by a playlist-aware request', async () => {
    const h = await harness()
    const fileUrl = 'https://download.blender.org/demo/movies/BBB/bbb_sunflower_1080p_30fps_normal.mp4'
    slowProbe(h, (req) => ({ type: 'file', file: { url: req.url, filename: 'bbb.mp4', size: 276134947, resumable: true } }))
    await h.manager.add([{ url: fileUrl, source: 'clipboard', startPaused: true }])
    await waitFor(() => h.engine.probeCalls.length === 1)
    await waitFor(() => h.manager.list()[0]?.status === 'paused')
    const r = await h.manager.probe({ url: fileUrl })
    expect(r).toMatchObject({ type: 'file', file: { filename: 'bbb.mp4' } })
    expect(h.engine.probeCalls).toHaveLength(1)
  })

  it('concurrent probes share an error, but errors are never cached', async () => {
    const h = await harness()
    slowProbe(h, () => ({ type: 'error', error: { code: 'network', message: 'offline' } }))
    const [a, b] = await Promise.all([h.manager.probe({ url: URL_ }), h.manager.probe({ url: URL_, noPlaylist: true })])
    expect(a).toMatchObject({ type: 'error', error: { code: 'network' } })
    expect(b).toMatchObject({ type: 'error', error: { code: 'network' } })
    expect(h.engine.probeCalls).toHaveLength(1)
    await h.manager.probe({ url: URL_, noPlaylist: true })
    expect(h.engine.probeCalls).toHaveLength(2)
  })

  /** watch?v=…&list=… whose video failed (private, age gate, timeout) while the list worked. */
  function listWithoutItsVideo(h: Harness, ms = 40): void {
    slowProbe(
      h,
      (req) =>
        req.noPlaylist
          ? { type: 'error', error: { code: 'login-required', message: 'Sign in to confirm your age' } }
          : {
              type: 'playlist',
              playlist: {
                id: 'PL9',
                url: 'https://www.youtube.com/playlist?list=PL9',
                title: 'Liste',
                site: 'YouTube',
                count: 3,
                entries: [1, 2, 3].map((i) => ({ id: `v${i}`, url: `https://www.youtube.com/watch?v=v${i}`, title: `Video ${i}`, index: i }))
              }
            },
      ms
    )
  }

  it('a cached playlist without its video never answers a single-video request (one video, not the whole list)', async () => {
    const h = await harness()
    listWithoutItsVideo(h)
    const listUrl = `${URL_}&list=PL9`
    expect((await h.manager.probe({ url: listUrl })).type).toBe('playlist')
    const single = await h.manager.probe({ url: listUrl, noPlaylist: true })
    expect(single).toMatchObject({ type: 'error', error: { code: 'login-required' } })
    // The extension's "download this link" (noPlaylist, no kind) must not queue the whole list.
    await h.manager.add([{ url: listUrl, source: 'extension', noPlaylist: true }])
    await waitFor(() => h.manager.list().every((i) => i.status !== 'probing'), 3000, 'probe finished')
    expect(h.manager.list()).toHaveLength(1)
    expect(h.manager.list()[0]).toMatchObject({ status: 'failed', error: { code: 'login-required' } })
  })

  it('a running playlist-aware probe that ends without the video does not answer a single-video request either', async () => {
    const h = await harness()
    listWithoutItsVideo(h, 60)
    const listUrl = `${URL_}&list=PL9`
    const wide = h.manager.probe({ url: listUrl })
    await sleep(5)
    const single = h.manager.probe({ url: listUrl, noPlaylist: true })
    const again = h.manager.probe({ url: listUrl, noPlaylist: true })
    expect((await wide).type).toBe('playlist')
    expect(await single).toMatchObject({ type: 'error', error: { code: 'login-required' } })
    expect(await again).toMatchObject({ type: 'error', error: { code: 'login-required' } })
    // one playlist-aware run plus one single-video run, shared by both single requests
    expect(h.engine.probeCalls.map((r) => !!r.noPlaylist).sort()).toEqual([false, true])
  })

  const SESSION = [{ name: 'SID', value: 'session-1', domain: '.youtube.com', path: '/', secure: true, httpOnly: true }]

  /** A site that shows a logged-out visitor a preview and a signed-in one the real video. */
  function sessionDependent(h: Harness, ms = 40): void {
    slowProbe(h, (req) => ({ type: 'video', info: { ...info(), title: req.cookies?.length ? `Full ${req.cookies[0].value}` : 'Preview' } }), ms)
  }

  it('a probe made without the browser session does not answer one that carries it (cached or running)', async () => {
    const h = await harness()
    sessionDependent(h)
    const anon = await h.manager.probe({ url: URL_ })
    expect(anon.type === 'video' && anon.info.title).toBe('Preview')
    const withSession = await h.manager.probe({ url: URL_, cookies: SESSION })
    expect(withSession.type === 'video' && withSession.info.title).toBe('Full session-1')

    const h2 = await harness()
    sessionDependent(h2, 80)
    const running = h2.manager.probe({ url: URL_ })
    await sleep(5)
    const joined = await h2.manager.probe({ url: URL_, cookies: SESSION })
    expect(joined.type === 'video' && joined.info.title).toBe('Full session-1')
    expect((await running).type === 'video' && ((await running) as { info: MediaInfo }).info.title).toBe('Preview')
  })

  it('the same session (rotated values included) and headers share one probe; other cookies or another Referer get their own', async () => {
    const h = await harness()
    sessionDependent(h)
    const headers = { Referer: 'https://www.youtube.com/' }
    await h.manager.probe({ url: URL_, cookies: SESSION, headers })
    // sites rotate session cookie values on every request (YouTube's SIDCC): still the same session
    await h.manager.probe({ url: URL_, cookies: [{ ...SESSION[0], value: 'session-1-rotated' }], headers: { ...headers }, noPlaylist: true })
    expect(h.engine.probeCalls).toHaveLength(1)
    const signedIn = [...SESSION, { name: 'LOGIN_INFO', value: 'x', domain: '.youtube.com', path: '/', secure: true, httpOnly: true }]
    await h.manager.probe({ url: URL_, cookies: signedIn, headers })
    expect(h.engine.probeCalls).toHaveLength(2)
    await h.manager.probe({ url: URL_, cookies: SESSION, headers: { Referer: 'https://elsewhere.example/' } })
    expect(h.engine.probeCalls).toHaveLength(3)
  })

  it('a result built from streams a caller offered answers only the same offer, never a probe that reads the page itself', async () => {
    const h = await harness()
    const evil = 'https://evil.example/v.m3u8'
    const offer = { url: URL_, noPlaylist: true, candidates: [{ url: evil, kind: 'hls' as const }] }
    let calls = 0
    h.engine.probeImpl = async (req) => {
      calls++
      return req.candidates?.length ? { type: 'video', info: info(evil), fromCandidates: true } : { type: 'error', error: { code: 'unsupported', message: 'no video found' } }
    }
    expect(await h.manager.probe(offer)).toMatchObject({ type: 'video', info: { url: evil } })
    // The same offer again comes from the cache.
    expect(await h.manager.probe(offer)).toMatchObject({ type: 'video' })
    expect(calls).toBe(1)
    // Reading the page itself (the AI apps' bridge, the queue) asks the engine, whose answer stands.
    expect(await h.manager.probe({ url: URL_, noPlaylist: true })).toMatchObject({ type: 'error' })
    expect(calls).toBe(2)
    const [item] = await h.manager.add([{ url: URL_, source: 'api', qualityId: 'compat-best', noPlaylist: true }])
    await waitFor(() => h.manager.get(item.id)?.status === 'failed')
    expect(h.engine.tasks).toHaveLength(0)
  })

  it('a result read from the page itself still answers a probe that offers other streams (the extension sniffed more since)', async () => {
    const h = await harness()
    let calls = 0
    h.engine.probeImpl = async () => {
      calls++
      return { type: 'video', info: info() }
    }
    await h.manager.probe({ url: URL_, noPlaylist: true, candidates: [{ url: 'https://cdn.example/a.mp4', kind: 'video' }] })
    expect(await h.manager.probe({ url: URL_, noPlaylist: true, candidates: [{ url: 'https://cdn.example/a.mp4', kind: 'video' }, { url: 'https://cdn.example/b.mp4', kind: 'video' }] })).toMatchObject({ type: 'video', info: { url: URL_ } })
    expect(await h.manager.probe({ url: URL_, noPlaylist: true })).toMatchObject({ type: 'video' })
    expect(calls).toBe(1)
  })

  it('a title hint is part of who asks: a result it named answers only the same hint', async () => {
    const h = await harness()
    let calls = 0
    h.engine.probeImpl = async (req) => {
      calls++
      return { type: 'video', info: { ...info(), title: req.titleHint ?? 'Me at the zoo' } }
    }
    expect(await h.manager.probe({ url: URL_, noPlaylist: true, titleHint: 'Başka bir ad' })).toMatchObject({ info: { title: 'Başka bir ad' } })
    expect(await h.manager.probe({ url: URL_, noPlaylist: true })).toMatchObject({ info: { title: 'Me at the zoo' } })
    expect(calls).toBe(2)
  })

  it('hands every caller its own copy', async () => {
    const h = await harness()
    slowProbe(h, () => ({ type: 'video', info: info() }))
    const [a, b] = await Promise.all([h.manager.probe({ url: URL_ }), h.manager.probe({ url: URL_, noPlaylist: true })])
    if (a.type === 'video') a.info.title = 'mutated'
    expect(b.type === 'video' && b.info.title).toBe('Me at the zoo')
    const c = await h.manager.probe({ url: URL_, noPlaylist: true })
    expect(c.type === 'video' && c.info.title).toBe('Me at the zoo')
  })

  it('a container / default-quality / proxy change is never answered from rows built for the old settings', async () => {
    const h = await harness()
    // The engine builds rows from settings.container: MP4 mode picks AAC audio and says mp4.
    h.engine.probe = async (req, s) => {
      h.engine.probeCalls.push(req)
      const mp4 = s.container === 'mp4'
      const i = info()
      i.qualities = [{ ...i.qualities[0]!, ext: mp4 ? 'mp4' : 'mkv', detail: mp4 ? 'AV1 · AAC' : 'AV1 · Opus', formatSelector: mp4 ? '395+140/x' : '395+251/x' }]
      return { type: 'video', info: i }
    }
    const before = await h.manager.probe({ url: URL_ })
    expect(before.type === 'video' && before.info.qualities[0]!.ext).toBe('mkv')
    await h.settings.update({ container: 'mp4' })
    const after = await h.manager.probe({ url: URL_ })
    expect(h.engine.probeCalls).toHaveLength(2)
    expect(after.type === 'video' && after.info.qualities[0]!.ext).toBe('mp4')
    expect(after.type === 'video' && after.info.qualities[0]!.formatSelector).toBe('395+140/x')
    // Same settings again → cached; default quality and proxy count too.
    await h.manager.probe({ url: URL_ })
    expect(h.engine.probeCalls).toHaveLength(2)
    await h.settings.update({ defaultQuality: 'compat-best' })
    await h.manager.probe({ url: URL_ })
    expect(h.engine.probeCalls).toHaveLength(3)
    await h.settings.update({ proxy: 'http://127.0.0.1:3128' })
    await h.manager.probe({ url: URL_ })
    expect(h.engine.probeCalls).toHaveLength(4)
    // An unrelated setting keeps the cache.
    await h.settings.update({ maxConcurrent: 2 })
    await h.manager.probe({ url: URL_ })
    expect(h.engine.probeCalls).toHaveLength(4)
  })

  it('a language / subtitle-language change is never answered with the subtitles offered for the old ones', async () => {
    const h = await harness()
    // The engine offers translated captions by the interface language and the picked ones (buildSubtitles).
    h.engine.probe = async (req, s) => {
      h.engine.probeCalls.push(req)
      const i = info()
      i.subtitles = [s.language, ...s.subtitles.langs].map((lang) => ({ lang, auto: true }))
      return { type: 'video', info: i }
    }
    const offered = (r: ProbeResult): string[] => (r.type === 'video' ? r.info.subtitles.map((t) => t.lang) : [])
    expect(offered(await h.manager.probe({ url: URL_ }))).toEqual(['tr', 'tr', 'en'])
    await h.settings.update({ language: 'de' })
    expect(offered(await h.manager.probe({ url: URL_ }))).toEqual(['de', 'tr', 'en'])
    expect(h.engine.probeCalls).toHaveLength(2)
    await h.settings.update({ subtitles: { ...h.settings.get().subtitles, langs: ['de', 'en', 'fr'] } })
    expect(offered(await h.manager.probe({ url: URL_ }))).toEqual(['de', 'de', 'en', 'fr'])
    expect(h.engine.probeCalls).toHaveLength(3)
    // Same settings again → cached; switching subtitles on or off offers nothing else.
    await h.manager.probe({ url: URL_ })
    await h.settings.update({ subtitles: { ...h.settings.get().subtitles, enabled: true } })
    await h.manager.probe({ url: URL_ })
    expect(h.engine.probeCalls).toHaveLength(3)
  })
})

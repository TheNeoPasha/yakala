/**
 * Site handling in the probe: Vimeo pages go through the public player (yt-dlp's page client needs
 * a login), running live streams are refused at probe time. yt-dlp is replaced by canned output.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CookieRecord, EngineStatus } from '../../src/shared/types'
import type { Binaries } from '../../src/main/engine/binaries'
import { probeWithYtDlp, type ProbeDeps } from '../../src/main/engine/ytdlp/probe'
import type { RunHandle, RunOptions, RunResult } from '../../src/main/engine/ytdlp/run'
import { downloadUrlFor, isYouTubeUrl, vimeoPlayerUrl } from '../../src/main/engine/ytdlp/sites'
import { settings, testLog } from './helpers/engine'
import { ROOT } from './helpers/media'

const FIX = join(__dirname, '..', 'fixtures', 'ytdlp')
/** A fixture without media URLs (keeps the HLS DRM peek from going to the network). */
function fixture(name: string, patch: Record<string, unknown> = {}): string {
  const j = JSON.parse(readFileSync(join(FIX, `${name}.json`), 'utf8')) as { formats?: Array<Record<string, unknown>> }
  for (const f of j.formats ?? []) delete f.url
  return JSON.stringify({ ...j, ...patch })
}

const LOGIN_WALL =
  'ERROR: [vimeo] 76979871: The web client only works when logged-in. Use --cookies, --cookies-from-browser, --username and --password, --netrc-cmd, or --netrc (vimeo) to provide account credentials.'

function fakeBinaries(): Binaries {
  const status: EngineStatus = { state: 'ready', components: [] }
  return {
    init: async () => status,
    getStatus: () => status,
    update: async () => status,
    ready: async () => ({ ytdlp: 'C:\\fake\\yt-dlp.exe' }),
    current: () => ({}),
    track: () => () => {},
    active: 0,
    processEnv: () => ({}),
    commonArgs: () => ({ jsRuntimeArgs: [], cacheDir: '' }),
    sweepRuntimeTemp: async () => {}
  }
}

type Answer = { stdout?: string; stderr?: string[]; code?: number }

/** Fake yt-dlp: answers by the URL after `--`, records every call. */
function fakeYtDlp(answer: (url: string, args: string[]) => Answer): { deps: ProbeDeps; calls: Array<{ url: string; args: string[] }> } {
  const calls: Array<{ url: string; args: string[] }> = []
  const run = (o: RunOptions): RunHandle => {
    const url = o.args[o.args.indexOf('--') + 1]
    calls.push({ url, args: o.args })
    const a = answer(url, o.args)
    const result: RunResult = {
      code: a.code ?? (a.stdout ? 0 : 1),
      signal: null,
      stdout: a.stdout ?? '',
      stderrTail: a.stderr ?? [],
      timedOut: false,
      aborted: false,
      killed: false,
      durationMs: 5
    }
    return { pid: 1, done: Promise.resolve(result), kill: async () => {} }
  }
  return { deps: { binaries: fakeBinaries(), log: testLog, tempDir: join(ROOT, 'test-output', 'engine-unit-sites'), run }, calls }
}

const COOKIE: CookieRecord = { name: 'vuid', value: 'x', domain: '.vimeo.com', path: '/', secure: true, httpOnly: false }

describe('vimeoPlayerUrl / downloadUrlFor (pure)', () => {
  it('maps vimeo.com video pages to the public player', () => {
    expect(vimeoPlayerUrl('https://vimeo.com/76979871')).toBe('https://player.vimeo.com/video/76979871')
    expect(vimeoPlayerUrl('https://www.vimeo.com/76979871/')).toBe('https://player.vimeo.com/video/76979871')
    expect(vimeoPlayerUrl('http://vimeo.com/1084537?share=copy#t=10')).toBe('https://player.vimeo.com/video/1084537')
    // unlisted videos carry their hash (path or ?h=)
    expect(vimeoPlayerUrl('https://vimeo.com/123456789/abcdef1234')).toBe('https://player.vimeo.com/video/123456789?h=abcdef1234')
    expect(vimeoPlayerUrl('https://vimeo.com/123456789?h=ABCDEF1234')).toBe('https://player.vimeo.com/video/123456789?h=abcdef1234')
  })
  it('leaves everything else alone', () => {
    for (const u of [
      'https://player.vimeo.com/video/76979871', // already the player
      'https://vimeo.com/channels/staffpicks/1242348473', // yt-dlp reads channel pages without login
      'https://vimeo.com/showcase/7966946',
      'https://vimeo.com/user12345',
      'https://vimeo.com/76979871/notahash!',
      'https://notvimeo.com/76979871',
      'https://vimeo.com.evil.example/76979871',
      'not a url'
    ])
      expect(vimeoPlayerUrl(u), u).toBeUndefined()
  })
  it('downloads use the player only without the user’s cookies', () => {
    expect(downloadUrlFor('https://vimeo.com/76979871', false)).toBe('https://player.vimeo.com/video/76979871')
    expect(downloadUrlFor('https://vimeo.com/76979871', true)).toBe('https://vimeo.com/76979871')
    expect(downloadUrlFor('https://www.youtube.com/watch?v=jNQXAC9IVRw', false)).toBe('https://www.youtube.com/watch?v=jNQXAC9IVRw')
  })
})

describe('Vimeo probe', () => {
  const S = settings()
  const vimeo = fixture('vimeo')

  it('without cookies: one yt-dlp run, on the public player (no doomed page run)', async () => {
    const { deps, calls } = fakeYtDlp((url) => (url.startsWith('https://player.vimeo.com/') ? { stdout: vimeo } : { stderr: [LOGIN_WALL] }))
    const out = await probeWithYtDlp(deps, { url: 'https://vimeo.com/76979871', settings: S })
    expect(calls.map((c) => c.url)).toEqual(['https://player.vimeo.com/video/76979871'])
    expect(calls[0].args).toContain('--no-playlist')
    expect(out.result.type).toBe('video')
    if (out.result.type !== 'video') return
    expect(out.result.info.url).toBe('https://player.vimeo.com/video/76979871') // what start() downloads
    expect(out.result.info.title).toBe('The New Vimeo Player (You Know, For Videos)')
    expect(out.result.info.site).toBe('Vimeo')
    expect(out.result.info.qualities.length).toBeGreaterThan(2)
  })

  it('with cookies: the page first (the user’s account may see more), the player when the page wants a login', async () => {
    const { deps, calls } = fakeYtDlp((url) => (url.startsWith('https://player.vimeo.com/') ? { stdout: vimeo } : { stderr: [LOGIN_WALL] }))
    const out = await probeWithYtDlp(deps, { url: 'https://vimeo.com/76979871', settings: S, cookies: [COOKIE] })
    expect(calls.map((c) => c.url)).toEqual(['https://vimeo.com/76979871', 'https://player.vimeo.com/video/76979871'])
    expect(out.result.type).toBe('video')
  })

  it('when the player refuses too, the page’s own error is reported', async () => {
    const { deps, calls } = fakeYtDlp((url) =>
      url.startsWith('https://player.vimeo.com/')
        ? { stderr: ['ERROR: [vimeo] 76979871: Cannot download embed-only video without embedding URL. Please call yt-dlp with the URL of the page that embeds this video.'] }
        : { stderr: [LOGIN_WALL] }
    )
    const out = await probeWithYtDlp(deps, { url: 'https://vimeo.com/76979871', settings: S })
    expect(calls).toHaveLength(2)
    expect(out.result).toMatchObject({ type: 'error', error: { code: 'login-required' } })
  })

  it('a DRM verdict from the player is final (no misleading "login required" from the page)', async () => {
    // Seen for real on 2026-11-06: vimeo.com/76979871 serves FairPlay SAMPLE-AES HLS through the player.
    const { deps, calls } = fakeYtDlp((url) =>
      url.startsWith('https://player.vimeo.com/') ? { stderr: ['ERROR: [vimeo] 76979871: This video is DRM protected'] } : { stderr: [LOGIN_WALL] }
    )
    const out = await probeWithYtDlp(deps, { url: 'https://vimeo.com/76979871', settings: S })
    expect(calls).toHaveLength(1)
    expect(out.result).toMatchObject({ type: 'error', error: { code: 'drm' } })
  })

  it('a Vimeo login wall maps to login-required (the UI then offers the browser extension)', async () => {
    const { deps } = fakeYtDlp(() => ({ stderr: [LOGIN_WALL] }))
    const out = await probeWithYtDlp(deps, { url: 'https://vimeo.com/channels/staffpicks/1', settings: S })
    expect(out.result).toMatchObject({ type: 'error', error: { code: 'login-required' } })
  })
})

describe('live streams', () => {
  const S = settings()
  it('a running live stream is refused at probe time with code "live"', async () => {
    const live = fixture('youtube-zoo', { is_live: true, live_status: 'is_live', duration: null })
    const { deps } = fakeYtDlp(() => ({ stdout: live }))
    const out = await probeWithYtDlp(deps, { url: 'https://www.youtube.com/watch?v=liveStream1', settings: S })
    expect(out.result).toMatchObject({ type: 'error', error: { code: 'live' } })
    expect(out.build).toBeUndefined() // nothing cached for start()
  })
  it('a finished live stream (was_live) is an ordinary video', async () => {
    const vod = fixture('youtube-zoo', { is_live: false, live_status: 'was_live' })
    const { deps } = fakeYtDlp(() => ({ stdout: vod }))
    const out = await probeWithYtDlp(deps, { url: 'https://www.youtube.com/watch?v=wasLive0001', settings: S })
    expect(out.result.type).toBe('video')
  })
  it('an upcoming premiere maps to "live"', async () => {
    const { deps } = fakeYtDlp(() => ({ stderr: ['ERROR: [youtube] premiere001: This live event will begin in 44 hours.'] }))
    const out = await probeWithYtDlp(deps, { url: 'https://www.youtube.com/watch?v=premiere001', settings: S })
    expect(out.result).toMatchObject({ type: 'error', error: { code: 'live' } })
  })
})

describe('watch?v=…&list=… when both probes fail', () => {
  const S = settings()
  it("reports the video's own reason (age gate), not the list's", async () => {
    const { deps, calls } = fakeYtDlp((_url, args) =>
      args.includes('--no-playlist')
        ? { stderr: ['ERROR: [youtube] abc123def45: Sign in to confirm your age. This video may be inappropriate for some users.'] }
        : { stderr: ['ERROR: [youtube:tab] PLx: The playlist does not exist.'] }
    )
    const out = await probeWithYtDlp(deps, { url: 'https://www.youtube.com/watch?v=abc123def45&list=PLx', settings: S })
    expect(calls).toHaveLength(2)
    expect(out.result).toMatchObject({ type: 'error', error: { code: 'age-restricted' } })
  })
  it('still returns the list when it worked, with the video when that worked too', async () => {
    const zoo = fixture('youtube-zoo')
    const list = JSON.stringify({ _type: 'playlist', id: 'PLx', title: 'Liste', webpage_url: 'https://www.youtube.com/playlist?list=PLx', extractor_key: 'YoutubeTab', entries: [{ _type: 'url', id: 'jNQXAC9IVRw', url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw', title: 'Me at the zoo' }], playlist_count: 1 })
    const { deps } = fakeYtDlp((_url, args) => ({ stdout: args.includes('--no-playlist') ? zoo : list }))
    const out = await probeWithYtDlp(deps, { url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw&list=PLx', settings: S })
    expect(out.result.type).toBe('playlist')
    expect(out.result.type === 'playlist' && out.result.video?.title).toBe('Me at the zoo')
  })
})

describe('isYouTubeUrl (the downloads that get range fragments and the YouTube fallbacks)', () => {
  it('youtube.com in all its hosts, youtu.be and youtube-nocookie.com; nothing that only looks like it', () => {
    for (const u of ['https://www.youtube.com/watch?v=jNQXAC9IVRw', 'https://m.youtube.com/watch?v=x', 'https://music.youtube.com/watch?v=x', 'https://youtu.be/jNQXAC9IVRw?si=a', 'https://www.youtube-nocookie.com/embed/x', 'https://youtube.com/shorts/x'])
      expect(isYouTubeUrl(u), u).toBe(true)
    for (const u of ['https://notyoutube.com/watch?v=x', 'https://youtube.com.evil.example/x', 'https://vimeo.com/1', 'ftp://youtube.com/x', 'not a url', undefined])
      expect(isYouTubeUrl(u), String(u)).toBe(false)
  })
})

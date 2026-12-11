/**
 * Facade routing without yt-dlp: fake binaries (nothing installed) + fake HttpEngine.
 * The yt-dlp paths themselves are covered by e2e-offline.test.ts.
 */
import { afterAll, describe, expect, it } from 'vitest'
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DownloadItem, EngineStatus } from '../../src/shared/types'
import type { DownloadTask, HttpEngine, HttpProbeResult } from '../../src/main/contracts'
import type { Binaries } from '../../src/main/engine/binaries'
import { createEngineWith, orderCandidates } from '../../src/main/engine/ytdlp/facade'
import { fakeHttpEngine, fakeLimiter, mediaItem, recorder, settings, testLog } from './helpers/engine'
import { ROOT } from './helpers/media'

const TMP = join(ROOT, 'test-output', 'engine-unit-facade')
afterAll(() => rmSync(TMP, { recursive: true, force: true }))

function noBinaries(): Binaries {
  const status: EngineStatus = { state: 'error', components: [], error: { code: 'engine-missing', message: 'Missing: yt-dlp' } }
  return {
    init: async () => status,
    getStatus: () => status,
    update: async () => status,
    ready: async () => ({}),
    current: () => ({}),
    track: () => () => {},
    active: 0,
    processEnv: () => ({ ...process.env }),
    commonArgs: () => ({ jsRuntimeArgs: [], cacheDir: '' }),
    sweepRuntimeTemp: async () => {}
  }
}

function engineWith(http: HttpEngine | undefined) {
  return createEngineWith(
    { userDataDir: join(TMP, 'user'), bundledBinDir: null, tempDir: join(TMP, 'tmp'), log: testLog },
    { binaries: noBinaries(), httpEngine: http }
  )
}

describe('probe routing', () => {
  const S = settings()

  it('invalid URLs never reach any engine', async () => {
    const http = fakeHttpEngine()
    const e = engineWith(http)
    for (const url of ['', 'not a url', 'ftp://x/y', 'javascript:alert(1)', 'file:///C:/x.mp4']) {
      expect(await e.probe({ url }, S)).toMatchObject({ type: 'error', error: { code: 'invalid-url' } })
    }
    expect(http.probes).toEqual([])
  })

  it('direct files are answered by the HTTP engine (generic CDN names get the page title)', async () => {
    const http = fakeHttpEngine()
    const e = engineWith(http)
    const r = await e.probe({ url: 'https://cdn.example.com/files/setup.exe' }, S)
    expect(r).toMatchObject({ type: 'file', file: { filename: 'setup.exe' } })
    const r2 = await e.probe({ url: 'https://cdn.example.com/v/videoplayback.mp4', titleHint: 'Kedi Videosu: En Komik' }, S)
    expect(r2).toMatchObject({ type: 'file', file: { filename: 'Kedi Videosu - En Komik.mp4' } })
    expect(await e.probe({ url: 'https://cdn.example.com/x/report.pdf', force: 'file' }, S)).toMatchObject({ type: 'file' })
  })

  it('known media hosts skip the HTTP pre-probe and go straight to yt-dlp', async () => {
    const http = fakeHttpEngine()
    const e = engineWith(http)
    const r = await e.probe({ url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw' }, S)
    expect(http.probes).toEqual([])
    expect(r).toMatchObject({ type: 'error', error: { code: 'engine-missing' } }) // no yt-dlp in this test
  })

  it('manifests and HTML pages go to yt-dlp after the pre-probe', async () => {
    const http = fakeHttpEngine()
    const e = engineWith(http)
    expect(await e.probe({ url: 'https://cdn.example.com/live/master.m3u8' }, S)).toMatchObject({ type: 'error', error: { code: 'engine-missing' } })
    expect(await e.probe({ url: 'https://news.example.com/article.html' }, S)).toMatchObject({ type: 'error', error: { code: 'engine-missing' } })
    expect(http.probes).toEqual(['https://cdn.example.com/live/master.m3u8', 'https://news.example.com/article.html'])
  })

  describe('why a link is no file', () => {
    /** An HTTP engine whose probe answers this. */
    const answering = (over: Partial<HttpProbeResult>): HttpEngine => ({ ...fakeHttpEngine(), probe: async (url) => ({ status: 403, finalUrl: url, isFile: false, isHtml: false, ...over }) })
    const url = 'https://files.example.com/get/film.mp4'
    const code = async (over: Partial<HttpProbeResult>, force?: 'file'): Promise<string | undefined> => {
      const r = await engineWith(answering(over)).probe({ url, ...(force ? { force } : {}) }, S)
      return r.type === 'error' ? r.error.code : r.type
    }
    it('an expired link is answered at once, without yt-dlp', async () => {
      // (There is no yt-dlp in this test: asked, it would say engine-missing.)
      expect(await code({ refusal: 'link-expired' })).toBe('link-expired')
      expect(await code({ refusal: 'link-expired' }, 'file')).toBe('link-expired')
    })
    it('a browser check: yt-dlp may still get past it', async () => {
      expect(await code({ refusal: 'browser-check' })).toBe('engine-missing')
      expect(await code({ refusal: 'browser-check' }, 'file')).toBe('browser-check')
    })
    it('asked for a file: what the status says, not always "not found"; a page is no file', async () => {
      expect([await code({ status: 404 }, 'file'), await code({ status: 403 }, 'file'), await code({ status: 429 }, 'file'), await code({ status: 503 }, 'file')]).toEqual(['not-found', 'login-required', 'rate-limited', 'network'])
      expect(await code({ status: 200, isHtml: true }, 'file')).toBe('not-a-file')
      expect(await code({ status: 200, manifest: 'hls' }, 'file')).toBe('unsupported')
    })
  })

  it('without an HTTP engine everything still goes through yt-dlp', async () => {
    const e = engineWith(undefined)
    expect(await e.probe({ url: 'https://cdn.example.com/a.mp4' }, S)).toMatchObject({ type: 'error', error: { code: 'engine-missing' } })
    expect(await e.probe({ url: 'https://cdn.example.com/a.mp4', force: 'file' }, S)).toMatchObject({ type: 'error', error: { code: 'engine-missing' } })
  })

  it('sniffed candidates: direct video candidates are tried through the HTTP engine', async () => {
    const http = fakeHttpEngine()
    const e = engineWith(http)
    const r = await e.probe(
      {
        url: 'https://news.example.com/article.html',
        pageUrl: 'https://news.example.com/article.html',
        titleHint: 'Haber Videosu',
        candidates: [{ url: 'https://cdn.example.com/v/index.mp4', kind: 'video', size: 5_000_000 }]
      },
      S
    )
    expect(r).toMatchObject({ type: 'file', file: { filename: 'Haber Videosu.mp4' } })
    // Built from what the caller offered: the manager keeps it apart from what the page itself gives.
    expect(r).toMatchObject({ fromCandidates: true })
  })

  it('candidate order: HLS/DASH first, then the largest video; duplicates and blob: dropped', () => {
    const order = orderCandidates([
      { url: 'https://c/a.mp4', kind: 'video', size: 10 },
      { url: 'blob:https://page/123', kind: 'video' },
      { url: 'https://c/b.mp4', kind: 'video', size: 1000 },
      { url: 'https://c/x.mpd', kind: 'dash' },
      { url: 'https://c/a.mp4', kind: 'video', size: 10 },
      { url: 'https://c/s.mp3', kind: 'audio' },
      { url: 'https://c/m.m3u8', kind: 'hls' }
    ]).map((c) => c.url)
    expect(order).toEqual(['https://c/x.mpd', 'https://c/m.m3u8', 'https://c/b.mp4', 'https://c/a.mp4', 'https://c/s.mp3'])
  })
})

describe('start / discard / dispose', () => {
  it('file items go to the HTTP engine; without one they fail with engine-missing', async () => {
    const started: string[] = []
    const http: HttpEngine = {
      ...fakeHttpEngine(),
      start(item): DownloadTask {
        started.push(item.id)
        return { done: Promise.resolve({ filePath: 'x', size: 1 }), pause: async () => {}, cancel: async () => {} }
      }
    }
    const item: DownloadItem = { ...mediaItem({ url: 'https://c/a.zip' }, TMP), kind: 'file' }
    const t = engineWith(http).start(item, { settings: settings(), limiter: fakeLimiter() }, recorder())
    expect(await t.done).toEqual({ filePath: 'x', size: 1 })
    expect(started).toEqual([item.id])
    const t2 = engineWith(undefined).start(item, { settings: settings(), limiter: fakeLimiter() }, recorder())
    await expect(t2.done).rejects.toMatchObject({ code: 'engine-missing' })
  })

  it('media item without yt-dlp fails cleanly with engine-missing', async () => {
    const t = engineWith(fakeHttpEngine()).start(mediaItem({ url: 'https://www.youtube.com/watch?v=x' }, TMP), { settings: settings(), limiter: fakeLimiter() }, recorder())
    await expect(t.done).rejects.toMatchObject({ code: 'engine-missing' })
  })

  it('discard deletes only this download\'s partials; completed items are never touched', async () => {
    const dir = join(TMP, 'discard')
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    for (const n of ['Klip.f137.mp4.part', 'Klip.f140.m4a', 'Klip.f137.mp4.ytdl', 'Klip.final.mov', 'Klip (2).mp4', 'Başka.mp4']) writeFileSync(join(dir, n), 'x')
    const engineState = { v: 1, engine: 'ytdlp', outputDir: dir, base: 'Klip', selector: 'bv*+ba/b', formatIds: ['137', '140'], createdAt: 1 }
    const e = engineWith(fakeHttpEngine())
    await e.discard({ ...mediaItem({ url: 'https://x' }, dir), status: 'completed', engineState })
    expect(readdirSync(dir)).toHaveLength(6)
    await e.discard({ ...mediaItem({ url: 'https://x' }, dir), status: 'paused', engineState })
    expect(readdirSync(dir).sort()).toEqual(['Başka.mp4', 'Klip (2).mp4', 'Klip.final.mov'])
    await e.discard({ ...mediaItem({ url: 'https://x' }, dir), status: 'paused' }) // no state: nothing to do
  })

  it('dispose disposes the HTTP engine', async () => {
    let disposed = 0
    const e = engineWith({ ...fakeHttpEngine(), dispose: async () => void disposed++ })
    await e.dispose()
    expect(disposed).toBe(1)
  })

  it('init removes the cookie files a killed session left in the temp dir, even when restarted right away', async () => {
    const tmp = join(TMP, 'tmp')
    mkdirSync(tmp, { recursive: true })
    const leftover = join(tmp, 'yk-cookies-feedfacecafebeef00112233.txt')
    writeFileSync(leftover, '# Netscape HTTP Cookie File\n.instagram.com\tTRUE\t/\tTRUE\t0\tsessionid\tsecret\n') // seconds old
    writeFileSync(join(tmp, 'other.txt'), 'keep')
    await engineWith(undefined).init(() => {})
    await expect.poll(() => readdirSync(tmp).filter((n) => n.startsWith('yk-cookies-'))).toEqual([])
    expect(readdirSync(tmp)).toContain('other.txt')
  })
})

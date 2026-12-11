/**
 * Unit tests for the extension's pure logic (no browser): network classification and manifest
 * parsing (lib/sniff.js), the download hand-off rule (lib/handoff.js), formatting (lib/util.js),
 * where the "İndir" pill goes and what is remembered when it is dragged (content/ui.js layout,
 * lib/util.js buttonSpots) and the completeness of the Turkish/English strings (lib/i18n.js).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, test } from 'vitest'

interface Candidate {
  url: string
  kind: string
  ext?: string
  mime?: string
  size?: number
  label?: string
}
interface Facts {
  master?: boolean
  height?: number
  variants?: number
  children?: string[]
  duration?: number
  live?: boolean
  drm?: boolean
}
interface Item {
  id: string
  kind: string
  ts: number
  older?: boolean
  height?: number
  size?: number
}
interface SniffModule {
  classify(d: { url: string; statusCode?: number; responseHeaders?: Array<{ name: string; value: string }>; type?: string; requestRange?: string }): Candidate | null
  parseHls(text: string, base: string): Facts | null
  parseDash(text: string): Facts | null
  dedupeKey(url: string): string
  sortItems(items: Item[]): Item[]
}
interface HandoffModule {
  isHandoffCandidate(item: Record<string, unknown>): boolean
  HANDOFF_MIN_BYTES: number
}
interface UtilApi {
  formatBytes(n: number, lang: string): string
  formatDuration(s: number): string
  formatPercent(p: number, lang: string): string
  isHttpUrl(v: string): boolean
  extOf(url: string): string
  fileNameOf(url: string): string
  mediaBadge(c: { kind: string; url: string; ext?: string; mime?: string }, words?: { audio: string; video: string }): string
  heightLabel(h: number): string
  truncate(s: string, n: number): string
  cleanText(s: string, n?: number): string
  cleanSpot(raw: unknown): Spot | null
  cleanSpots(raw: unknown): Record<string, Spot>
  spotFor(spots: Record<string, Spot>, host: string): Spot | null
  withSpot(raw: unknown, host: string, spot: unknown): Record<string, Spot>
}
interface Spot {
  anchor: string
  corner: string
  dx: number
  dy: number
  n?: number
}
interface Rect {
  left: number
  top: number
  right: number
  bottom: number
}
interface Place {
  x: number
  y: number
}
interface Viewport {
  w: number
  h: number
}
interface LayoutApi {
  GAP: number
  MARGIN: number
  NEAR: number
  DRAG_START: number
  outsidePlaces(r: Rect, w: number, h: number): Place[]
  fitsViewport(p: Place, w: number, h: number, vp: Viewport): boolean
  freePlace(places: Place[], w: number, h: number, vp: Viewport, covers: (p: Place) => boolean): number
  pickPlace(places: Place[], w: number, h: number, vp: Viewport, covers: (p: Place) => boolean): number
  clampPlace(p: Place, w: number, h: number, vp: Viewport): Place
  overlaps(p: Place, w: number, h: number, r: Rect): boolean
  isDrag(dx: number, dy: number): boolean
  spotFromDrop(cx: number, cy: number, r: Rect | null, vp: Viewport): Spot
  placeFromSpot(spot: Spot, r: Rect | null, w: number, h: number, vp: Viewport): Place
}
interface I18nApi {
  STRINGS: { tr: Record<string, string>; en: Record<string, string> } & Record<string, Record<string, string>>
  t(key: string, vars?: Record<string, unknown>): string
  setLang(l: string): void
  getLang(): string
  has(l: unknown): boolean
  browserDefault(): string
  errorText(code: string): { title: string; body: string }
}

/** The app's languages (src/shared/languages.ts) and the folders of _locales that hold their texts. */
const LOCALE_FOLDER: Record<string, string> = { tr: 'tr', en: 'en', de: 'de', es: 'es', id: 'id', it: 'it', 'pt-BR': 'pt_BR', ru: 'ru' }

type FileResult = { type: 'file'; file: { url: string; finalUrl?: string; filename?: string; size?: number; headers?: Record<string, string> } }
interface ViewApi {
  knownHeight(result: unknown, ctx: unknown): number
  requestFor(result: unknown, option: unknown, ctx: unknown): Record<string, unknown>
}

const EXT = join(__dirname, '../../extension')
const g = globalThis as unknown as { chrome?: unknown; YakalaUtil?: UtilApi; YakalaI18n?: I18nApi; YakalaView?: ViewApi; YakalaUI?: { layout: LayoutApi } }

let S: SniffModule
let H: HandoffModule
let U: UtilApi
let I18N: I18nApi
let V: ViewApi
let L: LayoutApi

beforeAll(async () => {
  // lib/api.js reads the manifest version at load time; nothing else touches chrome.* on import.
  g.chrome = { runtime: { getManifest: () => ({ version: '1.0.0' }), id: 'test' }, i18n: { getUILanguage: () => 'tr-TR' } }
  await import('../../extension/lib/util.js' as string)
  await import('../../extension/lib/i18n.js' as string)
  U = g.YakalaUtil!
  I18N = g.YakalaI18n!
  // the menu builds DOM only when it renders: its model helpers load (and run) without a document
  await import('../../extension/lib/menu-view.js' as string)
  V = g.YakalaView!
  // the same for the in-page UI: the DOM is built by create(); its geometry is plain arithmetic
  await import('../../extension/content/ui.js' as string)
  L = g.YakalaUI!.layout
  S = (await import('../../extension/lib/sniff.js' as string)) as SniffModule
  H = (await import('../../extension/lib/handoff.js' as string)) as HandoffModule
})

const hdr = (o: Record<string, string>) => Object.entries(o).map(([name, value]) => ({ name, value }))

describe('sniffer: classify', () => {
  test('manifests by extension or MIME type, whatever their size', () => {
    const hls = S.classify({ url: 'https://cdn.example/a/master.m3u8?token=x', statusCode: 200, responseHeaders: hdr({ 'Content-Length': '800' }) })
    expect(hls?.kind).toBe('hls')
    // 800 bytes is the playlist, not the video: a manifest never reports a size (the popup said "278 B")
    expect(hls?.size).toBeUndefined()
    expect(S.classify({ url: 'https://cdn.example/x/manifest.mpd', statusCode: 200, responseHeaders: hdr({ 'Content-Length': '4096' }) })?.size).toBeUndefined()
    expect(S.classify({ url: 'https://cdn.example/play', statusCode: 200, responseHeaders: hdr({ 'Content-Type': 'application/vnd.apple.mpegurl' }) })?.kind).toBe('hls')
    expect(S.classify({ url: 'https://cdn.example/x/manifest.mpd', statusCode: 200 })?.kind).toBe('dash')
    expect(S.classify({ url: 'https://cdn.example/stream', statusCode: 200, responseHeaders: hdr({ 'content-type': 'application/dash+xml; charset=utf-8' }) })?.kind).toBe('dash')
    expect(S.classify({ url: 'https://cdn.example/v.f4m', statusCode: 200 })).toMatchObject({ kind: 'other', label: 'HDS' })
    expect(S.classify({ url: 'https://cdn.example/v.ism/Manifest', statusCode: 200 })).toMatchObject({ kind: 'other', label: 'ISM' })
  })

  test('media files: total size from Content-Range, small ones ignored', () => {
    expect(S.classify({ url: 'https://cdn.example/film.mp4', statusCode: 206, responseHeaders: hdr({ 'Content-Range': 'bytes 0-1023/52428800', 'Content-Type': 'video/mp4' }) })).toMatchObject({ kind: 'video', size: 52428800, ext: 'mp4' })
    expect(S.classify({ url: 'https://cdn.example/clip.mp4', statusCode: 200, responseHeaders: hdr({ 'Content-Length': String(100 * 1024) }) })).toBeNull()
    expect(S.classify({ url: 'https://cdn.example/song.mp3', statusCode: 200, responseHeaders: hdr({ 'Content-Length': String(5e6) }) })).toMatchObject({ kind: 'audio', size: 5e6 })
    expect(S.classify({ url: 'https://cdn.example/getvideo?id=1', statusCode: 200, responseHeaders: hdr({ 'Content-Type': 'video/webm', 'Content-Length': '9000000' }) })?.kind).toBe('video')
    expect(S.classify({ url: 'https://cdn.example/blob', statusCode: 206, type: 'media', responseHeaders: hdr({ 'Content-Type': 'application/octet-stream', 'Content-Range': 'bytes 0-1/9000000' }) })?.kind).toBe('video')
  })

  test('segments, fragments, error pages and failures are noise', () => {
    for (const url of ['https://cdn.example/s/seg1.ts', 'https://cdn.example/s/chunk-3.m4s', 'https://cdn.example/s/a.aac', 'https://cdn.example/subs.vtt']) {
      expect(S.classify({ url, statusCode: 200, responseHeaders: hdr({ 'Content-Length': '9000000' }) }), url).toBeNull()
    }
    expect(S.classify({ url: 'https://cdn.example/x', statusCode: 200, responseHeaders: hdr({ 'Content-Type': 'video/mp2t' }) })).toBeNull()
    expect(S.classify({ url: 'https://cdn.example/seg-12.mp4', statusCode: 200, responseHeaders: hdr({ 'Content-Length': String(2e6) }) })).toBeNull()
    expect(S.classify({ url: 'https://cdn.example/video_init.mp4', statusCode: 200 })).toBeNull()
    // …but a real (< 20 MB, so the name rule applies) file whose name merely starts like a keyword is kept
    expect(S.classify({ url: 'https://cdn.example/fragrance-commercial.mp4', statusCode: 200, responseHeaders: hdr({ 'Content-Length': String(8e6) }) })?.kind).toBe('video')
    expect(S.classify({ url: 'https://cdn.example/segment-of-the-day.mp4', statusCode: 200, responseHeaders: hdr({ 'Content-Length': String(8e6) }) })?.kind).toBe('video')
    expect(S.classify({ url: 'https://cdn.example/v.mp4', statusCode: 206, requestRange: 'bytes=5000-', responseHeaders: hdr({}) })).toBeNull()
    expect(S.classify({ url: 'https://cdn.example/v.mp4', statusCode: 200, responseHeaders: hdr({ 'Content-Type': 'text/html', 'Content-Length': '9000000' }) })).toBeNull()
    expect(S.classify({ url: 'https://cdn.example/v.mp4', statusCode: 404 })).toBeNull()
    expect(S.classify({ url: 'blob:https://x/1', statusCode: 200 })).toBeNull()
  })

  test("CDNs of sites yt-dlp handles by page URL, and ad servers, are skipped", () => {
    for (const url of [
      'https://rr3---sn-x.googlevideo.com/videoplayback?itag=22',
      'https://scontent.cdninstagram.com/v/t50/abc.mp4',
      'https://video.xx.fbcdn.net/v/a.mp4',
      'https://v16-webapp.tiktokcdn.com/a/b.mp4',
      'https://video.twimg.com/ext_tw_video/1/pu/pl/master.m3u8',
      'https://s0.2mdn.net/videoplayback/ad.mp4',
      'https://imasdk.googleapis.com/js/x.mp4',
      'https://drive.example/videoplayback?id=1'
    ]) {
      expect(S.classify({ url, statusCode: 200, responseHeaders: hdr({ 'Content-Length': '9000000' }) }), url).toBeNull()
    }
  })

  test('dedupe keys ignore volatile/token params and param order', () => {
    expect(S.dedupeKey('https://cdn.example/a/master.m3u8?token=abc&x=1&_=123')).toBe(S.dedupeKey('https://cdn.example/a/master.m3u8?x=1&token=def'))
    expect(S.dedupeKey('https://cdn.example/v.mp4?n=1')).not.toBe(S.dedupeKey('https://cdn.example/v.mp4?n=2'))
  })

  test('sorting: current page first, streams before files, bigger first', () => {
    const items: Item[] = [
      { id: 'a', kind: 'video', ts: 1, size: 10 },
      { id: 'b', kind: 'hls', ts: 2, height: 720 },
      { id: 'c', kind: 'hls', ts: 3, height: 1080 },
      { id: 'd', kind: 'video', ts: 0, size: 99, older: true },
      { id: 'e', kind: 'audio', ts: 4 }
    ]
    expect(S.sortItems(items).map((i) => i.id)).toEqual(['c', 'b', 'a', 'e', 'd'])
  })
})

describe('sniffer: manifest parsing', () => {
  const MASTER = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Türkçe",LANGUAGE="tr",URI="audio/tr.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360
low/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,AUDIO="aud"
https://other.example/hi/index.m3u8?sig=1
#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=90000,URI="iframes.m3u8"
`
  test('HLS master: best resolution, variants, child playlists resolved', () => {
    const f = S.parseHls(MASTER, 'https://cdn.example/v/master.m3u8')!
    expect(f).toMatchObject({ master: true, height: 1080, variants: 2 })
    expect(f.children).toEqual([
      'https://cdn.example/v/audio/tr.m3u8',
      'https://cdn.example/v/low/index.m3u8',
      'https://other.example/hi/index.m3u8?sig=1',
      'https://cdn.example/v/iframes.m3u8'
    ])
    // vertical video: the short side is the "p" value
    expect(S.parseHls('#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=1080x1920\nv.m3u8\n', 'https://x/m.m3u8')?.height).toBe(1080)
  })

  test('HLS media playlist: duration, VOD vs live, DRM only for real key systems', () => {
    const vod = '\uFEFF#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6.0,\na.ts\n#EXTINF:6.0,\nb.ts\n#EXTINF:3.5,\nc.ts\n#EXT-X-ENDLIST\n'
    expect(S.parseHls(vod, 'https://x/i.m3u8')).toMatchObject({ master: false, duration: 16, live: false })
    expect(S.parseHls('#EXTM3U\n#EXTINF:6,\na.ts\n', 'https://x/i.m3u8')?.live).toBe(true)
    expect(S.parseHls('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="k"\n#EXTINF:6,\na.ts\n#EXT-X-ENDLIST', 'https://x/i.m3u8')?.drm).toBeUndefined()
    expect(S.parseHls('#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://k",KEYFORMAT="com.apple.streamingkeydelivery"\n#EXTINF:6,\na.ts', 'https://x/i.m3u8')?.drm).toBe(true)
    expect(S.parseHls('<html>not a playlist</html>', 'https://x/i.m3u8')).toBeNull()
  })

  test('DASH: protection, best height, duration, live', () => {
    const mpd = `<?xml version="1.0"?><MPD type="static" mediaPresentationDuration="PT1M30.5S">
      <Period><AdaptationSet><ContentProtection schemeIdUri="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"/>
      <Representation id="1" width="1280" height="720"/><Representation id="2" width="3840" height="2160"/></AdaptationSet></Period></MPD>`
    expect(S.parseDash(mpd)).toEqual({ drm: true, height: 2160, duration: 91, live: false })
    expect(S.parseDash('<MPD type="dynamic"><Representation width="1080" height="1920"/></MPD>')).toEqual({ height: 1080, live: true })
    expect(S.parseDash('<MPD><ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011"/></MPD>')?.drm).toBeUndefined()
    expect(S.parseDash('nope')).toBeNull()
  })
})

describe('manifest', () => {
  const manifest = (): { permissions: string[]; optional_permissions?: string[]; host_permissions: string[]; key?: string } =>
    JSON.parse(readFileSync(join(EXT, 'manifest.json'), 'utf8'))

  test('least privilege: no "tabs" (host access gives tab URLs); "downloads" only when the user opts in', () => {
    const m = manifest()
    expect(m.permissions).not.toContain('tabs')
    expect(m.permissions).not.toContain('downloads') // "Manage your downloads" only for the opt-in hand-off
    expect(m.optional_permissions).toEqual(['downloads'])
    expect(m.permissions).toContain('activeTab') // no warning; keeps the popup working on restricted sites
    expect(m.host_permissions).toEqual(['<all_urls>'])
    expect(m.key).toBeTruthy() // pins the id the app allow-lists
  })

  test('every chrome.<api> the extension calls is covered by a permission it has', () => {
    const m = manifest()
    const all = new Set([...m.permissions, ...(m.optional_permissions ?? [])])
    const needs: Record<string, string> = {
      cookies: 'cookies',
      webRequest: 'webRequest',
      webNavigation: 'webNavigation',
      scripting: 'scripting',
      contextMenus: 'contextMenus',
      downloads: 'downloads',
      storage: 'storage'
    }
    const files: string[] = []
    const walk = (dir: string): void => {
      for (const e of readdirSync(dir)) {
        const p = join(dir, e)
        if (statSync(p).isDirectory()) walk(p)
        else if (p.endsWith('.js')) files.push(p)
      }
    }
    walk(EXT)
    for (const f of files) {
      for (const [, api] of readFileSync(f, 'utf8').matchAll(/chrome\.(\w+)\./g)) {
        if (needs[api]) expect(all.has(needs[api]), `${f}: chrome.${api}`).toBe(true)
      }
    }
  })
})

describe('download hand-off rule', () => {
  const base = { state: 'in_progress', url: 'https://files.example/arsiv.zip', totalBytes: 50 * 1024 * 1024 }
  test('takes big archives / installers / media over http(s)', () => {
    expect(H.isHandoffCandidate(base)).toBe(true)
    expect(H.isHandoffCandidate({ ...base, url: 'https://files.example/dl?id=7', filename: 'C:\\Users\\a\\Downloads\\Kurulum.exe' })).toBe(true)
    expect(H.isHandoffCandidate({ ...base, url: 'https://files.example/dl?id=7', mime: 'application/x-7z-compressed' })).toBe(true)
    expect(H.isHandoffCandidate({ ...base, url: 'https://cdn.example/film.mkv' })).toBe(true)
  })
  test('leaves everything else to the browser', () => {
    expect(H.isHandoffCandidate({ ...base, totalBytes: H.HANDOFF_MIN_BYTES - 1 })).toBe(false)
    expect(H.isHandoffCandidate({ ...base, totalBytes: 0 })).toBe(false) // unknown size
    expect(H.isHandoffCandidate({ ...base, url: 'blob:https://x/1' })).toBe(false)
    expect(H.isHandoffCandidate({ ...base, url: 'data:application/zip;base64,AAAA' })).toBe(false)
    expect(H.isHandoffCandidate({ ...base, incognito: true })).toBe(false)
    expect(H.isHandoffCandidate({ ...base, byExtensionId: 'abc' })).toBe(false)
    expect(H.isHandoffCandidate({ ...base, state: 'complete' })).toBe(false)
    expect(H.isHandoffCandidate({ ...base, url: 'https://x.example/page.html' })).toBe(false)
    expect(H.isHandoffCandidate({ ...base, url: 'https://x.example/doc.pdf' })).toBe(false)
  })
})

describe('quality menu model (lib/menu-view.js)', () => {
  const src = 'https://cdn.example/v/klip.mp4?sig=1'
  const file = (url: string, extra: Partial<FileResult['file']> = {}): FileResult => ({ type: 'file', file: { url, filename: 'klip.mp4', size: 3_000_000, ...extra } })
  const ctx = { url: src, mediaSrc: src, width: 1280, height: 720, titleHint: 'Gün batımı', poster: 'https://cdn.example/p.jpg' }

  test('a direct file shows its resolution only when the page’s <video> plays exactly that file', () => {
    expect(V.knownHeight(file(src), ctx)).toBe(720)
    expect(V.knownHeight(file('https://cdn.example/v/klip.mp4?sig=0', { finalUrl: src }), ctx)).toBe(720) // redirected
    expect(V.knownHeight(file(src), { ...ctx, width: 1080, height: 1920 })).toBe(1080) // vertical: the short side
    expect(V.knownHeight(file('https://cdn.example/v/other.mp4'), ctx)).toBe(0) // another file: unknown
  })

  test('…and is 0 (no label) whenever anything is unknown', () => {
    expect(V.knownHeight(file(src), { ...ctx, width: undefined, height: undefined })).toBe(0) // metadata not loaded yet
    expect(V.knownHeight(file(src), { ...ctx, height: 0 })).toBe(0)
    expect(V.knownHeight(file(src), { url: src })).toBe(0) // popup list items carry no <video> facts
    expect(V.knownHeight(file(src), null)).toBe(0)
    expect(V.knownHeight(null, ctx)).toBe(0)
    expect(V.knownHeight({ type: 'video', info: { qualities: [] } }, ctx)).toBe(0) // only for direct files
    expect(U.heightLabel(V.knownHeight(file(src), {}))).toBe('')
  })

  test('a direct-file request carries the stream’s headers and the poster, and names generic files after the page', () => {
    const req = V.requestFor(file(src, { filename: 'video.mp4', headers: { Referer: 'https://site.example/izle' } }), null, ctx)
    expect(req).toEqual({
      url: src,
      kind: 'file',
      qualityId: 'file',
      title: 'Gün batımı',
      filename: 'Gün batımı',
      expectedSize: 3_000_000,
      headers: { Referer: 'https://site.example/izle' },
      thumbnail: 'https://cdn.example/p.jpg'
    })
    const named = V.requestFor(file(src, { filename: 'Konya Gezisi 2026.mp4' }), null, { ...ctx, poster: 'javascript:alert(1)' })
    expect(named).toEqual({ url: src, kind: 'file', qualityId: 'file', title: 'Konya Gezisi 2026.mp4', expectedSize: 3_000_000 })
  })
})

describe('cookies for the app (lib/context.js)', () => {
  interface StubCookie {
    name: string
    value: string
    domain: string
    path: string
    sameSite: 'no_restriction' | 'lax' | 'strict' | 'unspecified'
    secure?: boolean
  }
  interface ContextModule {
    collectCookies(urls: string[], tab: unknown, opts?: { topUrl?: string }): Promise<Array<{ name: string }>>
    siteOf(url: string): string
  }
  const jar: StubCookie[] = [
    { name: 'oturum', value: 'lax-1', domain: '.banka.example', path: '/', sameSite: 'lax', secure: true },
    { name: 'eski', value: 'unspec-2', domain: 'www.banka.example', path: '/', sameSite: 'unspecified' },
    { name: 'same_site_csrf', value: 'strict-3', domain: '.banka.example', path: '/', sameSite: 'strict', secure: true },
    { name: 'gomulu', value: 'none-4', domain: '.banka.example', path: '/', sameSite: 'no_restriction', secure: true }
  ]
  let C: ContextModule
  beforeAll(async () => {
    const chromeStub = g.chrome as Record<string, unknown>
    chromeStub['cookies'] = {
      getAll: async ({ url }: { url: string }) => {
        const host = new URL(url).hostname
        return jar.filter((c) => host === c.domain.replace(/^\./, '') || (c.domain.startsWith('.') && host.endsWith(c.domain)))
      },
      getAllCookieStores: async () => []
    }
    C = (await import('../../extension/lib/context.js' as string)) as ContextModule
  })
  const names = (list: Array<{ name: string }>): string[] => list.map((c) => c.name).sort()

  test('a cross-site URL gets no SameSite=Strict cookies (the browser would not send them either)', async () => {
    // a page points its <video> at another site's URL: the app must not call it with Strict cookies
    const cross = await C.collectCookies(['https://www.banka.example/hesap/sil?onay=1'], null, { topUrl: 'https://kotu.example/izle' })
    expect(names(cross)).toEqual(['eski', 'gomulu', 'oturum']) // Lax/None: what a link click would send
  })

  test('same-site URLs and unknown top pages keep every cookie', async () => {
    const all = ['eski', 'gomulu', 'oturum', 'same_site_csrf']
    expect(names(await C.collectCookies(['https://www.banka.example/v.mp4'], null, { topUrl: 'https://izle.banka.example/video/1' }))).toEqual(all)
    expect(names(await C.collectCookies(['https://www.banka.example/v.mp4'], null))).toEqual(all)
  })

  test('site = registrable domain, also under two-level country suffixes', () => {
    expect(C.siteOf('https://www.trt.com.tr/canli')).toBe('trt.com.tr')
    expect(C.siteOf('https://cdn-2.trt.com.tr/x.m3u8')).toBe('trt.com.tr')
    expect(C.siteOf('https://kotu.com.tr/')).not.toBe(C.siteOf('https://banka.com.tr/'))
    expect(C.siteOf('https://video.bbc.co.uk/a')).toBe('bbc.co.uk')
    expect(C.siteOf('https://m.youtube.com/watch?v=1')).toBe('youtube.com')
    expect(C.siteOf('http://127.0.0.1:8080/v.mp4')).toBe('127.0.0.1')
    expect(C.siteOf('http://localhost/v')).toBe('localhost')
    expect(C.siteOf('not a url')).toBe('')
  })
})

describe('formatting (lib/util.js)', () => {
  test('sizes, durations, percentages in Turkish and English', () => {
    expect(U.formatBytes(1_288_490_188, 'tr')).toBe('1,2 GB')
    expect(U.formatBytes(1_288_490_188, 'en')).toBe('1.2 GB')
    expect(U.formatBytes(98_500_000, 'tr')).toBe('93,9 MB')
    expect(U.formatBytes(643_000_000, 'tr')).toBe('613 MB')
    expect(U.formatBytes(512, 'tr')).toBe('512 B')
    expect(U.formatBytes(Number.NaN, 'tr')).toBe('')
    expect(U.formatDuration(225)).toBe('3:45')
    expect(U.formatDuration(3723)).toBe('1:02:03')
    expect(U.formatDuration(0)).toBe('')
    expect(U.formatPercent(45.7, 'tr')).toBe('%45')
    expect(U.formatPercent(45.7, 'en')).toBe('45%')
  })
  test('and in the other languages of the app, as each writes them', () => {
    expect(U.formatBytes(1_288_490_188, 'de')).toBe('1,2 GB')
    expect(U.formatBytes(1_288_490_188, 'pt-BR')).toBe('1,2 GB')
    expect(U.formatBytes(1_288_490_188, 'ru')).toBe('1,2 ГБ')
    expect(U.formatPercent(45.7, 'de')).toBe('45\u00a0%')
    expect(U.formatPercent(45.7, 'id')).toBe('45%')
    // A language the extension does not know is written like Turkish, as before.
    expect(U.formatPercent(45.7, 'xx')).toBe('%45')
  })
  test('URL helpers and labels', () => {
    expect(U.isHttpUrl('https://a.example/x')).toBe(true)
    expect(U.isHttpUrl('javascript:alert(1)')).toBe(false)
    expect(U.extOf('https://a.example/v/Master.M3U8?x=1')).toBe('m3u8')
    expect(U.fileNameOf('https://a.example/d/%C5%9Fark%C4%B1%20%C3%A7%C3%B6p.mp4')).toBe('şarkı çöp.mp4')
    expect(U.mediaBadge({ kind: 'hls', url: 'https://a/x' })).toBe('HLS')
    expect(U.mediaBadge({ kind: 'video', url: 'https://a/x.webm' })).toBe('WEBM')
    // Neither a type nor an extension: the words of the extension's language.
    expect(U.mediaBadge({ kind: 'audio', url: 'https://a/x' }, { audio: 'АУДИО', video: 'ВИДЕО' })).toBe('АУДИО')
    expect(U.mediaBadge({ kind: 'video', url: 'https://a/x' })).toBe('VIDEO')
    expect(U.heightLabel(2160)).toBe('4K')
    expect(U.heightLabel(1080)).toBe('1080p')
    expect(U.truncate('😀😀😀😀', 3)).toBe('😀…') // never cuts a surrogate pair
    expect(U.cleanText('  Başlık\n\t— ÇĞİÖŞÜ  ')).toBe('Başlık — ÇĞİÖŞÜ')
  })
})

describe('where the "İndir" pill goes (content/ui.js layout)', () => {
  const vp: Viewport = { w: 1280, h: 800 }
  // a 640×360 video with room on every side, and the pill's real size (grip + icon + "İndir")
  const video: Rect = { left: 100, top: 200, right: 740, bottom: 560 }
  const W = 100
  const H = 34
  const none = (): boolean => false

  test('places around the video, in the asked order, all outside its box and GAP px away', () => {
    expect(L.GAP).toBe(8)
    const places = L.outsidePlaces(video, W, H)
    expect(places).toEqual([
      { x: 640, y: 158 }, // above, right edges aligned, bottom edge 8 px above the video
      { x: 100, y: 158 }, // above, left edges aligned
      { x: 640, y: 568 }, // below, right
      { x: 100, y: 568 }, // below, left
      { x: 748, y: 200 }, // right of the video, at its top
      { x: 100 - 8 - W, y: 200 } // left of the video, at its top
    ])
    for (const p of places) expect(L.overlaps(p, W, H, video)).toBe(false)
  })

  test('the first place that fits and covers nothing wins; covered places are skipped', () => {
    const places = L.outsidePlaces(video, W, H)
    expect(L.pickPlace(places, W, H, vp, none)).toBe(0)
    // a link above the top-right corner → above the top-left corner
    expect(L.pickPlace(places, W, H, vp, (p) => p === places[0])).toBe(1)
    expect(L.pickPlace(places, W, H, vp, (p) => p.y < video.top)).toBe(2)
  })

  test('when every place that fits covers something, the first that fits is taken', () => {
    const places = L.outsidePlaces(video, W, H)
    expect(L.pickPlace(places, W, H, vp, () => true)).toBe(0)
    // (a kept place that came to cover a control only moves to a free one: there is none here)
    expect(L.freePlace(places, W, H, vp, () => true)).toBe(-1)
    expect(L.freePlace(places, W, H, vp, (p) => p.y < video.top)).toBe(2)
    // only "below" fits (the video touches the top), and it covers a link: still below, not inside
    const top: Rect = { left: 100, top: 20, right: 740, bottom: 380 }
    const asked: Place[] = []
    expect(L.pickPlace(L.outsidePlaces(top, W, H), W, H, vp, (p) => (asked.push(p), true))).toBe(2)
    // the page is only asked about places that fit on the screen
    for (const p of asked) expect(L.fitsViewport(p, W, H, vp)).toBe(true)
  })

  test('nothing fits around a video that fills the window (fullscreen, theatre): -1 → inside', () => {
    const full: Rect = { left: 0, top: 0, right: 1280, bottom: 800 }
    expect(L.pickPlace(L.outsidePlaces(full, W, H), W, H, vp, none)).toBe(-1)
    // the same for one that leaves less than the pill + GAP + MARGIN on every side
    const almost: Rect = { left: 40, top: 49, right: 1240, bottom: 751 }
    expect(L.pickPlace(L.outsidePlaces(almost, W, H), W, H, vp, none)).toBe(-1)
    // one pixel more room above, and it goes there
    expect(L.pickPlace(L.outsidePlaces({ ...almost, top: 50 }, W, H), W, H, vp, none)).toBe(0)
  })

  test('"fits" means the whole pill on screen, MARGIN px from every edge', () => {
    expect(L.MARGIN).toBe(8)
    expect(L.fitsViewport({ x: 8, y: 8 }, W, H, vp)).toBe(true)
    expect(L.fitsViewport({ x: 7, y: 8 }, W, H, vp)).toBe(false)
    expect(L.fitsViewport({ x: 8, y: 7 }, W, H, vp)).toBe(false)
    expect(L.fitsViewport({ x: 1280 - 8 - W, y: 800 - 8 - H }, W, H, vp)).toBe(true)
    expect(L.fitsViewport({ x: 1280 - 7 - W, y: 100 }, W, H, vp)).toBe(false)
    expect(L.fitsViewport({ x: 100, y: 800 - 7 - H }, W, H, vp)).toBe(false)
  })

  test('a press becomes a drag only after more than 5 px', () => {
    expect(L.DRAG_START).toBe(5)
    expect(L.isDrag(0, 0)).toBe(false)
    expect(L.isDrag(3, 4)).toBe(false) // exactly 5
    expect(L.isDrag(5, 0)).toBe(false)
    expect(L.isDrag(4, 4)).toBe(true)
    expect(L.isDrag(0, -6)).toBe(true)
  })

  test('a drop on the video, or near it, is remembered from the video corner closest to the pill', () => {
    expect(L.NEAR).toBe(160)
    expect(L.spotFromDrop(220, 500, video, vp)).toEqual({ anchor: 'video', corner: 'bl', dx: 120, dy: -60 })
    expect(L.spotFromDrop(700, 230, video, vp)).toEqual({ anchor: 'video', corner: 'tr', dx: -40, dy: 30 })
    // outside the box but within 160 px of it: still the video's
    expect(L.spotFromDrop(700, 100, video, vp)).toEqual({ anchor: 'video', corner: 'tr', dx: -40, dy: -100 })
    expect(L.spotFromDrop(740 + 160, 300, video, vp)).toMatchObject({ anchor: 'video', corner: 'tr', dx: 160 })
    // the distance is to the box (a corner is √(dx² + dy²) away)
    expect(L.spotFromDrop(740 + 113, 560 + 113, video, vp)).toMatchObject({ anchor: 'video', corner: 'br' })
    expect(L.spotFromDrop(740 + 114, 560 + 114, video, vp)).toMatchObject({ anchor: 'page' })
    // sub-pixel centres are stored as whole pixels
    expect(L.spotFromDrop(220.4, 499.6, video, vp)).toEqual({ anchor: 'video', corner: 'bl', dx: 120, dy: -60 })
  })

  test('a drop far from the video is remembered from the closest corner of the screen', () => {
    expect(L.spotFromDrop(1150, 700, video, vp)).toEqual({ anchor: 'page', corner: 'br', dx: -130, dy: -100 })
    expect(L.spotFromDrop(740 + 161, 300, video, vp)).toEqual({ anchor: 'page', corner: 'tr', dx: 901 - 1280, dy: 300 })
    expect(L.spotFromDrop(1000, 60, { left: 100, top: 500, right: 400, bottom: 700 }, vp)).toEqual({ anchor: 'page', corner: 'tr', dx: -280, dy: 60 })
    // the video went away meanwhile: the screen is all there is
    expect(L.spotFromDrop(220, 500, null, vp)).toEqual({ anchor: 'page', corner: 'bl', dx: 220, dy: -300 })
  })

  test('a remembered spot puts the pill at the same corner offset of any other video', () => {
    const spot = L.spotFromDrop(220, 500, video, vp)
    // the same video: back exactly where it was dropped (top-left = centre - half the size)
    expect(L.placeFromSpot(spot, video, W, H, vp)).toEqual({ x: 220 - W / 2, y: 500 - H / 2 })
    // a 480×270 video elsewhere: 120 px right of and 60 px above its bottom-left corner
    const small: Rect = { left: 324, top: 97, right: 804, bottom: 367 }
    expect(L.placeFromSpot(spot, small, W, H, vp)).toEqual({ x: 324 + 120 - W / 2, y: 367 - 60 - H / 2 })
    // screen-anchored spots ignore the video
    const far = L.spotFromDrop(1150, 700, video, vp)
    expect(L.placeFromSpot(far, small, W, H, vp)).toEqual({ x: 1150 - W / 2, y: 700 - H / 2 })
    expect(L.placeFromSpot(far, null, W, H, vp)).toEqual({ x: 1150 - W / 2, y: 700 - H / 2 })
  })

  test('…and is pulled back on screen when it would fall off it', () => {
    expect(L.placeFromSpot({ anchor: 'video', corner: 'tr', dx: 5000, dy: -5000 }, video, W, H, vp)).toEqual({ x: 1280 - 8 - W, y: 8 })
    expect(L.placeFromSpot({ anchor: 'page', corner: 'tl', dx: -40, dy: 4000 }, null, W, H, vp)).toEqual({ x: 8, y: 800 - 8 - H })
    // a narrower window than when it was dropped: still entirely visible
    expect(L.placeFromSpot({ anchor: 'page', corner: 'tl', dx: 1200, dy: 300 }, null, W, H, { w: 800, h: 600 })).toEqual({ x: 800 - 8 - W, y: 300 - H / 2 })
    expect(L.clampPlace({ x: -50, y: 2000 }, W, H, vp)).toEqual({ x: 8, y: 800 - 8 - H })
  })

  test('overlap: touching edges do not count', () => {
    expect(L.overlaps({ x: 640, y: 167 }, W, H, video)).toBe(true) // one pixel into the video
    expect(L.overlaps({ x: 640, y: 166 }, W, H, video)).toBe(false) // bottom edge on the video's top edge
    expect(L.overlaps({ x: 740, y: 300 }, W, H, video)).toBe(false)
    expect(L.overlaps({ x: 739, y: 300 }, W, H, video)).toBe(true)
  })
})

describe('remembered pill places in storage (lib/util.js buttonSpots)', () => {
  const ok = { anchor: 'video', corner: 'tr', dx: -40, dy: -100 }

  test('a valid spot comes back as a fresh object with the known fields only', () => {
    const raw = { ...ok, n: 3, extra: 'x', html: '<b>' }
    const spot = U.cleanSpot(raw)
    expect(spot).toEqual({ ...ok, n: 3 })
    expect(spot).not.toBe(raw)
    expect(U.cleanSpot({ anchor: 'page', corner: 'bl', dx: 5000, dy: -5000 })).toEqual({ anchor: 'page', corner: 'bl', dx: 5000, dy: -5000, n: 0 })
    expect(U.cleanSpot({ ...ok, n: 'x' })?.n).toBe(0)
    expect(U.cleanSpot({ ...ok, n: -2 })?.n).toBe(0)
  })

  test('junk is ignored, never thrown on', () => {
    const junk: unknown[] = [
      null,
      undefined,
      'tr',
      42,
      true,
      [],
      [ok],
      () => ok,
      new Date(),
      { ...ok, anchor: 'window' },
      { ...ok, anchor: undefined },
      { ...ok, corner: 'top-right' },
      { ...ok, corner: 'TR' },
      { ...ok, dx: Number.NaN },
      { ...ok, dx: Number.POSITIVE_INFINITY },
      { ...ok, dy: '5' },
      { ...ok, dy: null },
      { ...ok, dx: 5001 },
      { ...ok, dy: -5000.5 },
      { anchor: 'video', corner: 'tr', dx: 1 }
    ]
    for (const j of junk) expect(U.cleanSpot(j), JSON.stringify(j)).toBeNull()
    for (const j of junk) expect(Object.keys(U.cleanSpots(j))).toEqual([])
    expect(U.spotFor(U.cleanSpots('junk'), 'example.com')).toBeNull()
  })

  test('the map keeps the valid entries and drops the rest', () => {
    const spots = U.cleanSpots({ 'a.example': ok, 'b.example': { ...ok, corner: 'middle' }, '': ok, ['x'.repeat(300)]: ok, '*': { anchor: 'page', corner: 'br', dx: -130, dy: -100 }, c: [ok] })
    expect(Object.keys(spots).sort()).toEqual(['*', 'a.example'])
    expect(U.spotFor(spots, 'a.example')).toMatchObject(ok)
    // a site without its own place gets the latest drop on any site
    expect(U.spotFor(spots, 'b.example')).toMatchObject({ anchor: 'page', corner: 'br' })
    expect(U.spotFor(U.cleanSpots({ 'a.example': ok }), 'b.example')).toBeNull()
  })

  test('host names that look like Object internals neither find nor change anything inherited', () => {
    const raw = JSON.parse(`{"__proto__": ${JSON.stringify(ok)}, "constructor": "x"}`) as unknown
    const spots = U.cleanSpots(raw)
    expect(U.spotFor(spots, '__proto__')).toMatchObject(ok)
    expect(U.spotFor(spots, 'constructor')).toBeNull()
    expect(U.spotFor(U.cleanSpots({}), 'toString')).toBeNull()
    expect(({} as Record<string, unknown>)['anchor']).toBeUndefined()
    const stored = U.withSpot(raw, 'hasOwnProperty', ok)
    expect(Object.keys(stored).sort()).toEqual(['*', '__proto__', 'hasOwnProperty'])
    expect(Object.getPrototypeOf(stored)).toBe(Object.prototype) // a plain object for chrome.storage
  })

  test('a drop is stored for its site and as "*", the latest drop anywhere', () => {
    let map: unknown = undefined
    map = U.withSpot(map, 'a.example', ok)
    expect(map).toEqual({ 'a.example': { ...ok, n: 1 }, '*': { ...ok, n: 1 } })
    const far = { anchor: 'page', corner: 'br', dx: -130, dy: -100 }
    map = U.withSpot(map, 'b.example', far)
    const spots = U.cleanSpots(map)
    expect(U.spotFor(spots, 'a.example')).toMatchObject(ok) // its own place stays
    expect(U.spotFor(spots, 'b.example')).toMatchObject(far)
    expect(U.spotFor(spots, 'c.example')).toMatchObject(far) // the newest drop
    // a frame without a site name (sandboxed) only changes "*"
    map = U.withSpot(map, '', ok)
    expect(Object.keys(map as object).sort()).toEqual(['*', 'a.example', 'b.example'])
    // an invalid spot changes nothing (but the stored junk is still cleaned away)
    expect(U.withSpot({ ...(map as object), bad: 1 }, 'a.example', { anchor: 'x' })).toEqual(U.withSpot(map, 'a.example', null))
  })

  test('at most 200 sites: the oldest drops go, even after the storage sorted the keys', () => {
    let map: unknown = undefined
    const host = (i: number): string => `site${String(i).padStart(3, '0')}.example`
    for (let i = 0; i < 205; i++) {
      map = U.withSpot(map, host(i), { ...ok, dx: i })
      if (i === 100) map = U.withSpot(map, host(3), ok) // site003 used again: no longer among the oldest
      // chrome.storage hands nested keys back in name order, not in the order they were written
      const sorted = Object.fromEntries(Object.entries(map as Record<string, Spot>).sort(([a], [b]) => (a < b ? -1 : 1)))
      map = JSON.parse(JSON.stringify(sorted)) as unknown
    }
    const keys = Object.keys(map as object)
    expect(keys).toHaveLength(201)
    expect(keys).toContain('*')
    // 205 sites: the 5 oldest go — site003 was used again later, so site005 is the fifth
    for (const gone of [0, 1, 2, 4, 5]) expect(keys, host(gone)).not.toContain(host(gone))
    for (const kept of [3, 6, 150, 204]) expect(keys, host(kept)).toContain(host(kept))
    expect(U.spotFor(U.cleanSpots(map), 'new.example')).toMatchObject({ dx: 204 })
  })
})

describe('strings (lib/i18n.js)', () => {
  test('the pill’s tooltip and the popup’s reset action, in both languages and in _locales', () => {
    const { tr, en } = I18N.STRINGS
    expect(tr.downloadTip).toBe('İndir (sürükleyerek taşıyabilirsin)')
    expect(en.downloadTip).toBe('Download (drag to move)')
    expect(tr.setResetSpot).toBe('Düğme konumunu sıfırla')
    expect(en.setResetSpot).toBe('Reset button position')
    const locale = (l: string): Record<string, { message: string }> => JSON.parse(readFileSync(join(EXT, '_locales', l, 'messages.json'), 'utf8'))
    expect(locale('tr').downloadTip?.message).toBe(tr.downloadTip)
    expect(locale('en').downloadTip?.message).toBe(en.downloadTip)
  })

  test('every language has exactly the Turkish keys, none empty', () => {
    const { tr } = I18N.STRINGS
    expect(Object.keys(I18N.STRINGS).sort()).toEqual(Object.keys(LOCALE_FOLDER).sort())
    for (const [lang, strings] of Object.entries(I18N.STRINGS)) {
      expect(Object.keys(strings).sort(), lang).toEqual(Object.keys(tr).sort())
      for (const [k, v] of Object.entries(strings)) expect(v.trim(), `${lang} ${k}`).not.toBe('')
      if (lang !== 'en') expect(strings, lang).not.toBe(I18N.STRINGS.en)
    }
  })

  test('_locales has a folder for every language, with the pill’s tooltip of lib/i18n.js', () => {
    const locale = (l: string): Record<string, { message: string }> => JSON.parse(readFileSync(join(EXT, '_locales', l, 'messages.json'), 'utf8'))
    expect(readdirSync(join(EXT, '_locales')).sort()).toEqual(Object.values(LOCALE_FOLDER).sort())
    for (const [lang, folder] of Object.entries(LOCALE_FOLDER)) {
      const m = locale(folder)
      expect(Object.keys(m).sort(), lang).toEqual(Object.keys(locale('en')).sort())
      expect(m.downloadTip.message, lang).toBe(I18N.STRINGS[lang].downloadTip)
    }
  })

  test('it speaks the app’s language, else the browser’s, else English', () => {
    const chrome = g.chrome as { i18n: { getUILanguage: () => string } }
    const before = chrome.i18n.getUILanguage
    try {
      const pick = (ui: string): string => ((chrome.i18n.getUILanguage = () => ui), I18N.browserDefault())
      expect(['tr', 'de-AT', 'es-419', 'it-CH', 'pt-PT', 'pt-BR', 'ru', 'id', 'in', 'en-GB', 'fr', 'zh-CN'].map(pick)).toEqual(['tr', 'de', 'es', 'it', 'pt-BR', 'pt-BR', 'ru', 'id', 'id', 'en', 'en', 'en'])
    } finally {
      chrome.i18n.getUILanguage = before
    }
    expect([I18N.has('pt-BR'), I18N.has('fr'), I18N.has('constructor'), I18N.has(undefined)]).toEqual([true, false, false, false])
    I18N.setLang('tr')
    I18N.setLang('fr')
    expect(I18N.getLang()).toBe('tr')
    I18N.setLang('ru')
    expect(I18N.getLang()).toBe('ru')
    I18N.setLang('tr')
  })

  test('every user-facing error code has a title and a body', () => {
    const codes = ['unsupported', 'drm', 'login-required', 'private', 'age-restricted', 'geo-blocked', 'not-found', 'rate-limited', 'network', 'live', 'disk-full', 'permission', 'engine-missing', 'invalid-url', 'link-expired', 'browser-check', 'not-a-file', 'unknown', 'timeout', 'busy', 'ext-updated', 'pair-required', 'forbidden']
    for (const code of codes) {
      expect(I18N.STRINGS.tr[`err.${code}.title`], code).toBeTruthy()
      expect(I18N.STRINGS.tr[`err.${code}.body`], code).toBeTruthy()
    }
    expect(I18N.errorText('something-new')).toEqual(I18N.errorText('unknown'))
  })

  test('every literal key used in the extension exists', () => {
    const files: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name)
        if (statSync(p).isDirectory()) walk(p)
        else if (p.endsWith('.js')) files.push(p)
      }
    }
    walk(EXT)
    const used = new Set<string>()
    for (const f of files) {
      const src = readFileSync(f, 'utf8')
      for (const m of src.matchAll(/\bt\(\s*'([\w.-]+)'/g)) used.add(m[1])
      for (const m of src.matchAll(/toast\([^,]+,\s*'([\w.-]+)'/g)) used.add(m[1])
    }
    expect(used.size).toBeGreaterThan(40)
    const missing = [...used].filter((k) => I18N.STRINGS.tr[k] === undefined)
    expect(missing).toEqual([])
  })

  test('the H.264 · AAC row has the same name as in the app (“En uyumlu” / “Most compatible”)', async () => {
    // The in-page menu and the app's quality picker describe the same option, the file that opens
    // everywhere: one name for it in both (tests/ui/editing.test.ts pins the app's name).
    const { tr: appTr } = await import('../../src/renderer/src/i18n/tr')
    const { en: appEn } = await import('../../src/renderer/src/i18n/en')
    expect(I18N.STRINGS.tr.badgeCompat).toBe(appTr.add.compatible)
    expect(I18N.STRINGS.en.badgeCompat).toBe(appEn.add.compatible)
    const { dicts } = await import('../../src/renderer/src/i18n')
    for (const [lang, app] of Object.entries(dicts)) {
      expect(I18N.STRINGS[lang].badgeCompat, lang).toBe(app.add.compatible)
      // The Lossless chip's tooltip is the app's.
      expect(I18N.STRINGS[lang].badgeLosslessTip, lang).toBe(app.row.losslessTip)
      expect(`${I18N.STRINGS[lang]['err.link-expired.title']}.`, lang).toBe(app.errors['link-expired'].title)
    }
  })

  test('a link that no longer works: the title of the app, and neither of the two reasons is claimed to be the one', async () => {
    const { tr: appTr } = await import('../../src/renderer/src/i18n/tr')
    const { en: appEn } = await import('../../src/renderer/src/i18n/en')
    const { tr, en } = I18N.STRINGS
    for (const [ext, app, reasons] of [
      [tr, appTr.errors['link-expired'], /yalnızca kısa bir süre ya da oturumun açıkken çalışır/],
      [en, appEn.errors['link-expired'], /only for a short time or only while you are signed in/]
    ] as const) {
      expect(`${ext['err.link-expired.title']}.`).toBe(app.title)
      expect(ext['err.link-expired.body']).toMatch(reasons)
      expect(app.hint).toMatch(reasons)
    }
  })

  test('a finished video that lacks pieces: what that means, in the words of the app', async () => {
    const { tr: appTr } = await import('../../src/renderer/src/i18n/tr')
    const { en: appEn } = await import('../../src/renderer/src/i18n/en')
    const { dicts } = await import('../../src/renderer/src/i18n')
    for (const [ext, app] of [
      [I18N.STRINGS.tr, appTr],
      [I18N.STRINGS.en, appEn],
      ...Object.entries(dicts).map(([lang, d]) => [I18N.STRINGS[lang], d] as const)
    ] as const) {
      expect(ext.popupMissingTipOne).toBe(app.row.missingPiecesTip(1))
      expect(ext.popupMissingTip).toBe(app.row.missingPiecesTip(2))
      // It begins with the word of a whole one.
      expect(ext.popupMissingOne).toMatch(new RegExp(`^${ext['status.completed']}, 1 `))
      expect(ext.popupMissing).toMatch(new RegExp(`^${ext['status.completed']}, \\{n\\} `))
    }
  })

  test('the page an extension cannot work on is named for every browser, not a web store', () => {
    expect(I18N.STRINGS.tr.popupUnsupportedHint).not.toMatch(/web mağaza|chrome/i)
    expect(I18N.STRINGS.en.popupUnsupportedHint).not.toMatch(/web store|chrome/i)
    expect(I18N.STRINGS.en.popupUnsupportedHint).toMatch(/add-on stores/)
  })

  test('placeholders are filled in both languages', () => {
    I18N.setLang('tr')
    expect(I18N.t('playlistOpen', { n: 24 })).toBe('Listeyi Yakala’da aç (24 video)')
    I18N.setLang('en')
    expect(I18N.t('playlistOpen', { n: 24 })).toBe('Open the playlist in Yakala (24 videos)')
    I18N.setLang('tr')
  })
})

/* ------------------------------------------------------------------------------------ */
/* Firefox and Chromium: the same files, the differences found by feature detection      */
/* ------------------------------------------------------------------------------------ */

interface CookieLike {
  name: string
  value: string
  domain: string
  path: string
  sameSite?: string
}

describe('feature detection (Firefox and Chromium run the same files)', () => {
  const realChrome = g.chrome
  const withChrome = async <T>(extra: Record<string, unknown>, fn: () => Promise<T> | T): Promise<T> => {
    g.chrome = { ...(realChrome as object), ...extra }
    try {
      return await fn()
    } finally {
      g.chrome = realChrome
    }
  }

  /** A webRequest event: records addListener calls; `refuse` is an option it throws on, like Firefox for 'extraHeaders'. */
  const event = (refuse?: string) => {
    const calls: unknown[][] = []
    return {
      calls,
      addListener: (...args: unknown[]) => {
        const opts = args[2]
        if (refuse && Array.isArray(opts) && opts.includes(refuse)) throw new Error(`Invalid enumeration value "${refuse}"`)
        calls.push(args)
      }
    }
  }
  const navigationAndTabs = () => ({
    webNavigation: { onCommitted: event(), onHistoryStateUpdated: event() },
    tabs: { onRemoved: event(), onReplaced: event() }
  })

  test('webRequest: Chrome gets "extraHeaders" (Referer and Origin), Firefox, which has no such option, does not', () => {
    const SS = S as SniffModule & { sendHeadersOptions(w: unknown): string[] }
    expect(SS.sendHeadersOptions({ OnSendHeadersOptions: { REQUEST_HEADERS: 'requestHeaders', EXTRA_HEADERS: 'extraHeaders' } })).toEqual(['requestHeaders', 'extraHeaders'])
    expect(SS.sendHeadersOptions({ OnSendHeadersOptions: { REQUEST_HEADERS: 'requestHeaders' } })).toEqual(['requestHeaders'])
    // no list at all: try it (the sniffer falls back if the browser throws)
    expect(SS.sendHeadersOptions({})).toEqual(['requestHeaders', 'extraHeaders'])
  })

  test('a browser that throws on "extraHeaders" still gets the sniffer, and every other listener', async () => {
    const SS = S as SniffModule & { initSniffer(): void }
    const send = event('extraHeaders')
    const started = event()
    const failed = event()
    const nav = navigationAndTabs()
    await withChrome({ webRequest: { onSendHeaders: send, onResponseStarted: started, onErrorOccurred: failed }, ...nav }, () => SS.initSniffer())
    expect(send.calls).toHaveLength(1)
    expect(send.calls[0][2]).toEqual(['requestHeaders'])
    expect(typeof send.calls[0][0]).toBe('function')
    expect(started.calls[0][2]).toEqual(['responseHeaders'])
    expect(failed.calls).toHaveLength(1)
    expect(nav.webNavigation.onCommitted.calls).toHaveLength(1)
    expect(nav.tabs.onRemoved.calls).toHaveLength(1)
  })

  test('the browser is named by its own brand: Opera GX, Yandex, Whale, Cốc Cốc …, never "Chromium" for a vendor build', async () => {
    const A = (await import('../../extension/lib/api.js' as string)) as {
      brandName(b: unknown): string | null
      uaName(ua: string): string
      IS_FIREFOX: boolean
    }
    const grease = { brand: 'Not_A Brand', version: '24' }
    const chromium = { brand: 'Chromium', version: '142' }
    expect(A.brandName([grease, chromium, { brand: 'Google Chrome', version: '142' }])).toBe('Chrome 142')
    expect(A.brandName([{ brand: 'Microsoft Edge', version: '142' }, chromium, grease])).toBe('Edge 142')
    expect(A.brandName([chromium, { brand: 'Opera GX', version: '124' }, grease])).toBe('Opera GX 124')
    expect(A.brandName([{ brand: 'YaBrowser', version: '25' }, chromium])).toBe('Yandex 25')
    expect(A.brandName([{ brand: 'Whale', version: '4' }, chromium])).toBe('Whale 4')
    expect(A.brandName([{ brand: 'CocCoc', version: '137' }, chromium])).toBe('Cốc Cốc 137')
    expect(A.brandName([{ brand: 'Brave', version: '142' }, chromium, grease])).toBe('Brave 142')
    expect(A.brandName([chromium, grease])).toBe('Chromium 142')
    expect(A.brandName([grease])).toBeNull()
    expect(A.brandName(undefined)).toBeNull()
    // no client hints (Firefox, old builds): the vendor's own token before Chrome's
    expect(A.uaName('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:161.0) Gecko/20100101 Firefox/161.0')).toBe('Firefox 161')
    expect(A.uaName('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/138.0.0.0 YaBrowser/25.8.0.0 Safari/537.36')).toBe('Yandex 25')
    expect(A.uaName('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/141.0.0.0 Safari/537.36 OPR/124.0.0.0')).toBe('Opera 124')
    expect(A.uaName('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0')).toBe('Edge 141')
    expect(A.uaName('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/141.0.0.0 Safari/537.36')).toBe('Chrome 141')
    expect(A.uaName('')).toBe('Chromium')
    // Node is not Firefox: no browser.runtime.getBrowserInfo here
    expect(A.IS_FIREFOX).toBe(false)
  })

  test('the pairing code: six unambiguous symbols in two groups, every one equally likely', async () => {
    const P = (await import('../../extension/lib/pairing.js' as string)) as {
      newCode(random?: (n: number) => Uint8Array): string
      statusOfError(e: unknown): string
    }
    expect(P.newCode(() => new Uint8Array([0, 1, 2, 29, 30, 31]))).toBe('ABC-789')
    // 256 is a multiple of 32: a byte maps to each symbol exactly 8 times
    expect(P.newCode(() => new Uint8Array([32, 33, 255, 224, 0, 128]))).toBe('AB9-AAA')
    for (let i = 0; i < 50; i++) expect(P.newCode()).toMatch(/^[A-HJ-NP-Z2-9]{3}-[A-HJ-NP-Z2-9]{3}$/)
    // the app's answers as the states the popup and the panel show
    expect(P.statusOfError({ code: 'pair-busy' })).toBe('busy')
    expect(P.statusOfError({ code: 'pair-denied' })).toBe('denied')
    expect(P.statusOfError({ code: 'rate-limited' })).toBe('wait')
    expect(P.statusOfError({ code: 'app-offline' })).toBe('offline')
    expect(P.statusOfError({ code: 'internal' })).toBe('error')
    expect(P.statusOfError(null)).toBe('error')
  })

  test('cookies: a Firefox container is the tab’s own store; Chrome looks the incognito store up', async () => {
    const C = (await import('../../extension/lib/context.js' as string)) as {
      cookieStoreFor(tab: unknown): Promise<string | undefined>
      collectCookies(urls: string[], tab: unknown, o?: { topUrl?: string; partitions?: boolean }): Promise<CookieLike[]>
    }
    const getAll: Array<Record<string, unknown>> = []
    const cookies = {
      getAll: async (d: Record<string, unknown>) => {
        getAll.push(d)
        return [{ name: 'sid', value: String(d['storeId'] ?? 'default'), domain: 'video.example', path: '/' }]
      },
      getAllCookieStores: async () => [{ id: '1', tabIds: [7] }]
    }
    await withChrome({ cookies }, async () => {
      expect(await C.cookieStoreFor({ id: 3, cookieStoreId: 'firefox-container-2' })).toBe('firefox-container-2')
      expect(await C.cookieStoreFor({ id: 7, incognito: true })).toBe('1')
      expect(await C.cookieStoreFor({ id: 9 })).toBeUndefined()
      const got = await C.collectCookies(['https://video.example/v'], { id: 3, cookieStoreId: 'firefox-container-2' }, { topUrl: 'https://video.example/p' })
      expect(got.map((c) => c.value)).toEqual(['firefox-container-2'])
      expect(getAll.at(-1)).toEqual({ url: 'https://video.example/v', storeId: 'firefox-container-2' })
    })
  })

  test('cookies: an embedded player of another site also gets its partition of the page’s site (Firefox), never every partition', async () => {
    const C = (await import('../../extension/lib/context.js' as string)) as {
      collectCookies(urls: string[], tab: unknown, o?: { topUrl?: string; partitions?: boolean }): Promise<CookieLike[]>
    }
    const asked: Array<Record<string, unknown>> = []
    const cookies = {
      getAll: async (d: Record<string, unknown>) => {
        asked.push(d)
        return d['partitionKey'] ? [{ name: 'player', value: 'p', domain: 'player.example', path: '/' }] : [{ name: 'sid', value: 'u', domain: 'player.example', path: '/' }]
      },
      getAllCookieStores: async () => []
    }
    await withChrome({ cookies }, async () => {
      const got = await C.collectCookies(['https://player.example/embed/1'], null, { topUrl: 'https://www.news.example.co.uk/a', partitions: true })
      expect(got.map((c) => c.name).sort()).toEqual(['player', 'sid'])
      // the partition is keyed by the page's site (scheme and registrable domain)
      expect(asked).toEqual([{ url: 'https://player.example/embed/1' }, { url: 'https://player.example/embed/1', partitionKey: { topLevelSite: 'https://example.co.uk' } }])
      // the page's own site, and Chrome (partitions off): one plain lookup each
      asked.length = 0
      await C.collectCookies(['https://www.news.example.co.uk/v'], null, { topUrl: 'https://www.news.example.co.uk/a', partitions: true })
      await C.collectCookies(['https://player.example/embed/1'], null, { topUrl: 'https://www.news.example.co.uk/a', partitions: false })
      expect(asked.map((d) => 'partitionKey' in d)).toEqual([false, false])
    })
  })

  test('cookies under first-party isolation (Tor Browser, Mullvad): asked again for the page’s own site', async () => {
    const C = (await import('../../extension/lib/context.js' as string)) as {
      collectCookies(urls: string[], tab: unknown, o?: { topUrl?: string; partitions?: boolean }): Promise<CookieLike[]>
    }
    const asked: Array<Record<string, unknown>> = []
    const cookies = {
      getAll: async (d: Record<string, unknown>) => {
        asked.push(d)
        if (!('firstPartyDomain' in d)) throw new Error("First-Party Isolation is enabled, but the required 'firstPartyDomain' attribute was not set.")
        return [{ name: 'sid', value: 'fpi', domain: 'site.example', path: '/' }]
      },
      getAllCookieStores: async () => []
    }
    await withChrome({ cookies }, async () => {
      const got = await C.collectCookies(['https://site.example/v'], null, { topUrl: 'https://site.example/p', partitions: false })
      expect(got.map((c) => c.value)).toEqual(['fpi'])
      expect(asked.at(-1)).toEqual({ url: 'https://site.example/v', firstPartyDomain: 'site.example' })
    })
  })

  test('closed shadow roots: Chrome’s chrome.dom, else Firefox’s element.openOrClosedShadowRoot', async () => {
    const UU = U as UtilApi & { shadowRootOf(el: unknown): unknown; isFirefox: boolean }
    const open = { shadowRoot: 'open-root' }
    const closed = { shadowRoot: null, openOrClosedShadowRoot: 'firefox-root' }
    expect(UU.shadowRootOf(open)).toBe('open-root')
    expect(UU.shadowRootOf(closed)).toBe('firefox-root')
    expect(UU.shadowRootOf({ shadowRoot: null })).toBeNull()
    expect(UU.shadowRootOf(null)).toBeNull()
    await withChrome({ dom: { openOrClosedShadowRoot: (el: { id: string }) => (el.id === 'host' ? 'chrome-root' : null) } }, () => {
      expect(UU.shadowRootOf({ id: 'host', shadowRoot: null })).toBe('chrome-root')
      // Chrome has no element.openOrClosedShadowRoot: a plain element has none
      expect(UU.shadowRootOf({ id: 'other', shadowRoot: null, openOrClosedShadowRoot: 'ignored' })).toBeNull()
    })
    const throwing = Object.defineProperty({}, 'shadowRoot', { get: () => { throw new Error('dead object') } })
    expect(UU.shadowRootOf(throwing)).toBeNull()
    expect(UU.isFirefox).toBe(false)
  })
})

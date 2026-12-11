/**
 * E2E harness for the real browser extension:
 *   • a local "web" (node:http) with a plain video page, a dark page, an Instagram-like feed and
 *     a page that fetches an HLS master playlist — media served with byte-range support;
 *   • the real startApiServer() wired to a fake DownloadManager (records probe/add calls);
 *   • Chromium (Playwright) with the unpacked extension loaded;
 *   • CDP helpers that look *inside* our closed shadow root (page scripts cannot, tests can).
 */
import { spawnSync } from 'node:child_process'
import { cpSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { basename, dirname, join, resolve } from 'node:path'
import { chromium, type BrowserContext, type CDPSession, type Page, type Worker } from 'playwright'
import { API_PORT_RANGE, EXTENSION_ID, EXTENSION_ORIGINS } from '../../src/shared/constants'
import type { ExtensionStatus, ExternalIntent, MediaInfo, ProbeResult, QualityOption } from '../../src/shared/types'
import type { ApiServer } from '../../src/main/contracts'
import { startApiServer } from '../../src/main/core/api-server'
import { fakeManager, fakeSettings, freePortWindow, recordingLogger, type FakeManager } from '../api/helpers'
import { checkMedia, tool } from '../engine/helpers/media'
import { cached, sameFiles } from '../helpers/cache'

/** The slice of the extension API used inside `sw.evaluate(...)` callbacks (they run in the browser). */
export interface ChromeLike {
  tabs: {
    query(q: object): Promise<Array<{ id?: number; url?: string; title?: string }>>
    sendMessage(tabId: number, msg: unknown, opts?: object): Promise<unknown>
  }
  action: { getBadgeText(d: { tabId: number }): Promise<string> }
  downloads: { search(q: object): Promise<Array<{ id: number; url: string; state: string; filename: string }>> }
  storage: {
    local: { set(v: object): Promise<void>; get(k?: unknown): Promise<Record<string, unknown>>; remove(k: string): Promise<void> }
    session: { get(k?: unknown): Promise<Record<string, unknown>> }
  }
  runtime: { id: string; getManifest(): { version: string } }
  webRequest: { onResponseStarted: { hasListeners(): boolean } }
}
declare const chrome: ChromeLike

export const ROOT = resolve(__dirname, '../..')
/** The extension under test; YAKALA_EXT_DIR runs the suites against another copy of it (a changed one, to see that a test catches the change). */
export const EXT_DIR = process.env['YAKALA_EXT_DIR'] || join(ROOT, 'extension')
export const OUT_DIR = join(ROOT, 'test-output', 'extension')
/** Screenshots of the "İndir" pill's placement and dragging, for review. */
export const BUTTON_OUT = join(ROOT, 'test-output', 'button')
const MEDIA_DIR = join(OUT_DIR, 'media')

/* ------------------------------------------------------------------------------------ */
/* Test media (VP9 + Opus in MP4: Playwright's Chromium has no H.264/AAC decoders)        */
/* ------------------------------------------------------------------------------------ */

/** The bundled resources/bin/ffmpeg.exe first (like the engine tests), else one on PATH. */
const FFMPEG = tool('ffmpeg')

export function ffmpegAvailable(): boolean {
  return !!FFMPEG && spawnSync(FFMPEG, ['-version'], { windowsHide: true }).status === 0
}

function ffmpegExe(): string {
  if (!FFMPEG) throw new Error('ffmpeg not found: run `npm run fetch-bin` (resources/bin) or put ffmpeg on PATH')
  return FFMPEG
}

function ffmpegRun(args: string[], what: string): void {
  const r = spawnSync(ffmpegExe(), ['-y', '-hide_banner', '-loglevel', 'error', ...args], { windowsHide: true, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`${what} failed: ${r.stderr}`)
}

/** The clip every page plays (output file last); a changed recipe makes it again. */
const VIDEO_ARGS = [
  '-f', 'lavfi', '-i', 'gradients=s=1280x720:c0=0x2b1b5e:c1=0x7547ff:c2=0xff4f9a:c3=0x120d24:nb_colors=4:speed=0.03:rate=30',
  '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
  '-t', '6',
  '-vf', 'noise=alls=10:allf=t,format=yuv420p',
  '-c:v', 'libvpx-vp9', '-b:v', '3M', '-minrate', '3M', '-maxrate', '3M', '-deadline', 'realtime', '-cpu-used', '8', '-row-mt', '1',
  '-c:a', 'libopus', '-b:a', '96k',
  '-shortest', '-movflags', '+faststart'
]
/** Its poster: a frame at 1 s (`-ss 1 -i <clip>` before these). */
const THUMB_ARGS = ['-frames:v', '1', '-vf', 'scale=480:-2']

let media: { video: string; thumb: string } | undefined

/**
 * The clip and its poster in test-output/extension/media, made once and shared by the test files
 * (and runs) that use them: made under a temporary name, checked with ffprobe, then renamed into
 * place with a ready stamp (../helpers/cache), so a half-written clip is never served. One answer
 * per test file: the popup test compares the size it shows with this very file's.
 */
export function ensureMedia(): { video: string; thumb: string } {
  if (media) return media
  const video = cached(join(MEDIA_DIR, 'v.mp4'), {
    recipe: VIDEO_ARGS.join(' '),
    make: (tmp) => {
      ffmpegRun([...VIDEO_ARGS, tmp], 'ffmpeg')
      if (statSync(tmp).size < 300 * 1024) throw new Error(`ffmpeg made a clip of only ${statSync(tmp).size} bytes`)
      checkMedia(tmp, { streams: ['vp9 1280x720 ×180', 'opus'], duration: 6 })
    }
  })
  const thumb = cached(join(MEDIA_DIR, 'thumb.jpg'), {
    recipe: `-ss 1 ${THUMB_ARGS.join(' ')}`,
    make: (tmp) => {
      ffmpegRun(['-ss', '1', '-i', video, ...THUMB_ARGS, tmp], 'ffmpeg thumb')
      checkMedia(tmp, { streams: ['mjpeg 480x270 ×1'] })
    }
  })
  return (media = { video, thumb })
}

/* ------------------------------------------------------------------------------------ */
/* The local "web"                                                                       */
/* ------------------------------------------------------------------------------------ */

export const PAGE_TITLE = 'Çılgın Ördek Şovu — İstanbul’da Gün Batımı'

const shell = (title: string, body: string, opts: { dark?: boolean; head?: string } = {}): string => `<!doctype html>
<html lang="tr"><head><meta charset="utf-8"><title>${title}</title>
<meta property="og:title" content="${title}">
<style>
  :root { color-scheme: ${opts.dark ? 'dark' : 'light'}; }
  body { margin: 0; font: 15px/1.5 "Segoe UI", system-ui, sans-serif; background: ${opts.dark ? '#0f0f0f' : '#f4f2ee'}; color: ${opts.dark ? '#f1f1f1' : '#1d1d1f'}; }
  header { height: 56px; display: flex; align-items: center; padding: 0 24px; font-weight: 700; letter-spacing: -.01em; background: ${opts.dark ? '#181818' : '#fff'}; border-bottom: 1px solid ${opts.dark ? '#272727' : '#e6e3dd'}; }
  main { max-width: 1040px; margin: 28px auto; padding: 0 24px; }
  video { display: block; width: 100%; aspect-ratio: 16/9; background: #000; border-radius: 12px; }
  h1 { font-size: 22px; margin: 16px 0 4px; }
  p { color: ${opts.dark ? '#aaa' : '#666'}; margin: 0; }
  article { background: ${opts.dark ? '#181818' : '#fff'}; border: 1px solid ${opts.dark ? '#272727' : '#e6e3dd'}; border-radius: 14px; padding: 14px; margin: 0 auto 22px; max-width: 520px; }
  article .who { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; font-weight: 600; }
  article a { color: inherit; text-decoration: none; font-weight: 400; opacity: .7; }
  .player { position: relative; }
  .overlay { position: absolute; inset: 0; border-radius: 12px; background: linear-gradient(180deg, rgba(0,0,0,0) 60%, rgba(0,0,0,.45)); }
  .controls { position: absolute; left: 14px; right: 14px; bottom: 12px; height: 4px; border-radius: 4px; background: rgba(255,255,255,.35); }
  .controls::before { content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 34%; border-radius: 4px; background: #ff4f9a; }
</style>${opts.head ?? ''}</head><body>${body}</body></html>`

function pages(): Record<string, string> {
  const player = (src: string, extra = ''): string =>
    `<div class="player"><video src="${src}" muted loop autoplay playsinline preload="auto" poster="/media/thumb.jpg"${extra}></video><div class="overlay"></div><div class="controls"></div></div>`
  return {
    '/plain.html': shell(
      PAGE_TITLE,
      `<header>Vidyo · Örnek site</header><main>${player('/media/v.mp4')}<h1>${PAGE_TITLE}</h1><p>12.408 görüntüleme · 2 gün önce</p></main>`
    ),
    '/dark.html': shell(
      `${PAGE_TITLE} - Karanlık`,
      `<header>Vidyo · Karanlık tema</header><main>${player('/media/v.mp4?dark=1')}<h1>${PAGE_TITLE}</h1><p>Karanlık sayfa — panel de karanlık olmalı</p></main>`,
      { dark: true }
    ),
    '/feed.html': shell(
      'Akış • Fotogram',
      `<header>Fotogram</header><main>${[1, 2, 3]
        .map(
          (n) =>
            `<article data-n="${n}"><div class="who"><span>kullanici_${n}</span><a href="/p/ABC${n}/"><time datetime="2026-11-0${n}">${n} gün önce</time></a></div>` +
            `${player(`/media/v.mp4?n=${n}`)}<p style="margin-top:10px">Gönderi ${n} — şehir manzarası 🌇</p></article>`
        )
        .join('')}</main>`
    ),
    '/hls.html': shell(
      'Canlı değil, HLS akışı',
      `<header>Akış · HLS</header><main><div class="player"><video muted playsinline poster="/media/thumb.jpg"></video><div class="overlay"></div></div><h1>HLS deneme yayını</h1><p id="state">yükleniyor…</p></main>
<script>
  (async () => {
    const master = await (await fetch('/hls/master.m3u8')).text()
    const variant = master.split('\\n').find((l) => l && !l.startsWith('#'))
    await (await fetch('/hls/' + variant)).text()
    document.getElementById('state').textContent = 'hazır'
  })()
</script>`
    ),
    '/blank.html': shell('Boş sayfa', '<main><h1>Video yok</h1></main>'),
    '/files.html': shell(
      'Dosyalar',
      `<header>İndirmeler</header><main><p><a id="big" href="/files/arsiv.zip">Büyük arşiv (3 MB)</a></p><p><a id="small" href="/files/kucuk.zip">Küçük arşiv (100 KB)</a></p></main>`
    ),
    // a feed with hover previews: the preview <video> is torn down shortly after the pointer leaves
    '/preview.html': shell(
      'Önizleme akışı',
      `<header>Önizlemeler</header><main><div id="card" style="position:relative;width:640px;height:360px;border-radius:12px;background:#222 url(/media/thumb.jpg) center/cover"></div></main>
<script>
  const card = document.getElementById('card'); let timer = 0
  card.addEventListener('mouseenter', () => {
    clearTimeout(timer)
    if (card.querySelector('video')) return
    const v = document.createElement('video')
    Object.assign(v, { src: '/media/v.mp4?preview=1', muted: true, autoplay: true, loop: true })
    v.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:12px'
    card.append(v)
  })
  card.addEventListener('mouseleave', () => { timer = setTimeout(() => card.querySelector('video')?.remove(), 150) })
</script>`
    ),
    // the site's own button sits in the pill's favourite corner
    '/corner.html': shell(
      'Köşe düğmesi',
      `<main><div class="player"><video src="/media/v.mp4?corner=1" muted autoplay loop playsinline></video>
<button id="share" style="position:absolute;top:12px;right:12px;height:36px;padding:0 16px;border:0;border-radius:18px;background:rgba(0,0,0,.62);color:#fff;font:600 14px system-ui">Paylaş ↗</button></div></main>`
    ),
    // a video that fills the window (no room around it: the pill goes inside), with the site's own button in its corner
    '/full.html': shell(
      'Tam pencere',
      `<div class="player" style="position:fixed;inset:0"><video src="/media/v.mp4?full=1" muted autoplay loop playsinline style="width:100vw;height:100vh;aspect-ratio:auto;border-radius:0;object-fit:cover"></video>
<button id="share" style="position:absolute;top:12px;right:12px;height:36px;padding:0 16px;border:0;border-radius:18px;background:rgba(0,0,0,.62);color:#fff;font:600 14px system-ui">Paylaş ↗</button></div>`
    ),
    // the site's own button sits right where the pill would go first: above the video's top-right corner
    '/blocked.html': shell(
      'Abone ol',
      `<header>Vidyo · Kanal</header><main><div style="display:flex;justify-content:flex-end;align-items:center;height:44px"><button id="subscribe" style="width:140px;height:34px;border:0;border-radius:17px;background:#111;color:#fff;font:600 14px system-ui">Abone ol</button></div>${player('/media/v.mp4?blocked=1')}<h1>${PAGE_TITLE}</h1></main>`
    ),
    // A post card made as a web component with a closed shadow root, as frameworks do: its own
    // buttons sit where the pill would go first (above the video's top-right corner) and below the
    // video, and one link around the whole card holds them and the <slot> that shows the video.
    '/shadow.html': shell(
      'Topluluk',
      `<header>Vidyo · Topluluk</header><main><x-post><video src="/media/v.mp4?shadow=1" muted autoplay loop playsinline></video></x-post><h1>${PAGE_TITLE}</h1></main>
<script>
  customElements.define('x-post', class extends HTMLElement {
    constructor() {
      super()
      const root = this.attachShadow({ mode: 'closed' })
      root.innerHTML = '<style>:host{display:block;max-width:720px;margin:0 auto}a{display:block;color:inherit;text-decoration:none}.top,.actions{display:flex;align-items:center;height:48px}.top{justify-content:space-between}.actions{justify-content:flex-end;gap:8px}button{height:34px;padding:0 18px;border:0;border-radius:17px;background:#111;color:#fff;font:600 14px system-ui}</style>' +
        '<a href="/p/SHADOW/"><div class="top"><b>r/videolar</b><button id="join">Katıl</button></div><slot></slot><div class="actions"><button>Yorum</button><button>Paylaş</button></div></a>'
      // the page's own handle on its closed root: the test reads the button's box through it
      window.__join = root.getElementById('join')
    }
  })
</script>`
    ),
    // another page of the same site: a smaller (480×270) video somewhere else, with free space around it
    '/small.html': shell(
      'Küçük oynatıcı',
      `<header>Vidyo · Küçük oynatıcı</header><main style="max-width:none;margin:40px 0 0 300px"><div style="width:480px">${player('/media/v.mp4?small=1')}</div><p>Küçük bir oynatıcı</p></main>`
    ),
    // a too-small video, and a big video under a page-level modal overlay
    '/misc.html': shell(
      'Çeşitli',
      `<main><video id="tiny" src="/media/v.mp4?tiny=1" muted width="160" height="90" style="width:160px;height:90px;aspect-ratio:auto"></video>
<div style="height:40px"></div><video id="covered" src="/media/v.mp4?covered=1" muted style="width:640px"></video></main>
<div id="modal" style="position:fixed;inset:0;background:rgba(0,0,0,.35);display:none"></div>`
    )
  }
}

const BIG_FILE = Buffer.alloc(3 * 1024 * 1024, 7)
const SMALL_FILE = Buffer.alloc(100 * 1024, 7)
export const BIG_FILE_SIZE = BIG_FILE.length

const MASTER = `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-INDEPENDENT-SEGMENTS
#EXT-X-STREAM-INF:BANDWIDTH=3200000,RESOLUTION=1920x1080,CODECS="vp09.00.40.08,opus"
stream_1080.m3u8
`
const VARIANT = `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-TARGETDURATION:2
#EXT-X-PLAYLIST-TYPE:VOD
#EXT-X-MAP:URI="init.mp4"
#EXTINF:2.000,
seg0.m4s
#EXTINF:2.000,
seg1.m4s
#EXTINF:2.000,
seg2.m4s
#EXT-X-ENDLIST
`

export interface SiteRequest {
  path: string
  referer?: string
  cookie?: string
  range?: string
}

export interface Site {
  origin: string
  port: number
  requests: SiteRequest[]
  close(): Promise<void>
}

function serveFile(req: IncomingMessage, res: ServerResponse, file: string, type: string): void {
  const size = statSync(file).size
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '')
  res.setHeader('Accept-Ranges', 'bytes')
  res.setHeader('Content-Type', type)
  res.setHeader('Cache-Control', 'no-store')
  if (range) {
    const start = range[1] ? Number(range[1]) : 0
    const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1
    if (start >= size || start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` })
      res.end()
      return
    }
    res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) })
    createReadStream(file, { start, end }).pipe(res)
    return
  }
  res.writeHead(200, { 'Content-Length': String(size) })
  createReadStream(file).pipe(res)
}

export async function startSite(media: { video: string; thumb: string }): Promise<Site> {
  const html = pages()
  const requests: SiteRequest[] = []
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x')
    requests.push({ path: url.pathname + url.search, referer: req.headers.referer, cookie: req.headers.cookie, range: req.headers.range })
    if (html[url.pathname]) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(html[url.pathname])
    } else if (url.pathname === '/media/v.mp4') serveFile(req, res, media.video, 'video/mp4')
    else if (url.pathname === '/media/thumb.jpg') serveFile(req, res, media.thumb, 'image/jpeg')
    else if (url.pathname === '/hls/master.m3u8') {
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'max-age=60' })
      res.end(MASTER)
    } else if (url.pathname === '/hls/stream_1080.m3u8') {
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'max-age=60' })
      res.end(VARIANT)
    } else if (url.pathname === '/files/arsiv.zip' || url.pathname === '/files/kucuk.zip') {
      const big = url.pathname === '/files/arsiv.zip'
      const body = big ? BIG_FILE : SMALL_FILE
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Length': String(body.length),
        'Content-Disposition': `attachment; filename*=UTF-8''${big ? 'ar%C5%9Fiv.zip' : 'k%C3%BC%C3%A7%C3%BCk.zip'}`
      })
      res.end(body)
    } else if (/^\/p\/[\w-]+\/$/.test(url.pathname)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(shell('Gönderi', `<main><article><video src="/media/v.mp4" muted autoplay loop></video></article></main>`))
    } else if (url.pathname === '/favicon.ico') {
      res.writeHead(204)
      res.end()
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain' })
      res.end('not found')
    }
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  return {
    origin: `http://127.0.0.1:${port}`,
    port,
    requests,
    close: () =>
      new Promise((r) => {
        server.closeAllConnections()
        server.close(() => r())
      })
  }
}

/* ------------------------------------------------------------------------------------ */
/* The app side: real API server + fake manager                                          */
/* ------------------------------------------------------------------------------------ */

export const QUALITIES: QualityOption[] = [
  { id: 'best', kind: 'video', label: '4K', detail: 'AV1 · Opus', ext: 'mkv', width: 3840, height: 2160, fps: 30, filesize: 1_288_490_188, lossless: true, recommended: true, formatSelector: '401+251/bv*+ba/b', hdr: true },
  { id: 'h1440', kind: 'video', label: '1440p', detail: 'VP9 · Opus', ext: 'mkv', height: 1440, filesize: 643_000_000, lossless: true, formatSelector: '400+251/bv*[height<=1440]+ba/b' },
  { id: 'h1080', kind: 'video', label: '1080p60', detail: 'AV1 · Opus', ext: 'mkv', height: 1080, fps: 60, filesize: 312_000_000, filesizeApprox: true, lossless: true, formatSelector: '399+251/bv*[height<=1080]+ba/b' },
  { id: 'compat-h1080', kind: 'video', label: '1080p', detail: 'H.264 · AAC', ext: 'mp4', height: 1080, filesize: 287_000_000, lossless: true, compatible: true, formatSelector: '137+140/b[ext=mp4]' },
  { id: 'h720', kind: 'video', label: '720p', detail: 'VP9 · Opus', ext: 'mkv', height: 720, filesize: 98_500_000, lossless: true, formatSelector: '247+251/bv*[height<=720]+ba/b' },
  { id: 'audio', kind: 'audio', label: 'Ses', detail: 'Opus · 160 kbps', ext: 'opus', filesize: 4_300_000, lossless: true, formatSelector: '251/ba/b' },
  { id: 'audio-m4a', kind: 'audio', label: 'M4A', detail: 'AAC · 128 kbps', ext: 'm4a', filesize: 3_500_000, lossless: true, compatible: true, formatSelector: '140/ba[acodec^=mp4a]/ba' },
  { id: 'audio-mp3', kind: 'audio', label: 'MP3', detail: '320 kbps', ext: 'mp3', filesize: 8_600_000, lossless: false, formatSelector: 'ba/b' }
]

export interface App {
  server: ApiServer
  manager: FakeManager
  settings: ReturnType<typeof fakeSettings>
  intents: ExternalIntent[]
  seen: ExtensionStatus[]
  /** The fake app's own port (tests may also pin the extension to it with apiPortsOverride). */
  override: number[] | null
  /**
   * The private port window the extension under test scans instead of 47821–47830 (pass it to
   * launchBrowser). The extension announces itself on install, before a test could set
   * apiPortsOverride, so only a patched copy keeps it away from a real Yakala on this machine.
   */
  portWindow: number[]
  stop(): Promise<void>
  restart(): Promise<void>
}

export function richInfo(url: string, origin: string): MediaInfo {
  return {
    url,
    webpageUrl: url,
    id: 'abc123',
    title: PAGE_TITLE,
    extractor: 'Generic',
    site: 'Vidyo',
    uploader: 'Yakala Test',
    duration: 754,
    thumbnail: `${origin}/media/thumb.jpg`,
    qualities: QUALITIES,
    formats: [],
    subtitles: [{ lang: 'tr', auto: false }],
    headers: { Referer: `${origin}/` }
  }
}

export async function startApp(siteOrigin: string): Promise<App> {
  const manager = fakeManager()
  manager.probeImpl = async (req): Promise<ProbeResult> => ({ type: 'video', info: richInfo(req.url, siteOrigin) })
  const intents: ExternalIntent[] = []
  const seen: ExtensionStatus[] = []
  // Never the real discovery window (47821–47830): a Yakala the user runs on this machine, or one
  // they start during the run, must not see the test extension (it would show "Eklenti bağlandı"
  // there). The fake app gets a private window and the extension copy scans only that window.
  const base = await freePortWindow()
  const settings = fakeSettings({ apiPort: base, language: 'tr', defaultQuality: 'best' })
  const deps = () => ({
    manager,
    settings,
    log: recordingLogger(),
    appVersion: '1.0.0-test',
    allowedOrigins: [...EXTENSION_ORIGINS],
    localToken: 'e'.repeat(64),
    emitIntent: (i: ExternalIntent) => intents.push(i),
    onExtensionSeen: (s: ExtensionStatus) => seen.push(s)
  })
  const app: App = {
    server: await startApiServer(deps()),
    manager,
    settings,
    intents,
    seen,
    override: null,
    portWindow: Array.from({ length: API_PORT_RANGE }, (_, i) => base + i),
    stop: async () => {
      await app.server.close()
    },
    restart: async () => {
      app.server = await startApiServer(deps())
    }
  }
  app.override = [app.server.port]
  return app
}

/* ------------------------------------------------------------------------------------ */
/* Browser                                                                                */
/* ------------------------------------------------------------------------------------ */

export interface Browser {
  context: BrowserContext
  sw: Worker
  extensionId: string
  close(): Promise<void>
}

/** Whether Windows lets the executable start at all (the SxS failure is immediate: spawn UNKNOWN). */
function launches(exe: string): boolean {
  // A profile of its own: test files probe in parallel, and a second Chromium on a profile in use
  // hands over to the first one and exits with 21 — which would read as "not runnable".
  mkdirSync(OUT_DIR, { recursive: true })
  const profile = mkdtempSync(join(OUT_DIR, 'probe-'))
  try {
    // --no-sandbox like Playwright itself (its launches always pass it on Windows)
    const r = spawnSync(exe, ['--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run', `--user-data-dir=${profile}`, '--dump-dom', 'about:blank'], {
      windowsHide: true,
      encoding: 'utf8',
      timeout: 4_000
    })
    if (!r.error) return r.status === 0
    return (r.error as NodeJS.ErrnoException).code === 'ETIMEDOUT' // started, just slow → runnable
  } finally {
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    } catch {
      /* a killed (timed-out) probe may still hold a file for a moment: harmless leftover */
    }
  }
}

let resolvedExe: string | undefined | null = null

/**
 * The Chromium to use. Normally Playwright's own build; YAKALA_CHROMIUM overrides it. On some
 * locked-down Windows setups the freshly installed build refuses to start (SxS activation error →
 * "spawn UNKNOWN") while an identical copy elsewhere runs fine, so we fall back to a one-time copy
 * under test-output/chromium. Test files ask for it in parallel: it is cached like the media
 * (../helpers/cache), copied under a temporary name and compared with the source before it is
 * renamed into place; a copy from before the stamps that matches the source is kept as it is.
 */
export function chromiumExecutable(): string | undefined {
  if (resolvedExe !== null) return resolvedExe
  const fromEnv = process.env['YAKALA_CHROMIUM']
  if (fromEnv && existsSync(fromEnv)) return (resolvedExe = fromEnv)
  const exe = chromium.executablePath()
  if (!existsSync(exe)) return (resolvedExe = undefined)
  if (launches(exe)) return (resolvedExe = exe)
  const srcDir = dirname(exe)
  const build = `${basename(dirname(srcDir))}/${basename(srcDir)}`
  const copyDir = cached(join(ROOT, 'test-output', 'chromium', build), {
    recipe: `copy of ${build}`,
    dir: true,
    adopt: (dir) => sameFiles(srcDir, dir),
    make: (tmp) => {
      cpSync(srcDir, tmp, { recursive: true })
      if (!sameFiles(srcDir, tmp)) throw new Error(`the copy of ${srcDir} is incomplete`)
    }
  })
  const copyExe = join(copyDir, basename(exe))
  return (resolvedExe = launches(copyExe) ? copyExe : undefined)
}

/**
 * A copy of the extension whose optional permissions count as granted — what a user who said
 * "İzin ver" to Chrome's prompt has. Automation cannot click that native prompt. The `key` stays,
 * so the copy keeps the pinned id.
 */
let copies = 0

/**
 * A copy of the extension for one test browser: `grantOptional` grants its optional permissions
 * up front; `ports` replaces the discovery window (DEFAULT_PORTS in lib/api.js). Each copy gets its
 * own folder, so parallel test files never share or delete each other's copy.
 */
export function extensionCopy(opts: { grantOptional?: boolean; ports?: readonly number[] }): string {
  const dir = join(OUT_DIR, `ext-${opts.grantOptional ? 'granted' : 'plain'}-${process.pid}-${++copies}`)
  rmSync(dir, { recursive: true, force: true })
  cpSync(EXT_DIR, dir, { recursive: true })
  if (opts.grantOptional) {
    const manifestPath = join(dir, 'manifest.json')
    const m = JSON.parse(readFileSync(manifestPath, 'utf8')) as { permissions: string[]; optional_permissions?: string[] }
    m.permissions = [...new Set([...m.permissions, ...(m.optional_permissions ?? [])])]
    delete m.optional_permissions
    writeFileSync(manifestPath, JSON.stringify(m, null, 2))
  }
  if (opts.ports?.length) {
    const apiPath = join(dir, 'lib', 'api.js')
    const src = readFileSync(apiPath, 'utf8')
    const patched = src.replace(/^export const DEFAULT_PORTS = .+$/m, `export const DEFAULT_PORTS = ${JSON.stringify(opts.ports)}`)
    if (patched === src) throw new Error('DEFAULT_PORTS not found in extension/lib/api.js')
    writeFileSync(apiPath, patched)
  }
  return dir
}

export function grantedExtensionCopy(): string {
  return extensionCopy({ grantOptional: true })
}

/**
 * Chromium with the unpacked extension and a throw-away profile ('' = a fresh temp dir — never a
 * real browser profile). `channel: 'msedge'` runs the installed Microsoft Edge instead;
 * `grantOptional` loads the extension with its optional permissions already granted; `ports`
 * (App.portWindow) keeps the extension's discovery off the real 47821–47830 window.
 */
export async function launchBrowser(
  opts: { colorScheme?: 'light' | 'dark'; scale?: number; channel?: 'msedge' | 'chrome'; grantOptional?: boolean; ports?: readonly number[]; locale?: string } = {}
): Promise<Browser> {
  const executablePath = opts.channel ? undefined : chromiumExecutable()
  if (!opts.channel && !executablePath) throw new Error('No runnable Chromium (run: npx playwright install chromium)')
  const extDir = opts.grantOptional || opts.ports?.length ? extensionCopy({ grantOptional: opts.grantOptional, ports: opts.ports }) : EXT_DIR
  const launch = () =>
    chromium.launchPersistentContext('', {
      ...(opts.channel ? { channel: opts.channel } : { executablePath }),
      headless: true,
      viewport: { width: 1280, height: 800 },
      // YAKALA_SHOT_SCALE=2 → crisp screenshots for visual review (coordinates stay CSS pixels)
      deviceScaleFactor: opts.scale ?? (Number(process.env['YAKALA_SHOT_SCALE']) || 1),
      colorScheme: opts.colorScheme ?? 'light',
      locale: opts.locale ?? 'tr-TR',
      args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`, `--lang=${opts.locale ?? 'tr-TR'}`, '--autoplay-policy=no-user-gesture-required']
    })
  let context = await launch()
  let sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 15_000 }).catch(() => undefined))
  if (!sw) {
    // A very busy computer: once more, and longer. Never with a window: somebody may be working there.
    await context.close()
    context = await launch()
    sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 30_000 }))
  }
  // What a page loads before the background listens is never seen by it; a busy computer takes a while to get there.
  const listens = (): Promise<boolean> =>
    sw.evaluate(async () => {
      const yes = chrome.webRequest.onResponseStarted.hasListeners()
      await chrome.storage.session.get()
      return yes
    })
  await waitFor(listens, (yes) => yes, 30_000, 'the extension’s background')
  const extensionId = new URL(sw.url()).host
  return { context, sw, extensionId, close: () => context.close() }
}

export async function tabIdOf(sw: Worker, url: string): Promise<number> {
  for (let i = 0; i < 50; i++) {
    const id = await sw.evaluate(async (u) => {
      const tabs = await chrome.tabs.query({})
      const t = tabs.find((x) => x.url === u)
      return t && t.id !== undefined ? t.id : -1
    }, url)
    if (id >= 0) return id
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`no tab for ${url}`)
}

export async function badgeText(sw: Worker, tabId: number): Promise<string> {
  return sw.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), tabId)
}

/** Polls `fn` until it yields a non-null value accepted by `ok`, and returns that value. */
export async function waitFor<T>(fn: () => Promise<T | null>, ok: (v: T) => boolean, timeoutMs = 10_000, label = 'condition'): Promise<T> {
  const deadline = Date.now() + timeoutMs
  let last: T | null = null
  while (Date.now() < deadline) {
    try {
      last = await fn()
      if (last !== null && ok(last)) return last
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 120))
  }
  throw new Error(`timed out waiting for ${label}; last value: ${JSON.stringify(last)}`)
}

/* ------------------------------------------------------------------------------------ */
/* Closed shadow root access via CDP                                                      */
/* ------------------------------------------------------------------------------------ */

interface CdpNode {
  nodeName: string
  backendNodeId: number
  children?: CdpNode[]
  shadowRoots?: CdpNode[]
  contentDocument?: CdpNode
}

const sessions = new WeakMap<Page, CDPSession>()
async function cdp(page: Page): Promise<CDPSession> {
  let s = sessions.get(page)
  if (!s) {
    s = await page.context().newCDPSession(page)
    sessions.set(page, s)
  }
  return s
}

function findNode(node: CdpNode, pred: (n: CdpNode) => boolean): CdpNode | null {
  if (pred(node)) return node
  for (const c of [...(node.children ?? []), ...(node.shadowRoots ?? [])]) {
    const f = findNode(c, pred)
    if (f) return f
  }
  return null
}

/**
 * Runs `fn` with `this` = the closed ShadowRoot of <yakala-ui> in the main frame
 * (null when the host is not attached yet).
 */
export async function inShadow<T>(page: Page, fn: string, arg?: unknown): Promise<T | null> {
  const s = await cdp(page)
  const { root } = (await s.send('DOM.getDocument', { depth: -1, pierce: true })) as { root: CdpNode }
  const host = findNode(root, (n) => n.nodeName === 'YAKALA-UI')
  const sr = host?.shadowRoots?.[0]
  if (!sr) return null
  const { object } = (await s.send('DOM.resolveNode', { backendNodeId: sr.backendNodeId })) as { object: { objectId: string } }
  const res = (await s.send('Runtime.callFunctionOn', {
    objectId: object.objectId,
    functionDeclaration: fn,
    arguments: [{ value: arg ?? null }],
    returnByValue: true,
    awaitPromise: true
  })) as { result: { value: T }; exceptionDetails?: unknown }
  if (res.exceptionDetails) throw new Error(`shadow eval failed: ${JSON.stringify(res.exceptionDetails)}`)
  return res.result.value
}

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

export interface ButtonState {
  shown: boolean
  label: string
  /** The tooltip. */
  title: string
  box: Box
}

export function buttonState(page: Page): Promise<ButtonState | null> {
  return inShadow<ButtonState>(
    page,
    `function () {
      const b = this.querySelector('.yk-btn')
      if (!b) return null
      const r = b.getBoundingClientRect()
      return { shown: b.hasAttribute('data-show') && !b.hasAttribute('data-dim') && getComputedStyle(b).opacity > 0.9, label: b.textContent, title: b.getAttribute('title') || '', box: { x: r.x, y: r.y, width: r.width, height: r.height } }
    }`
  )
}

export interface PanelState {
  open: boolean
  view: string
  text: string
  rows: Array<{ quality: string; text: string; box: Box }>
  box: Box
}

export function panelState(page: Page): Promise<PanelState | null> {
  return inShadow<PanelState>(
    page,
    `function () {
      const p = this.querySelector('.yk-panel')
      if (!p) return null
      const body = p.querySelector('.ykm')
      const r = p.getBoundingClientRect()
      const rows = [...p.querySelectorAll('.ykm-row')].map((row) => {
        const b = row.getBoundingClientRect()
        return { quality: row.getAttribute('data-quality') || '', text: row.textContent.replace(/\\s+/g, ' ').trim(), box: { x: b.x, y: b.y, width: b.width, height: b.height } }
      })
      return { open: p.hasAttribute('data-open'), view: body ? body.dataset.view || '' : '', text: p.textContent.replace(/\\s+/g, ' ').trim(), rows, box: { x: r.x, y: r.y, width: r.width, height: r.height } }
    }`
  )
}

/**
 * What `read` says once our UI stands still: every movement that has an end (the entry of the pill and the panel, a
 * glide back) is over, and two looks in a row say the same. A fixed wait is too short on a busy computer.
 */
export function settled<T>(page: Page, read: () => Promise<T | null>, ok: (v: T) => boolean, label: string): Promise<T> {
  let before = ''
  return waitFor(
    async () => {
      const moving = await inShadow<number>(
        page,
        `function () { return this.getAnimations().filter((a) => a.playState !== 'finished' && Number.isFinite(a.effect.getComputedTiming().endTime)).length }`
      )
      const value = await read()
      const was = before
      before = JSON.stringify(value)
      return moving === 0 && before === was ? value : null
    },
    ok,
    10_000,
    `${label}, standing still`
  )
}

/** Box of an element inside the panel, by CSS selector (first match). */
export function shadowBox(page: Page, selector: string): Promise<Box | null> {
  return inShadow<Box | null>(
    page,
    `function (sel) {
      const el = this.querySelector(sel)
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { x: r.x, y: r.y, width: r.width, height: r.height }
    }`,
    selector
  )
}

export const center = (b: Box): [number, number] => [b.x + b.width / 2, b.y + b.height / 2]

/** The two boxes share some area (touching edges do not count). */
export const intersects = (a: Box, b: Box): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/** The version in extension/manifest.json (what the extension reports to the app). */
export const EXT_VERSION = (JSON.parse(readFileSync(join(EXT_DIR, 'manifest.json'), 'utf8')) as { version: string }).version

export { EXTENSION_ID }

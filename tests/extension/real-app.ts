/**
 * Harness for end-to-end runs against the REAL Yakala app (Electron, real engine + manager),
 * driven through scripts/lib/launch-app.mjs (isolated build, profile and download folder).
 *
 *   • ensureRealMedia(): H.264/AAC MP4 + a two-variant HLS stream, generated with the bundled ffmpeg;
 *   • startRealSite(): a local "web" that serves them, logs every request (Referer / Cookie /
 *     User-Agent) and has a Referer + cookie protected file, like many real CDNs;
 *   • loadLaunchLib(): the launcher, typed;
 *   • ffmpeg helpers that prove "no re-encoding" (decoded frame hashes are identical).
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ElectronApplication, Page } from 'playwright'
import type { DownloadItem } from '../../src/shared/types'
import { checkMedia } from '../engine/helpers/media'
import { cached } from '../helpers/cache'
import { ROOT } from './harness'

export const REAL_OUT = join(ROOT, 'test-output', 'extension-real')
export const MEDIA = join(REAL_OUT, 'media')
const BIN = join(ROOT, 'resources', 'bin')
export const FFMPEG = existsSync(join(BIN, 'ffmpeg.exe')) ? join(BIN, 'ffmpeg.exe') : 'ffmpeg'
export const FFPROBE = existsSync(join(BIN, 'ffprobe.exe')) ? join(BIN, 'ffprobe.exe') : 'ffprobe'

export const COOKIE = { name: 'yk_real', value: 'gizli-cerez-42-ZqX9' }
export const CLIP_TITLE = 'Gün Batımı — Kısa Klip (H.264)'
export const HLS_TITLE = 'Akşam Yayını — HLS Deneme'

/* ------------------------------------------------------------------------------------ */
/* Media                                                                                  */
/* ------------------------------------------------------------------------------------ */

function ff(args: string[], cwd = MEDIA): void {
  const r = spawnSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', ...args], { cwd, windowsHide: true, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`ffmpeg ${args.join(' ')} failed: ${r.stderr}`)
}

/** The clip (output file last); a changed recipe makes it again. */
const CLIP_ARGS = [
  '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30',
  '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
  '-t', '6',
  '-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-b:v', '2500k', '-g', '60',
  '-c:a', 'aac', '-b:a', '128k', '-ac', '2',
  '-shortest', '-movflags', '+faststart'
]
/** Its poster: a frame at 1 s (`-ss 1 -i <clip>` before these). */
const POSTER_ARGS = ['-frames:v', '1', '-vf', 'scale=640:-2']
/** The HLS stream, written inside its folder. */
const HLS_ARGS = [
  '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30',
  '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=48000',
  '-t', '8',
  '-filter_complex', '[0:v]split=2[a][b];[b]scale=640:360[b2]',
  '-map', '[a]', '-map', '[b2]', '-map', '1:a', '-map', '1:a',
  '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-g', '60', '-keyint_min', '60', '-sc_threshold', '0',
  '-b:v:0', '2500k', '-b:v:1', '700k',
  '-c:a', 'aac', '-b:a', '128k', '-ac', '2',
  '-f', 'hls', '-hls_time', '2', '-hls_playlist_type', 'vod',
  '-hls_segment_filename', 'stream_%v_%03d.ts',
  '-master_pl_name', 'master.m3u8',
  '-var_stream_map', 'v:0,a:0 v:1,a:1',
  'stream_%v.m3u8'
]

/**
 * H.264 High + AAC MP4 (what most sites serve), a poster, and an HLS master with 720p + 360p, made
 * once in test-output/extension-real/media: each under a temporary name, checked with ffprobe, then
 * renamed into place with a ready stamp (../helpers/cache), so a run that was killed while making
 * them leaves nothing half-written behind.
 */
export function ensureRealMedia(): { clip: string; poster: string; hlsDir: string } {
  const clip = cached(join(MEDIA, 'clip.mp4'), {
    recipe: CLIP_ARGS.join(' '),
    make: (tmp) => {
      ff([...CLIP_ARGS, tmp])
      checkMedia(tmp, { streams: ['h264 1280x720 ×180', 'aac'], duration: 6 })
    }
  })
  const poster = cached(join(MEDIA, 'poster.jpg'), {
    recipe: `-ss 1 ${POSTER_ARGS.join(' ')}`,
    make: (tmp) => {
      ff(['-ss', '1', '-i', clip, ...POSTER_ARGS, tmp])
      checkMedia(tmp, { streams: ['mjpeg 640x360 ×1'] })
    }
  })
  const hlsDir = cached(join(MEDIA, 'hls'), {
    recipe: HLS_ARGS.join(' '),
    dir: true,
    make: (tmp) => {
      mkdirSync(tmp)
      ff(HLS_ARGS, tmp)
      checkMedia(join(tmp, 'master.m3u8'), { streams: ['h264 1280x720 ×240', 'h264 640x360 ×240', 'aac', 'aac'], duration: 8 })
    }
  })
  return { clip, poster, hlsDir }
}

/* ------------------------------------------------------------------------------------ */
/* The local "web"                                                                       */
/* ------------------------------------------------------------------------------------ */

export interface RealRequest {
  method: string
  path: string
  referer?: string
  cookie?: string
  ua?: string
  range?: string
  /** Sec-Fetch-Dest: only browsers send it — requests without it come from the app. */
  fetchDest?: string
  status: number
}

export interface RealSite {
  origin: string
  requests: RealRequest[]
  close(): Promise<void>
}

const page = (title: string, body: string, dark = false): string => `<!doctype html>
<html lang="tr"><head><meta charset="utf-8"><title>${title}</title>
<meta property="og:title" content="${title}">
<style>
  :root { color-scheme: ${dark ? 'dark' : 'light'}; }
  body { margin: 0; font: 15px/1.5 "Segoe UI", system-ui, sans-serif; background: ${dark ? '#0f0f0f' : '#f6f4ef'}; color: ${dark ? '#f1f1f1' : '#1d1d1f'}; }
  header { height: 56px; display: flex; align-items: center; padding: 0 24px; font-weight: 700; background: ${dark ? '#181818' : '#fff'}; border-bottom: 1px solid ${dark ? '#272727' : '#e6e3dd'}; }
  main { max-width: 960px; margin: 24px auto; padding: 0 24px; }
  video { display: block; width: 100%; aspect-ratio: 16/9; background: #000; border-radius: 12px; }
  h1 { font-size: 22px; margin: 14px 0 4px; }
  p { color: ${dark ? '#aaa' : '#666'}; margin: 0; }
</style></head><body>${body}</body></html>`

function pages(): Record<string, string> {
  const player = (src: string): string => `<video src="${src}" controls muted playsinline preload="auto" poster="/media/poster.jpg"></video>`
  return {
    '/clip.html': page(CLIP_TITLE, `<header>Vidyo · Örnek site</header><main>${player('/media/clip.mp4')}<h1>${CLIP_TITLE}</h1><p>1.204 görüntüleme</p></main>`),
    '/clip-dark.html': page(
      `${CLIP_TITLE} · Karanlık`,
      `<header>Vidyo · Karanlık</header><main>${player('/media/clip.mp4?dark=1')}<h1>${CLIP_TITLE}</h1><p>Karanlık sayfa</p></main>`,
      true
    ),
    '/protected.html': page(
      'Korumalı Klip — Referer ve çerez ister',
      `<header>Korumalı CDN</header><main>${player('/media/protected.mp4')}<h1>Korumalı Klip</h1><p>Dosya yalnızca bu sayfadan ve oturum çereziyle iner.</p></main>`
    ),
    // An hls.js-style player: MSE (blob: src) + fetched playlists, so only the sniffer sees the stream.
    '/hls.html': page(
      HLS_TITLE,
      `<header>Yayın · HLS</header><main><video id="v" muted playsinline poster="/media/poster.jpg"></video><h1>${HLS_TITLE}</h1><p id="state">yükleniyor…</p></main>
<script>
  (async () => {
    const v = document.getElementById('v')
    v.src = URL.createObjectURL(new MediaSource())
    const master = await (await fetch('/hls/master.m3u8')).text()
    const variant = master.split('\\n').find((l) => l && !l.startsWith('#'))
    const media = await (await fetch('/hls/' + variant)).text()
    const seg = media.split('\\n').find((l) => l && !l.startsWith('#'))
    await (await fetch('/hls/' + seg)).arrayBuffer()
    document.getElementById('state').textContent = 'hazır'
  })()
</script>`
    )
  }
}

const TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.jpg': 'image/jpeg',
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.ts': 'video/mp2t'
}

function serveFile(req: IncomingMessage, res: ServerResponse, file: string): number {
  const size = statSync(file).size
  const type = TYPES[extname(file)] ?? 'application/octet-stream'
  res.setHeader('Accept-Ranges', 'bytes')
  res.setHeader('Content-Type', type)
  res.setHeader('Cache-Control', 'no-store')
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '')
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : size - Number(range[2])
    let end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1
    if (!range[1]) {
      start = Math.max(0, start)
      end = size - 1
    }
    if (start >= size || start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` })
      res.end()
      return 416
    }
    res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) })
    if (req.method === 'HEAD') res.end()
    else createReadStream(file, { start, end }).pipe(res)
    return 206
  }
  res.writeHead(200, { 'Content-Length': String(size) })
  if (req.method === 'HEAD') res.end()
  else createReadStream(file).pipe(res)
  return 200
}

export async function startRealSite(media: { clip: string; poster: string; hlsDir: string }): Promise<RealSite> {
  const html = pages()
  const requests: RealRequest[] = []
  let origin = ''
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x')
    const rec: RealRequest = {
      method: req.method ?? 'GET',
      path: url.pathname + url.search,
      referer: req.headers.referer,
      cookie: req.headers.cookie,
      ua: req.headers['user-agent'],
      range: req.headers.range,
      fetchDest: req.headers['sec-fetch-dest'] as string | undefined,
      status: 0
    }
    requests.push(rec)
    const p = url.pathname
    if (html[p]) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(html[p])
      rec.status = 200
    } else if (p === '/media/clip.mp4') rec.status = serveFile(req, res, media.clip)
    else if (p === '/media/poster.jpg') rec.status = serveFile(req, res, media.poster)
    else if (p === '/media/protected.mp4') {
      // Like a hot-link protected CDN: only with this site's Referer and the session cookie.
      const okReferer = (req.headers.referer ?? '').startsWith(`${origin}/protected.html`)
      const okCookie = (req.headers.cookie ?? '').includes(`${COOKIE.name}=${COOKIE.value}`)
      if (!okReferer || !okCookie) {
        res.writeHead(403, { 'Content-Type': 'text/plain' })
        res.end('hotlinking not allowed')
        rec.status = 403
      } else rec.status = serveFile(req, res, media.clip)
    } else if (p.startsWith('/hls/') && /^[\w.-]+$/.test(p.slice(5)) && existsSync(join(media.hlsDir, p.slice(5)))) {
      rec.status = serveFile(req, res, join(media.hlsDir, p.slice(5)))
    } else if (p === '/favicon.ico') {
      res.writeHead(204)
      res.end()
      rec.status = 204
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain' })
      res.end('not found')
      rec.status = 404
    }
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    origin,
    requests,
    close: () =>
      new Promise((r) => {
        server.closeAllConnections()
        server.close(() => r())
      })
  }
}

/* ------------------------------------------------------------------------------------ */
/* The real app                                                                           */
/* ------------------------------------------------------------------------------------ */

export interface RunPaths {
  base: string
  appDir: string
  outDir: string
  profile: string
  downloads: string
  shots: string
  logFile: string
}

export interface LaunchedApp {
  app: ElectronApplication
  win: Page
  paths: RunPaths
  logs: string[]
}

export interface FfprobeStream {
  index: number
  codec_type: string
  codec_name: string
  profile?: string
  width?: number
  height?: number
  r_frame_rate?: string
  sample_rate?: string
  channels?: number
  disposition?: Record<string, number>
}

export interface FfprobeOut {
  streams: FfprobeStream[]
  format: { format_name: string; duration?: string; size?: string; tags?: Record<string, string> }
}

export interface LaunchLib {
  buildApp(name: string, opts?: { quiet?: boolean }): RunPaths
  runPaths(name: string): RunPaths
  launchApp(opts: {
    name: string
    port?: number
    fresh?: boolean
    onboarded?: boolean
    settings?: Record<string, unknown>
    env?: Record<string, string>
    build?: boolean
  }): Promise<LaunchedApp>
  waitForItems(win: Page, ids: string[], opts?: { timeoutMs?: number; onUpdate?: (items: DownloadItem[]) => void }): Promise<DownloadItem[]>
  ffprobe(file: string): FfprobeOut
}

export async function loadLaunchLib(): Promise<LaunchLib> {
  const href = pathToFileURL(join(ROOT, 'scripts', 'lib', 'launch-app.mjs')).href
  return (await import(/* @vite-ignore */ href)) as LaunchLib
}

/**
 * Both real-app suites (tests/extension/real-app.e2e, tests/api/real-app-security) run the bridge
 * area's own build: run "bridge" (.r/bridge: build, profile, downloads) on API port 47821, the first
 * port the extension scans.
 */
export const REAL_RUN = 'bridge'
export const REAL_PORT = 47821

/**
 * Own TEMP for the app: every Yakala instance sweeps %TEMP%\yakala\rt (yt-dlp's PyInstaller folders)
 * when it is idle, so the instances of other test runs on this machine could delete the files of our
 * running yt-dlp. Short path on purpose (PyInstaller unpacks deep trees; MAX_PATH is 260).
 */
export const REAL_TEMP = join(tmpdir(), 'yk-bridge')

let rebuilt = false

/** Whether a Yakala answers on this port. A neutral client header: never counted as the extension. */
function yakalaAnswers(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        method: 'POST',
        path: '/v1/ping',
        timeout: 800,
        headers: { 'Content-Type': 'application/json', 'X-Yakala-Client': 'yakala-tests/guard', Host: `127.0.0.1:${port}` }
      },
      (res) => {
        let body = ''
        res.on('data', (c) => (body += c))
        res.on('end', () => resolve(/"app":"yakala"/.test(body)))
      }
    )
    req.on('timeout', () => req.destroy())
    req.on('error', () => resolve(false))
    req.end('{}')
  })
}

/**
 * These suites use the real window 47821–47830 and an unpatched extension that announces itself
 * there, so another Yakala on this machine (the user's installed one, in the tray) would receive
 * their requests and downloads. Refuse to run instead; a test app that is still closing gets a moment.
 */
async function assertNoOtherYakala(): Promise<void> {
  const ports = Array.from({ length: 10 }, (_, i) => REAL_PORT + i)
  const deadline = Date.now() + 8_000
  for (;;) {
    const answering = (await Promise.all(ports.map(async (p) => ((await yakalaAnswers(p)) ? p : 0)))).filter(Boolean)
    if (!answering.length) return
    if (Date.now() > deadline) {
      throw new Error(
        `Another Yakala answers on 127.0.0.1:${answering.join(', ')} (probably the installed one). ` +
          'Quit it (tray icon → Çıkış) before running the YAKALA_REAL_APP suites: they use 47821–47830 and would talk to it.'
      )
    }
    await new Promise((r) => setTimeout(r, 500))
  }
}

/** YAKALA_REBUILD=1 rebuilds before the first launch only (a restart mid-test must stay fast). */
export async function launchRealApp(lib: LaunchLib, fresh = true): Promise<LaunchedApp> {
  mkdirSync(REAL_TEMP, { recursive: true })
  await assertNoOtherYakala()
  const build = process.env['YAKALA_REBUILD'] === '1' && !rebuilt
  rebuilt = true
  // Turkish on every computer: the suites press its buttons by their Turkish texts.
  const launched = await lib.launchApp({ name: REAL_RUN, port: REAL_PORT, fresh, build, settings: { language: 'tr' }, env: { TEMP: REAL_TEMP, TMP: REAL_TEMP } })
  // The suites address REAL_PORT directly: make sure this app, not something else, holds it.
  const bound = (await launched.win.evaluate('window.yakala.getAppInfo().then((i) => i.apiPort)')) as number
  if (bound !== REAL_PORT) {
    await launched.app.close().catch(() => undefined)
    throw new Error(`The test app bound ${bound}, not ${REAL_PORT}: something else holds the port.`)
  }
  return launched
}

const alive = (pid: number): boolean => {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * One real app at a time in .r/bridge: when vitest runs both real-app suites in parallel, the second
 * waits here until the first has closed its app. A lock left by a killed run (dead pid, or older than
 * any run takes) is taken over. Returns the release function.
 */
export async function lockRealRun(lib: LaunchLib, timeoutMs = 40 * 60_000): Promise<() => void> {
  const base = lib.runPaths(REAL_RUN).base
  mkdirSync(base, { recursive: true })
  const file = join(base, 'run.lock')
  const me = `${process.pid}:${Date.now()}:${Math.random().toString(36).slice(2)}`
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      writeFileSync(file, me, { flag: 'wx' })
      return () => {
        try {
          if (readFileSync(file, 'utf8') === me) rmSync(file, { force: true })
        } catch {
          /* already gone */
        }
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    }
    let holder = ''
    try {
      holder = readFileSync(file, 'utf8')
    } catch {
      continue // released between the two calls
    }
    const [pid, at] = holder.split(':').map(Number)
    if (!alive(pid) || Date.now() - at > 60 * 60_000) {
      if (readFileSync(file, 'utf8') === holder) rmSync(file, { force: true })
      continue
    }
    if (Date.now() > deadline) throw new Error(`another real-app run still holds ${file} (${holder})`)
    await new Promise((r) => setTimeout(r, 1000))
  }
}

/* ------------------------------------------------------------------------------------ */
/* Proof helpers                                                                          */
/* ------------------------------------------------------------------------------------ */

export function sha256(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

/**
 * MD5 of every decoded video frame. Identical lists ⇒ the bitstream was copied, not re-encoded
 * (any lossy re-encode changes decoded pixels).
 */
export function frameHashes(input: string, cwd?: string): string[] {
  const out = execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-i', input, '-map', '0:v:0', '-f', 'framemd5', '-'], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024
  })
  return out
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => l.split(',').pop()!.trim())
}

/** Every file in a folder (recursively), newest first. */
export function filesIn(dir: string): string[] {
  if (!existsSync(dir)) return []
  const out: string[] = []
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else out.push(p)
    }
  }
  walk(dir)
  return out.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
}

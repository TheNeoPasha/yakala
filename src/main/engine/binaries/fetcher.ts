/**
 * Downloads of the official binaries (on-demand install when nothing is bundled or on PATH, and the
 * yt-dlp updater). Everything goes to `*.tmp`, is verified against the SHA-256 the release publishes
 * (a download whose checksum cannot be fetched is refused), and only then renamed into place.
 */
import { createHash, randomBytes } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { once } from 'node:events'
import { fetch as undiciFetch, ProxyAgent, type Dispatcher } from 'undici'
import lock from '../../../../engines.lock.json'
import { unzipFlat } from './unzip.mjs'

const UA = 'Yakala/1.0 (+https://github.com/yt-dlp/yt-dlp)'

export const SOURCES = {
  ytdlpRepo: 'https://github.com/yt-dlp/yt-dlp',
  ytdlpNightlyRepo: 'https://github.com/yt-dlp/yt-dlp-nightly-builds',
  /** yt-dlp's one-folder Windows build: it starts without unpacking itself first (about 1.2 s less per run). */
  ytdlpAsset: 'yt-dlp_win.zip',
  denoRepo: 'https://github.com/denoland/deno',
  denoAsset: 'deno-x86_64-pc-windows-msvc.zip'
} as const

export interface PinnedRelease {
  /** The concrete release tag both files come from (never a moving tag such as "latest"). */
  tag: string
  /** File name of the zip in that release. */
  asset: string
  zipUrl: string
  sumsUrl: string
  /** SHA-256 of the zip as engines.lock.json records it. */
  sha256: string
}

/** The pinned FFmpeg build of a lock entry: zip and checksums.sha256 of the release `buildTag`. */
export function ffmpegRelease(e: { buildTag: string; asset: { url: string; sha256: string }; checksums: string }): PinnedRelease {
  const prefix = `/releases/download/${e.buildTag}/`
  if (!/^autobuild-[\d-]+$/.test(e.buildTag) || !e.asset.url.includes(prefix) || !e.checksums.includes(prefix)) {
    throw new Error('the pinned FFmpeg zip and checksums.sha256 must come from one concrete release')
  }
  return { tag: e.buildTag, asset: e.asset.url.slice(e.asset.url.lastIndexOf('/') + 1), zipUrl: e.asset.url, sumsUrl: e.checksums, sha256: e.asset.sha256 }
}

/** The FFmpeg build the installer ships (engines.lock.json); a month-end build, which upstream keeps. */
export const FFMPEG_RELEASE: PinnedRelease = ffmpegRelease(lock.engines.ffmpeg)

export interface FetchProgress {
  received: number
  total?: number
  percent?: number
}

/** One request of the engine's own downloads, as this module makes it. */
export interface EngineRequest {
  headers: Record<string, string>
  redirect: 'follow' | 'manual'
  signal: AbortSignal
}

/**
 * How the engine's own downloads (setup and updates of yt-dlp, FFmpeg, deno) reach the network.
 * `proxy` is settings.proxy (empty: none set). The app hands over Chromium's network
 * (chromium-net.ts: when none is set, HTTPS_PROXY / HTTP_PROXY / ALL_PROXY, else the Windows proxy
 * settings; every proxy scheme Settings takes); tests and scripts use Node's (nodeFetch).
 */
export type EngineFetch = (url: string, init: EngineRequest, proxy: string | undefined) => Promise<Response>

export interface NetOptions {
  signal?: AbortSignal
  /** settings.proxy: the updater goes through the user's proxy like the rest of the app. */
  proxy?: string
  /** The network to use (default nodeFetch). */
  fetch?: EngineFetch
}

export interface DownloadOptions extends NetOptions {
  sha256?: string
  connectTimeoutMs?: number
  idleTimeoutMs?: number
  onProgress?(p: FetchProgress): void
}

/** "hash  name" / "hash *name" lines → Map(name → lower-case hash). */
export function parseSums(text: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const line of text.split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(line.trim())
    if (m) map.set(m[2].trim().replace(/^\.\//, ''), m[1].toLowerCase())
  }
  return map
}

/** First 64-hex token (deno's .sha256sum is sometimes PowerShell Get-FileHash output). */
export function firstSha256(text: string): string | undefined {
  return /\b[0-9a-fA-F]{64}\b/.exec(text)?.[0].toLowerCase()
}

function linkedSignal(signal: AbortSignal | undefined, ctrl: AbortController): () => void {
  if (!signal) return () => {}
  const onAbort = (): void => ctrl.abort(signal.reason)
  if (signal.aborted) onAbort()
  else signal.addEventListener('abort', onAbort, { once: true })
  return () => signal.removeEventListener('abort', onAbort)
}

const proxies = new Map<string, Dispatcher>()

/**
 * Node's fetch, through `proxy` when one is set (undici's own fetch with its ProxyAgent: http, https
 * and socks5, user names too). It knows neither the Windows proxy settings nor socks4.
 */
export const nodeFetch: EngineFetch = (url, init, proxy) => {
  const p = proxy?.trim()
  if (!p) return fetch(url, init)
  let dispatcher = proxies.get(p)
  if (!dispatcher) {
    dispatcher = new ProxyAgent(p)
    proxies.set(p, dispatcher)
  }
  return undiciFetch(url, { ...init, dispatcher }) as unknown as Promise<Response>
}

const REDIRECTS = new Set([301, 302, 303, 307, 308])

/**
 * One GET of ours. Redirects are followed here: what begins over https stays there. (A fetch, and Chromium
 * too, follows an https link to plain http without a word; the checksum would come the same way.)
 */
async function request(url: string, init: Omit<EngineRequest, 'redirect'>, opts: NetOptions): Promise<Response> {
  let at = new URL(url)
  for (let hop = 0; ; hop++) {
    const res = await (opts.fetch ?? nodeFetch)(at.href, { ...init, redirect: 'manual' }, opts.proxy?.trim() || undefined)
    const to = REDIRECTS.has(res.status) ? res.headers.get('location') : null
    if (!to) return res
    await res.body?.cancel().catch(() => {})
    const next = new URL(to, at)
    if (next.protocol !== 'https:' && next.protocol !== at.protocol) throw new Error(`${at.host} led to an address without https (${next.protocol}//${next.host})`)
    if (hop >= 10) throw new Error(`too many redirects for ${url}`)
    at = next
  }
}

export async function fetchText(url: string, opts: NetOptions & { timeoutMs?: number } = {}): Promise<string> {
  const ctrl = new AbortController()
  const unlink = linkedSignal(opts.signal, ctrl)
  const t = setTimeout(() => ctrl.abort(new Error('timeout')), opts.timeoutMs ?? 30_000)
  try {
    const res = await request(url, { headers: { 'User-Agent': UA }, signal: ctrl.signal }, opts)
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`)
    return await res.text()
  } finally {
    clearTimeout(t)
    unlink()
  }
}

/** GitHub `releases/latest` → its tag, so the binary and the checksum file come from the same release. */
export async function resolveLatestTag(repo: string, opts: NetOptions = {}): Promise<string> {
  const ctrl = new AbortController()
  const unlink = linkedSignal(opts.signal, ctrl)
  const t = setTimeout(() => ctrl.abort(new Error('timeout')), 30_000)
  try {
    const res = await (opts.fetch ?? nodeFetch)(`${repo}/releases/latest`, { redirect: 'manual', headers: { 'User-Agent': UA }, signal: ctrl.signal }, opts.proxy?.trim() || undefined)
    const loc = res.headers.get('location') ?? ''
    const m = /\/releases\/tag\/([^/?#]+)/.exec(loc)
    if (!m) throw new Error(`cannot resolve the latest release of ${repo} (HTTP ${res.status})`)
    return decodeURIComponent(m[1])
  } finally {
    clearTimeout(t)
    unlink()
  }
}

/**
 * The checksum a release publishes for `asset` (from its `SHA2-256SUMS` / `checksums.sha256`).
 * Throws when the file cannot be fetched or does not list the asset: nothing is installed unverified.
 */
export async function publishedSha256(sumsUrl: string, asset: string, opts: NetOptions = {}): Promise<string> {
  let text: string
  try {
    text = await fetchText(sumsUrl, opts)
  } catch (err) {
    throw new Error(`the checksum file could not be fetched (${err instanceof Error ? err.message : String(err)}); not installing ${asset} unverified`)
  }
  const sha = parseSums(text).get(asset)
  if (!sha) throw new Error(`the checksum file lists no ${asset}; not installing it unverified`)
  return sha
}

/** Streams `url` to `dest` (via `dest.tmp`), hashing on the fly; throws on HTTP errors, stalls and checksum mismatches. */
export async function downloadFile(url: string, dest: string, opts: DownloadOptions = {}): Promise<{ size: number; sha256: string }> {
  const tmp = `${dest}.${randomBytes(4).toString('hex')}.tmp`
  const ctrl = new AbortController()
  const unlink = linkedSignal(opts.signal, ctrl)
  const connect = setTimeout(() => ctrl.abort(new Error('connection timeout')), opts.connectTimeoutMs ?? 30_000)
  let idle: NodeJS.Timeout | undefined
  const armIdle = (): void => {
    if (idle) clearTimeout(idle)
    idle = setTimeout(() => ctrl.abort(new Error('download stalled')), opts.idleTimeoutMs ?? 60_000)
  }
  try {
    const res = await request(url, { headers: { 'User-Agent': UA }, signal: ctrl.signal }, opts)
    clearTimeout(connect)
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} for ${url}`)
    const total = Number(res.headers.get('content-length')) || undefined
    const hash = createHash('sha256')
    const out = createWriteStream(tmp)
    const outDone = new Promise<void>((resolve, reject) => {
      out.once('finish', () => resolve())
      out.once('error', reject)
    })
    outDone.catch(() => {})
    let received = 0
    let lastReport = 0
    armIdle()
    try {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        armIdle()
        hash.update(chunk)
        received += chunk.length
        if (!out.write(chunk)) await once(out, 'drain')
        const now = Date.now()
        if (opts.onProgress && now - lastReport > 200) {
          lastReport = now
          opts.onProgress({ received, total, percent: total ? Math.min(100, (received / total) * 100) : undefined })
        }
      }
      out.end()
      await outDone
    } catch (err) {
      out.destroy()
      throw err
    }
    if (total && received !== total) throw new Error(`truncated download (${received} of ${total} bytes)`)
    const digest = hash.digest('hex')
    if (opts.sha256 && digest !== opts.sha256.toLowerCase()) throw new Error(`SHA-256 mismatch for ${url}`)
    await rm(dest, { force: true })
    await rename(tmp, dest)
    opts.onProgress?.({ received, total: total ?? received, percent: 100 })
    return { size: received, sha256: digest }
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => {})
    throw err
  } finally {
    clearTimeout(connect)
    if (idle) clearTimeout(idle)
    unlink()
  }
}

/**
 * Extracts the entries whose archive path matches `want` into `destDir` (flat), replacing
 * existing files atomically (tmp + rename). Returns the written file names.
 * Everything is unpacked into a scratch folder first, so an archive that is rejected half-way
 * (see unzip.mjs for what is refused) changes nothing in `destDir`.
 */
export async function extractSelected(zipPath: string, destDir: string, want: (relPath: string) => boolean): Promise<string[]> {
  const work = join(destDir, `.x-${randomBytes(4).toString('hex')}`)
  try {
    const names = await unzipFlat(zipPath, work, want)
    // DLLs first, executables last: never leave new executables next to old libraries.
    names.sort((a, b) => Number(/\.exe$/i.test(a)) - Number(/\.exe$/i.test(b)))
    for (const name of names) {
      const dest = join(destDir, name)
      const tmp = `${dest}.${randomBytes(4).toString('hex')}.tmp`
      await rename(join(work, name), tmp)
      await rm(dest, { force: true })
      await rename(tmp, dest)
    }
    return names
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {})
  }
}

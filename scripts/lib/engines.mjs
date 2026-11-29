// engines.lock.json: the exact yt-dlp, FFmpeg and deno builds Yakala ships, with the SHA-256 of each
// release asset and of every file taken from it. scripts/fetch-binaries.mjs is the command line:
//   install (default)  make resources/bin exactly the lock: present files are hash-checked, an engine
//                      is downloaded only when something differs, and every byte is verified
//   --verify           check resources/bin against the lock; no network, writes nothing
//   --update           maintainers (npm run engines:update): rewrite the lock from the latest releases
// Nothing here ever continues without a checksum: a mismatch anywhere is an error.
import { createHash, randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
// The app's own extractor (plain .mjs for this reason): only regular files, never outside the folder.
import { unzipFlat, unzipTree } from '../../src/main/engine/binaries/unzip.mjs'

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const LOCK_PATH = join(root, 'engines.lock.json')
export const DEFAULT_BIN_DIR = join(root, 'resources', 'bin')
export const ENGINE_NAMES = ['yt-dlp', 'ffmpeg', 'deno']

const UA = 'Yakala-fetch-binaries/2.0 (+https://github.com/yt-dlp/yt-dlp)'
const IDLE_TIMEOUT_MS = 60_000
const CONNECT_TIMEOUT_MS = 30_000

export const SOURCES = {
  ytdlpRepo: 'https://github.com/yt-dlp/yt-dlp',
  ytdlpAsset: 'yt-dlp_win.zip',
  ffmpegRepo: 'https://github.com/yt-dlp/FFmpeg-Builds',
  ffmpegApi: 'https://api.github.com/repos/yt-dlp/FFmpeg-Builds',
  ffmpegAsset: /^ffmpeg-(N-\d+-g[0-9a-f]{7,40})-win64-gpl-shared\.zip$/,
  denoRepo: 'https://github.com/denoland/deno',
  denoAsset: 'deno-x86_64-pc-windows-msvc.zip'
}

/* ---------------------------------------------------------------------------------- */
/* the lock                                                                            */
/* ---------------------------------------------------------------------------------- */

const HEX64 = /^[0-9a-f]{64}$/
const HEX40 = /^[0-9a-f]{40}$/
/** One name in a locked path: what unzip.mjs writes (letters, digits, `._+-`, may start with `_`). */
const PART = /^[A-Za-z0-9_](?:[A-Za-z0-9._+-]*[A-Za-z0-9_+-])?$/

function fail(msg) {
  throw new Error(`engines.lock.json: ${msg}`)
}

function checkUrl(v, what) {
  let u
  try {
    u = new URL(v)
  } catch {
    fail(`${what} is not a URL`)
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') fail(`${what} is not an http(s) URL`)
}

/** Parses and checks a lock (text or object); throws on anything malformed. */
export function parseLock(input) {
  const lock = typeof input === 'string' ? JSON.parse(input) : input
  if (!lock || typeof lock !== 'object' || lock.lockVersion !== 1 || !lock.engines || typeof lock.engines !== 'object') fail('lockVersion 1 with "engines" expected')
  for (const name of ENGINE_NAMES) {
    const e = lock.engines[name]
    if (!e || typeof e !== 'object') fail(`"${name}" is missing`)
    if (typeof e.version !== 'string' || !e.version) fail(`${name}.version is missing`)
    checkUrl(e.release, `${name}.release`)
    checkUrl(e.checksums, `${name}.checksums`)
    if (!e.asset || typeof e.asset !== 'object') fail(`${name}.asset is missing`)
    checkUrl(e.asset.url, `${name}.asset.url`)
    if (!Number.isInteger(e.asset.size) || e.asset.size <= 0) fail(`${name}.asset.size is not a size`)
    if (!HEX64.test(e.asset.sha256 ?? '')) fail(`${name}.asset.sha256 is not a SHA-256`)
    const layout = e.install?.layout
    if (layout !== 'folder' && layout !== 'flat') fail(`${name}.install.layout must be "folder" or "flat"`)
    if (layout === 'folder' && !PART.test(e.install.dir ?? '')) fail(`${name}.install.dir is not a folder name`)
    if (e.install.from !== undefined && !PART.test(e.install.from)) fail(`${name}.install.from is not a folder name`)
    const files = Object.entries(e.files ?? {})
    if (!files.length) fail(`${name}.files is empty`)
    for (const [rel, f] of files) {
      const parts = rel.split('/')
      if (!parts.every((p) => PART.test(p))) fail(`${name}.files has an unsafe path: ${rel}`)
      if (layout === 'flat' && parts.length !== 1) fail(`${name}.files of a flat engine must be plain names: ${rel}`)
      if (!f || !Number.isInteger(f.size) || f.size < 0 || !HEX64.test(f.sha256 ?? '')) fail(`${name}.files["${rel}"] needs a size and a SHA-256`)
    }
  }
  const ff = lock.engines.ffmpeg
  if (!HEX40.test(ff.commit ?? '')) fail('ffmpeg.commit must be the full FFmpeg commit')
  if (!/^autobuild-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}$/.test(ff.buildTag ?? '')) fail('ffmpeg.buildTag must be a concrete autobuild tag')
  if (!HEX40.test(ff.buildCommit ?? '')) fail('ffmpeg.buildCommit must be the full FFmpeg-Builds commit')
  if (!ff.asset.url.includes(`/releases/download/${ff.buildTag}/`) || !ff.checksums.includes(`/releases/download/${ff.buildTag}/`)) {
    fail('the FFmpeg zip and checksums.sha256 must come from the release ffmpeg.buildTag')
  }
  // Flat engines share resources/bin: two of them must never claim the same file.
  const seen = new Map()
  for (const name of ENGINE_NAMES) {
    const e = lock.engines[name]
    if (e.install.layout !== 'flat') continue
    for (const rel of Object.keys(e.files)) {
      const k = rel.toLowerCase()
      if (seen.has(k)) fail(`${rel} is claimed by ${seen.get(k)} and ${name}`)
      seen.set(k, name)
    }
  }
  return lock
}

export function readLock(path = LOCK_PATH) {
  if (!existsSync(path)) throw new Error(`${path} not found`)
  return parseLock(readFileSync(path, 'utf8'))
}

/** Stable, reviewable JSON: keys of `files` sorted. */
export function formatLock(lock) {
  const engines = {}
  for (const name of ENGINE_NAMES) {
    const e = lock.engines[name]
    const files = {}
    for (const rel of Object.keys(e.files).sort((a, b) => a.localeCompare(b, 'en'))) files[rel] = { size: e.files[rel].size, sha256: e.files[rel].sha256 }
    engines[name] = { ...e, files }
  }
  return JSON.stringify({ ...lock, engines }, null, 2) + '\n'
}

/** Where an engine's files live in a bin folder. */
export function engineDir(e, binDir) {
  return e.install.layout === 'folder' ? join(binDir, e.install.dir) : binDir
}

/* ---------------------------------------------------------------------------------- */
/* checking files                                                                      */
/* ---------------------------------------------------------------------------------- */

export async function hashFile(path) {
  const hash = createHash('sha256')
  let size = 0
  for await (const chunk of createReadStream(path, { highWaterMark: 1024 * 1024 })) {
    hash.update(chunk)
    size += chunk.length
  }
  return { size, sha256: hash.digest('hex') }
}

/** Every locked file of one engine that is missing or differs ("<path>: why"). */
export async function checkEngine(lock, name, binDir) {
  const e = lock.engines[name]
  const dir = engineDir(e, binDir)
  const problems = []
  for (const [rel, want] of Object.entries(e.files)) {
    const p = join(dir, ...rel.split('/'))
    const shown = e.install.layout === 'folder' ? `${e.install.dir}/${rel}` : rel
    let st
    try {
      st = statSync(p)
    } catch {
      problems.push(`${shown}: missing`)
      continue
    }
    if (!st.isFile()) problems.push(`${shown}: not a file`)
    else if (st.size !== want.size) problems.push(`${shown}: size ${st.size}, locked ${want.size}`)
    else if ((await hashFile(p)).sha256 !== want.sha256) problems.push(`${shown}: SHA-256 differs from the lock`)
  }
  return problems
}

function walk(dir, prefix = '') {
  const out = []
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${d.name}` : d.name
    if (d.isDirectory()) out.push(...walk(join(dir, d.name), rel))
    else out.push(rel)
  }
  return out
}

/**
 * Every file in the bin folder that the lock does not name, at any depth; manifest.json aside.
 * electron-builder packages the whole folder, so this is old FFmpeg libraries, the one-file
 * yt-dlp.exe of earlier versions, ffplay.exe, anything unlocked inside a folder engine's folder, and
 * what an interrupted run left (.fetch-* scratch folders, *.tmp files, folders moved aside as *.old-*).
 */
export function staleFiles(lock, binDir) {
  if (!existsSync(binDir)) return []
  const locked = new Set(['manifest.json'])
  for (const name of ENGINE_NAMES) {
    const e = lock.engines[name]
    const dir = e.install.layout === 'folder' ? `${e.install.dir}/` : ''
    for (const rel of Object.keys(e.files)) locked.add(`${dir}${rel}`.toLowerCase())
  }
  return walk(binDir)
    .filter((rel) => !locked.has(rel.toLowerCase()))
    .sort()
}

/** The engine part of manifest.json must describe the locked builds. */
export function manifestProblems(lock, binDir) {
  const p = join(binDir, 'manifest.json')
  let m
  try {
    m = JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    return ['manifest.json: missing or unreadable']
  }
  const out = []
  const e = lock.engines
  if (m['yt-dlp']?.version !== e['yt-dlp'].version) out.push(`manifest.json: yt-dlp ${m['yt-dlp']?.version ?? 'none'}, locked ${e['yt-dlp'].version}`)
  if (!String(m.ffmpeg?.version ?? '').includes(e.ffmpeg.version)) out.push(`manifest.json: ffmpeg ${m.ffmpeg?.version ?? 'none'}, locked ${e.ffmpeg.version}`)
  if (m.deno?.tag !== e.deno.tag) out.push(`manifest.json: deno ${m.deno?.tag ?? 'none'}, locked ${e.deno.tag}`)
  return out
}

/** Everything that keeps `binDir` from being exactly the lock (empty: it is). No network, writes nothing. */
export async function verifyBin(lock, binDir, only = ENGINE_NAMES) {
  const problems = []
  for (const name of only) problems.push(...(await checkEngine(lock, name, binDir)))
  problems.push(...staleFiles(lock, binDir).map((f) => `${f}: not in the lock`))
  if (only.length === ENGINE_NAMES.length) problems.push(...manifestProblems(lock, binDir))
  return problems
}

/* ---------------------------------------------------------------------------------- */
/* network                                                                             */
/* ---------------------------------------------------------------------------------- */

const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export async function withRetries(label, fn, log, attempts = 3) {
  let lastErr
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fn()
    } catch (err) {
      lastErr = err
      if (err?.final || i >= attempts) break
      log(`${label}: attempt ${i} failed (${err.message}); retrying…`)
      await sleep(1500 * i)
    }
  }
  throw lastErr
}

async function get(url, { json = false } = {}) {
  const headers = { 'User-Agent': UA }
  if (url.startsWith('https://api.github.com/')) {
    headers.Accept = 'application/vnd.github+json'
    if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`
  }
  const res = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(CONNECT_TIMEOUT_MS) })
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`)
  return json ? await res.json() : await res.text()
}

/** GitHub `releases/latest` → its concrete tag (so asset and checksum file come from one release). */
export async function latestTag(repo) {
  const res = await fetch(`${repo}/releases/latest`, { redirect: 'manual', headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(CONNECT_TIMEOUT_MS) })
  const m = /\/releases\/tag\/([^/?#]+)/.exec(res.headers.get('location') ?? '')
  if (!m) throw new Error(`cannot resolve the latest release of ${repo} (HTTP ${res.status})`)
  return decodeURIComponent(m[1])
}

/** `sha256sum` style files: "<hex>  name" or "<hex> *name". */
export function parseSums(text) {
  const map = new Map()
  for (const line of text.split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(line.trim())
    if (m) map.set(m[2].trim().replace(/^\.\//, ''), m[1].toLowerCase())
  }
  return map
}

/**
 * Streams `url` into `dest` through `dest.tmp`, hashing on the fly. With `expect` ({ size, sha256 })
 * anything else is refused and nothing is left behind.
 */
export async function download(url, dest, { expect, label, log = () => {} } = {}) {
  const tmp = `${dest}.tmp`
  rmSync(tmp, { force: true })
  const ctrl = new AbortController()
  const connectTimer = setTimeout(() => ctrl.abort(new Error('connect timeout')), CONNECT_TIMEOUT_MS)
  let res
  try {
    res = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: ctrl.signal })
  } finally {
    clearTimeout(connectTimer)
  }
  if (!res.ok || !res.body) throw new Error(`${label}: HTTP ${res.status} for ${url}`)
  const total = Number(res.headers.get('content-length')) || 0
  const hash = createHash('sha256')
  const out = createWriteStream(tmp)
  let received = 0
  let lastPrint = 0
  let idle = setTimeout(() => ctrl.abort(new Error('download stalled')), IDLE_TIMEOUT_MS)
  const t0 = Date.now()
  try {
    for await (const chunk of res.body) {
      clearTimeout(idle)
      idle = setTimeout(() => ctrl.abort(new Error('download stalled')), IDLE_TIMEOUT_MS)
      hash.update(chunk)
      received += chunk.length
      if (!out.write(chunk)) await once(out, 'drain')
      const now = Date.now()
      if (process.stdout.isTTY && now - lastPrint > 250) {
        lastPrint = now
        const pct = total ? ` ${((received / total) * 100).toFixed(0)}%` : ''
        process.stdout.write(`\r[fetch-bin] ${label}: ${mb(received)}${total ? ' / ' + mb(total) : ''}${pct}   `)
      }
    }
    out.end()
    await once(out, 'finish')
  } catch (err) {
    out.destroy()
    rmSync(tmp, { force: true })
    throw err
  } finally {
    clearTimeout(idle)
  }
  if (process.stdout.isTTY) process.stdout.write('\n')
  const sha256 = hash.digest('hex')
  const bad =
    total && received !== total
      ? `truncated download (${received} of ${total} bytes)`
      : expect && received !== expect.size
        ? `size ${received}, locked ${expect.size}`
        : expect && sha256 !== expect.sha256
          ? `SHA-256 ${sha256}, locked ${expect.sha256}`
          : undefined
  if (bad) {
    rmSync(tmp, { force: true })
    const err = new Error(`${label}: ${bad}`)
    // A wrong checksum is not a network hiccup: never retried.
    if (!/truncated/.test(bad)) err.final = true
    throw err
  }
  renameSync(tmp, dest)
  const secs = Math.max(0.001, (Date.now() - t0) / 1000)
  log(`${label}: ${mb(received)} in ${secs.toFixed(1)} s${expect ? ', SHA-256 matches the lock' : ''}`)
  return { size: received, sha256 }
}

/* ---------------------------------------------------------------------------------- */
/* installing                                                                          */
/* ---------------------------------------------------------------------------------- */

/** Which archive entries an engine takes: its locked files (flat engines: from `install.from`/). */
function wantFor(e) {
  if (e.install.layout === 'folder') return () => true
  const names = new Set(Object.keys(e.files))
  const from = e.install.from
  return (rel) => {
    const parts = rel.split('/')
    const base = parts[parts.length - 1]
    if (!names.has(base)) return false
    return from ? parts.length >= 2 && parts[parts.length - 2] === from : true
  }
}

/** Unpacks an engine's archive into `into` and checks that exactly the locked files came out of it. */
export async function unpackAndCheck(lock, name, zipPath, into) {
  const e = lock.engines[name]
  const written =
    e.install.layout === 'folder'
      ? await unzipTree(zipPath, into, { maxFiles: Object.keys(e.files).length + 100 })
      : await unzipFlat(zipPath, into, wantFor(e))
  const locked = Object.keys(e.files)
  const got = new Set(written)
  const missing = locked.filter((r) => !got.has(r))
  const extra = written.filter((r) => !e.files[r])
  if (missing.length || extra.length) {
    const err = new Error(`${name}: the archive does not hold the locked files (missing: ${missing.join(', ') || '-'}; not locked: ${extra.join(', ') || '-'})`)
    err.final = true
    throw err
  }
  const bad = []
  for (const rel of locked) {
    const h = await hashFile(join(into, ...rel.split('/')))
    if (h.size !== e.files[rel].size || h.sha256 !== e.files[rel].sha256) bad.push(rel)
  }
  if (bad.length) {
    const err = new Error(`${name}: SHA-256 of ${bad.join(', ')} differs from the lock`)
    err.final = true
    throw err
  }
  return locked
}

function scratch(binDir, tag) {
  const d = join(binDir, `.fetch-${tag}-${randomBytes(4).toString('hex')}`)
  mkdirSync(d, { recursive: true })
  return d
}

/** Replaces dest with src via dest.tmp (a crash never leaves half a file under the real name). */
function moveInto(src, dest) {
  const tmp = `${dest}.tmp`
  rmSync(tmp, { force: true })
  renameSync(src, tmp)
  rmSync(dest, { force: true })
  renameSync(tmp, dest)
}

/**
 * Makes one engine exactly what the lock says. Present files that match are kept (no download);
 * otherwise the asset is downloaded (or taken from `archives`, url → path), verified, unpacked and
 * verified again file by file, and only then moved into place.
 */
export async function installEngine(lock, name, binDir, { force = false, archives, log = () => {} } = {}) {
  const e = lock.engines[name]
  const problems = force ? ['--force'] : await checkEngine(lock, name, binDir)
  if (!problems.length) {
    log(`${name} ${e.version}: present, every file matches the lock`)
    return { changed: false }
  }
  log(`${name} ${e.version}: ${force ? 'reinstalling' : `${problems.length} file(s) differ (${problems.slice(0, 3).join('; ')}${problems.length > 3 ? '; …' : ''})`}`)
  const work = scratch(binDir, name)
  try {
    let zip = archives?.get(e.asset.url)
    if (zip) {
      const h = await hashFile(zip)
      if (h.size !== e.asset.size || h.sha256 !== e.asset.sha256) throw new Error(`${name}: the downloaded archive does not match the lock`)
    } else {
      zip = join(work, 'asset.zip')
      await withRetries(name, () => download(e.asset.url, zip, { expect: e.asset, label: `${name} ${e.version}`, log }), log)
    }
    const unpacked = join(work, 'x')
    const files = await unpackAndCheck(lock, name, zip, unpacked)
    if (e.install.layout === 'folder') {
      const dest = join(binDir, e.install.dir)
      const old = `${dest}.old-${randomBytes(4).toString('hex')}`
      if (existsSync(dest)) renameSync(dest, old) // fails while a program from it runs: nothing changed then
      renameSync(unpacked, dest)
      rmSync(old, { recursive: true, force: true })
    } else {
      // Old libraries first, so stale DLLs never mix with new executables; then DLLs before exes.
      for (const f of staleFiles(lock, binDir)) if (/\.dll$/i.test(f) && !f.includes('/')) rmSync(join(binDir, f), { force: true })
      for (const rel of [...files].sort((a, b) => Number(/\.exe$/i.test(a)) - Number(/\.exe$/i.test(b)))) moveInto(join(unpacked, rel), join(binDir, rel))
    }
    return { changed: true }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/** Removes what staleFiles() finds, and folders that end up empty. */
export function removeStale(lock, binDir, log = () => {}) {
  for (const rel of staleFiles(lock, binDir)) {
    rmSync(join(binDir, ...rel.split('/')), { force: true })
    log(`removed ${rel} (not in the lock)`)
  }
  const prune = (d) => {
    for (const x of readdirSync(d, { withFileTypes: true })) if (x.isDirectory()) prune(join(d, x.name))
    if (d !== binDir && !readdirSync(d).length) rmSync(d, { recursive: true, force: true })
  }
  if (existsSync(binDir)) prune(binDir)
}

/** Leftovers of an interrupted run: scratch folders, *.tmp files, folders moved aside. */
export function removeLeftovers(binDir) {
  if (!existsSync(binDir)) return
  for (const f of readdirSync(binDir)) {
    if (f.startsWith('.fetch-') || f.endsWith('.tmp') || /\.old-[0-9a-f]{8}$/.test(f)) rmSync(join(binDir, f), { recursive: true, force: true })
  }
}

/**
 * resources/bin/manifest.json in the shape the app (binaries/locate.ts) reads (collect-licenses.mjs checks it against the lock):
 * versions from the lock, sizes and hashes of the assets, when each engine was installed.
 */
export function buildManifest(lock, prev = {}, changed = new Set(), now = new Date().toISOString()) {
  const e = lock.engines
  const at = (name, key) => (!changed.has(name) && prev[key]?.fetchedAt) || now
  return {
    'yt-dlp': {
      version: e['yt-dlp'].version,
      tag: e['yt-dlp'].tag,
      size: e['yt-dlp'].asset.size,
      sha256: e['yt-dlp'].asset.sha256,
      source: e['yt-dlp'].asset.url,
      dir: e['yt-dlp'].install.layout === 'folder' ? e['yt-dlp'].install.dir : undefined,
      fetchedAt: at('yt-dlp', 'yt-dlp')
    },
    ffmpeg: {
      version: e.ffmpeg.versionLine,
      files: Object.keys(e.ffmpeg.files).sort(),
      zipSize: e.ffmpeg.asset.size,
      zipSha256: e.ffmpeg.asset.sha256,
      verified: true,
      source: e.ffmpeg.asset.url,
      buildTag: e.ffmpeg.buildTag,
      commit: e.ffmpeg.commit,
      buildCommit: e.ffmpeg.buildCommit,
      fetchedAt: at('ffmpeg', 'ffmpeg')
    },
    ffprobe: { version: e.ffmpeg.ffprobeVersionLine },
    deno: {
      version: e.deno.versionLine,
      tag: e.deno.tag,
      zipSize: e.deno.asset.size,
      zipSha256: e.deno.asset.sha256,
      source: e.deno.asset.url,
      fetchedAt: at('deno', 'deno')
    },
    updatedAt: now
  }
}

export function readManifest(binDir) {
  try {
    return JSON.parse(readFileSync(join(binDir, 'manifest.json'), 'utf8'))
  } catch {
    return {}
  }
}

export function writeManifest(binDir, manifest) {
  const p = join(binDir, 'manifest.json')
  writeFileSync(`${p}.tmp`, JSON.stringify(manifest, null, 2) + '\n')
  renameSync(`${p}.tmp`, p)
}

/**
 * Installs the whole lock (or `only` some engines) into `binDir`, removes stale engine files, checks
 * the result once more and writes manifest.json. Returns the engines that changed.
 */
export async function installLock(lock, binDir, { only = ENGINE_NAMES, force = false, archives, log = () => {} } = {}) {
  mkdirSync(binDir, { recursive: true })
  removeLeftovers(binDir)
  const changed = new Set()
  for (const name of only) {
    const r = await installEngine(lock, name, binDir, { force, archives, log })
    if (r.changed) changed.add(name)
  }
  if (only.length === ENGINE_NAMES.length) removeStale(lock, binDir, log)
  const left = []
  for (const name of only) left.push(...(await checkEngine(lock, name, binDir)))
  if (left.length) throw new Error(`resources/bin still differs from the lock: ${left.join('; ')}`)
  writeManifest(binDir, buildManifest(lock, readManifest(binDir), changed))
  return changed
}

/* ---------------------------------------------------------------------------------- */
/* engines:update                                                                      */
/* ---------------------------------------------------------------------------------- */

/**
 * The FFmpeg-Builds release to pin: the last autobuild of the newest month that is over. Upstream
 * keeps daily builds for about two weeks and the last one of every month for good, so a lock
 * naming a month-end build can be installed again years later.
 */
export function pickMonthEnd(tags, now = new Date()) {
  const current = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`
  const last = new Map()
  for (const t of tags) {
    const m = /^autobuild-(\d{4})-(\d{2})-\d{2}-\d{2}-\d{2}$/.exec(t)
    if (!m) continue
    const month = `${m[1]}-${m[2]}`
    if (month >= current) continue
    if (!last.has(month) || t > last.get(month)) last.set(month, t)
  }
  const months = [...last.keys()].sort()
  return months.length ? last.get(months[months.length - 1]) : undefined
}

function firstLine(text) {
  return String(text).split(/\r?\n/)[0].trim()
}

async function hashTree(dir, rels) {
  const files = {}
  for (const rel of rels) files[rel] = await hashFile(join(dir, ...rel.split('/')))
  return files
}

/**
 * Builds a new lock from the latest releases: yt-dlp stable (its one-folder Windows build), the
 * month-end FFmpeg build, deno stable. Every asset is checked against its release's own checksum
 * file, unpacked, hashed file by file and run once for its version line. Returns the lock and the
 * downloaded archives (url → path) so the install that follows needs no second download.
 */
export async function resolveLatestLock(work, log = () => {}) {
  mkdirSync(work, { recursive: true })
  const archives = new Map()
  const fetchAsset = async (label, url, sums, assetName, into) => {
    const sha256 = sums.get(assetName)
    if (!sha256) throw new Error(`${label}: the release publishes no checksum for ${assetName}`)
    const zip = join(into, assetName)
    const r = await withRetries(label, () => download(url, zip, { label, log }), log)
    if (r.sha256 !== sha256) throw new Error(`${label}: SHA-256 differs from the release's checksum file`)
    archives.set(url, zip)
    return { url, size: r.size, sha256, zip }
  }

  // yt-dlp
  const ytTag = await latestTag(SOURCES.ytdlpRepo)
  const ytBase = `${SOURCES.ytdlpRepo}/releases/download/${encodeURIComponent(ytTag)}`
  const ytSums = parseSums(await get(`${ytBase}/SHA2-256SUMS`))
  const yt = await fetchAsset(`yt-dlp ${ytTag}`, `${ytBase}/${SOURCES.ytdlpAsset}`, ytSums, SOURCES.ytdlpAsset, work)
  const ytDir = join(work, 'yt-dlp-x')
  const ytFiles = await unzipTree(yt.zip, ytDir)
  if (!ytFiles.includes('yt-dlp.exe')) throw new Error('yt-dlp: the one-folder build has no yt-dlp.exe')
  const ytVersion = firstLine(execFileSync(join(ytDir, 'yt-dlp.exe'), ['--ignore-config', '--no-update', '--version'], { encoding: 'utf8', windowsHide: true, timeout: 120_000 }))
  if (ytVersion !== ytTag) throw new Error(`yt-dlp: the build says ${ytVersion}, the release is ${ytTag}`)

  // deno
  const denoTag = await latestTag(SOURCES.denoRepo)
  const denoBase = `${SOURCES.denoRepo}/releases/download/${encodeURIComponent(denoTag)}`
  const denoSumText = await get(`${denoBase}/${SOURCES.denoAsset}.sha256sum`)
  const denoSum = /\b[0-9a-fA-F]{64}\b/.exec(denoSumText)?.[0].toLowerCase()
  if (!denoSum) throw new Error('deno: cannot read the .sha256sum file')
  const deno = await fetchAsset(`deno ${denoTag}`, `${denoBase}/${SOURCES.denoAsset}`, new Map([[SOURCES.denoAsset, denoSum]]), SOURCES.denoAsset, work)
  const denoDir = join(work, 'deno-x')
  const denoFiles = await unzipFlat(deno.zip, denoDir, (rel) => /(^|\/)deno\.exe$/i.test(rel))
  if (denoFiles.join() !== 'deno.exe') throw new Error('deno: the archive does not hold deno.exe')
  const denoLine = firstLine(execFileSync(join(denoDir, 'deno.exe'), ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 60_000 }))
  const denoVersion = /deno (\d+\.\d+\.\d+)/.exec(denoLine)?.[1]
  if (!denoVersion || `v${denoVersion}` !== denoTag) throw new Error(`deno: the build says "${denoLine}", the release is ${denoTag}`)

  // FFmpeg: the month-end autobuild
  const tags = []
  for (let page = 1; page <= 3; page++) {
    const list = await get(`${SOURCES.ffmpegApi}/releases?per_page=100&page=${page}`, { json: true })
    if (!Array.isArray(list) || !list.length) break
    tags.push(...list.map((r) => r.tag_name))
  }
  const buildTag = pickMonthEnd(tags)
  if (!buildTag) throw new Error('ffmpeg: no month-end autobuild found')
  const release = await get(`${SOURCES.ffmpegApi}/releases/tags/${buildTag}`, { json: true })
  const asset = (release.assets ?? []).find((a) => SOURCES.ffmpegAsset.test(a.name))
  if (!asset) throw new Error(`ffmpeg: ${buildTag} has no win64 gpl-shared build`)
  const describe = SOURCES.ffmpegAsset.exec(asset.name)[1]
  const ffBase = `${SOURCES.ffmpegRepo}/releases/download/${buildTag}`
  const ffSums = parseSums(await get(`${ffBase}/checksums.sha256`))
  const ff = await fetchAsset(`ffmpeg ${describe}`, `${ffBase}/${asset.name}`, ffSums, asset.name, work)
  const ffDir = join(work, 'ffmpeg-x')
  const ffWanted = (rel) => /(^|\/)bin\/(ffmpeg\.exe|ffprobe\.exe|[^/]+\.dll)$/i.test(rel)
  const ffFiles = await unzipFlat(ff.zip, ffDir, ffWanted)
  if (!ffFiles.includes('ffmpeg.exe') || !ffFiles.includes('ffprobe.exe')) throw new Error('ffmpeg: the archive has no bin/ffmpeg.exe and bin/ffprobe.exe')
  const ffLine = firstLine(execFileSync(join(ffDir, 'ffmpeg.exe'), ['-hide_banner', '-version'], { encoding: 'utf8', windowsHide: true, timeout: 60_000 }))
  const fpLine = firstLine(execFileSync(join(ffDir, 'ffprobe.exe'), ['-hide_banner', '-version'], { encoding: 'utf8', windowsHide: true, timeout: 60_000 }))
  if (!ffLine.includes(describe)) throw new Error(`ffmpeg: the build says "${ffLine}", the release names ${describe}`)
  const short = /-g([0-9a-f]+)$/.exec(describe)[1]
  const commit = (await get(`https://api.github.com/repos/FFmpeg/FFmpeg/commits/${short}`, { json: true })).sha
  let ref = (await get(`${SOURCES.ffmpegApi}/git/ref/tags/${buildTag}`, { json: true })).object
  if (ref?.type === 'tag') ref = (await get(ref.url, { json: true })).object
  const buildCommit = ref?.sha

  const lock = {
    lockVersion: 1,
    comment: 'The engines Yakala ships. `npm run fetch-bin` installs exactly these into resources/bin; `npm run engines:update` (maintainers) rewrites this file from the latest releases. Do not edit by hand.',
    engines: {
      'yt-dlp': {
        version: ytVersion,
        tag: ytTag,
        release: `${SOURCES.ytdlpRepo}/releases/tag/${ytTag}`,
        asset: { url: yt.url, size: yt.size, sha256: yt.sha256 },
        checksums: `${ytBase}/SHA2-256SUMS`,
        install: { layout: 'folder', dir: 'yt-dlp' },
        versionLine: ytVersion,
        files: await hashTree(ytDir, ytFiles)
      },
      ffmpeg: {
        version: describe,
        versionLine: ffLine,
        ffprobeVersionLine: fpLine,
        commit,
        buildTag,
        buildCommit,
        release: `${SOURCES.ffmpegRepo}/releases/tag/${buildTag}`,
        asset: { url: ff.url, size: ff.size, sha256: ff.sha256 },
        checksums: `${ffBase}/checksums.sha256`,
        install: { layout: 'flat', from: 'bin' },
        files: await hashTree(ffDir, ffFiles)
      },
      deno: {
        version: denoVersion,
        tag: denoTag,
        release: `${SOURCES.denoRepo}/releases/tag/${denoTag}`,
        asset: { url: deno.url, size: deno.size, sha256: deno.sha256 },
        checksums: `${denoBase}/${SOURCES.denoAsset}.sha256sum`,
        install: { layout: 'flat' },
        versionLine: denoLine,
        files: await hashTree(denoDir, denoFiles)
      }
    }
  }
  return { lock: parseLock(lock), archives }
}

/**
 * Binaries manager: yt-dlp (required), ffmpeg + ffprobe (merging), deno (YouTube JS challenges).
 *
 *  - yt-dlp is the one-folder build (yt-dlp.exe + _internal/), run in place: unlike the one-file
 *    yt-dlp.exe it does not unpack Python into %TEMP% on every start (about 1.2 s per run). The
 *    bundled build lives in <resources>/bin/yt-dlp; updates are downloaded next to the profile as
 *    <userData>/bin/yt-dlp-<version>/ and the newest build that runs is used. An older one-file
 *    yt-dlp.exe (resources of earlier versions, or the copy they kept in <userData>/bin) still works.
 *  - ffmpeg / ffprobe / deno run in place from the bundled dir (no 250 MB copy), else from
 *    <userData>/bin (downloaded earlier), else from PATH, else they are downloaded.
 *  - JS runtime: deno → the Electron binary as Node (ELECTRON_RUN_AS_NODE) → system node →
 *    download deno. Each candidate is actually executed before it is chosen.
 *
 * Never throws from init()/update(): problems end up in EngineStatus.error.
 */
import { mkdir, readdir, rename, rm } from 'node:fs/promises'
import { existsSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { AppError, EngineComponent, EngineComponentName, EngineStatus, Settings } from '../../../shared/types'
import type { EngineStatusListener, Logger } from '../../contracts'
import { windowsPowerShellEnv } from '../../util/system32'
import { buildCommonArgs, checkArgs } from '../ytdlp/args'
import { runQuick } from '../ytdlp/run'
import { downloadFile, extractSelected, FFMPEG_RELEASE, fetchText, firstSha256, publishedSha256, resolveLatestTag, SOURCES, type EngineFetch, type NetOptions } from './fetcher'
import { EXE, findOnPath, getEnv, isFile, readBundledManifest, setEnv } from './locate'
import { buildInUse, sweepRuntimeDirs } from './runtime'
import { cachedVersion, loadState, rememberVersion, saveState, type BinState } from './state'
import { unzipTree } from './unzip.mjs'
import { compareVersions, parseDenoVersion, parseFfmpegVersion, parseNodeVersion, parseYtDlpVersion } from './versions'

export interface JsRuntime {
  kind: 'deno' | 'node'
  path: string
  version?: string
  source: 'bundled' | 'downloaded' | 'system' | 'electron'
  env?: Record<string, string>
}

export interface ResolvedBinaries {
  ytdlp?: string
  ffmpeg?: string
  ffprobe?: string
  /** Directory holding ffmpeg + ffprobe (for --ffmpeg-location). */
  ffmpegDir?: string
  deno?: string
  js?: JsRuntime
}

export interface BinariesOptions {
  userDataDir: string
  bundledBinDir: string | null
  tempDir: string
  log: Logger
  nodeRuntime?: { path: string; env: Record<string, string> }
  /** PATH used for system lookups (tests). Default: process PATH. */
  systemPath?: string
  /** Allow downloading missing binaries (default true). */
  allowDownload?: boolean
  /** Release repositories of the updater (tests point them at a local server). */
  sources?: { ytdlpRepo?: string; ytdlpNightlyRepo?: string }
  /** The network of the engine's own downloads (the app: Chromium's, chromium-net.ts); default Node's fetch. */
  fetch?: EngineFetch
  /** The proxy setting as it is now: setup downloads go through it as updates do. */
  proxy?: () => string | undefined
}

export interface Binaries {
  init(onStatus?: EngineStatusListener): Promise<EngineStatus>
  getStatus(): EngineStatus
  update(settings: Settings, onStatus?: EngineStatusListener): Promise<EngineStatus>
  /** Resolves once init and any running update are over. */
  /** forDownload: also wait until stray yt-dlp processes of a previous session are stopped. */
  ready(opts?: { forDownload?: boolean }): Promise<ResolvedBinaries>
  /** What runs now. An update can switch yt-dlp between ready() and a spawn: read it right before spawning. */
  current(): ResolvedBinaries
  /** Registers a running yt-dlp process; call the returned function when it exits. */
  track(): () => void
  readonly active: number
  /** Environment for yt-dlp child processes. */
  processEnv(): NodeJS.ProcessEnv
  /** yt-dlp flags derived from the binaries (ffmpeg location, JS runtime, cache dir, Yakala's plugin). */
  commonArgs(): { ffmpegDir?: string; jsRuntimeArgs: string[]; cacheDir: string; plugins?: string }
  /** Removes PyInstaller runtime folders left by killed yt-dlp processes (only when none is running). */
  sweepRuntimeTemp(): Promise<void>
}

const NAMES: EngineComponentName[] = ['yt-dlp', 'ffmpeg', 'ffprobe', 'deno']
/** <userData>/bin/yt-dlp-<version>/: one-folder builds the updater installed. */
const YTDLP_BUILD = /^yt-dlp-(\d{4}\.\d{2}\.\d{2}(?:\.\d+)?)$/

interface YtBuild {
  path: string
  source: 'bundled' | 'downloaded'
  version?: string
}

export function createBinaries(opts: BinariesOptions): Binaries {
  const log = opts.log
  const binDir = join(opts.userDataDir, 'bin')
  const statePath = join(binDir, 'state.json')
  const cacheDir = join(opts.userDataDir, 'cache', 'yt-dlp')
  const denoDir = join(opts.userDataDir, 'cache', 'deno')
  const runtimeTmp = join(opts.tempDir, 'rt')
  const systemPath = opts.systemPath ?? getEnv(process.env, 'PATH') ?? ''
  const allowDownload = opts.allowDownload !== false
  /** <resources>/plugins, beside <resources>/bin. Without the file yt-dlp would end every download with an error. */
  const pluginDir = opts.bundledBinDir && join(opts.bundledBinDir, '..', 'plugins')
  const plugins = (): string | undefined => (pluginDir && isFile(join(pluginDir, 'yakala', 'yt_dlp_plugins', 'postprocessor', 'yakala.py')) ? pluginDir : undefined)
  if (pluginDir && !plugins()) log.warn(`Yakala's plugin for yt-dlp is not in ${pluginDir}`)
  const repos = {
    stable: opts.sources?.ytdlpRepo ?? SOURCES.ytdlpRepo,
    nightly: opts.sources?.ytdlpNightlyRepo ?? SOURCES.ytdlpNightlyRepo
  }
  /** How a download of ours reaches the network: through `proxy` (an update's setting), else the setting now. */
  const net = (proxy?: string): NetOptions => ({ proxy: (proxy ?? opts.proxy?.())?.trim() || undefined, fetch: opts.fetch })

  let state: BinState = loadState(statePath)
  let resolved: ResolvedBinaries = {}
  const components = new Map<EngineComponentName, EngineComponent>(NAMES.map((n) => [n, { name: n, ok: false }]))
  let status: EngineStatus = { state: 'checking', components: [...components.values()], lastUpdateCheck: state.lastUpdateCheck }
  let initPromise: Promise<EngineStatus> | null = null
  let updatePromise: Promise<EngineStatus> | null = null
  let active = 0
  const idleWaiters: Array<() => void> = []
  let listener: EngineStatusListener | undefined

  const emit = (patch: Partial<EngineStatus>): void => {
    const js = resolved.js
    status = {
      ...status,
      ...patch,
      components: [...components.values()],
      lastUpdateCheck: state.lastUpdateCheck,
      jsRuntime: js ? { kind: js.kind, version: js.version, source: js.source } : undefined
    }
    try {
      listener?.(status)
    } catch (err) {
      log.warn('status listener failed', err)
    }
  }

  const setComponent = (c: EngineComponent): void => {
    components.set(c.name, c)
  }

  /* ---------------- versions ---------------- */

  async function versionOf(
    path: string,
    kind: 'yt-dlp' | 'ffmpeg' | 'deno' | 'node',
    env?: NodeJS.ProcessEnv
  ): Promise<string | undefined> {
    if (kind !== 'node') {
      const cached = cachedVersion(state, path)
      if (cached) return cached
    }
    try {
      const args = kind === 'ffmpeg' ? ['-version'] : kind === 'yt-dlp' ? ['--ignore-config', '--no-update', '--version'] : ['--version']
      const r = await runQuick(path, args, { env: env ?? (kind === 'yt-dlp' ? processEnv() : undefined), timeoutMs: kind === 'yt-dlp' ? 60_000 : 20_000 })
      if (r.code !== 0) return undefined
      const text = `${r.stdout}\n${r.stderr}`
      const v =
        kind === 'yt-dlp'
          ? parseYtDlpVersion(text)
          : kind === 'ffmpeg'
            ? parseFfmpegVersion(text)
            : kind === 'deno'
              ? parseDenoVersion(text)
              : parseNodeVersion(text)
      if (v && kind !== 'node') rememberVersion(state, path, v)
      if (kind === 'yt-dlp') log.info(`yt-dlp --version: ${v ?? '?'} (${r.durationMs} ms)`)
      return v
    } catch (err) {
      log.warn(`cannot run ${path}`, err instanceof Error ? err.message : err)
      return undefined
    }
  }

  /* ---------------- downloads ---------------- */

  const progressFor =
    (component: EngineComponentName, message: string, phase: 'installing' | 'updating' = 'installing') =>
    (p: { percent?: number }): void =>
      emit({ state: phase, progress: { component, percent: p.percent === undefined ? undefined : Math.round(p.percent), message } })

  /**
   * Installs yt-dlp's one-folder build of `tag` (latest of the channel when not given) as
   * <userData>/bin/yt-dlp-<version>/: the zip is checked against the release's SHA2-256SUMS, unpacked
   * into a scratch folder, started once, and only then moved into place under its own name, so a
   * build that runs is never touched.
   */
  async function downloadYtDlp(channel: 'stable' | 'nightly', o: { tag?: string; proxy?: string; phase?: 'installing' | 'updating' } = {}): Promise<YtBuild> {
    const repo = repos[channel]
    const via = net(o.proxy)
    const tag = o.tag ?? (await resolveLatestTag(repo, via))
    const base = `${repo}/releases/download/${encodeURIComponent(tag)}`
    const sha256 = await publishedSha256(`${base}/SHA2-256SUMS`, SOURCES.ytdlpAsset, via)
    const hex = randomBytes(4).toString('hex')
    const zip = join(binDir, `.yt-dlp-${hex}.zip`)
    const staging = join(binDir, `.x-${hex}`)
    try {
      await downloadFile(`${base}/${SOURCES.ytdlpAsset}`, zip, { ...via, sha256, onProgress: progressFor('yt-dlp', `Downloading yt-dlp ${tag}`, o.phase) })
      emit({ state: o.phase ?? 'installing', progress: { component: 'yt-dlp', message: `Extracting yt-dlp ${tag}` } })
      const files = await unzipTree(zip, staging, { maxFiles: 1000 })
      if (!files.includes('yt-dlp.exe') || !files.some((f) => /^_internal\/python3\d*\.dll$/i.test(f))) throw new Error('the archive is not yt-dlp’s one-folder build')
      const r = await runQuick(join(staging, `yt-dlp${EXE}`), ['--ignore-config', '--no-update', '--version'], { env: processEnv(), timeoutMs: 60_000 })
      const version = r.code === 0 ? parseYtDlpVersion(r.stdout) : undefined
      if (!version) throw new Error('the downloaded yt-dlp does not start')
      // One that does not take Yakala's plugin any more would end every download with an error. This one only misses an address.
      const check = checkArgs(plugins())
      if (check.length) {
        const r = await runQuick(join(staging, `yt-dlp${EXE}`), [...buildCommonArgs({}), ...check], { env: processEnv(), timeoutMs: 60_000 })
        if (!/at least one URL/.test(r.stderr)) throw new Error(`yt-dlp ${version} does not take Yakala's plugin: ${r.stderr.trim().split('\n').at(-1)}`)
      }
      const dest = join(binDir, `yt-dlp-${version}`)
      const path = join(dest, `yt-dlp${EXE}`)
      // A folder of that name was moved into place complete, like this one: keep it (it may be running).
      if (!isFile(path)) {
        await rm(dest, { recursive: true, force: true })
        await rename(staging, dest)
      }
      rememberVersion(state, path, version)
      return { path, source: 'downloaded', version }
    } finally {
      await rm(zip, { force: true }).catch(() => {})
      await rm(staging, { recursive: true, force: true }).catch(() => {})
    }
  }

  /** The FFmpeg build the installer ships (engines.lock.json), verified against its release's checksums.sha256. */
  async function downloadFfmpeg(): Promise<void> {
    const rel = FFMPEG_RELEASE
    const via = net()
    // Zip and checksum file come from one concrete release; without a matching checksum nothing is installed.
    const sha256 = await publishedSha256(rel.sumsUrl, rel.asset, via)
    if (sha256 !== rel.sha256) throw new Error(`the published checksum of ${rel.asset} differs from the pinned one; not installing it`)
    const zip = join(binDir, `.ffmpeg-${randomBytes(4).toString('hex')}.zip`)
    try {
      await downloadFile(rel.zipUrl, zip, { ...via, sha256, onProgress: progressFor('ffmpeg', 'Downloading ffmpeg') })
      emit({ state: 'installing', progress: { component: 'ffmpeg', message: 'Extracting ffmpeg' } })
      const written = await extractSelected(zip, binDir, (rel) => /(^|\/)bin\/(ffmpeg\.exe|ffprobe\.exe|[^/]+\.dll)$/i.test(rel))
      if (!written.some((n) => /^ffmpeg\.exe$/i.test(n)) || !written.some((n) => /^ffprobe\.exe$/i.test(n))) {
        throw new Error('the ffmpeg archive did not contain ffmpeg.exe / ffprobe.exe')
      }
    } finally {
      await rm(zip, { force: true }).catch(() => {})
    }
  }

  async function downloadDeno(): Promise<void> {
    const via = net()
    const tag = await resolveLatestTag(SOURCES.denoRepo, via)
    const base = `${SOURCES.denoRepo}/releases/download/${encodeURIComponent(tag)}`
    const sha256 = firstSha256(await fetchText(`${base}/${SOURCES.denoAsset}.sha256sum`, via))
    if (!sha256) throw new Error('cannot read the deno checksum')
    const zip = join(binDir, `.deno-${randomBytes(4).toString('hex')}.zip`)
    try {
      await downloadFile(`${base}/${SOURCES.denoAsset}`, zip, { ...via, sha256, onProgress: progressFor('deno', `Downloading deno ${tag}`) })
      emit({ state: 'installing', progress: { component: 'deno', message: 'Extracting deno' } })
      const written = await extractSelected(zip, binDir, (rel) => /(^|\/)deno\.exe$/i.test(rel))
      if (!written.length) throw new Error('the deno archive did not contain deno.exe')
    } finally {
      await rm(zip, { force: true }).catch(() => {})
    }
  }

  /* ---------------- resolution ---------------- */

  /** Versions of the one-folder builds in <userData>/bin, newest first. */
  function downloadedBuilds(): YtBuild[] {
    let names: string[]
    try {
      names = readdirSync(binDir)
    } catch {
      return []
    }
    return names
      .map((n) => YTDLP_BUILD.exec(n))
      .filter((m): m is RegExpExecArray => !!m)
      .map((m) => ({ path: join(binDir, m[0], `yt-dlp${EXE}`), source: 'downloaded' as const, version: m[1] }))
      .filter((b) => isFile(b.path))
  }

  /** The newest yt-dlp that runs: the bundled build or one the updater installed (a tie goes to the bundled one). */
  async function pickYtDlp(): Promise<YtBuild | undefined> {
    const builds: YtBuild[] = []
    if (opts.bundledBinDir) {
      const manifestVer = parseYtDlpVersion(readBundledManifest(opts.bundledBinDir)['yt-dlp']?.version ?? '')
      const folder = join(opts.bundledBinDir, 'yt-dlp', `yt-dlp${EXE}`)
      const oneFile = join(opts.bundledBinDir, `yt-dlp${EXE}`)
      const path = isFile(folder) ? folder : isFile(oneFile) ? oneFile : undefined
      if (path) {
        // The manifest names the bundled version: no 0.4-1.4 s start just to ask it.
        if (manifestVer && !cachedVersion(state, path)) rememberVersion(state, path, manifestVer)
        builds.push({ path, source: 'bundled', version: manifestVer ?? cachedVersion(state, path) })
      }
    }
    builds.push(...downloadedBuilds())
    // The one-file copy earlier versions kept here (maybe a nightly newer than the bundled build):
    // it competes on its version, and loses a tie (it starts 1.2 s slower).
    const legacy = join(binDir, `yt-dlp${EXE}`)
    if (isFile(legacy)) builds.push({ path: legacy, source: state.ytdlpOrigin ?? 'downloaded', version: await versionOf(legacy, 'yt-dlp') })
    const rank = (b: YtBuild): number => (b.path === legacy ? 2 : b.source === 'bundled' ? 0 : 1)
    builds.sort((a, b) => compareVersions(b.version, a.version) || rank(a) - rank(b))
    for (const b of builds) {
      const version = await versionOf(b.path, 'yt-dlp')
      if (version) return { ...b, version }
      log.warn(`yt-dlp at ${b.path} does not run`)
    }
    return undefined
  }

  /**
   * Removes the yt-dlp builds in <userData>/bin that are not in use: other one-folder builds and the
   * one-file copy of earlier versions. Only while no yt-dlp of ours runs, and a folder whose
   * interpreter a process (another app instance) still has loaded is left for the next time.
   */
  async function removeOldYtDlp(keep: string | undefined): Promise<void> {
    if (!keep || active > 0) return
    const keepDir = dirname(keep).toLowerCase()
    for (const b of downloadedBuilds()) {
      const dir = dirname(b.path)
      if (dir.toLowerCase() === keepDir || active > 0) continue
      try {
        if (await buildInUse(dir)) continue
        await rm(dir, { recursive: true, force: true })
        log.info(`removed the older yt-dlp ${b.version}`)
      } catch (err) {
        log.debug(`could not remove ${dir} yet`, err instanceof Error ? err.message : err)
      }
    }
    const legacy = join(binDir, `yt-dlp${EXE}`)
    if (legacy.toLowerCase() !== keep.toLowerCase() && isFile(legacy) && active === 0) await rm(legacy, { force: true }).catch(() => {})
  }

  async function ensureYtDlp(): Promise<void> {
    let chosen = await pickYtDlp()
    if (!chosen && allowDownload) {
      log.info('yt-dlp missing; downloading')
      chosen = await downloadYtDlp('stable')
    }
    resolved.ytdlp = chosen?.path
    if (chosen?.source) state.ytdlpOrigin = chosen.source
    setComponent({ name: 'yt-dlp', ok: !!chosen, version: chosen?.version, path: chosen?.path, source: chosen?.source })
    await removeOldYtDlp(chosen?.path)
  }

  async function ensureFfmpeg(): Promise<void> {
    const ff = `ffmpeg${EXE}`
    const fp = `ffprobe${EXE}`
    const candidates: Array<{ dir: string; source: EngineComponent['source'] }> = []
    if (opts.bundledBinDir) candidates.push({ dir: opts.bundledBinDir, source: 'bundled' })
    candidates.push({ dir: binDir, source: 'downloaded' })
    const sysFf = findOnPath(ff, systemPath)
    if (sysFf) candidates.push({ dir: dirname(sysFf), source: 'system' })

    let chosen: { dir: string; source: EngineComponent['source']; vff: string; vfp: string } | undefined
    for (const c of candidates) {
      if (!isFile(join(c.dir, ff)) || !isFile(join(c.dir, fp))) continue
      const [vff, vfp] = await Promise.all([versionOf(join(c.dir, ff), 'ffmpeg'), versionOf(join(c.dir, fp), 'ffmpeg')])
      if (vff && vfp) {
        chosen = { ...c, vff, vfp }
        break
      }
      log.warn(`ffmpeg in ${c.dir} does not run`)
    }
    if (!chosen && allowDownload) {
      log.info('ffmpeg missing; downloading')
      await downloadFfmpeg()
      const [vff, vfp] = await Promise.all([versionOf(join(binDir, ff), 'ffmpeg'), versionOf(join(binDir, fp), 'ffmpeg')])
      if (vff && vfp) chosen = { dir: binDir, source: 'downloaded', vff, vfp }
    }
    resolved.ffmpeg = chosen ? join(chosen.dir, ff) : undefined
    resolved.ffprobe = chosen ? join(chosen.dir, fp) : undefined
    resolved.ffmpegDir = chosen?.dir
    setComponent({ name: 'ffmpeg', ok: !!chosen, version: chosen?.vff, path: resolved.ffmpeg, source: chosen?.source })
    setComponent({ name: 'ffprobe', ok: !!chosen, version: chosen?.vfp, path: resolved.ffprobe, source: chosen?.source })
  }

  async function ensureJsRuntime(): Promise<void> {
    const dn = `deno${EXE}`
    const denoCandidates: Array<{ path: string; source: JsRuntime['source'] }> = []
    if (opts.bundledBinDir) denoCandidates.push({ path: join(opts.bundledBinDir, dn), source: 'bundled' })
    denoCandidates.push({ path: join(binDir, dn), source: 'downloaded' })
    const sysDeno = findOnPath(dn, systemPath)
    if (sysDeno) denoCandidates.push({ path: sysDeno, source: 'system' })

    const tryDeno = async (): Promise<JsRuntime | undefined> => {
      for (const c of denoCandidates) {
        if (!isFile(c.path)) continue
        const v = await versionOf(c.path, 'deno')
        if (v) return { kind: 'deno', path: c.path, version: v, source: c.source }
        log.warn(`deno at ${c.path} does not run`)
      }
      return undefined
    }

    let js = await tryDeno()
    if (!js && opts.nodeRuntime && isFile(opts.nodeRuntime.path)) {
      const env = { ...process.env, ...opts.nodeRuntime.env }
      const v = await versionOf(opts.nodeRuntime.path, 'node', env)
      if (v && Number(v.split('.')[0]) >= 20) js = { kind: 'node', path: opts.nodeRuntime.path, version: v, source: 'electron', env: { ...opts.nodeRuntime.env } }
      else log.warn(`nodeRuntime ${opts.nodeRuntime.path} unusable (version ${v ?? 'none'})`)
    }
    if (!js) {
      const node = findOnPath(`node${EXE}`, systemPath)
      if (node) {
        const v = await versionOf(node, 'node')
        if (v && Number(v.split('.')[0]) >= 20) js = { kind: 'node', path: node, version: v, source: 'system' }
      }
    }
    if (!js && allowDownload) {
      try {
        log.info('no JavaScript runtime; downloading deno')
        await downloadDeno()
        js = await tryDeno()
      } catch (err) {
        log.warn('deno download failed', err instanceof Error ? err.message : err)
      }
    }
    resolved.js = js
    resolved.deno = js?.kind === 'deno' ? js.path : undefined
    if (js) log.info(`JS runtime: ${js.kind} ${js.version ?? ''} (${js.source}) ${js.path}`)
    else log.warn('no JavaScript runtime available: YouTube may miss formats')
    const deno = js?.kind === 'deno' ? js : undefined
    setComponent({
      name: 'deno',
      ok: !!deno,
      version: deno?.version,
      path: deno?.path,
      source: deno ? (deno.source === 'electron' ? 'system' : deno.source) : undefined
    })
  }

  async function cleanupBinDir(): Promise<void> {
    try {
      for (const n of await readdir(binDir)) {
        // *.tmp / .x-* : interrupted downloads & extractions · *.old-<hex> : our replaced exes ·
        // yt-dlp.exe.old : left by the one-file yt-dlp's own Windows self-update (earlier versions)
        if (n.endsWith('.tmp') || n.startsWith('.x-') || /\.old(-[0-9a-f]+)?$/.test(n) || /^\.(ffmpeg|deno|yt-dlp)-[0-9a-f]+\.zip$/.test(n)) {
          await rm(join(binDir, n), { recursive: true, force: true }).catch(() => {}) // still running → next start
        }
      }
    } catch {
      /* ignore */
    }
  }

  /**
   * yt-dlp processes of a previous session survive a crash / "End task" of the app (Windows does
   * not kill children). They would keep writing the same .part files a resumed download uses, so
   * stop every yt-dlp.exe this profile started: every probe and download of ours passes
   * `--cache-dir <userData>\cache\yt-dlp`, which no other program and no other profile uses (the
   * bundled build itself is shared by every profile of the installed app). Best effort, in the background.
   */
  async function killStrayProcesses(sessionStart: number): Promise<void> {
    if (process.platform !== 'win32') return
    const ps = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    if (!isFile(ps)) return
    // Only processes created before this session started: our own probes may already be running.
    const script =
      `$t0 = [DateTimeOffset]::FromUnixTimeMilliseconds(${Math.floor(sessionStart)}).UtcDateTime; ` +
      `$dir = '${cacheDir.replace(/'/g, "''")}'; ` +
      `Get-CimInstance Win32_Process -Filter "Name='yt-dlp.exe'" | ` +
      `Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($dir, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and $_.CreationDate.ToUniversalTime() -lt $t0 } | ` +
      `ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; $_.ProcessId }`
    try {
      const r = await runQuick(ps, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { env: windowsPowerShellEnv(process.env), timeoutMs: 20_000 })
      const pids = r.stdout.split(/\s+/).filter((x) => /^\d+$/.test(x))
      if (pids.length) log.warn(`stopped ${pids.length} yt-dlp process(es) left over from a previous session`)
    } catch (err) {
      log.debug('stray process check failed', err instanceof Error ? err.message : err)
    }
  }
  let strayCheck: Promise<void> = Promise.resolve()

  async function doInit(): Promise<EngineStatus> {
    const t0 = Date.now()
    emit({ state: 'checking', error: undefined, progress: undefined })
    try {
      await mkdir(binDir, { recursive: true })
      await mkdir(runtimeTmp, { recursive: true })
      if (active === 0) strayCheck = killStrayProcesses(t0)
      await cleanupBinDir()
      await sweepRuntimeTemp()
    } catch (err) {
      log.warn('cannot prepare bin dir', err)
    }
    const failures: string[] = []
    const step = async (name: string, fn: () => Promise<void>): Promise<void> => {
      try {
        await fn()
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        failures.push(`${name}: ${msg}`)
        log.error(`${name} setup failed`, msg)
      }
    }
    // ffmpeg and the JS runtime are independent of yt-dlp; check them in parallel.
    await Promise.all([step('yt-dlp', ensureYtDlp), step('ffmpeg', ensureFfmpeg), step('js', ensureJsRuntime)])
    saveState(statePath, state)

    const missing = (['yt-dlp', 'ffmpeg', 'ffprobe'] as const).filter((n) => !components.get(n)?.ok)
    let error: AppError | undefined
    if (missing.length) {
      error = {
        code: 'engine-missing',
        message: `Missing: ${missing.join(', ')}`,
        detail: failures.join('\n') || undefined
      }
    }
    emit({ state: missing.length ? 'error' : 'ready', progress: undefined, error })
    log.info(`engine init ${missing.length ? 'FAILED' : 'ready'} in ${Date.now() - t0} ms`, [...components.values()].map((c) => `${c.name}=${c.ok ? c.version : 'missing'}`).join(' '))
    return status
  }

  /* ---------------- process tracking ---------------- */

  function track(): () => void {
    active++
    let released = false
    return () => {
      if (released) return
      released = true
      active = Math.max(0, active - 1)
      if (active === 0) {
        const waiters = idleWaiters.splice(0)
        waiters.forEach((w) => w())
        void sweepRuntimeTemp()
      }
    }
  }

  function waitIdle(timeoutMs: number): Promise<boolean> {
    if (active === 0) return Promise.resolve(true)
    return new Promise((resolve) => {
      const t = setTimeout(() => {
        const i = idleWaiters.indexOf(done)
        if (i >= 0) idleWaiters.splice(i, 1)
        resolve(active === 0)
      }, timeoutMs)
      const done = (): void => {
        clearTimeout(t)
        resolve(true)
      }
      idleWaiters.push(done)
    })
  }

  async function sweepRuntimeTemp(): Promise<void> {
    if (active > 0) return
    // Folders still used by any yt-dlp (also of another app instance sharing TMP) are skipped.
    const removed = await sweepRuntimeDirs(runtimeTmp, { shouldStop: () => active > 0 })
    if (removed.length) log.debug(`removed ${removed.length} stale yt-dlp runtime folder(s)`)
  }

  /* ---------------- update ---------------- */

  /**
   * One-folder builds cannot update themselves (`--update-to` is for the one-file exe), so the update
   * is ours: the newest release of the channel is compared with the running version; a newer one is
   * downloaded, verified against SHA2-256SUMS of that release, unpacked into a scratch folder, started
   * once and moved into place as yt-dlp-<version>/ while no yt-dlp runs. Processes and probes then
   * switch to it at their next start; the build they ran from is removed when nothing uses it.
   */
  async function doUpdate(settings: Settings): Promise<EngineStatus> {
    if (initPromise) await initPromise
    // "Tekrar dene" on a broken engine means: set it up again (copy / download what is missing).
    if (status.state === 'error' || !resolved.ytdlp) {
      initPromise = doInit()
      try {
        return await initPromise
      } finally {
        initPromise = null
      }
    }
    const prevState = status.state === 'updating' ? 'ready' : status.state
    if (!(await waitIdle(30_000))) {
      log.info('update postponed: yt-dlp is busy')
      return { ...status, error: { code: 'unknown', message: 'yt-dlp is busy; update postponed' } }
    }
    const channel = settings.engineChannel === 'nightly' ? 'nightly' : 'stable'
    // The settings this update was asked with ('' = none: the system's proxy).
    const proxy = settings.proxy ?? ''
    emit({ state: 'updating', progress: { component: 'yt-dlp', message: `Checking ${channel}` }, error: undefined })
    const current = components.get('yt-dlp')
    let outcome: { updated: boolean; upToDate: boolean; version?: string; error?: string }
    try {
      const tag = await resolveLatestTag(repos[channel], net(proxy))
      const latest = parseYtDlpVersion(tag)
      if (!latest) throw new Error(`unexpected release tag ${tag}`)
      if (compareVersions(latest, current?.version) <= 0) {
        outcome = { updated: false, upToDate: true, version: current?.version }
      } else {
        const build = await downloadYtDlp(channel, { tag, proxy, phase: 'updating' })
        resolved.ytdlp = build.path
        state.ytdlpOrigin = 'downloaded'
        setComponent({ name: 'yt-dlp', ok: true, version: build.version, path: build.path, source: 'downloaded' })
        outcome = { updated: true, upToDate: false, version: build.version }
      }
    } catch (err) {
      outcome = { updated: false, upToDate: false, error: err instanceof Error ? err.message : String(err) }
    }
    // Only a check that reached the server counts: after a failure (offline, GitHub blocked) the
    // daily check tries again at its next round instead of a day later, and Settings does not say
    // "checked just now".
    if (outcome.updated || outcome.upToDate) state.lastUpdateCheck = Date.now()
    saveState(statePath, state)
    const error: AppError | undefined = outcome.error ? { code: 'network', message: `yt-dlp update failed: ${outcome.error}` } : undefined
    log.info(`yt-dlp update (${channel}): ${outcome.updated ? `updated to ${outcome.version}` : outcome.upToDate ? `up to date (${outcome.version})` : `failed: ${outcome.error}`}`)
    emit({ state: prevState, progress: undefined, error })
    if (outcome.updated) await removeOldYtDlp(resolved.ytdlp)
    return status
  }

  /* ---------------- env ---------------- */

  function processEnv(): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = { ...process.env }
    const extra = [resolved.ffmpegDir, resolved.deno ? dirname(resolved.deno) : undefined, binDir].filter((d): d is string => !!d)
    const unique = [...new Set(extra.map((d) => d.toLowerCase()))].map((l) => extra.find((d) => d.toLowerCase() === l) as string)
    setEnv(env, 'PATH', [...unique, getEnv(process.env, 'PATH') ?? ''].filter(Boolean).join(process.platform === 'win32' ? ';' : ':'))
    setEnv(env, 'PYTHONUTF8', '1')
    setEnv(env, 'PYTHONIOENCODING', 'utf-8')
    // Programs yt-dlp looks for by name (rtmpdump, mplayer …) are never taken from its current folder.
    setEnv(env, 'NoDefaultCurrentDirectoryInExePath', '1')
    // With it yt-dlp loads no plugin, and then does not know Yakala's.
    for (const k of Object.keys(env)) if (k.toUpperCase() === 'YTDLP_NO_PLUGINS') delete env[k]
    // A one-file yt-dlp unpacks to %TEMP%\_MEIxxxx and cannot clean up when killed: keep that in our own folder.
    if (existsSync(runtimeTmp)) {
      setEnv(env, 'TMP', runtimeTmp)
      setEnv(env, 'TEMP', runtimeTmp)
    }
    if (resolved.js?.env) for (const [k, v] of Object.entries(resolved.js.env)) setEnv(env, k, v)
    // deno keeps its caches (about 100 MB, a hard link to deno.exe among them) in %LOCALAPPDATA%\deno,
    // which a user's own deno shares and which an uninstall would leave behind: keep them with Yakala's data.
    if (resolved.js?.kind === 'deno') setEnv(env, 'DENO_DIR', denoDir)
    return env
  }

  function commonArgs(): { ffmpegDir?: string; jsRuntimeArgs: string[]; cacheDir: string; plugins?: string } {
    const js = resolved.js
    const jsRuntimeArgs = !js ? [] : js.kind === 'deno' ? ['--js-runtimes', `deno:${js.path}`] : ['--no-js-runtimes', '--js-runtimes', `node:${js.path}`]
    return { ffmpegDir: resolved.ffmpegDir, jsRuntimeArgs, cacheDir, plugins: plugins() }
  }

  return {
    init(onStatus) {
      if (onStatus) listener = onStatus
      if (!initPromise) {
        initPromise = doInit().catch((err) => {
          log.error('engine init crashed', err)
          emit({ state: 'error', error: { code: 'engine-missing', message: 'Engine setup failed', detail: String(err) } })
          return status
        })
        void initPromise.finally(() => {
          initPromise = null
        })
      }
      return initPromise
    },
    getStatus: () => status,
    update(settings, onStatus) {
      if (onStatus) listener = onStatus
      if (!updatePromise) {
        updatePromise = doUpdate(settings)
          .catch((err) => {
            log.error('update crashed', err)
            return { ...status, error: { code: 'unknown' as const, message: 'Update failed', detail: String(err) } }
          })
          .finally(() => {
            updatePromise = null
          })
      }
      return updatePromise
    },
    async ready(opts) {
      while (initPromise || updatePromise) {
        if (initPromise) await initPromise
        if (updatePromise) await updatePromise
      }
      if (opts?.forDownload) await strayCheck
      return resolved
    },
    current: () => resolved,
    track,
    get active() {
      return active
    },
    processEnv,
    commonArgs,
    sweepRuntimeTemp
  }
}

/**
 * Binaries manager: version parsing, state cache, PATH lookup, verified downloads + zip extraction
 * against a local server, and real init() runs (bundled copy, cached versions, JS-runtime fallback
 * to the Electron binary run as Node).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createHash, randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dirname, join } from 'node:path'
import { createBinaries } from '../../src/main/engine/binaries'
import { downloadFile, extractSelected, FFMPEG_RELEASE, ffmpegRelease, firstSha256, parseSums, publishedSha256, resolveLatestTag } from '../../src/main/engine/binaries/fetcher'
import { findOnPath, getEnv, setEnv } from '../../src/main/engine/binaries/locate'
import { cachedVersion, loadState, rememberVersion, saveState } from '../../src/main/engine/binaries/state'
import { compareVersions, parseDenoVersion, parseFfmpegVersion, parseNodeVersion, parseUpdateOutput, parseYtDlpVersion } from '../../src/main/engine/binaries/versions'
import { DEFAULT_SETTINGS } from '../../src/shared/constants'
import { powerShell7Modules } from '../helpers/powershell7'
import { testLog } from './helpers/engine'
import { BUNDLED_BIN, bundledYtDlp, haveBinaries, ROOT } from './helpers/media'

const TMP = join(ROOT, 'test-output', 'engine-unit-bin')
const ELECTRON = join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
afterAll(() => rmSync(TMP, { recursive: true, force: true }))
const fresh = (n: string): string => {
  const d = join(TMP, n)
  rmSync(d, { recursive: true, force: true })
  mkdirSync(d, { recursive: true })
  return d
}

describe('versions', () => {
  it('parses real outputs', () => {
    expect(parseYtDlpVersion('2026.10.26\n')).toBe('2026.10.26')
    expect(parseYtDlpVersion('2026.11.04.232659')).toBe('2026.11.04.232659')
    expect(parseFfmpegVersion('ffmpeg version N-128448-g0f3d20ebf6-20261105 Copyright (c) 2000-2026 the FFmpeg developers')).toBe('N-128448-g0f3d20ebf6-20261105')
    expect(parseFfmpegVersion('ffmpeg version 9.0.1-full_build-www.gyan.dev Copyright')).toBe('9.0.1-full_build-www.gyan.dev')
    expect(parseFfmpegVersion('ffprobe version N-1-g2 Copyright')).toBe('N-1-g2')
    expect(parseDenoVersion('deno 2.9.8 (stable, release, x86_64-pc-windows-msvc)\nv8 14.0\ntypescript 5.9')).toBe('2.9.8')
    expect(parseNodeVersion('v24.22.2\n')).toBe('24.22.2')
  })
  it('compares yt-dlp date versions', () => {
    expect(compareVersions('2026.10.26', '2026.10.26')).toBe(0)
    expect(compareVersions('2026.11.04.232659', '2026.10.26')).toBe(1)
    expect(compareVersions('2025.12.31', '2026.01.01')).toBe(-1)
    expect(compareVersions('2026.10.26.1', '2026.10.26')).toBe(1)
    expect(compareVersions(undefined, '2026.01.01')).toBe(-1)
  })
  it('parses --update-to output (captured)', () => {
    expect(parseUpdateOutput('Latest version: stable@2026.10.26 from yt-dlp/yt-dlp\nyt-dlp is up to date (stable@2026.10.26 from yt-dlp/yt-dlp)')).toEqual({
      updated: false,
      upToDate: true,
      channel: 'stable',
      version: '2026.10.26'
    })
    expect(
      parseUpdateOutput(
        'Current version: stable@2026.10.26 from yt-dlp/yt-dlp\nLatest version: nightly@2026.11.04.232659 from yt-dlp/yt-dlp-nightly-builds\nUpdating to nightly@2026.11.04.232659 from yt-dlp/yt-dlp-nightly-builds ...\nUpdated yt-dlp to nightly@2026.11.04.232659 from yt-dlp/yt-dlp-nightly-builds'
      )
    ).toEqual({ updated: true, upToDate: false, channel: 'nightly', version: '2026.11.04.232659' })
    expect(parseUpdateOutput('ERROR: Unable to write to C:\\x\\yt-dlp.exe; Try running as administrator').error).toMatch(/Unable to write/)
  })
})

describe('state & env helpers', () => {
  it('version cache keyed by path + size + mtime', () => {
    const d = fresh('state')
    const exe = join(d, 'tool.exe')
    writeFileSync(exe, 'v1')
    const file = join(d, 'state.json')
    const st = loadState(file)
    rememberVersion(st, exe, '1.0')
    saveState(file, st)
    const again = loadState(file)
    expect(cachedVersion(again, exe)).toBe('1.0')
    writeFileSync(exe, 'v2-longer')
    expect(cachedVersion(again, exe)).toBeUndefined()
    writeFileSync(file, '{corrupt')
    expect(loadState(file)).toEqual({ v: 1, versions: {} })
  })
  it('PATH lookup and case-insensitive env', () => {
    const d = fresh('path')
    writeFileSync(join(d, 'ffmpeg.exe'), '')
    expect(findOnPath('ffmpeg.exe', `C:\\nope;"${d}"`)).toBe(join(d, 'ffmpeg.exe'))
    expect(findOnPath('ffmpeg.exe', 'C:\\nope')).toBeUndefined()
    const env: NodeJS.ProcessEnv = { Path: 'a', tmp: 'x' }
    setEnv(env, 'PATH', 'b')
    expect(env).toEqual({ PATH: 'b', tmp: 'x' })
    expect(getEnv(env, 'path')).toBe('b')
  })
})

describe('fetcher (local server)', () => {
  let server: Server
  let url = ''
  const payload = randomBytes(300 * 1024)
  const sha = createHash('sha256').update(payload).digest('hex')
  let zipPath = ''

  beforeAll(async () => {
    // zip with nested bin/ like the ffmpeg build archive
    const src = fresh('zipsrc')
    mkdirSync(join(src, 'ffmpeg-build', 'bin'), { recursive: true })
    mkdirSync(join(src, 'ffmpeg-build', 'doc'), { recursive: true })
    for (const f of ['ffmpeg.exe', 'ffprobe.exe', 'ffplay.exe', 'avcodec-63.dll']) writeFileSync(join(src, 'ffmpeg-build', 'bin', f), f)
    writeFileSync(join(src, 'ffmpeg-build', 'doc', 'readme.txt'), 'doc')
    zipPath = join(TMP, 'build.zip')
    // Windows' bsdtar writes zip archives (Git's GNU tar on PATH cannot)
    const tar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    execFileSync(tar, ['-a', '-c', '-f', zipPath, '-C', src, 'ffmpeg-build'], { windowsHide: true })

    server = createServer((req, res) => {
      const p = new URL(req.url ?? '/', 'http://x').pathname
      if (p === '/file.bin') {
        res.writeHead(200, { 'content-length': payload.length })
        res.end(payload)
      } else if (p === '/SUMS') {
        res.end(`${sha}  file.bin\n${'0'.repeat(64)} *other.exe\n`)
      } else if (p === '/truncated') {
        res.writeHead(200, { 'content-length': payload.length * 2 })
        res.write(payload)
        setTimeout(() => res.destroy(), 50)
      } else if (p === '/stall') {
        res.writeHead(200, { 'content-length': 10 })
        res.write('12345') // then nothing
      } else if (p === '/repo/releases/latest') {
        res.writeHead(302, { location: 'https://github.com/owner/repo/releases/tag/v2.9.8' })
        res.end()
      } else {
        res.writeHead(404)
        res.end()
      }
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())))

  it('checksum files', () => {
    expect(parseSums(`${sha}  file.bin\n${'a'.repeat(64)} *yt-dlp.exe\nnoise`).get('yt-dlp.exe')).toBe('a'.repeat(64))
    expect(firstSha256(`\nAlgorithm       Hash\n---------       ----\nSHA256          ${sha.toUpperCase()}       D:\\a\\deno.zip`)).toBe(sha)
  })

  it('downloads, verifies SHA-256, reports progress, renames atomically', async () => {
    const d = fresh('dl')
    const seen: number[] = []
    const r = await downloadFile(`${url}/file.bin`, join(d, 'file.bin'), { sha256: sha, onProgress: (p) => seen.push(p.percent ?? -1) })
    expect(r).toEqual({ size: payload.length, sha256: sha })
    expect(readFileSync(join(d, 'file.bin')).equals(payload)).toBe(true)
    expect(seen[seen.length - 1]).toBe(100)
    expect(readdirSync(d)).toEqual(['file.bin'])
  })

  it('rejects a checksum mismatch, a 404, a truncated body and a stalled body — leaving nothing behind', async () => {
    const d = fresh('dlbad')
    await expect(downloadFile(`${url}/file.bin`, join(d, 'a.bin'), { sha256: '0'.repeat(64) })).rejects.toThrow(/SHA-256 mismatch/)
    await expect(downloadFile(`${url}/missing`, join(d, 'b.bin'))).rejects.toThrow(/HTTP 404/)
    await expect(downloadFile(`${url}/truncated`, join(d, 'c.bin'))).rejects.toThrow()
    await expect(downloadFile(`${url}/stall`, join(d, 'd.bin'), { idleTimeoutMs: 400 })).rejects.toThrow()
    expect(readdirSync(d)).toEqual([])
  })

  it('resolves the latest release tag from the redirect', async () => {
    expect(await resolveLatestTag(`${url}/repo`)).toBe('v2.9.8')
  })

  it('a checksum that cannot be fetched, or that does not list the asset, refuses the install', async () => {
    expect(await publishedSha256(`${url}/SUMS`, 'file.bin')).toBe(sha)
    await expect(publishedSha256(`${url}/missing`, 'file.bin')).rejects.toThrow(/could not be fetched.*not installing file\.bin unverified/)
    await expect(publishedSha256(`${url}/SUMS`, 'ffmpeg.zip')).rejects.toThrow(/lists no ffmpeg\.zip/)
  })

  it('the on-demand FFmpeg is the pinned build: zip and checksums.sha256 of one concrete release, never "latest"', () => {
    expect(FFMPEG_RELEASE.tag).toMatch(/^autobuild-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}$/)
    expect(FFMPEG_RELEASE.zipUrl).toBe(`https://github.com/yt-dlp/FFmpeg-Builds/releases/download/${FFMPEG_RELEASE.tag}/${FFMPEG_RELEASE.asset}`)
    expect(FFMPEG_RELEASE.sumsUrl).toBe(`https://github.com/yt-dlp/FFmpeg-Builds/releases/download/${FFMPEG_RELEASE.tag}/checksums.sha256`)
    expect(FFMPEG_RELEASE.asset).toMatch(/^ffmpeg-N-\d+-g[0-9a-f]+-win64-gpl-shared\.zip$/)
    expect(FFMPEG_RELEASE.sha256).toMatch(/^[0-9a-f]{64}$/)
    const moving = {
      buildTag: 'latest',
      asset: { url: 'https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl-shared.zip', sha256: 'a'.repeat(64) },
      checksums: 'https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/checksums.sha256'
    }
    expect(() => ffmpegRelease(moving)).toThrow(/one concrete release/)
    const mixed = { ...moving, buildTag: FFMPEG_RELEASE.tag, asset: { url: FFMPEG_RELEASE.zipUrl, sha256: 'a'.repeat(64) } }
    expect(() => ffmpegRelease(mixed)).toThrow(/one concrete release/) // checksums of another release
  })

  it('extracts only the wanted entries, flat', async () => {
    const d = fresh('extract')
    const written = await extractSelected(zipPath, d, (rel) => /(^|\/)bin\/(ffmpeg\.exe|ffprobe\.exe|[^/]+\.dll)$/i.test(rel))
    expect(written.sort()).toEqual(['avcodec-63.dll', 'ffmpeg.exe', 'ffprobe.exe'])
    expect(readdirSync(d).sort()).toEqual(['avcodec-63.dll', 'ffmpeg.exe', 'ffprobe.exe'])
    expect(readFileSync(join(d, 'ffmpeg.exe'), 'utf8')).toBe('ffmpeg.exe')
  })
})

const real = haveBinaries() ? describe : describe.skip

/** A copy of the bundled one-folder build in `dir/yt-dlp` (a junction: 40 MB need not be copied). */
function linkBundledYtDlp(dir: string): string {
  const src = dirname(bundledYtDlp() as string)
  mkdirSync(dir, { recursive: true })
  symlinkSync(src, join(dir, 'yt-dlp'), 'junction')
  return join(dir, 'yt-dlp', 'yt-dlp.exe')
}

real('createBinaries (real binaries)', () => {
  it('runs the bundled one-folder yt-dlp, ffmpeg and deno in place, caches versions', async () => {
    const user = fresh('user1')
    const statuses: string[] = []
    const b = createBinaries({ userDataDir: user, bundledBinDir: BUNDLED_BIN, tempDir: join(user, 'tmp'), log: testLog, allowDownload: false })
    const s = await b.init((st) => statuses.push(st.state))
    expect(s.state).toBe('ready')
    expect(statuses[0]).toBe('checking')
    const byName = Object.fromEntries(s.components.map((c) => [c.name, c]))
    // In place: nothing is copied, and nothing is unpacked into %TEMP% when it starts.
    expect(byName['yt-dlp']).toMatchObject({ ok: true, source: 'bundled', path: bundledYtDlp() })
    expect(byName['yt-dlp'].version).toMatch(/^\d{4}\.\d{2}\.\d{2}/)
    expect(readdirSync(join(user, 'bin')).filter((n) => /yt-dlp/i.test(n))).toEqual([])
    expect(byName.ffmpeg).toMatchObject({ ok: true, source: 'bundled', path: join(BUNDLED_BIN, 'ffmpeg.exe') })
    expect(byName.ffprobe.ok).toBe(true)
    expect(byName.deno).toMatchObject({ ok: true, source: 'bundled' })
    const args = b.commonArgs()
    expect(args.jsRuntimeArgs).toEqual(['--js-runtimes', `deno:${join(BUNDLED_BIN, 'deno.exe')}`])
    expect(args.ffmpegDir).toBe(BUNDLED_BIN)
    expect(args.plugins).toBe(join(BUNDLED_BIN, '..', 'plugins'))
    const env = b.processEnv()
    expect(getEnv(env, 'PATH')?.startsWith(BUNDLED_BIN)).toBe(true)
    expect(getEnv(env, 'TMP')).toBe(join(user, 'tmp', 'rt'))
    expect(Object.keys(env).filter((k) => k.toLowerCase() === 'path')).toHaveLength(1)
    // deno's caches stay with Yakala's data, not in the %LOCALAPPDATA%\deno a user's own deno shares.
    expect(getEnv(env, 'DENO_DIR')).toBe(join(user, 'cache', 'deno'))

    // second start: versions come from state.json (no yt-dlp spawn)
    const t0 = Date.now()
    const b2 = createBinaries({ userDataDir: user, bundledBinDir: BUNDLED_BIN, tempDir: join(user, 'tmp'), log: testLog, allowDownload: false })
    const s2 = await b2.init()
    const ms = Date.now() - t0
    expect(s2.state).toBe('ready')
    expect(ms).toBeLessThan(1200)
    console.log(`[bin] cached init: ${ms} ms`)
  }, 120_000)

  it('the one-folder build starts without unpacking itself (faster than a one-file exe would)', async () => {
    const exe = bundledYtDlp() as string
    expect(exe.endsWith(join('yt-dlp', 'yt-dlp.exe'))).toBe(true)
    const tmp = fresh('onedir-tmp')
    const times: number[] = []
    for (let i = 0; i < 3; i++) {
      const t0 = Date.now()
      execFileSync(exe, ['--ignore-config', '--no-update', '--version'], { env: { ...process.env, TMP: tmp, TEMP: tmp }, windowsHide: true })
      times.push(Date.now() - t0)
    }
    expect(readdirSync(tmp).filter((n) => n.startsWith('_MEI'))).toEqual([])
    console.log(`[bin] yt-dlp --version (one-folder): ${times.join(', ')} ms`)
  }, 120_000)

  it('JS runtime falls back to the Electron binary run as Node when deno is missing', async () => {
    const sysFfmpeg = findOnPath('ffmpeg.exe')
    if (!sysFfmpeg || !existsSync(ELECTRON)) return // needs a system ffmpeg without deno next to it
    const bundled = fresh('bundled-nodeno')
    linkBundledYtDlp(bundled)
    const user = fresh('user2')
    const b = createBinaries({
      userDataDir: user,
      bundledBinDir: bundled,
      tempDir: join(user, 'tmp'),
      log: testLog,
      allowDownload: false,
      systemPath: dirname(sysFfmpeg),
      nodeRuntime: { path: ELECTRON, env: { ELECTRON_RUN_AS_NODE: '1' } }
    })
    const s = await b.init()
    expect(s.state).toBe('ready')
    expect(s.components.find((c) => c.name === 'ffmpeg')).toMatchObject({ ok: true, source: 'system' })
    expect(s.components.find((c) => c.name === 'deno')?.ok).toBe(false)
    expect(b.current().js).toMatchObject({ kind: 'node', source: 'electron', path: ELECTRON })
    expect(b.commonArgs().jsRuntimeArgs).toEqual(['--no-js-runtimes', '--js-runtimes', `node:${ELECTRON}`])
    expect(b.processEnv().ELECTRON_RUN_AS_NODE).toBe('1')
  }, 120_000)

  it('nothing available → state "error" with engine-missing, never throws', async () => {
    const user = fresh('user3')
    const b = createBinaries({ userDataDir: user, bundledBinDir: null, tempDir: join(user, 'tmp'), log: testLog, allowDownload: false, systemPath: '' })
    const s = await b.init()
    expect(s.state).toBe('error')
    expect(s.error?.code).toBe('engine-missing')
    expect(s.error?.message).toMatch(/yt-dlp/)
    expect((await b.ready()).ytdlp).toBeUndefined()
  })

  it('update() on a broken engine re-runs the setup ("Tekrar dene") instead of checking for a release', async () => {
    const bundled = fresh('bundled-late')
    const user = fresh('user5')
    const b = createBinaries({ userDataDir: user, bundledBinDir: bundled, tempDir: join(user, 'tmp'), log: testLog, allowDownload: false, systemPath: BUNDLED_BIN })
    const s1 = await b.init()
    expect(s1.state).toBe('error') // no yt-dlp anywhere yet
    const exe = linkBundledYtDlp(bundled) // e.g. the antivirus released it
    const s2 = await b.update({ ...DEFAULT_SETTINGS })
    expect(s2.state).toBe('ready')
    expect(s2.components.find((c) => c.name === 'yt-dlp')).toMatchObject({ ok: true, source: 'bundled', path: exe })
    expect((await b.ready()).ytdlp).toBe(exe)
  }, 120_000)

  it('a failed update check is no check: the time is not recorded, so the daily round tries again', async () => {
    // Seen on a computer whose first start was offline: "Son kontrol: az önce", and no retry for a day.
    const user = fresh('user-upd')
    const b = createBinaries({ userDataDir: user, bundledBinDir: BUNDLED_BIN, tempDir: join(user, 'tmp'), log: testLog, allowDownload: false })
    await b.init()
    expect(b.getStatus().lastUpdateCheck).toBeUndefined()
    // A proxy nobody answers on: the check goes through the user's proxy and cannot reach the server.
    const s = await b.update({ ...DEFAULT_SETTINGS, proxy: 'http://127.0.0.1:9' })
    expect(s.state).toBe('ready')
    expect(s.error).toMatchObject({ code: 'network', message: expect.stringMatching(/^yt-dlp update failed: /) })
    expect(s.lastUpdateCheck).toBeUndefined()
    expect(JSON.parse(readFileSync(join(user, 'bin', 'state.json'), 'utf8')).lastUpdateCheck).toBeUndefined()
    expect(s.error?.message).not.toMatch(/�/)
  }, 120_000)

  it('stops yt-dlp processes this profile left over from a crashed session, and only those', async () => {
    const user = fresh('user6')
    // As if Yakala had been started from PowerShell 7, whose module folders Windows PowerShell cannot use.
    vi.stubEnv('PSModulePath', powerShell7Modules(join(fresh('user6-ps7'), 'Modules')))
    const first = createBinaries({ userDataDir: user, bundledBinDir: BUNDLED_BIN, tempDir: join(user, 'tmp'), log: testLog, allowDownload: false })
    await first.init()
    // a server that accepts and never answers: the orphans hang in extraction
    const sockets: import('node:net').Socket[] = []
    const hang = createServer(() => {})
    hang.on('connection', (s) => sockets.push(s))
    await new Promise<void>((r) => hang.listen(0, '127.0.0.1', () => r()))
    const port = (hang.address() as AddressInfo).port
    const { spawn } = await import('node:child_process')
    const exe = bundledYtDlp() as string
    // Every probe and download of this profile names its cache folder; another profile's (or program's) does not.
    const ours = spawn(exe, ['--ignore-config', '--cache-dir', first.commonArgs().cacheDir, '-J', `http://127.0.0.1:${port}/a`], { windowsHide: true, stdio: 'ignore' })
    const other = spawn(exe, ['--ignore-config', '--cache-dir', join(fresh('user6-other'), 'cache', 'yt-dlp'), '-J', `http://127.0.0.1:${port}/b`], { windowsHide: true, stdio: 'ignore' })
    const alive = (pid?: number): boolean => {
      try {
        process.kill(pid ?? -1, 0)
        return true
      } catch {
        return false
      }
    }
    try {
      for (let i = 0; i < 100 && sockets.length < 2; i++) await new Promise((r) => setTimeout(r, 100))
      expect(alive(ours.pid)).toBe(true)
      expect(alive(other.pid)).toBe(true)
      const second = createBinaries({ userDataDir: user, bundledBinDir: BUNDLED_BIN, tempDir: join(user, 'tmp'), log: testLog, allowDownload: false })
      await second.init()
      await second.ready({ forDownload: true })
      for (let i = 0; i < 40 && alive(ours.pid); i++) await new Promise((r) => setTimeout(r, 100))
      expect(alive(ours.pid)).toBe(false)
      expect(alive(other.pid)).toBe(true)
    } finally {
      vi.unstubAllEnvs()
      ours.kill()
      other.kill()
      sockets.forEach((s) => s.destroy())
      await new Promise<void>((r) => hang.close(() => r()))
    }
  }, 120_000)

  it('tracks running processes and sweeps PyInstaller leftovers only when idle', async () => {
    const user = fresh('user4')
    const b = createBinaries({ userDataDir: user, bundledBinDir: BUNDLED_BIN, tempDir: join(user, 'tmp'), log: testLog, allowDownload: false })
    await b.init()
    const rt = join(user, 'tmp', 'rt')
    mkdirSync(join(rt, '_MEI12345'), { recursive: true })
    writeFileSync(join(rt, '_MEI12345', 'python314.dll'), 'x')
    // A leftover of a yt-dlp killed 10 minutes ago (fresh folders are skipped: one may be unpacking).
    const old = new Date(Date.now() - 10 * 60_000)
    utimesSync(join(rt, '_MEI12345'), old, old)
    mkdirSync(join(rt, '_MEI99999'), { recursive: true }) // just created → must survive every sweep
    const release = b.track()
    expect(b.active).toBe(1)
    await b.sweepRuntimeTemp()
    expect(existsSync(join(rt, '_MEI12345'))).toBe(true) // busy → untouched
    release()
    expect(b.active).toBe(0)
    // release() starts a sweep of its own. A second sweep that overlaps it may skip the folder (the
    // first one has just touched it) and return before the first is done, so wait for the result.
    await b.sweepRuntimeTemp()
    await expect.poll(() => existsSync(join(rt, '_MEI12345'))).toBe(false)
    expect(existsSync(join(rt, '_MEI99999'))).toBe(true)
  })
})

/**
 * The updater for the one-folder build, against a local "GitHub": releases/latest redirects to a tag,
 * the tag has SHA2-256SUMS and yt-dlp_win.zip (zipped from the bundled build). The bundled build is
 * presented as an old version through its manifest.
 */
real('yt-dlp updater (local releases)', () => {
  let server: Server
  let url = ''
  let zip = Buffer.alloc(0)
  let sums = ''
  const requests: string[] = []
  let version = ''

  beforeAll(async () => {
    const exe = bundledYtDlp() as string
    version = parseYtDlpVersion(execFileSync(exe, ['--ignore-config', '--no-update', '--version'], { encoding: 'utf8', windowsHide: true })) as string
    const zipPath = join(fresh('upd-zip'), 'yt-dlp_win.zip')
    const tar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    execFileSync(tar, ['-a', '-c', '-f', zipPath, '-C', dirname(exe), 'yt-dlp.exe', '_internal'], { windowsHide: true })
    zip = readFileSync(zipPath)
    sums = `${createHash('sha256').update(zip).digest('hex')}  yt-dlp_win.zip\n${'0'.repeat(64)}  yt-dlp.exe\n`
    server = createServer((req, res) => {
      const p = new URL(req.url ?? '/', 'http://x').pathname
      requests.push(p)
      if (p === '/repo/releases/latest') {
        res.writeHead(302, { location: `https://github.com/yt-dlp/yt-dlp/releases/tag/${version}` })
        res.end()
      } else if (p === `/repo/releases/download/${version}/SHA2-256SUMS`) {
        res.end(sums)
      } else if (p === `/repo/releases/download/${version}/yt-dlp_win.zip`) {
        res.writeHead(200, { 'content-length': zip.length })
        res.end(zip)
      } else {
        res.writeHead(404)
        res.end()
      }
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  }, 120_000)
  afterAll(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())))

  /** A resources folder whose build claims to be 2020.01.01: every release is newer. */
  function oldBundle(name: string): string {
    const dir = fresh(name)
    linkBundledYtDlp(dir)
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ 'yt-dlp': { version: '2020.01.01', dir: 'yt-dlp' } }))
    return dir
  }
  const make = (user: string, bundled: string) =>
    createBinaries({ userDataDir: user, bundledBinDir: bundled, tempDir: join(user, 'tmp'), log: testLog, allowDownload: false, systemPath: BUNDLED_BIN, sources: { ytdlpRepo: `${url}/repo` } })

  it('a newer release: verified against SHA2-256SUMS, unpacked, started once, installed as yt-dlp-<version> and used', async () => {
    const user = fresh('upd-1')
    const bundled = oldBundle('upd-1-res')
    const b = make(user, bundled)
    expect((await b.init()).components.find((c) => c.name === 'yt-dlp')).toMatchObject({ version: '2020.01.01', source: 'bundled' })
    const seen: string[] = []
    const s = await b.update({ ...DEFAULT_SETTINGS }, (st) => seen.push(st.state))
    expect(s.error).toBeUndefined()
    const exe = join(user, 'bin', `yt-dlp-${version}`, 'yt-dlp.exe')
    expect(s.components.find((c) => c.name === 'yt-dlp')).toMatchObject({ ok: true, version, source: 'downloaded', path: exe })
    expect(b.current().ytdlp).toBe(exe)
    expect(s.lastUpdateCheck).toBeGreaterThan(0)
    expect(seen).toContain('updating')
    // Nothing half-made is left: no zip, no scratch folder.
    expect(readdirSync(join(user, 'bin')).filter((n) => n !== 'state.json').sort()).toEqual([`yt-dlp-${version}`])

    // Again: up to date, nothing downloaded.
    const before = requests.filter((r) => r.endsWith('.zip')).length
    const again = await b.update({ ...DEFAULT_SETTINGS })
    expect(again.error).toBeUndefined()
    expect(requests.filter((r) => r.endsWith('.zip')).length).toBe(before)

    // The next start picks the newest build that runs: the installed one over the (older) bundled one.
    const next = make(user, bundled)
    expect((await next.init()).components.find((c) => c.name === 'yt-dlp')).toMatchObject({ version, source: 'downloaded', path: exe })
  }, 180_000)

  it('a release that does not take Yakala’s plugin is not installed, one that takes it is', async () => {
    const bundled = join(oldBundle('upd-plugin'), 'bin')
    linkBundledYtDlp(bundled)
    writeFileSync(join(bundled, 'manifest.json'), JSON.stringify({ 'yt-dlp': { version: '2020.01.01', dir: 'yt-dlp' } }))
    const plugin = join(bundled, '..', 'plugins', 'yakala', 'yt_dlp_plugins', 'postprocessor', 'yakala.py')
    mkdirSync(dirname(plugin), { recursive: true })
    const good = readFileSync(join(BUNDLED_BIN, '..', 'plugins', 'yakala', 'yt_dlp_plugins', 'postprocessor', 'yakala.py'), 'utf8')
    const user = fresh('upd-plugin-user')
    const b = make(user, bundled)
    // Without the file yt-dlp would not know the name that it is given.
    expect(b.commonArgs().plugins).toBeUndefined()
    vi.stubEnv('YTDLP_NO_PLUGINS', '1')
    try {
      // As after a change in yt-dlp.
      writeFileSync(plugin, good.replace('from yt_dlp.utils import DownloadCancelled', 'from yt_dlp.utils import DownloadCancelledV2'))
      expect(b.commonArgs().plugins).toBe(join(bundled, '..', 'plugins'))
      await b.init()
      const s = await b.update({ ...DEFAULT_SETTINGS })
      expect(s.error?.message).toMatch(/does not take Yakala's plugin/)
      expect(s.components.find((c) => c.name === 'yt-dlp')).toMatchObject({ version: '2020.01.01', source: 'bundled' })
      expect(readdirSync(join(user, 'bin')).filter((n) => n !== 'state.json')).toEqual([])

      writeFileSync(plugin, good)
      expect((await b.update({ ...DEFAULT_SETTINGS })).components.find((c) => c.name === 'yt-dlp')).toMatchObject({ ok: true, version, source: 'downloaded' })
    } finally {
      vi.unstubAllEnvs()
    }
  }, 180_000)

  it('builds that do not start are passed over and removed when nothing uses them; the one-file copy of earlier versions goes too', async () => {
    const user = fresh('upd-2')
    const bundled = oldBundle('upd-2-res')
    // Newer than the bundled build, but their exe does not start (a broken or quarantined update).
    for (const v of ['2099.01.01', '2021.01.01']) {
      mkdirSync(join(user, 'bin', `yt-dlp-${v}`, '_internal'), { recursive: true })
      writeFileSync(join(user, 'bin', `yt-dlp-${v}`, 'yt-dlp.exe'), 'not a program')
      writeFileSync(join(user, 'bin', `yt-dlp-${v}`, '_internal', 'python314.dll'), 'x')
    }
    writeFileSync(join(user, 'bin', 'yt-dlp.exe'), 'the copy an earlier version kept here')
    const s = await make(user, bundled).init()
    expect(s.components.find((c) => c.name === 'yt-dlp')).toMatchObject({ ok: true, source: 'bundled', version: '2020.01.01', path: join(bundled, 'yt-dlp', 'yt-dlp.exe') })
    expect(readdirSync(join(user, 'bin')).filter((n) => /yt-dlp/.test(n))).toEqual([])
  }, 120_000)

  it('the one-file copy an earlier version kept (say, a nightly) is never silently downgraded: newer than the bundled build, it is used', async () => {
    const user = fresh('upd-legacy')
    const bundled = oldBundle('upd-legacy-res')
    mkdirSync(join(user, 'bin'), { recursive: true })
    // Stands in for that copy: an exe that starts and reports a newer version than the bundled build claims.
    copyFileSync(bundledYtDlp() as string, join(user, 'bin', 'yt-dlp.exe'))
    symlinkSync(join(dirname(bundledYtDlp() as string), '_internal'), join(user, 'bin', '_internal'), 'junction')
    const s = await make(user, bundled).init()
    expect(s.components.find((c) => c.name === 'yt-dlp')).toMatchObject({ ok: true, version, path: join(user, 'bin', 'yt-dlp.exe') })
    expect(existsSync(join(user, 'bin', 'yt-dlp.exe'))).toBe(true)
  }, 120_000)

  it('a zip that does not match SHA2-256SUMS, or no checksum for it, installs nothing', async () => {
    const good = sums
    for (const bad of [`${'1'.repeat(64)}  yt-dlp_win.zip\n`, `${'0'.repeat(64)}  yt-dlp.exe\n`]) {
      sums = bad
      const user = fresh('upd-3')
      const b = make(user, oldBundle('upd-3-res'))
      await b.init()
      const s = await b.update({ ...DEFAULT_SETTINGS })
      expect(s.error?.message).toMatch(/yt-dlp update failed: .*(SHA-256 mismatch|lists no yt-dlp_win\.zip)/)
      expect(s.components.find((c) => c.name === 'yt-dlp')).toMatchObject({ version: '2020.01.01', source: 'bundled' })
      expect(readdirSync(join(user, 'bin')).filter((n) => n !== 'state.json')).toEqual([])
      expect(s.lastUpdateCheck).toBeUndefined()
    }
    sums = good
  }, 120_000)
})

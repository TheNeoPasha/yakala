/**
 * engines.lock.json and scripts/fetch-binaries.mjs: the engines the installer ships are exactly the
 * pinned builds. Against a local "release" server with small archives: install, verify, a tampered
 * file is found and replaced, a tampered download is refused and changes nothing, stale engine files
 * go, and present files that match are never downloaded again.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
// @ts-expect-error plain JavaScript module of the build scripts (no types)
import * as E from '../../scripts/lib/engines.mjs'
import { BUNDLED_BIN, ROOT } from './helpers/media'

/* eslint-disable @typescript-eslint/no-explicit-any */
const L = E as any
const TMP = join(ROOT, 'test-output', 'engine-unit-lock')
const SCRIPT = join(ROOT, 'scripts', 'fetch-binaries.mjs')
afterAll(() => rmSync(TMP, { recursive: true, force: true }))
const fresh = (name: string): string => {
  const d = join(TMP, name)
  rmSync(d, { recursive: true, force: true })
  mkdirSync(d, { recursive: true })
  return d
}
const sha = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex')

describe('the committed lock', () => {
  const lock = L.readLock()

  it('is well formed and names the official releases only', () => {
    const e = lock.engines
    expect(e['yt-dlp'].asset.url).toBe(`https://github.com/yt-dlp/yt-dlp/releases/download/${e['yt-dlp'].tag}/yt-dlp_win.zip`)
    expect(e['yt-dlp'].checksums).toBe(`https://github.com/yt-dlp/yt-dlp/releases/download/${e['yt-dlp'].tag}/SHA2-256SUMS`)
    expect(e.ffmpeg.asset.url).toMatch(new RegExp(`^https://github\\.com/yt-dlp/FFmpeg-Builds/releases/download/${e.ffmpeg.buildTag}/ffmpeg-${e.ffmpeg.version}-win64-gpl-shared\\.zip$`))
    expect(e.ffmpeg.checksums).toBe(`https://github.com/yt-dlp/FFmpeg-Builds/releases/download/${e.ffmpeg.buildTag}/checksums.sha256`)
    expect(e.deno.asset.url).toBe(`https://github.com/denoland/deno/releases/download/${e.deno.tag}/deno-x86_64-pc-windows-msvc.zip`)
    expect(JSON.stringify(lock)).not.toMatch(/releases\/download\/latest\//)
  })

  it('yt-dlp: a stable release that solves YouTube’s current challenge (2026.11.23 or newer), as its one-folder build', () => {
    const y = lock.engines['yt-dlp']
    expect(y.version >= '2026.11.23').toBe(true)
    expect(y.install).toEqual({ layout: 'folder', dir: 'yt-dlp' })
    expect(Object.keys(y.files)).toContain('yt-dlp.exe')
    expect(Object.keys(y.files).some((f) => /^_internal\/python3\d+\.dll$/.test(f))).toBe(true)
  })

  it('FFmpeg: a month-end build (upstream keeps those), with its FFmpeg and build-scripts commits', () => {
    const f = lock.engines.ffmpeg
    const [, y, m, d] = /^autobuild-(\d{4})-(\d{2})-(\d{2})/.exec(f.buildTag) as RegExpExecArray
    expect(Number(d)).toBeGreaterThanOrEqual(27)
    expect(new Date(Date.UTC(Number(y), Number(m) - 1, Number(d) + 1)).getUTCDate()).toBeLessThanOrEqual(4) // the last days of a month
    expect(f.commit).toMatch(/^[0-9a-f]{40}$/)
    expect(f.commit.startsWith(/-g([0-9a-f]+)$/.exec(f.version)![1])).toBe(true)
    expect(f.buildCommit).toMatch(/^[0-9a-f]{40}$/)
    expect(f.versionLine).toContain(f.version)
    expect(Object.keys(f.files)).toEqual(expect.arrayContaining(['ffmpeg.exe', 'ffprobe.exe']))
    expect(Object.keys(f.files)).not.toContain('ffplay.exe')
  })

  it('resources/bin, when it is there, is exactly the lock (run `npm run fetch-bin` otherwise)', async () => {
    if (!existsSync(join(BUNDLED_BIN, 'manifest.json'))) return
    expect(await L.verifyBin(lock, BUNDLED_BIN), 'resources/bin differs from engines.lock.json: run `npm run fetch-bin`').toEqual([])
  }, 120_000)
})

describe('pickMonthEnd', () => {
  const tags = ['autobuild-2026-11-27-22-48', 'autobuild-2026-11-26-23-02', 'autobuild-2026-10-31-18-18', 'autobuild-2026-10-30-18-00', 'autobuild-2026-09-30-18-57', 'latest']
  it('the last build of the newest month that is over', () => {
    expect(L.pickMonthEnd(tags, new Date('2026-11-28T12:00:00Z'))).toBe('autobuild-2026-10-31-18-18')
    expect(L.pickMonthEnd(tags, new Date('2026-12-01T00:00:00Z'))).toBe('autobuild-2026-11-27-22-48')
    expect(L.pickMonthEnd(['latest'], new Date())).toBeUndefined()
  })
})

/* ------------------------------------------------------------------------------------ */
/* install / verify against a local release                                               */
/* ------------------------------------------------------------------------------------ */

const TAG = 'autobuild-2026-10-31-18-18'
const tar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
const zipOf = (dir: string, entries: string[], out: string): Buffer => {
  execFileSync(tar, ['-a', '-c', '-f', out, '-C', dir, ...entries], { windowsHide: true })
  return readFileSync(out)
}

describe('fetch-binaries against a local release', () => {
  let server: Server
  let url = ''
  const served = new Map<string, Buffer>()
  const hits: string[] = []
  let lock: any
  let lockFile = ''
  const content = {
    'yt-dlp.exe': 'yt-dlp one-folder exe',
    '_internal/python314.dll': 'python',
    '_internal/yt_dlp_ejs/yt/solver/lib.min.js': 'solver',
    'ffmpeg.exe': 'ffmpeg exe',
    'ffprobe.exe': 'ffprobe exe',
    'avcodec-63.dll': 'avcodec',
    'deno.exe': 'deno exe'
  }

  beforeAll(async () => {
    const src = fresh('src')
    for (const rel of ['yt-dlp.exe', '_internal/python314.dll', '_internal/yt_dlp_ejs/yt/solver/lib.min.js']) {
      mkdirSync(join(src, 'yt', ...rel.split('/').slice(0, -1)), { recursive: true })
      writeFileSync(join(src, 'yt', ...rel.split('/')), content[rel as keyof typeof content])
    }
    mkdirSync(join(src, 'ff', 'ffmpeg-N-1-gabcdef1-win64-gpl-shared', 'bin'), { recursive: true })
    mkdirSync(join(src, 'ff', 'ffmpeg-N-1-gabcdef1-win64-gpl-shared', 'doc'), { recursive: true })
    for (const f of ['ffmpeg.exe', 'ffprobe.exe', 'avcodec-63.dll']) writeFileSync(join(src, 'ff', 'ffmpeg-N-1-gabcdef1-win64-gpl-shared', 'bin', f), content[f as keyof typeof content])
    writeFileSync(join(src, 'ff', 'ffmpeg-N-1-gabcdef1-win64-gpl-shared', 'bin', 'ffplay.exe'), 'not shipped')
    writeFileSync(join(src, 'ff', 'ffmpeg-N-1-gabcdef1-win64-gpl-shared', 'doc', 'x.html'), 'doc')
    mkdirSync(join(src, 'deno'), { recursive: true })
    writeFileSync(join(src, 'deno', 'deno.exe'), content['deno.exe'])
    const yt = zipOf(join(src, 'yt'), ['yt-dlp.exe', '_internal'], join(src, 'yt.zip'))
    const ff = zipOf(join(src, 'ff'), ['ffmpeg-N-1-gabcdef1-win64-gpl-shared'], join(src, 'ff.zip'))
    const dn = zipOf(join(src, 'deno'), ['deno.exe'], join(src, 'deno.zip'))

    server = createServer((req, res) => {
      const p = new URL(req.url ?? '/', 'http://x').pathname
      hits.push(p)
      const body = served.get(p)
      if (!body) {
        res.writeHead(404)
        res.end()
        return
      }
      res.writeHead(200, { 'content-length': body.length })
      res.end(body)
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    served.set('/yt/2026.11.23/yt-dlp_win.zip', yt)
    served.set(`/ff/releases/download/${TAG}/ffmpeg-N-1-gabcdef1-win64-gpl-shared.zip`, ff)
    served.set('/deno/v2.9.8/deno-x86_64-pc-windows-msvc.zip', dn)
    const files = (names: string[]) => Object.fromEntries(names.map((n) => [n, { size: Buffer.byteLength(content[n as keyof typeof content]), sha256: sha(content[n as keyof typeof content]) }]))
    lock = L.parseLock({
      lockVersion: 1,
      engines: {
        'yt-dlp': {
          version: '2026.11.23',
          tag: '2026.11.23',
          release: `${url}/yt/2026.11.23`,
          asset: { url: `${url}/yt/2026.11.23/yt-dlp_win.zip`, size: yt.length, sha256: sha(yt) },
          checksums: `${url}/yt/2026.11.23/SHA2-256SUMS`,
          install: { layout: 'folder', dir: 'yt-dlp' },
          versionLine: '2026.11.23',
          files: files(['yt-dlp.exe', '_internal/python314.dll', '_internal/yt_dlp_ejs/yt/solver/lib.min.js'])
        },
        ffmpeg: {
          version: 'N-1-gabcdef1',
          versionLine: 'ffmpeg version N-1-gabcdef1-20261031 Copyright (c) 2000-2026 the FFmpeg developers',
          ffprobeVersionLine: 'ffprobe version N-1-gabcdef1-20261031',
          commit: 'abcdef1'.padEnd(40, '0'),
          buildTag: TAG,
          buildCommit: '1'.repeat(40),
          release: `${url}/ff/releases/tag/${TAG}`,
          asset: { url: `${url}/ff/releases/download/${TAG}/ffmpeg-N-1-gabcdef1-win64-gpl-shared.zip`, size: ff.length, sha256: sha(ff) },
          checksums: `${url}/ff/releases/download/${TAG}/checksums.sha256`,
          install: { layout: 'flat', from: 'bin' },
          files: files(['ffmpeg.exe', 'ffprobe.exe', 'avcodec-63.dll'])
        },
        deno: {
          version: '2.9.8',
          tag: 'v2.9.8',
          release: `${url}/deno/v2.9.8`,
          asset: { url: `${url}/deno/v2.9.8/deno-x86_64-pc-windows-msvc.zip`, size: dn.length, sha256: sha(dn) },
          checksums: `${url}/deno/v2.9.8/deno-x86_64-pc-windows-msvc.zip.sha256sum`,
          install: { layout: 'flat' },
          versionLine: 'deno 2.9.8 (stable, release, x86_64-pc-windows-msvc)',
          files: files(['deno.exe'])
        }
      }
    })
    lockFile = join(TMP, 'test.lock.json')
    writeFileSync(lockFile, L.formatLock(lock))
  }, 60_000)
  afterAll(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())))

  const verifyCli = (bin: string): { code: number; out: string } => {
    try {
      const out = execFileSync(process.execPath, [SCRIPT, '--verify', `--dir=${bin}`, `--lock=${lockFile}`], { encoding: 'utf8', stdio: 'pipe' })
      return { code: 0, out }
    } catch (e) {
      const err = e as { status: number; stdout: string; stderr: string }
      return { code: err.status, out: `${err.stdout}${err.stderr}` }
    }
  }

  it('installs exactly the lock, writes manifest.json in the shape the app and the licence script read', async () => {
    const bin = fresh('bin-install')
    // what an earlier version left: the one-file yt-dlp.exe, a DLL of another FFmpeg build, ffplay
    for (const f of ['yt-dlp.exe', 'avcodec-62.dll', 'ffplay.exe']) writeFileSync(join(bin, f), 'old')
    const changed = await L.installLock(lock, bin, {})
    expect([...changed].sort()).toEqual(['deno', 'ffmpeg', 'yt-dlp'])
    expect(readdirSync(bin).sort()).toEqual(['avcodec-63.dll', 'deno.exe', 'ffmpeg.exe', 'ffprobe.exe', 'manifest.json', 'yt-dlp'])
    expect(readFileSync(join(bin, 'yt-dlp', '_internal', 'yt_dlp_ejs', 'yt', 'solver', 'lib.min.js'), 'utf8')).toBe('solver')
    expect(await L.verifyBin(lock, bin)).toEqual([])
    const m = JSON.parse(readFileSync(join(bin, 'manifest.json'), 'utf8'))
    expect(m['yt-dlp']).toMatchObject({ version: '2026.11.23', tag: '2026.11.23', dir: 'yt-dlp', sha256: lock.engines['yt-dlp'].asset.sha256 })
    expect(m.ffmpeg).toMatchObject({ version: lock.engines.ffmpeg.versionLine, verified: true, buildTag: TAG, files: ['avcodec-63.dll', 'ffmpeg.exe', 'ffprobe.exe'] })
    expect(m.ffprobe.version).toBe(lock.engines.ffmpeg.ffprobeVersionLine)
    expect(m.deno).toMatchObject({ tag: 'v2.9.8', version: lock.engines.deno.versionLine })
    expect(verifyCli(bin)).toMatchObject({ code: 0 })

    // Run again: every file matches, nothing is downloaded.
    const before = hits.length
    expect([...(await L.installLock(lock, bin, {}))]).toEqual([])
    expect(hits.length).toBe(before)
  })

  it('a tampered file is found by --verify (exit 1), and the next install replaces that engine only', async () => {
    const bin = fresh('bin-tamper')
    await L.installLock(lock, bin, {})
    writeFileSync(join(bin, 'ffmpeg.exe'), 'ffmpeg exf') // same size, other bytes
    writeFileSync(join(bin, 'yt-dlp', '_internal', 'evil.pyd'), 'not locked')
    expect(await L.verifyBin(lock, bin)).toEqual(['ffmpeg.exe: SHA-256 differs from the lock', 'yt-dlp/_internal/evil.pyd: not in the lock'])
    const cli = verifyCli(bin)
    expect(cli.code).toBe(1)
    expect(cli.out).toMatch(/ffmpeg\.exe: SHA-256 differs from the lock/)
    expect(cli.out).toMatch(/npm run fetch-bin/)
    const before = hits.length
    expect([...(await L.installLock(lock, bin, {}))]).toEqual(['ffmpeg'])
    expect(hits.slice(before)).toEqual([`/ff/releases/download/${TAG}/ffmpeg-N-1-gabcdef1-win64-gpl-shared.zip`])
    expect(await L.verifyBin(lock, bin)).toEqual([])
  })

  it('a download that does not match the lock is refused and changes nothing', async () => {
    const bin = fresh('bin-refuse')
    await L.installLock(lock, bin, {})
    writeFileSync(join(bin, 'deno.exe'), 'deno exe, but changed') // makes the install fetch deno again
    const path = '/deno/v2.9.8/deno-x86_64-pc-windows-msvc.zip'
    const good = served.get(path) as Buffer
    const bad = Buffer.from(good)
    bad[bad.length - 30] ^= 0xff
    served.set(path, bad)
    try {
      await expect(L.installLock(lock, bin, {})).rejects.toThrow(/deno 2\.9\.8: SHA-256 [0-9a-f]{64}, locked [0-9a-f]{64}/)
      expect(readFileSync(join(bin, 'deno.exe'), 'utf8')).toBe('deno exe, but changed') // untouched
      expect(readdirSync(bin).filter((f) => f.startsWith('.fetch-') || f.endsWith('.tmp'))).toEqual([])
    } finally {
      served.set(path, good)
    }
    expect([...(await L.installLock(lock, bin, {}))]).toEqual(['deno'])
  })

  it('an archive whose files are not the locked ones is refused, whatever its own checksum says', async () => {
    const bin = fresh('bin-files')
    const wrong = L.parseLock({ ...lock, engines: { ...lock.engines, deno: { ...lock.engines.deno, files: { 'deno.exe': { size: 8, sha256: 'a'.repeat(64) } } } } })
    await expect(L.installLock(wrong, bin, { only: ['deno'] })).rejects.toThrow(/deno: SHA-256 of deno\.exe differs from the lock/)
    expect(existsSync(join(bin, 'deno.exe'))).toBe(false)
  })

  it('refuses malformed locks: a moving tag, zip and checksums of different releases, bad hashes, unsafe paths', () => {
    const base = JSON.parse(L.formatLock(lock))
    const variant = (fn: (l: any) => void): any => {
      const l = JSON.parse(JSON.stringify(base))
      fn(l)
      return l
    }
    const bad: Array<[string, any]> = [
      ['latest', variant((l) => (l.engines.ffmpeg.buildTag = 'latest'))],
      ['checksums of another release', variant((l) => (l.engines.ffmpeg.checksums = l.engines.ffmpeg.checksums.replace(TAG, 'autobuild-2026-09-30-18-57')))],
      ['short sha', variant((l) => (l.engines.deno.asset.sha256 = 'abc'))],
      ['no commit', variant((l) => delete l.engines.ffmpeg.commit)],
      ['climbing path', variant((l) => (l.engines['yt-dlp'].files['../evil.dll'] = { size: 1, sha256: 'a'.repeat(64) }))],
      ['folder in a flat engine', variant((l) => (l.engines.deno.files['x/deno.dll'] = { size: 1, sha256: 'a'.repeat(64) }))],
      ['a file of two engines', variant((l) => (l.engines.deno.files['ffmpeg.exe'] = l.engines.ffmpeg.files['ffmpeg.exe']))],
      ['an engine missing', variant((l) => delete l.engines.deno)]
    ]
    for (const [what, l] of bad) expect(() => L.parseLock(l), what).toThrow(/engines\.lock\.json/)
  })
})

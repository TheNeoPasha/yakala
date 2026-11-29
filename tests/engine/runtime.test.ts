/**
 * Sweeping yt-dlp's PyInstaller runtime folders must never touch the folder of a yt-dlp that is
 * still running (another app instance can share the same TMP). Seen for real on 2026-11-06: a
 * running YouTube download lost `_MEIxxxx\yt_dlp_ejs\yt\solver\lib.min.js` and failed, because the
 * old sweep deleted every file it could while the DLLs stayed locked.
 */
import { afterAll, describe, expect, it } from 'vitest'
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { dirname, join } from 'node:path'
import { buildInUse, sweepRuntimeDirs } from '../../src/main/engine/binaries/runtime'
import { killTree, run } from '../../src/main/engine/ytdlp/run'
import { BUNDLED_BIN, bundledYtDlp, ROOT } from './helpers/media'

const BASE = join(ROOT, 'test-output', 'engine-unit-runtime')
/** A one-file yt-dlp.exe (resources of earlier versions); the one-folder build never unpacks into TMP. */
const YTDLP = join(BUNDLED_BIN, 'yt-dlp.exe')
const ONEDIR = bundledYtDlp()?.endsWith(join('yt-dlp', 'yt-dlp.exe')) ? bundledYtDlp() : undefined
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
afterAll(() => rmSync(BASE, { recursive: true, force: true }))

function makeLeftovers(dir: string, names: string[]): void {
  rmSync(dir, { recursive: true, force: true })
  for (const d of names) {
    mkdirSync(join(dir, d, 'yt_dlp_ejs'), { recursive: true })
    writeFileSync(join(dir, d, 'python314.dll'), 'x')
    writeFileSync(join(dir, d, 'yt_dlp_ejs', 'lib.min.js'), 'x')
  }
}

describe('sweepRuntimeDirs', () => {
  it('removes stale _MEI / tmp leftovers and half-deleted folders, nothing else', async () => {
    const dir = join(BASE, 'stale')
    makeLeftovers(dir, ['_MEI12345', '_MEI777', 'tmpab12cd', '_MEI999.del-0123abcd', 'keep-me'])
    writeFileSync(join(dir, 'tmpfile.tmp'), 'x')
    writeFileSync(join(dir, 'notes.txt'), 'x')
    const removed = await sweepRuntimeDirs(dir, { minAgeMs: 0 })
    expect(removed.sort()).toEqual(['_MEI12345', '_MEI777', 'tmpab12cd', 'tmpfile.tmp'])
    expect(readdirSync(dir).sort()).toEqual(['keep-me', 'notes.txt'])
  })

  it('leaves young folders alone (a yt-dlp may be unpacking into them right now)', async () => {
    const dir = join(BASE, 'young')
    makeLeftovers(dir, ['_MEI4242'])
    expect(await sweepRuntimeDirs(dir)).toEqual([])
    expect(existsSync(join(dir, '_MEI4242', 'yt_dlp_ejs', 'lib.min.js'))).toBe(true)
    expect(await sweepRuntimeDirs(dir, { now: Date.now() + 10 * 60_000 })).toEqual(['_MEI4242'])
  })

  it('a missing folder is fine', async () => {
    expect(await sweepRuntimeDirs(join(BASE, 'nope'))).toEqual([])
  })

  it.runIf(process.platform === 'win32' && existsSync(YTDLP))(
    'the runtime folder of a RUNNING yt-dlp survives the sweep untouched; once it is killed, the sweep removes it',
    async () => {
      const tmp = join(BASE, 'live')
      rmSync(tmp, { recursive: true, force: true })
      mkdirSync(tmp, { recursive: true })
      // a local server that accepts and never answers keeps yt-dlp alive (offline, deterministic)
      const sockets: Socket[] = []
      const server = createServer((s) => {
        s.on('error', () => {})
        sockets.push(s)
      })
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
      const port = (server.address() as { port: number }).port
      const h = run({
        exe: YTDLP,
        args: ['--ignore-config', '--no-plugin-dirs', '--no-update', '--socket-timeout', '60', '-J', `http://127.0.0.1:${port}/video`],
        env: { ...process.env, TMP: tmp, TEMP: tmp },
        timeoutMs: 90_000
      })
      try {
        for (let i = 0; i < 80 && !sockets.length; i++) await sleep(250) // it is running once it connects
        expect(sockets.length).toBeGreaterThan(0)
        const mei = readdirSync(tmp).filter((n) => n.startsWith('_MEI'))
        expect(mei.length).toBe(1)
        const before = readdirSync(join(tmp, mei[0]), { recursive: true }).length
        expect(await sweepRuntimeDirs(tmp, { minAgeMs: 0 })).toEqual([])
        // not a single file of the running process' folder was deleted
        expect(readdirSync(join(tmp, mei[0]), { recursive: true }).length).toBe(before)
        await h.kill()
        await h.done
        let removed: string[] = []
        for (let i = 0; i < 20 && !removed.length; i++) {
          removed = await sweepRuntimeDirs(tmp, { minAgeMs: 0 }) // Windows may need a moment to unmap the DLLs
          if (!removed.length) await sleep(250)
        }
        expect(removed).toEqual(mei)
        expect(readdirSync(tmp)).toEqual([])
      } finally {
        await killTree(h.pid)
        for (const s of sockets) s.destroy()
        server.close()
      }
    },
    120_000
  )

  it.runIf(process.platform === 'win32' && !!ONEDIR)(
    'a one-folder build is "in use" while a yt-dlp runs from it, so the updater never removes it under a download',
    async () => {
      // A copy: the check deletes the interpreter of a build nothing uses (it is about to be removed).
      const build = join(BASE, 'build-copy')
      rmSync(build, { recursive: true, force: true })
      cpSync(dirname(ONEDIR as string), build, { recursive: true })
      const sockets: Socket[] = []
      const server = createServer((s) => {
        s.on('error', () => {})
        sockets.push(s)
      })
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
      const port = (server.address() as { port: number }).port
      const h = run({ exe: join(build, 'yt-dlp.exe'), args: ['--ignore-config', '--no-update', '--socket-timeout', '60', '-J', `http://127.0.0.1:${port}/video`], timeoutMs: 90_000 })
      try {
        for (let i = 0; i < 80 && !sockets.length; i++) await sleep(250)
        expect(sockets.length).toBeGreaterThan(0)
        expect(await buildInUse(build)).toBe(true)
        expect(readdirSync(join(build, '_internal')).some((n) => /^python3\d+\.dll$/i.test(n))).toBe(true) // untouched
        await h.kill()
        await h.done
        let free = false
        for (let i = 0; i < 20 && !free; i++) {
          free = !(await buildInUse(build)) // Windows may need a moment to unmap the DLLs
          if (!free) await sleep(250)
        }
        expect(free).toBe(true)
      } finally {
        await killTree(h.pid)
        for (const s of sockets) s.destroy()
        server.close()
        rmSync(build, { recursive: true, force: true })
      }
    },
    120_000
  )
})

/**
 * What a run may print and use (a page of a few hundred bytes can list millions of parts), where it runs, and
 * which programs of Windows are used: run.ts, locate.ts. `node` stands in for yt-dlp; the real one, where it is
 * there, gets the hostile page.
 */
import { spawn } from 'node:child_process'
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { findOnPath } from '../../src/main/engine/binaries/locate'
import { createEngineWith } from '../../src/main/engine/ytdlp/facade'
import { killTree, memoryOf, run } from '../../src/main/engine/ytdlp/run'
import { system32 } from '../../src/main/util/system32'
import { fakeHttpEngine, settings, testLog } from './helpers/engine'
import { BUNDLED_BIN, haveBinaries, ROOT } from './helpers/media'

const NODE = process.execPath
const MiB = 1024 * 1024
const TMP = join(ROOT, 'test-output', `engine-run-limits-${process.pid}`)
const windows = process.platform === 'win32'
const js = (code: string): string[] => ['-e', code]
beforeAll(() => mkdirSync(TMP, { recursive: true }))
afterAll(() => rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))

describe('a run that prints too much', () => {
  it('is stopped, and what it printed is not kept', async () => {
    const t0 = Date.now()
    const r = await run({ exe: NODE, args: js("const b = 'x'.repeat(1 << 16); const f = () => process.stdout.write(b, f); f()"), collectStdout: true, maxStdoutBytes: 2 * MiB, timeoutMs: 30_000 }).done
    expect(r).toMatchObject({ tooMuch: 'output', killed: true, timedOut: false })
    expect(r.stdout.length).toBeLessThan(MiB)
    expect(Date.now() - t0).toBeLessThan(20_000)
  })
  it('below the limit nothing changes', async () => {
    const r = await run({ exe: NODE, args: js("process.stdout.write('x'.repeat(1000))"), collectStdout: true, maxStdoutBytes: 1000 }).done
    expect(r.tooMuch).toBeUndefined()
    expect(r.stdout).toHaveLength(1000)
  })
  it('a listener that throws does not keep the run open for ever', async () => {
    const h = run({
      exe: NODE,
      args: js("process.stdout.write('last words without a line end')"),
      onStdoutLine: () => {
        throw new Error('too long')
      }
    })
    await expect(h.done).rejects.toThrow('too long')
  })
})

describe.skipIf(!windows)('a run that uses too much memory', () => {
  const eat = js("const keep = []; setInterval(() => keep.push(Buffer.alloc(40 << 20, 1)), 60)")
  it('is stopped', async () => {
    const r = await run({ exe: NODE, args: eat, memoryLimit: { bytes: 300 * MiB, firstMs: 100, everyMs: 100 }, timeoutMs: 40_000 }).done
    expect(r).toMatchObject({ tooMuch: 'memory', killed: true, timedOut: false })
  })
  it('is not looked at once the bytes flow', async () => {
    let looks = 0
    const r = await run({
      exe: NODE,
      args: eat,
      memoryLimit: {
        bytes: 1,
        firstMs: 50,
        everyMs: 50,
        watch: () => {
          looks++
          return false
        }
      },
      timeoutMs: 1200
    }).done
    expect(r).toMatchObject({ timedOut: true })
    expect(r.tooMuch).toBeUndefined()
    expect(looks).toBe(1)
  })
  it('memoryOf: this process, about as Node sees it; nothing for one that is gone', async () => {
    const mine = (await memoryOf(process.pid))!
    expect(Math.abs(mine - process.memoryUsage.rss())).toBeLessThan(200 * MiB)
    expect(await memoryOf(4_000_000)).toBeUndefined()
  })
})

describe('where a run runs', () => {
  it('in the folder of its program, whatever folder Yakala was started in', async () => {
    const r = await run({ exe: NODE, args: js('process.stdout.write(process.cwd())'), collectStdout: true }).done
    expect(r.stdout.toLowerCase()).toBe(dirname(NODE).toLowerCase())
    const there = await run({ exe: NODE, args: js('process.stdout.write(process.cwd())'), collectStdout: true, cwd: TMP }).done
    expect(there.stdout.toLowerCase()).toBe(TMP.toLowerCase())
  })
})

describe.skipIf(!windows)('programs of Windows, with others of the same name in the way', () => {
  /** A copy of node.exe that calls itself taskkill.exe: given taskkill's arguments it does nothing. */
  const planted = join(TMP, 'planted')
  beforeAll(() => {
    mkdirSync(planted, { recursive: true })
    copyFileSync(NODE, join(planted, 'taskkill.exe'))
  })
  const ended = async (): Promise<boolean> => {
    const victim = spawn(NODE, js('setTimeout(() => {}, 30000)'), { stdio: 'ignore', windowsHide: true })
    const gone = new Promise<boolean>((r) => victim.once('exit', () => r(true)))
    await new Promise((r) => victim.once('spawn', r))
    await killTree(victim.pid)
    const ok = await Promise.race([gone, new Promise<boolean>((r) => setTimeout(() => r(false), 3000))])
    victim.kill()
    return ok
  }
  it('one first on PATH is not the one that runs', async () => {
    const path = process.env.PATH
    process.env.PATH = `${planted};${path}`
    try {
      expect(await ended()).toBe(true)
    } finally {
      process.env.PATH = path
    }
  })
  it('system32() is a full path', () => {
    expect(system32('taskkill.exe')).toMatch(/^[a-z]:\\.+\\system32\\taskkill\.exe$/i)
  })
  it('PATH: only full local folders are looked into', () => {
    writeFileSync(join(planted, 'ffmpeg.exe'), 'x')
    const here = process.cwd()
    expect(findOnPath('ffmpeg.exe', planted)).toBe(join(planted, 'ffmpeg.exe'))
    expect(findOnPath('ffmpeg.exe', `"${planted}"`)).toBe(join(planted, 'ffmpeg.exe'))
    // The same folder, named from the current one, without its drive, or through the network.
    const relative = planted.slice(here.length + 1)
    for (const entry of [relative, `.\\${relative}`, planted.slice(2), `\\\\localhost\\${planted[0]}$${planted.slice(2)}`, '.', ''])
      expect(findOnPath('ffmpeg.exe', entry), entry).toBeUndefined()
  })
})

describe.skipIf(!haveBinaries())('the real yt-dlp', () => {
  it('a DASH page of 800 bytes with millions of parts is given up, quickly and politely', async () => {
    const name = 'a'.repeat(300)
    const mpd = `<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT3000000S"><Period><AdaptationSet mimeType="video/mp4"><Representation id="v" bandwidth="1" codecs="avc1.4d401e" width="640" height="360"><SegmentTemplate timescale="1" duration="1" media="${name}$Number$.m4s" initialization="i.mp4"/></Representation></AdaptationSet></Period></MPD>`
    const site = createServer((_q, r) => void r.writeHead(200, { 'content-type': 'application/dash+xml' }).end(mpd))
    await new Promise<void>((r) => site.listen(0, '127.0.0.1', r))
    const engine = createEngineWith({ userDataDir: join(TMP, 'user'), bundledBinDir: BUNDLED_BIN, tempDir: join(TMP, 'tmp'), log: testLog }, { httpEngine: fakeHttpEngine() })
    await engine.init(() => {})
    const t0 = Date.now()
    const r = await engine.probe({ url: `http://127.0.0.1:${(site.address() as AddressInfo).port}/x.mpd`, force: 'media' }, settings())
    expect(r).toMatchObject({ type: 'error', error: { code: 'unsupported', message: expect.stringMatching(/too many parts/) } })
    expect(Date.now() - t0).toBeLessThan(40_000)
    await engine.dispose()
    site.close()
  }, 90_000)
})

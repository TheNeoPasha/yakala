/**
 * The yt-dlp side of "the local API never gets a program" (filetypes.ts; the HTTP engine's side is in
 * tests/http/download.test.ts). yt-dlp keeps to its own list of safe extensions, so the real binary
 * cannot be made to write one here (see e2e-offline.test.ts); this guard is the second line. A stand-in
 * for the yt-dlp process says what yt-dlp would say and writes what yt-dlp would write.
 */
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunHandle, RunOptions, RunResult } from '../../src/main/engine/ytdlp/run'

/** What the stand-in does: the lines it prints and the file it leaves behind ([base] = the output base). */
const script: { lines: string[]; file?: string } = { lines: [] }
const calls: { killed: number; spawned: number } = { killed: 0, spawned: 0 }

vi.mock('../../src/main/engine/ytdlp/run', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/main/engine/ytdlp/run')>()
  return {
    ...real,
    run(opts: RunOptions): RunHandle {
      calls.spawned++
      // "-o <dir>\<base>.%(ext)s": where yt-dlp would write.
      const out = opts.args[opts.args.indexOf('-o') + 1] ?? ''
      const base = out.replace(/\.%\(ext\)s$/, '')
      let finish!: (r: RunResult) => void
      const done = new Promise<RunResult>((r) => (finish = r))
      let killed = false
      const result = (code: number | null): RunResult => ({ code, signal: null, stdout: '', stderrTail: [], timedOut: false, aborted: false, killed, durationMs: 5 })
      setTimeout(() => {
        for (const line of script.lines) {
          if (killed) return
          opts.onStdoutLine?.(line.replace('[base]', base.replace(/\\/g, '\\\\')))
        }
        if (killed) return
        if (script.file) writeFileSync(script.file.replace('[base]', base), 'not really a video')
        finish(result(0))
      }, 5)
      return {
        pid: undefined,
        done,
        async kill() {
          calls.killed++
          killed = true
          finish(result(null))
        }
      }
    }
  }
})

const { createMediaTask } = await import('../../src/main/engine/ytdlp/download')
const { createRateLimiter } = await import('../../src/main/core/limiter')
const { DEFAULT_SETTINGS } = await import('../../src/shared/constants')

const root = mkdtempSync(join(tmpdir(), 'yakala-guard-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))
let dir = ''
let n = 0

beforeEach(() => {
  dir = join(root, `t${++n}`)
  mkdirSync(dir)
  calls.killed = 0
  calls.spawned = 0
})

const deps = {
  binaries: {
    ready: async () => ({ ytdlp: 'yt-dlp.exe' }),
    track: () => () => {},
    processEnv: () => ({}),
    commonArgs: () => ({ jsRuntimeArgs: [], cacheDir: '' })
  },
  log: { debug() {}, info() {}, warn() {}, error() {}, child() { return this } },
  tempDir: root,
  reserve: () => () => {},
  reserved: () => new Set<string>()
} as unknown as Parameters<typeof createMediaTask>[0]

function start(source: 'api' | 'app' | 'extension', engineState?: Record<string, unknown>) {
  const item = {
    id: `g${n}`,
    kind: 'media' as const,
    status: 'queued' as const,
    request: { url: 'https://example.com/watch?v=1', qualityId: 'best', source },
    title: 'Klip',
    outputDir: dir,
    progress: { downloadedBytes: 0 },
    createdAt: 1,
    updatedAt: 1,
    ...(engineState ? { engineState } : {})
  }
  const cb = { onProgress() {}, onStatus() {}, onMeta() {}, onEngineState() {} }
  return createMediaTask(deps, item, { settings: { ...DEFAULT_SETTINGS, downloadDir: dir }, limiter: createRateLimiter(0) }, cb).done
}

describe('the yt-dlp engine and the local API: media only', () => {
  test('a format yt-dlp announces as something other than media stops it before anything is written', async () => {
    script.lines = ['YKF {"format_id": "0", "ext": "lnk"}']
    script.file = '[base].lnk'
    await expect(start('api')).rejects.toMatchObject({ code: 'blocked-type', message: expect.stringMatching(/only video, audio, image and subtitle files are saved/) })
    expect(calls.killed).toBe(1)
    expect(readdirSync(dir)).toEqual([])
  })

  test('a finished file that turns out to be one is removed, whatever was announced', async () => {
    script.lines = ['YKF {"format_id": "0", "ext": "mp4"}', 'YKDONE "[base].url"']
    script.file = '[base].url'
    await expect(start('api')).rejects.toMatchObject({ code: 'blocked-type' })
    expect(readdirSync(dir)).toEqual([])
  })

  test('not only programs: a playlist redirector (.asx) that yt-dlp would write as the "video" is refused too', async () => {
    script.lines = ['YKF {"format_id": "0", "ext": "asx"}', 'YKDONE "[base].asx"']
    script.file = '[base].asx'
    await expect(start('api')).rejects.toMatchObject({ code: 'blocked-type' })
    expect(readdirSync(dir)).toEqual([])
  })

  test('the clean-up after a refusal removes only what the refused run created, never a file of the user with the same name', async () => {
    // A resumed download whose name was frozen earlier as "Rapor", next to the user's own Rapor.exe.
    writeFileSync(join(dir, 'Rapor.exe'), 'the user’s own file')
    writeFileSync(join(dir, 'Rapor.docx'), 'another one')
    script.lines = ['YKF {"format_id": "0", "ext": "mp4"}', 'YKDONE "[base].url"']
    script.file = '[base].url'
    const frozen = { v: 1, engine: 'ytdlp', outputDir: dir, base: 'Rapor', selector: 'bv*+ba/b', createdAt: 1 }
    await expect(start('api', frozen)).rejects.toMatchObject({ code: 'blocked-type' })
    expect(readdirSync(dir).sort()).toEqual(['Rapor.docx', 'Rapor.exe'])
  })

  test('what yt-dlp hands over as a "video" but is a document gets the Mark of the Web, as a browser download would', async () => {
    script.lines = ['YKF {"format_id": "0", "ext": "svg"}', 'YKDONE "[base].svg"']
    script.file = '[base].svg'
    const done = await start('extension')
    expect(done.filePath).toBe(join(dir, 'Klip.svg'))
    if (process.platform === 'win32') expect(readFileSync(`${done.filePath}:Zone.Identifier`, 'utf8')).toMatch(/ZoneId=3/)
  })

  test('media is untouched, and a person’s own download is never judged', async () => {
    script.lines = ['YKF {"format_id": "18", "ext": "mp4"}', 'YKDONE "[base].mp4"']
    script.file = '[base].mp4'
    const video = await start('api')
    expect(video.filePath).toBe(join(dir, 'Klip.mp4'))
    expect(existsSync(video.filePath)).toBe(true)

    dir = join(root, `t${++n}`)
    mkdirSync(dir)
    script.lines = ['YKF {"format_id": "0", "ext": "lnk"}', 'YKDONE "[base].lnk"']
    script.file = '[base].lnk'
    const own = await start('app')
    expect(own.filePath).toBe(join(dir, 'Klip.lnk'))
    expect(calls.killed).toBe(0)
  })
})

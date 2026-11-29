/**
 * Folders as Windows sees them, for yt-dlp downloads: one folder written in different ways is one
 * folder for the names that downloads starting together reserve, and a drive that is not there is
 * named. A stand-in for the yt-dlp process keeps every download running until it is stopped.
 */
import { afterAll, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EngineStatus } from '../../src/shared/types'
import type { Binaries } from '../../src/main/engine/binaries'
import type { RunHandle, RunResult } from '../../src/main/engine/ytdlp/run'

vi.mock('../../src/main/engine/ytdlp/run', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/main/engine/ytdlp/run')>()
  return {
    ...real,
    run(): RunHandle {
      let finish!: (r: RunResult) => void
      const done = new Promise<RunResult>((r) => (finish = r))
      const result: RunResult = { code: null, signal: null, stdout: '', stderrTail: [], timedOut: false, aborted: false, killed: true, durationMs: 1 }
      return { pid: undefined, done, kill: async () => finish(result) }
    }
  }
})

const { createEngineWith } = await import('../../src/main/engine/ytdlp/facade')
const { fakeHttpEngine, fakeLimiter, mediaItem, recorder, settings, testLog } = await import('./helpers/engine')
const { ROOT } = await import('./helpers/media')

const TMP = join(ROOT, 'test-output', 'engine-unit-folders')
afterAll(() => rmSync(TMP, { recursive: true, force: true }))

function someBinaries(): Binaries {
  const status: EngineStatus = { state: 'ready', components: [] }
  return {
    init: async () => status,
    getStatus: () => status,
    update: async () => status,
    ready: async () => ({ ytdlp: 'yt-dlp.exe' }),
    current: () => ({ ytdlp: 'yt-dlp.exe' }),
    track: () => () => {},
    active: 0,
    processEnv: () => ({}),
    commonArgs: () => ({ jsRuntimeArgs: [], cacheDir: '' }),
    sweepRuntimeTemp: async () => {}
  }
}

const engine = () =>
  createEngineWith({ userDataDir: join(TMP, 'user'), bundledBinDir: null, tempDir: join(TMP, 'tmp'), log: testLog }, { binaries: someBinaries(), httpEngine: fakeHttpEngine() })

/** A drive letter this computer does not have. */
function missingDrive(): string {
  for (const letter of 'QZYXWVUTSRPONMLKJIHGF') if (!existsSync(`${letter}:\\`)) return `${letter}:`
  throw new Error('every drive letter is in use')
}

async function until(cond: () => boolean, what: string): Promise<void> {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > 5000) throw new Error(`timed out: ${what}`)
    await new Promise((r) => setTimeout(r, 5))
  }
}

describe('yt-dlp downloads and their folder', () => {
  it('one folder written in different ways: downloads starting together never get the same name', async () => {
    const dir = join(TMP, 'Kurgu Klasörü')
    mkdirSync(dir, { recursive: true })
    const e = engine()
    const spellings = [dir, `${dir}\\`, dir.replace(/\\/g, '/'), `${dir}\\..\\Kurgu Klasörü`, dir.toUpperCase()]
    const recs = spellings.map(() => recorder())
    const tasks = spellings.map((outputDir, i) =>
      e.start(mediaItem({ url: 'https://example.com/watch?v=1', qualityId: 'best' }, outputDir, { title: 'Klip' }), { settings: settings(), limiter: fakeLimiter() }, recs[i])
    )
    try {
      await until(() => recs.every((r) => !!r.engineState), 'every download named')
      const bases = recs.map((r) => String(r.engineState?.base))
      expect(new Set(bases.map((b) => b.toLowerCase())).size).toBe(spellings.length)
      expect(bases).toContain('Klip')
    } finally {
      await Promise.all(tasks.map((t) => t.cancel()))
      await e.dispose()
    }
  })

  it('a drive that is not there: says which drive; any other reason keeps its own message', async () => {
    const e = engine()
    const drive = missingDrive()
    const gone = e.start(mediaItem({ url: 'https://example.com/watch?v=2', qualityId: 'best' }, `${drive}\\Yakala Videoları`), { settings: settings(), limiter: fakeLimiter() }, recorder())
    await expect(gone.done).rejects.toMatchObject({ code: 'permission', message: `The drive ${drive} is not available` })

    mkdirSync(TMP, { recursive: true })
    const file = join(TMP, 'bir dosya')
    writeFileSync(file, 'x')
    const blocked = e.start(mediaItem({ url: 'https://example.com/watch?v=3', qualityId: 'best' }, join(file, 'Yakala')), { settings: settings(), limiter: fakeLimiter() }, recorder())
    await expect(blocked.done).rejects.toMatchObject({ code: 'permission', message: 'Cannot write to the download folder' })
    await e.dispose()
  })
})

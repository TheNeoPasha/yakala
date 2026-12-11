/**
 * A folder that looked short enough for plain paths, but yt-dlp's names did not fit (its format
 * ids were longer than the -o template assumed): ytdlp/download.ts runs it once more with the
 * folder in the extended-length form, and says "The folder path is too long" only when even that
 * fails. A stand-in for the yt-dlp process fails like the real one does (see longpath-offline for
 * the real one); pathTooLong reads yt-dlp's own error lines.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunHandle, RunOptions, RunResult } from '../../src/main/engine/ytdlp/run'

/** How a stand-in run ends: 'long' = Windows refused a long plain name, 'short' = a short path is gone, 'ok' = done. */
type Outcome = 'long' | 'short' | 'ok'
const runs: string[] = []
const plan: { outcomes: Outcome[] } = { outcomes: [] }

/** Python's repr of a path, as yt-dlp prints it in its errors. */
const repr = (p: string): string => (p.includes("'") && !p.includes('"') ? `"${p.replace(/\\/g, '\\\\')}"` : `'${p.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`)

vi.mock('../../src/main/engine/ytdlp/run', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/main/engine/ytdlp/run')>()
  return {
    ...real,
    run(opts: RunOptions): RunHandle {
      const out = opts.args[opts.args.indexOf('-o') + 1] ?? ''
      runs.push(out)
      const outcome = plan.outcomes[runs.length - 1] ?? 'ok'
      const base = out.replace(/\.%\(ext\)s$/, '')
      const id = 'akfire_interconnect_quic_sep-video-6f4f6a76'
      opts.onStdoutLine?.(`YKF {"format_id": "${id}+akfire_interconnect_quic_sep-audio-1b2c3d4e", "ext": "mp4"}`)
      const result = (code: number, stderrTail: string[] = []): RunResult => ({ code, signal: null, stdout: '', stderrTail, timedOut: false, aborted: false, killed: false, durationMs: 1 })
      let done: Promise<RunResult>
      if (outcome === 'ok') {
        writeFileSync(`${base}.mp4`, 'video')
        opts.onStdoutLine?.(`YKDONE ${JSON.stringify(`${base}.mp4`)}`)
        done = Promise.resolve(result(0))
      } else {
        // The name yt-dlp could not open: always the plain spelling, as Windows refused it.
        const plain = base.replace(/^\\\\\?\\/, '')
        const name = outcome === 'long' ? `${plain}${'ı'.repeat(200)}.f${id}.mp4.part` : 'C:\\Users\\me\\Downloads\\Yakala\\Klip.mp4.part'
        const lines = ['WARNING: [generic] Falling back on generic information extractor', `ERROR: unable to open for writing: [Errno 2] No such file or directory: ${repr(name)}`]
        for (const l of lines) opts.onStderrLine?.(l)
        done = Promise.resolve(result(1, lines))
      }
      return { pid: undefined, done, kill: async () => {} }
    }
  }
})

const { createMediaTask, pathTooLong } = await import('../../src/main/engine/ytdlp/download')
const { createRateLimiter } = await import('../../src/main/core/limiter')
const { DEFAULT_SETTINGS } = await import('../../src/shared/constants')

const root = mkdtempSync(join(tmpdir(), 'yakala-longpath-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))
let dir = ''
let n = 0

beforeEach(() => {
  dir = join(root, `t${++n}`)
  mkdirSync(dir)
  runs.length = 0
})

/** A folder of `len` characters under this test's own folder. */
function deepDir(len: number): string {
  let p = dir
  while (p.length + 1 + 40 <= len) p = `${p}\\Müşteri İşleri ve Çalışma Dosyaları 2026`
  p = `${p}\\${'ğüşiöçı'.repeat(40).slice(0, len - p.length - 1)}`
  mkdirSync(p, { recursive: true })
  return p
}

function start(extra: Record<string, unknown> = {}) {
  const logs: string[] = []
  const add = (...a: unknown[]): void => void logs.push(a.map(String).join(' '))
  const deps = {
    binaries: {
      ready: async () => ({ ytdlp: 'yt-dlp.exe' }),
      track: () => () => {},
      processEnv: () => ({}),
      commonArgs: () => ({ jsRuntimeArgs: [], cacheDir: '' })
    },
    log: { debug() {}, info: add, warn: add, error: add, child() { return this } },
    tempDir: root,
    reserve: () => () => {},
    reserved: () => new Set<string>()
  } as unknown as Parameters<typeof createMediaTask>[0]
  const item = {
    id: `l${n}`,
    kind: 'media' as const,
    status: 'queued' as const,
    // The picker's row named short ids (the site renamed its formats since): the template stays plain.
    request: { url: 'https://example.com/video.mpd', qualityId: 'best', formatSelector: '0+1/bv*+ba/b', source: 'app' as const },
    title: 'Klip',
    outputDir: dir,
    progress: { downloadedBytes: 0 },
    createdAt: 1,
    updatedAt: 1,
    ...extra
  }
  const statuses: string[] = []
  const meta: Array<Record<string, unknown>> = []
  const cb = { onProgress() {}, onStatus: (s: string) => void statuses.push(s), onMeta: (m: Record<string, unknown>) => void meta.push(m), onEngineState() {} }
  const task = createMediaTask(deps, item, { settings: { ...DEFAULT_SETTINGS, downloadDir: dir }, limiter: createRateLimiter(0) }, cb)
  return { task, statuses, meta, logs }
}

describe('pathTooLong reads yt-dlp’s last error', () => {
  const deep = `D:\\Videos\\Kullanıcı Örnek Şöğüt\\Downloads\\${'Müşteri İşleri ve Çalışma Dosyaları 2026\\'.repeat(4)}ğüşiö`
  const file = `${deep}\\Çok uzun bir video başlığı – İstanbul’un.mp4.part`

  it('a long plain name Windows refused: the hunter’s and the review’s lines', () => {
    expect(file.length).toBeGreaterThanOrEqual(260)
    expect(pathTooLong([`ERROR: unable to open for writing: [Errno 2] No such file or directory: ${repr(file)}`])).toBe(true)
    expect(pathTooLong(['[download] Destination: x', `ERROR: Unable to download video: [Errno 2] No such file or directory: ${repr(file)}`])).toBe(true)
    // Folders fail from 248 characters on; Windows' words are in the user's language.
    const folder = `${deep}\\Müşteri İşleri ve Çalışma Dosyaları 2026`
    expect(folder).toHaveLength(252)
    expect(pathTooLong([`ERROR: Unable to create directory: [WinError 3] Sistem belirtilen yolu bulamıyor: ${repr(folder)}`])).toBe(true)
    expect(pathTooLong([`ERROR: Unable to create directory: [WinError 3] Sistem belirtilen yolu bulamıyor: ${repr(folder.slice(0, 247))}`])).toBe(false)
    expect(pathTooLong([`ERROR: Unable to rename file: [WinError 206] The filename or extension is too long: ${repr(file)}`])).toBe(true)
    // A name with an apostrophe: Python quotes it with double quotes.
    const quoted = `${deep}\\Don't stop me now – canlı konser kaydı.mp4.part`
    expect(repr(quoted).startsWith('"')).toBe(true)
    expect(pathTooLong([`ERROR: unable to open for writing: [Errno 2] No such file or directory: ${repr(quoted)}`])).toBe(true)
  })

  it('anything else is not: a short path that is gone, the extended form, another last error', () => {
    expect(pathTooLong([`ERROR: unable to open for writing: [Errno 2] No such file or directory: ${repr('C:\\Users\\me\\Downloads\\Yakala\\Klip.mp4.part')}`])).toBe(false)
    expect(pathTooLong([`ERROR: unable to open for writing: [Errno 2] No such file or directory: ${repr(`\\\\?\\${file}`)}`])).toBe(false)
    expect(pathTooLong([`WARNING: [Errno 2] No such file or directory: ${repr(file)}`, 'ERROR: [generic] x: Unable to download webpage: HTTP Error 403: Forbidden'])).toBe(false)
    expect(pathTooLong([`ERROR: Unable to download video: [Errno 13] Permission denied: ${repr(file)}`])).toBe(false)
    expect(pathTooLong([`${file}: No such file or directory`, 'ERROR: Postprocessing: Conversion failed!'])).toBe(false)
    expect(pathTooLong([])).toBe(false)
  })
})

/** Without what makes the working name this download's own. */
const plain = (path: string): string => path.replace(/\.yakala-[\da-f]{6}(?=\.)/, '')

describe('a name too long for a plain path', () => {
  it('runs once more with the folder in the extended-length form; the item keeps the plain path', async () => {
    plan.outcomes = ['long', 'ok']
    const { task, statuses, meta } = start()
    const res = await task.done
    expect(runs).toHaveLength(2)
    expect(runs.map(plain)).toEqual([`${dir}\\Klip.%(ext)s`, `\\\\?\\${dir}\\Klip.%(ext)s`])
    expect(runs[1]).toBe(`\\\\?\\${runs[0]}`)
    expect(res.filePath).toBe(join(dir, 'Klip.mp4'))
    expect(meta.map((m) => m.filePath).filter(Boolean)).toEqual([join(dir, 'Klip.mp4')])
    // One download as the manager sees it: no pause, no failure in between.
    expect(statuses.every((s) => s === 'downloading')).toBe(true)
  })

  it('says the folder path is too long when the extended form fails too (once, not in a loop)', async () => {
    plan.outcomes = ['long', 'long', 'long']
    const { task } = start()
    await expect(task.done).rejects.toMatchObject({ code: 'permission', message: 'The folder path is too long' })
    expect(runs).toHaveLength(2)
  })

  it('a short path that is gone is no length problem: one run, the error as before', async () => {
    plan.outcomes = ['short']
    const { task } = start()
    await expect(task.done).rejects.toMatchObject({ code: 'unknown' })
    expect(runs).toHaveLength(1)
  })

  it('resumed later, the download keeps the long ids its earlier run reported: no failed run first', async () => {
    plan.outcomes = ['ok', 'ok']
    const deep = deepDir(200)
    const state = (formatIds?: string[]) => ({ v: 1, engine: 'ytdlp', outputDir: deep, base: 'Klip', selector: '0+1/bv*+ba/b', qualityId: 'best', formatIds, createdAt: 1 })
    await start({ outputDir: deep, engineState: state(['akfire_interconnect_quic_sep-video-6f4f6a76', 'akfire_interconnect_quic_sep-audio-1b2c3d4e']) }).task.done
    expect(runs.map(plain)).toEqual([`\\\\?\\${deep}\\Klip.%(ext)s`])
    // The same folder, the ids not known yet: the selector's short ones leave the path plain.
    rmSync(join(deep, 'Klip.mp4'))
    await start({ outputDir: deep, engineState: state() }).task.done
    expect(plain(runs[1])).toBe(`${deep}\\Klip.%(ext)s`)
  })
})

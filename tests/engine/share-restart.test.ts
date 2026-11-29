/**
 * How a running yt-dlp follows the speed limit (ytdlp/download.ts): restarted with its new share,
 * once, and never before its bytes have flowed for the minimum run time — however long yt-dlp
 * needed to start and extract. A stand-in for the yt-dlp process stays silent for a while (its
 * "extraction"), then reports progress; the real limiter decides the shares.
 */
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunHandle, RunOptions, RunResult } from '../../src/main/engine/ytdlp/run'

interface FakeRun {
  startedAt: number
  args: string[]
  firstProgressAt?: number
  killedAt?: number
}

/** Every yt-dlp run the task started; `finishRun` = the run (0-based) that completes on its own, after `ticks` progress lines. */
const runs: FakeRun[] = []
const plan = { silentMs: 0, finishRun: 1, ticks: 5 }

vi.mock('../../src/main/engine/ytdlp/run', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/main/engine/ytdlp/run')>()
  return {
    ...real,
    run(opts: RunOptions): RunHandle {
      const me: FakeRun = { startedAt: Date.now(), args: opts.args }
      const index = runs.push(me) - 1
      const out = opts.args[opts.args.indexOf('-o') + 1] ?? ''
      const base = out.replace(/\.%\(ext\)s$/, '')
      let finish!: (r: RunResult) => void
      const done = new Promise<RunResult>((r) => (finish = r))
      const result = (code: number | null): RunResult => ({ code, signal: null, stdout: '', stderrTail: [], timedOut: false, aborted: false, killed: code === null, durationMs: 1 })
      opts.onStdoutLine?.('YKF {"format_id": "18", "ext": "mp4"}')
      let bytes = 0
      let ticks = 0
      let timer: ReturnType<typeof setInterval> | undefined
      const silence = setTimeout(() => {
        timer = setInterval(() => {
          me.firstProgressAt ??= Date.now()
          bytes += 64 * 1024
          opts.onStdoutLine?.(`YKP "18" {"status": "downloading", "downloaded_bytes": ${bytes}, "total_bytes": 10000000}`)
          if (index === plan.finishRun && ++ticks >= plan.ticks) {
            clearInterval(timer)
            writeFileSync(`${base}.mp4`, 'video')
            opts.onStdoutLine?.(`YKDONE ${JSON.stringify(`${base}.mp4`)}`)
            finish(result(0))
          }
        }, 50)
      }, plan.silentMs)
      return {
        pid: undefined,
        done,
        async kill() {
          me.killedAt ??= Date.now()
          clearTimeout(silence)
          if (timer) clearInterval(timer)
          finish(result(null))
        }
      }
    }
  }
})

const { createMediaTask } = await import('../../src/main/engine/ytdlp/download')
const { createRateLimiter } = await import('../../src/main/core/limiter')
const { DEFAULT_SETTINGS } = await import('../../src/shared/constants')

const KiB = 1024
const root = mkdtempSync(join(tmpdir(), 'yakala-share-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))
let dir = ''
let n = 0

beforeEach(() => {
  dir = join(root, `t${++n}`)
  mkdirSync(dir)
  runs.length = 0
})

const limitOf = (r: FakeRun): number | undefined => {
  const i = r.args.indexOf('--limit-rate')
  return i < 0 ? undefined : Number(r.args[i + 1])
}

function start(limiter: ReturnType<typeof createRateLimiter>, timing: { settleMs: number; minRunMs: number }) {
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
    reserved: () => new Set<string>(),
    shareTiming: timing
  } as unknown as Parameters<typeof createMediaTask>[0]
  const item = {
    id: `s${n}`,
    kind: 'media' as const,
    status: 'queued' as const,
    request: { url: 'https://example.com/watch?v=1', qualityId: 'best', source: 'app' as const },
    title: 'Klip',
    outputDir: dir,
    progress: { downloadedBytes: 0 },
    createdAt: 1,
    updatedAt: 1
  }
  const statuses: string[] = []
  const cb = { onProgress() {}, onStatus: (s: string) => void statuses.push(s), onMeta() {}, onEngineState() {} }
  return { task: createMediaTask(deps, item, { settings: { ...DEFAULT_SETTINGS, downloadDir: dir }, limiter }, cb), statuses }
}

describe('a running yt-dlp and a new speed limit', () => {
  test('a limit set while yt-dlp still extracts: no restart until its bytes have flowed for the minimum time, then one', async () => {
    plan.silentMs = 1200
    plan.finishRun = 1
    plan.ticks = 5
    const limiter = createRateLimiter(300 * KiB)
    const { task, statuses } = start(limiter, { settleMs: 100, minRunMs: 600 })
    // Once the first run has started (with the old limit), while it is still silent. A fixed pause
    // is not enough on a busy machine: the task may start its run after it, with the new limit
    // already, and that run would never be restarted, nor finish (only the second one does).
    while (runs.length === 0) await new Promise((r) => setTimeout(r, 5))
    limiter.setLimit(60 * KiB)
    const res = await task.done
    expect(res.filePath).toBe(join(dir, 'Klip.mp4'))
    expect(runs).toHaveLength(2)
    const [first, second] = runs
    expect(limitOf(first)).toBe(300 * KiB)
    expect(limitOf(second)).toBe(60 * KiB)
    // Killed only after its bytes began to flow, and after the minimum run time from then.
    expect(first.firstProgressAt).toBeDefined()
    expect(first.killedAt! - first.firstProgressAt!).toBeGreaterThanOrEqual(600)
    // The task never ended in between: the manager saw one download, never a pause.
    expect(statuses.every((s) => s === 'downloading')).toBe(true)
  }, 20_000)

  test('a share that comes back before it settled costs no restart', async () => {
    plan.silentMs = 0
    plan.finishRun = 0
    plan.ticks = 50 // 2.5 s of download
    const limiter = createRateLimiter(300 * KiB)
    const { task } = start(limiter, { settleMs: 1000, minRunMs: 0 })
    while (runs.length === 0) await new Promise((r) => setTimeout(r, 5))
    expect(limitOf(runs[0])).toBe(300 * KiB)
    // Another download joins (the share halves) and is gone again 0.8 s later.
    const other = limiter.acquire()
    other.share()
    setTimeout(() => other.release(), 800)
    const res = await task.done
    expect(res.filePath).toBe(join(dir, 'Klip.mp4'))
    expect(runs).toHaveLength(1)
  }, 20_000)
})

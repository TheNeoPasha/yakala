/**
 * Fake engine for the download-manager tests: every task is driven by the test.
 */
import { mkdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import {
  EngineError,
  type DownloadTask,
  type Engine,
  type StartContext,
  type TaskCallbacks,
  type TaskResult
} from '../../src/main/contracts'
import type { DownloadItem, EngineStatus, ErrorCode, ProbeRequest, ProbeResult, Settings } from '../../src/shared/types'
import { DEFAULT_SETTINGS } from '../../src/shared/constants'
import { createSettingsStore } from '../../src/main/core/settings'
import { createRateLimiter } from '../../src/main/core/limiter'
import { createDownloadManagerWith, type ManagerTuning } from '../../src/main/core/manager'
import { nullLogger } from '../../src/main/util/logger'

export const ROOT = resolve(__dirname, '..', '..')

export async function makeTempDir(name: string): Promise<string> {
  const dir = join(ROOT, 'test-output', `core-${name}-${randomBytes(3).toString('hex')}`)
  await mkdir(dir, { recursive: true })
  return dir
}

export async function removeDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export async function waitFor(cond: () => boolean, timeoutMs = 5000, what = 'condition'): Promise<void> {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > timeoutMs) throw new Error(`waitFor timed out: ${what}`)
    await sleep(5)
  }
}

export class FakeTask implements DownloadTask {
  readonly done: Promise<TaskResult>
  settled = false
  pauseCalls = 0
  cancelCalls = 0
  private resolveDone!: (r: TaskResult) => void
  private rejectDone!: (e: unknown) => void

  constructor(
    readonly item: DownloadItem,
    readonly ctx: StartContext,
    readonly cb: TaskCallbacks,
    private readonly hangOnStop = false
  ) {
    this.done = new Promise<TaskResult>((res, rej) => {
      this.resolveDone = res
      this.rejectDone = rej
    })
  }

  progress(downloadedBytes: number, totalBytes?: number, speed?: number): void {
    this.cb.onProgress({
      downloadedBytes,
      totalBytes,
      percent: totalBytes ? (downloadedBytes / totalBytes) * 100 : undefined,
      speed
    })
  }

  complete(filePath = join(this.item.outputDir, `${this.item.id}.mp4`), size = 1000, missingPieces?: number): void {
    if (this.settled) return
    this.settled = true
    this.resolveDone({ filePath, size, ...(missingPieces === undefined ? {} : { missingPieces }) })
  }

  fail(code: ErrorCode, message: string = code): void {
    this.failWith(new EngineError(code, message))
  }

  failWith(err: unknown): void {
    if (this.settled) return
    this.settled = true
    this.rejectDone(err)
  }

  async pause(): Promise<void> {
    this.pauseCalls++
    if (this.hangOnStop) return
    this.cb.onEngineState({ resumeFrom: 42 })
    this.fail('paused')
  }

  async cancel(): Promise<void> {
    this.cancelCalls++
    if (this.hangOnStop) return
    this.fail('canceled')
  }
}

export class FakeEngine implements Engine {
  tasks: FakeTask[] = []
  probeCalls: ProbeRequest[] = []
  discarded: DownloadItem[] = []
  /** What was in the list each time. */
  besides: string[][] = []
  probeImpl: (req: ProbeRequest) => Promise<ProbeResult> = async () => ({
    type: 'error',
    error: { code: 'unsupported', message: 'nothing here' }
  })
  hangOnStop = false
  activeProbes = 0
  maxActiveProbes = 0

  async init(): Promise<EngineStatus> {
    return this.getStatus()
  }
  getStatus(): EngineStatus {
    return { state: 'ready', components: [] }
  }
  async update(): Promise<EngineStatus> {
    return this.getStatus()
  }
  async probe(req: ProbeRequest, _settings: Settings, _signal?: AbortSignal): Promise<ProbeResult> {
    this.probeCalls.push(req)
    this.activeProbes++
    this.maxActiveProbes = Math.max(this.maxActiveProbes, this.activeProbes)
    try {
      return await this.probeImpl(req)
    } finally {
      this.activeProbes--
    }
  }
  start(item: DownloadItem, ctx: StartContext, cb: TaskCallbacks): DownloadTask {
    const t = new FakeTask(item, ctx, cb, this.hangOnStop)
    this.tasks.push(t)
    return t
  }
  async discard(item: DownloadItem, others?: () => readonly DownloadItem[]): Promise<void> {
    this.discarded.push(item)
    this.besides.push(others?.().map((i) => i.id) ?? [])
  }
  async dispose(): Promise<void> {}

  running(): FakeTask[] {
    return this.tasks.filter((t) => !t.settled)
  }
  last(id: string): FakeTask | undefined {
    return [...this.tasks].reverse().find((t) => t.item.id === id)
  }
}

export interface Harness {
  engine: FakeEngine
  manager: ReturnType<typeof createDownloadManagerWith>
  settings: ReturnType<typeof createSettingsStore>
  limiter: ReturnType<typeof createRateLimiter>
  dir: string
  storePath: string
  events: { items: string[][]; removed: string[][]; completed: string[]; failed: string[] }
  /** Every status an item was emitted with, in order (consecutive duplicates collapsed). */
  statuses: Map<string, string[]>
}

export const FAST_TUNING: Partial<ManagerTuning> = {
  autoRetryDelaysMs: [30, 60],
  storeDebounceMs: 20,
  storeProgressDebounceMs: 60,
  stopTimeoutMs: 1500,
  disposeTimeoutMs: 1500
}

export async function makeHarness(
  dir: string,
  opts: { settings?: Partial<Settings>; tuning?: Partial<ManagerTuning>; engine?: Engine; storePath?: string; init?: boolean } = {}
): Promise<Harness> {
  // Tests that pass a real engine only use the manager side of the harness.
  const engine = (opts.engine ?? new FakeEngine()) as FakeEngine
  const settings = createSettingsStore({
    filePath: join(dir, `settings-${randomBytes(3).toString('hex')}.json`),
    defaults: { ...DEFAULT_SETTINGS, downloadDir: join(dir, 'Yakala'), ...opts.settings },
    log: nullLogger
  })
  const limiter = createRateLimiter(0)
  const storePath = opts.storePath ?? join(dir, 'downloads.json')
  const manager = createDownloadManagerWith({ engine, settings, limiter, storePath, log: nullLogger }, { ...FAST_TUNING, ...opts.tuning })
  const events: Harness['events'] = { items: [], removed: [], completed: [], failed: [] }
  const statuses = new Map<string, string[]>()
  manager.onItems((items) => {
    events.items.push(items.map((i) => i.id))
    for (const i of items) {
      const list = statuses.get(i.id) ?? []
      if (list[list.length - 1] !== i.status) list.push(i.status)
      statuses.set(i.id, list)
    }
  })
  manager.onRemoved((ids) => events.removed.push(ids))
  manager.onCompleted((i) => events.completed.push(i.id))
  manager.onFailed((i) => events.failed.push(i.id))
  if (opts.init !== false) await manager.init()
  return { engine, manager, settings, limiter, dir, storePath, events, statuses }
}

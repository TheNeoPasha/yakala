/**
 * Resume state that only claims bytes which are on the disk.
 *
 * write() returns when Windows has the bytes in memory. After a power cut or a Windows crash the
 * file then has its full size with zeros where bytes never arrived, so a state saved before they did
 * would call a hole finished. Every checkpoint therefore takes the state first, flushes the file, and
 * only then hands that state out.
 *
 * The flush runs on a handle of its own: Windows does one operation at a time per handle, and on the
 * writing handle every connection (and every other file operation of the app: the pool has four
 * threads) would wait for it.
 */
import type { Logger } from '../../contracts'
import { fsCode } from './fsops'

/** The volume cannot flush (some network drives): the state is handed out as it is, like before. */
const CANNOT_FLUSH = new Set(['EINVAL', 'ENOTSUP', 'ENOSYS', 'EPERM', 'EACCES', 'EISDIR'])

export interface CheckpointerOptions<S> {
  /** The state as of now (a copy), or undefined when there is nothing new to save. */
  take(): S | undefined
  /** Writes the file's bytes to the device. */
  flush(): Promise<void>
  /** `flushed`: false on a volume that cannot flush, where nobody knows what a power cut would leave. */
  emit(state: S, flushed: boolean): void
  /** The device refused the flush (disk full, I/O error): the download cannot go on. */
  fail(e: unknown): void
  log: Logger
  /** Shortest and longest pause between two checkpoints. */
  minMs: number
  maxMs: number
  /** Share of the time a flush may take: a slow disk is asked less often. */
  busyShare: number
}

export class Checkpointer<S> {
  private timer: ReturnType<typeof setTimeout> | undefined
  private running: Promise<void> | undefined
  private waitMs: number
  private stopped = true
  private canFlush = true

  constructor(private readonly o: CheckpointerOptions<S>) {
    this.waitMs = o.minMs
  }

  start(): void {
    if (!this.stopped) return
    this.stopped = false
    this.arm()
  }

  /** No further checkpoints; one under way ends by itself and reports nothing. */
  stop(): void {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
  }

  /**
   * One last checkpoint (pause, failure), waited for at most `ms`. On a disk that slow the state of the
   * last finished checkpoint stays: a little is fetched again, nothing wrong is ever claimed.
   */
  async finish(ms: number): Promise<boolean> {
    this.stop()
    const t0 = performance.now()
    if (this.running && !(await within(this.running.then(() => true), ms))) return false
    const state = this.o.take()
    if (state === undefined) return true
    const left = Math.max(0, ms - (performance.now() - t0))
    const flushed = this.canFlush
      ? this.o.flush().then(
          () => true,
          (e: unknown) => this.refused(e)
        )
      : Promise.resolve(true)
    if ((await within(flushed, left)) !== true) return false
    this.o.emit(state, this.canFlush)
    return true
  }

  private arm(): void {
    this.timer = setTimeout(() => void this.tick(), this.waitMs)
    this.timer.unref?.()
  }

  private tick(): void {
    this.running ??= this.checkpoint().finally(() => {
      this.running = undefined
      if (!this.stopped) this.arm()
    })
  }

  private async checkpoint(): Promise<void> {
    const state = this.o.take()
    if (state === undefined) return
    if (this.canFlush) {
      const t0 = performance.now()
      try {
        await this.o.flush()
      } catch (e) {
        if (!this.refused(e)) return
      }
      this.waitMs = Math.min(this.o.maxMs, Math.max(this.o.minMs, (performance.now() - t0) / this.o.busyShare))
    }
    if (!this.stopped) this.o.emit(state, this.canFlush)
  }

  /** true: this volume cannot flush, go on without. false: the device has a problem. */
  private refused(e: unknown): boolean {
    if (CANNOT_FLUSH.has(fsCode(e))) {
      this.canFlush = false
      this.o.log.info(`this drive cannot flush files (${fsCode(e)}): resume data is saved without`)
      return true
    }
    this.o.log.warn('the disk refused to store the downloaded data', e)
    this.o.fail(e)
    return false
  }
}

/** The promise's value, or undefined when it takes longer than `ms`. */
export function within<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<undefined>((r) => {
    timer = setTimeout(() => r(undefined), ms)
  })
  return Promise.race([p, late]).finally(() => clearTimeout(timer))
}

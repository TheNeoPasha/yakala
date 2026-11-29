/**
 * Download speed as a moving average over a time window (~3 s) — steadier than the
 * instantaneous rate, which jumps around with every TCP burst.
 */
export class SpeedMeter {
  private readonly samples: { t: number; bytes: number }[] = []
  private total = 0

  constructor(
    private readonly windowMs = 3000,
    private readonly sampleEveryMs = 100
  ) {}

  /** Reset the baseline (e.g. after a restart from zero) without reporting a speed jump. */
  reset(totalBytes: number, now = performance.now()): void {
    this.samples.length = 0
    this.total = totalBytes
    this.samples.push({ t: now, bytes: totalBytes })
  }

  /** `totalBytes` is cumulative (bytes received in this run). */
  update(totalBytes: number, now = performance.now()): void {
    this.total = totalBytes
    const last = this.samples[this.samples.length - 1]
    if (!last || now - last.t >= this.sampleEveryMs) this.samples.push({ t: now, bytes: totalBytes })
    // Keep one sample older than the window as the baseline.
    while (this.samples.length > 2 && now - this.samples[1].t >= this.windowMs) this.samples.shift()
  }

  /** bytes/s over the window, or undefined while there is not enough history yet. */
  speed(now = performance.now()): number | undefined {
    this.update(this.total, now)
    const first = this.samples[0]
    if (!first) return undefined
    const span = now - first.t
    if (span < 250) return undefined
    return Math.max(0, ((this.total - first.bytes) * 1000) / span)
  }
}

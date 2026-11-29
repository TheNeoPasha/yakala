import { describe, expect, it } from 'vitest'
import { SHARE_TIMING, ShareFollower, shareChanged } from '../../src/main/engine/ytdlp/download'

const KiB = 1024

describe('when a running yt-dlp is restarted for a new share of the speed limit', () => {
  it('a limit set or removed always counts; small drifts do not', () => {
    expect(shareChanged(0, 100 * KiB)).toBe(true) // a limit was set
    expect(shareChanged(100 * KiB, 0)).toBe(true) // the limit was removed
    expect(shareChanged(0, 0)).toBe(false)
    expect(shareChanged(300 * KiB, 100 * KiB)).toBe(true) // two more downloads joined
    expect(shareChanged(100 * KiB, 150 * KiB)).toBe(true) // one of three ended
    expect(shareChanged(100 * KiB, 102 * KiB)).toBe(false)
  })

  it('restarts once a new share has held for the settle time, never sooner than the minimum run time', () => {
    // t0: when the run's bytes began to flow (yt-dlp's start-up and extraction come before it).
    const t0 = 1_000_000
    const f = new ShareFollower(300 * KiB, t0, { settleMs: 1500, minRunMs: 5000 })
    expect(f.update(300 * KiB, t0 + 6000)).toBe(false) // unchanged
    expect(f.update(100 * KiB, t0 + 6000)).toBe(false) // changed: wait for it to hold
    expect(f.update(100 * KiB, t0 + 7000)).toBe(false)
    expect(f.update(100 * KiB, t0 + 7500)).toBe(true)
    // A run whose bytes only just began to flow waits for its minimum time, whatever the share does.
    const young = new ShareFollower(300 * KiB, t0, { settleMs: 1500, minRunMs: 5000 })
    expect(young.update(100 * KiB, t0 + 500)).toBe(false)
    expect(young.update(100 * KiB, t0 + 2500)).toBe(false)
    expect(young.update(100 * KiB, t0 + 5000)).toBe(true)
  })

  it('a burst of changes costs one restart, and a change that goes back costs none', () => {
    const t0 = 1_000_000
    const f = new ShareFollower(150 * KiB, t0 - 60_000, { settleMs: 1500, minRunMs: 5000 })
    // One download ends and the next one starts right away (the queue): back to the same share.
    expect(f.update(75 * KiB, t0)).toBe(false)
    expect(f.update(150 * KiB, t0 + 500)).toBe(false)
    expect(f.update(150 * KiB, t0 + 3000)).toBe(false)
    // Presets clicked in a row: the latest share counts, measured from the first change.
    expect(f.update(1024 * KiB, t0 + 4000)).toBe(false)
    expect(f.update(5120 * KiB, t0 + 4500)).toBe(false)
    expect(f.update(5120 * KiB, t0 + 5500)).toBe(true)
  })

  it('the default timing answers within a few seconds', () => {
    expect(SHARE_TIMING.settleMs).toBeLessThanOrEqual(2000)
    expect(SHARE_TIMING.minRunMs).toBeLessThanOrEqual(5000)
  })
})

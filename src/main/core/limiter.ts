/**
 * Global download speed limit — a token bucket shared by every download.
 *
 * Two kinds of consumers share the limit:
 *  - in-process readers (the HTTP file engine) call `take(bytes)` for every chunk;
 *  - external processes (yt-dlp) cannot take tokens, so they `acquire()` a handle and run
 *    with `--limit-rate share()`. The share follows the limit and the number of handles, so
 *    they read it again while they run and restart when it changed (ytdlp/download.ts).
 *
 * Whatever has been handed out through `share()` is reserved for those processes, so the
 * bucket that `take()` draws from only refills with the rest of the limit. That keeps the
 * total close to the limit when HTTP files and yt-dlp downloads run side by side.
 */
import type { RateLimiter } from '../contracts'

/** How many seconds of traffic the bucket may hold (burst size). */
const BURST_SECONDS = 0.25
/** Lower bound for the burst so tiny limits still move data in reasonable pieces. */
const MIN_BURST_BYTES = 16 * 1024
/** Never re-check more often than this (timer granularity on Windows is ~15 ms anyway). */
const MIN_WAIT_MS = 5

interface Waiter {
  remaining: number
  resolve: () => void
  reject: (err: unknown) => void
  signal?: AbortSignal
  onAbort?: () => void
}

interface Handle {
  reserved: number
  released: boolean
}

function toLimit(value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0
  return Math.floor(value)
}

export function abortReason(signal: AbortSignal): Error {
  const reason: unknown = signal.reason
  if (reason instanceof Error) return reason
  const err = new Error(typeof reason === 'string' && reason ? reason : 'The operation was aborted')
  err.name = 'AbortError'
  return err
}

export function createRateLimiter(bytesPerSec = 0): RateLimiter {
  let limit = toLimit(bytesPerSec)
  let tokens = 0
  let last = performance.now()
  let timer: ReturnType<typeof setTimeout> | null = null
  const queue: Waiter[] = []
  const handles = new Set<Handle>()

  /** Rate at which the take() bucket refills (bytes/s); only meaningful when limited. */
  const bucketRate = (): number => {
    let reserved = 0
    for (const h of handles) reserved += h.reserved
    const fair = limit / Math.max(1, handles.size)
    return Math.max(1, limit - reserved, Math.min(limit, fair))
  }

  const capacity = (rate: number): number => Math.max(rate * BURST_SECONDS, Math.min(rate, MIN_BURST_BYTES))

  const refill = (): void => {
    const now = performance.now()
    const elapsed = Math.max(0, now - last) / 1000
    last = now
    if (limit <= 0) return
    const rate = bucketRate()
    tokens += elapsed * rate
    // Only cap while idle: a late timer must not cost queued takers the tokens they waited for.
    if (queue.length === 0) tokens = Math.min(tokens, capacity(rate))
  }

  const finish = (w: Waiter, err?: unknown): void => {
    if (w.signal && w.onAbort) w.signal.removeEventListener('abort', w.onAbort)
    if (err === undefined) w.resolve()
    else w.reject(err)
  }

  const clearTimer = (): void => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
  }

  const releaseAll = (): void => {
    clearTimer()
    const waiting = queue.splice(0, queue.length)
    for (const w of waiting) finish(w)
  }

  const schedule = (): void => {
    if (timer || queue.length === 0 || limit <= 0) return
    const rate = bucketRate()
    const need = Math.min(queue[0].remaining, capacity(rate))
    const ms = Math.max(MIN_WAIT_MS, ((need - tokens) / rate) * 1000)
    timer = setTimeout(pump, ms)
  }

  function pump(): void {
    timer = null
    if (limit <= 0) {
      releaseAll()
      return
    }
    refill()
    while (queue.length > 0) {
      const head = queue[0]
      if (tokens >= head.remaining) {
        tokens -= head.remaining
        head.remaining = 0
        queue.shift()
        finish(head)
      } else {
        // Large takes are served piecewise so they can never exceed the bucket size.
        if (tokens > 0) {
          head.remaining -= tokens
          tokens = 0
        }
        break
      }
    }
    schedule()
  }

  const reschedule = (): void => {
    clearTimer()
    if (queue.length > 0) pump()
  }

  const take = (bytes: number, signal?: AbortSignal): Promise<void> => {
    if (signal?.aborted) return Promise.reject(abortReason(signal))
    const n = typeof bytes === 'number' && Number.isFinite(bytes) && bytes > 0 ? Math.ceil(bytes) : 0
    if (limit <= 0 || n === 0) return Promise.resolve()
    refill()
    if (queue.length === 0 && tokens >= n) {
      tokens -= n
      return Promise.resolve()
    }
    return new Promise<void>((resolve, reject) => {
      const w: Waiter = { remaining: n, resolve, reject }
      if (queue.length === 0 && tokens > 0) {
        w.remaining -= tokens
        tokens = 0
      }
      if (signal) {
        w.signal = signal
        w.onAbort = () => {
          const idx = queue.indexOf(w)
          if (idx < 0) return
          queue.splice(idx, 1)
          finish(w, abortReason(signal))
          if (idx === 0) reschedule()
        }
        signal.addEventListener('abort', w.onAbort, { once: true })
      }
      queue.push(w)
      schedule()
    })
  }

  const limiter: RateLimiter = {
    get limit() {
      return limit
    },
    get consumers() {
      return handles.size
    },
    setLimit(value: number) {
      const next = toLimit(value)
      if (next === limit) return
      refill()
      const wasUnlimited = limit <= 0
      limit = next
      if (limit <= 0) {
        tokens = 0
        releaseAll()
        return
      }
      if (wasUnlimited) {
        tokens = 0
        last = performance.now()
      } else {
        tokens = Math.min(tokens, capacity(bucketRate()))
      }
      reschedule()
    },
    take,
    acquire() {
      refill()
      const h: Handle = { reserved: 0, released: false }
      handles.add(h)
      reschedule()
      return {
        share(): number {
          if (h.released || limit <= 0) {
            h.reserved = 0
            return 0
          }
          refill()
          const value = Math.max(1, Math.floor(limit / Math.max(1, handles.size)))
          h.reserved = value
          reschedule()
          return value
        },
        release(): void {
          if (h.released) return
          refill()
          h.released = true
          h.reserved = 0
          handles.delete(h)
          reschedule()
        }
      }
    }
  }
  return limiter
}

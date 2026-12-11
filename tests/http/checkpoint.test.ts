/** The order of a checkpoint: take the state, flush the file, hand that state out (checkpoint.ts). No disk, no engine. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Checkpointer, within } from '../../src/main/engine/http/checkpoint'
import { nullLogger } from '../../src/main/util/logger'

interface Rig {
  c: Checkpointer<number>
  /** What happened, in order. */
  log: string[]
  /** Bytes "written" so far: what take() reads. */
  written: number
  /** Ends the flush that is running. */
  flushed(e?: unknown): void
}

function rig(o: { minMs?: number; maxMs?: number; busyShare?: number; nothing?: () => boolean } = {}): Rig {
  let end: ((e?: unknown) => void) | undefined
  const r = { log: [], written: 0, flushed: (e?: unknown) => end?.(e) } as unknown as Rig
  r.c = new Checkpointer<number>({
    take: () => {
      if (o.nothing?.()) return undefined
      r.log.push(`take ${r.written}`)
      return r.written
    },
    flush: () =>
      new Promise((res, rej) => {
        r.log.push('flush')
        end = (e) => (e ? rej(e) : res())
      }),
    emit: (s, flushed) => void r.log.push(`emit ${s}${flushed ? '' : ' unflushed'}`),
    fail: (e) => void r.log.push(`fail ${(e as NodeJS.ErrnoException).code}`),
    log: nullLogger,
    minMs: o.minMs ?? 100,
    maxMs: o.maxMs ?? 1000,
    busyShare: o.busyShare ?? 0.1
  })
  return r
}
const coded = (code: string): NodeJS.ErrnoException => Object.assign(new Error(code), { code })
const tick = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)

afterEach(() => void vi.useRealTimers())

describe('Checkpointer', () => {
  it('hands out the state taken before the flush, not what arrived during it', async () => {
    vi.useFakeTimers()
    const r = rig()
    r.written = 10
    r.c.start()
    await tick(100)
    expect(r.log).toEqual(['take 10', 'flush'])
    r.written = 99 // arrives while the disk works
    await tick(5)
    expect(r.log).toEqual(['take 10', 'flush'])
    r.flushed()
    await tick(0)
    expect(r.log).toEqual(['take 10', 'flush', 'emit 10'])
    r.c.stop()
  })

  it('asks a slow disk less often: a flush may take a tenth of the time, at most maxMs apart', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    const r = rig()
    r.c.start()
    await tick(100)
    await tick(30) // the flush takes 30 ms → the next one in 300
    r.flushed()
    await tick(299)
    expect(r.log.filter((l) => l === 'flush')).toHaveLength(1)
    await tick(1)
    expect(r.log.filter((l) => l === 'flush')).toHaveLength(2)
    await tick(500) // → 5 s by the share, 1 s at most
    r.flushed()
    await tick(999)
    expect(r.log.filter((l) => l === 'flush')).toHaveLength(2)
    await tick(1)
    expect(r.log.filter((l) => l === 'flush')).toHaveLength(3)
    r.c.stop()
  })

  it('nothing new: no flush', async () => {
    vi.useFakeTimers()
    const r = rig({ nothing: () => true })
    r.c.start()
    await tick(1000)
    expect(r.log).toEqual([])
    r.c.stop()
  })

  it('stop() during a flush: that state is not handed out any more', async () => {
    vi.useFakeTimers()
    const r = rig()
    r.c.start()
    await tick(100)
    r.c.stop()
    r.flushed()
    await tick(5000)
    expect(r.log).toEqual(['take 0', 'flush'])
  })

  it('finish() waits for the running flush, then flushes once more and hands the last state out', async () => {
    const r = rig({ minMs: 5 })
    r.written = 1
    r.c.start()
    await vi.waitFor(() => expect(r.log).toEqual(['take 1', 'flush']))
    const done = r.c.finish(1000)
    r.written = 2
    r.flushed()
    await vi.waitFor(() => expect(r.log).toEqual(['take 1', 'flush', 'take 2', 'flush']))
    r.flushed()
    expect(await done).toBe(true)
    expect(r.log).toEqual(['take 1', 'flush', 'take 2', 'flush', 'emit 2'])
  })

  it('finish() gives a disk that does not answer up, and claims nothing', async () => {
    const r = rig()
    r.written = 7
    const t0 = Date.now()
    expect(await r.c.finish(50)).toBe(false)
    expect(Date.now() - t0).toBeLessThan(1000)
    r.flushed()
    await new Promise((res) => setTimeout(res, 20))
    expect(r.log).toEqual(['take 7', 'flush'])
  })

  it('a drive that cannot flush: the state goes out, marked as such, and the drive is not asked again', async () => {
    const r = rig({ minMs: 5 })
    r.c.start()
    await vi.waitFor(() => expect(r.log).toEqual(['take 0', 'flush']))
    r.flushed(coded('ENOTSUP'))
    await vi.waitFor(() => expect(r.log.filter((l) => l === 'emit 0 unflushed').length).toBeGreaterThan(1))
    r.written = 5
    expect(await r.c.finish(1000)).toBe(true)
    expect(r.log.at(-1)).toBe('emit 5 unflushed')
    expect(r.log.filter((l) => l === 'flush')).toHaveLength(1)
    expect(r.log).not.toContain('emit 0')
  })
  it('… also when that only turns out at the end', async () => {
    const r = rig()
    r.written = 5
    const done = r.c.finish(1000)
    await vi.waitFor(() => expect(r.log).toEqual(['take 5', 'flush']))
    r.flushed(coded('EINVAL'))
    expect(await done).toBe(true)
    expect(r.log.at(-1)).toBe('emit 5 unflushed')
  })

  it('a drive that refuses the data (full, broken) ends the download and claims nothing', async () => {
    const r = rig({ minMs: 5 })
    r.c.start()
    await vi.waitFor(() => expect(r.log).toEqual(['take 0', 'flush']))
    r.flushed(coded('EIO'))
    await vi.waitFor(() => expect(r.log).toContain('fail EIO'))
    r.c.stop()
    expect(r.log.some((l) => l.startsWith('emit'))).toBe(false)
  })
})

it('within: the value, or undefined when it takes too long', async () => {
  expect(await within(Promise.resolve(3), 100)).toBe(3)
  expect(await within(new Promise(() => {}), 10)).toBeUndefined()
  await expect(within(Promise.reject(new Error('no')), 100)).rejects.toThrow('no')
})

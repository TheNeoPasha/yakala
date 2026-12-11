/**
 * Dividing the work between connections (segments.ts): a free piece first, else half of the largest one that
 * runs, but only once the server has answered for that half. Plus a long random run that keeps the one rule:
 * every byte that is not there yet belongs to exactly one piece.
 */
import { describe, expect, it } from 'vitest'
import {
  commitSplit,
  confirmedBytes,
  divide,
  isComplete,
  joinNext,
  markForCheck,
  pendingRanges,
  proposeSplit,
  restoreSegments,
  splitEqual,
  takeFree,
  type Segment,
  type Split
} from '../../src/main/engine/http/segments'

const KiB = 1024
const MiB = 1024 * KiB
const MIN = 512 * KiB

/** Two pieces of 4 MiB: worker 1 has finished the first, worker 2 is 1 MiB into the second. */
function halfDone(): Segment[] {
  const segs = splitEqual(8 * MiB, 2)
  expect(takeFree(segs, 1)).toBe(segs[0])
  expect(takeFree(segs, 2)).toBe(segs[1])
  segs[0].pos = segs[0].written = segs[0].end + 1
  segs[0].owner = undefined
  segs[1].pos = segs[1].written = segs[1].start + MiB
  return segs
}

describe('divide: a download that goes on with fewer pieces than connections', () => {
  it('the largest rest is halved until there are enough; what is there stays there', () => {
    const segs = restoreSegments([{ start: 0, end: 16 * MiB - 1, pos: 8 * MiB }, { start: 20 * MiB, end: 24 * MiB - 1, pos: 20 * MiB }], 24 * MiB)!
    divide(segs, 4, MIN)
    expect(pendingRanges(segs)).toEqual([
      { start: 0, end: 10 * MiB - 1, pos: 8 * MiB },
      { start: 10 * MiB, end: 12 * MiB - 1, pos: 10 * MiB },
      { start: 12 * MiB, end: 16 * MiB - 1, pos: 12 * MiB },
      { start: 20 * MiB, end: 24 * MiB - 1, pos: 20 * MiB }
    ])
    expect(confirmedBytes(segs, 24 * MiB)).toBe(12 * MiB)
  })
  it('never below the minimum, and never less pieces than there are', () => {
    const segs = splitEqual(3 * MiB, 2)
    divide(segs, 8, MIN)
    expect(segs.length).toBe(4)
    expect(Math.min(...segs.map((s) => s.end - s.start + 1))).toBeGreaterThanOrEqual(MIN)
    divide(segs, 1, MIN)
    expect(segs.length).toBe(4)
  })
})

describe('an idle connection', () => {
  it('takes a free piece first, and no finished one', () => {
    const segs = splitEqual(4 * MiB, 4)
    segs[0].pos = segs[0].written = segs[0].end + 1
    expect(takeFree(segs, 7)).toBe(segs[1])
    expect(segs[1].owner).toBe(7)
    expect(takeFree(segs, 8)).toBe(segs[2])
    expect(takeFree(segs, 9)).toBe(segs[3])
    expect(takeFree(segs, 9)).toBeUndefined()
  })

  it('else proposes half of the largest rest, aligned, and changes nothing yet', () => {
    const segs = halfDone()
    const before = structuredClone(segs)
    const split = proposeSplit(segs, 1, MIN)!
    expect(split).toMatchObject({ victim: segs[1], end: 8 * MiB - 1 })
    expect(split.at % (4 * KiB)).toBe(0)
    expect(Math.abs(split.at - (5 * MiB + 1.5 * MiB))).toBeLessThanOrEqual(4 * KiB)
    expect(segs).toEqual(before)
  })

  it('never leaves a piece below the minimum, nor asks for one that is being divided already', () => {
    const segs: Segment[] = [{ start: 0, end: MiB - 1, pos: 100, written: 100, owner: 1 }]
    expect(proposeSplit(segs, 2, MIN)).toBeUndefined()
    segs[0].end = MiB + 100
    expect(proposeSplit(segs, 2, MIN)).toBeDefined()
    expect(proposeSplit(segs, 1, MIN), 'its own').toBeUndefined()
    segs[0].splitting = true
    expect(proposeSplit(segs, 2, MIN)).toBeUndefined()
  })
})

describe('when the server has answered', () => {
  it('the rest is divided where it was asked for', () => {
    const segs = halfDone()
    const split = proposeSplit(segs, 1, MIN)!
    segs[1].pos += 64 * KiB // the victim went on meanwhile
    const taken = commitSplit(segs, split, 1, MIN, 8 * MiB)!
    expect(taken).toEqual({ start: split.at, end: 8 * MiB - 1, pos: split.at, written: split.at, owner: 1 })
    expect(segs[1].end).toBe(split.at - 1)
    expect(segs).toContain(taken)
  })
  it('the victim is past that point: what is left of it is halved, the first bytes of the answer are skipped', () => {
    const segs = halfDone()
    const split = proposeSplit(segs, 1, MIN)!
    segs[1].pos = segs[1].written = split.at + 100 * KiB
    const taken = commitSplit(segs, split, 1, MIN, 8 * MiB)!
    expect(taken.start).toBeGreaterThan(segs[1].pos)
    expect(segs[1].end).toBe(taken.start - 1)
    expect(taken.end).toBe(8 * MiB - 1)
  })
  it('… but not for the last scraps, nor when too much would be thrown away', () => {
    const scraps = halfDone()
    const a = proposeSplit(scraps, 1, MIN)!
    scraps[1].pos = scraps[1].end - 600 * KiB
    expect(commitSplit(scraps, a, 1, MIN, 8 * MiB)).toBeUndefined()
    const far = halfDone()
    const b = proposeSplit(far, 1, MIN)!
    far[1].pos = b.at + 10
    expect(commitSplit(far, b, 1, MIN, 4 * KiB)).toBeUndefined()
    expect(far[1].end, 'unchanged').toBe(8 * MiB - 1)
  })
  it('somebody else has divided it meanwhile: nothing', () => {
    const segs = halfDone()
    const split = proposeSplit(segs, 1, MIN)!
    segs[1].end -= MiB
    expect(commitSplit(segs, split, 1, MIN, 8 * MiB)).toBeUndefined()
  })
  it('another stream has read on into it meanwhile: nothing, else two would write there', () => {
    const segs = splitEqual(8 * MiB, 2)
    takeFree(segs, 1)
    takeFree(segs, 2)!.asked = true
    const split = proposeSplit([segs[1]], 3, MIN)!
    segs[0].pos = segs[0].written = segs[0].end + 1
    expect(joinNext(segs, segs[0], 8 * MiB - 1)).toBe(true)
    expect(commitSplit(segs, split, 3, MIN, 8 * MiB)).toBeUndefined()
    expect(segs).toHaveLength(1)
  })
})

describe('joinNext: the running answer is read on', () => {
  it('into the untouched piece behind, when the answer reaches to its end', () => {
    const segs = splitEqual(4 * MiB, 4)
    segs[0].owner = 1
    expect(joinNext(segs, segs[0], 4 * MiB - 1)).toBe(true)
    expect(segs).toHaveLength(3)
    expect(segs[0]).toMatchObject({ start: 0, end: 2 * MiB - 1 })
  })
  it('also into one that somebody has only asked for: nothing is left of it for them', () => {
    const segs = splitEqual(4 * MiB, 2)
    const theirs = segs[1]
    Object.assign(theirs, { owner: 2, asked: true })
    expect(joinNext(segs, segs[0], 4 * MiB - 1)).toBe(true)
    expect(segs).toEqual([{ start: 0, end: 4 * MiB - 1, pos: 0, written: 0 }])
    expect(isComplete(theirs)).toBe(true)
  })
  it('not into one that someone works on, that has begun, or that the answer does not cover', () => {
    const segs = splitEqual(4 * MiB, 4)
    segs[1].owner = 2
    expect(joinNext(segs, segs[0], 4 * MiB - 1)).toBe(false)
    segs[1].owner = undefined
    segs[1].pos = segs[1].written = segs[1].start + 1
    expect(joinNext(segs, segs[0], 4 * MiB - 1)).toBe(false)
    expect(joinNext(segs, segs[2], 4 * MiB - 2)).toBe(false)
    expect(joinNext(segs, segs[3], 4 * MiB - 1), 'the last one').toBe(false)
  })
})

it('markForCheck: the finished stretch before every resume point, as far as there is one', () => {
  const at = (start: number, end: number, pos: number): Segment => ({ start, end, pos, written: pos })
  const segs = [at(0, 99, 0), at(100, 199, 110), at(200, 299, 250), at(300, 399, 300)]
  markForCheck(segs, 64)
  // Before 0 there is nothing; 10 bytes before 110 (100 is where that piece began, nothing is open before it);
  // 50 of the asked 64 before 250; nothing before 300, which is still to come.
  expect(segs.map((s) => s.verify)).toEqual([undefined, 10, 50, undefined])
})

describe('a long random run', () => {
  /** The same numbers every time. */
  const random = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('every open byte belongs to exactly one piece, seed %i', (seed) => {
    const rnd = random(seed)
    const size = Math.floor(8 * MiB + rnd() * 40 * MiB)
    const segs = splitEqual(size, 1 + Math.floor(rnd() * 8))
    /** Worker → what it downloads, and how far its answer reaches. */
    const work = new Map<number, { seg: Segment; cover: number }>()
    const asking = new Map<number, Split>()
    /** The same byte never twice: a set of written stretches would be slow, the pieces' own rule is checked below. */
    let written = 0
    let steps = 0
    const check = (): void => {
      const sorted = [...segs].sort((a, b) => a.start - b.start)
      for (let i = 1; i < sorted.length; i++) expect(sorted[i].start, 'pieces overlap').toBeGreaterThan(sorted[i - 1].end)
      for (const s of segs) {
        expect(s.pos).toBeGreaterThanOrEqual(s.written)
        expect(s.written).toBeLessThanOrEqual(s.end + 1)
      }
      const open = pendingRanges(segs).reduce((n, r) => n + (r.end - r.pos + 1), 0)
      expect(open + confirmedBytes(segs, size)).toBe(size)
    }
    while (confirmedBytes(segs, size) < size) {
      if (++steps > 200_000) throw new Error('never finished')
      const id = Math.floor(rnd() * 8)
      const w = work.get(id)
      if (w) {
        // Still no answer, or it comes; then download a little, or break, or read on into the next piece.
        if (w.seg.asked && rnd() < 0.9) continue
        w.seg.asked = undefined
        if (rnd() < 0.01) {
          w.seg.owner = undefined
          w.seg.pos = w.seg.written
          work.delete(id)
        } else {
          const n = Math.max(0, Math.min(w.seg.end - w.seg.pos + 1, Math.floor(rnd() * 300 * KiB)))
          w.seg.pos += n
          w.seg.written = w.seg.pos
          written += n
          if (w.seg.pos > w.seg.end && !(rnd() < 0.5 && joinNext(segs, w.seg, w.cover))) {
            w.seg.owner = undefined
            work.delete(id)
          }
        }
      } else if (asking.has(id)) {
        const split = asking.get(id)!
        asking.delete(id)
        split.victim.splitting = undefined
        const seg = rnd() < 0.8 ? commitSplit(segs, split, id, MIN, 8 * MiB) : undefined // else: refused
        if (seg) work.set(id, { seg, cover: split.end })
      } else {
        const free = takeFree(segs, id)
        if (free) {
          free.asked = true
          work.set(id, { seg: free, cover: rnd() < 0.3 ? size - 1 : free.end })
        } else {
          const split = proposeSplit(segs, id, MIN)
          if (split) {
            split.victim.splitting = true
            asking.set(id, split)
          }
        }
      }
      if (steps % 50 === 0) check()
    }
    check()
    expect(pendingRanges(segs)).toEqual([])
    expect(written, 'no byte was fetched twice').toBe(size)
  })
})

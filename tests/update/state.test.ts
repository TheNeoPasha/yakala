/**
 * What the updater keeps between starts (src/main/update/state.ts), and the room it asks for before it
 * fetches an installer (space.ts).
 */
import { closeSync, constants, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { missingSpace, needsPerDrive } from '../../src/main/update/space'
import { createUpdateStore, readState, sanitizeState, since, type UpdateState } from '../../src/main/update/state'

describe('update.json', () => {
  let dir = ''
  let file = ''
  const warnings: unknown[][] = []
  const open = (): ReturnType<typeof createUpdateStore> => createUpdateStore(file, { warn: (...a: unknown[]) => void warnings.push(a) })
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'yakala-state-'))
    file = join(dir, 'update.json')
    warnings.length = 0
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('is on the disk when set() answers, and what is set to undefined goes', () => {
    const s = open()
    expect(s.get()).toEqual({})
    expect(s.set({ lastVersion: '1.0.6', pending: { from: '1.0.6', to: '1.0.7', hidden: true }, resume: ['a', 'b'] })).toBe(true)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ lastVersion: '1.0.6', pending: { from: '1.0.6', to: '1.0.7', hidden: true }, resume: ['a', 'b'] })
    expect(open().get()).toEqual(s.get())
    s.get().resume?.push('c') // a copy: what is not saved is not known either
    expect(s.get().resume).toEqual(['a', 'b'])
    s.set({ pending: undefined })
    expect(open().get()).toEqual({ lastVersion: '1.0.6', resume: ['a', 'b'] })
  })

  it('says when it cannot be saved, and tries again with the next change, whatever that is', () => {
    const s = open()
    mkdirSync(file) // a folder where the file should be
    expect(s.set({ pending: { from: '1.0.6', to: '1.0.7', hidden: false, at: 5 } })).toBe(false)
    expect(warnings).not.toEqual([])
    // Nothing new to say, but it is still not on the disk: "saved" would be a lie.
    expect(s.set({ pending: { from: '1.0.6', to: '1.0.7', hidden: false, at: 5 } })).toBe(false)
    expect(readdirSync(dir)).toEqual(['update.json']) // and no half of a file is left
    rmSync(file, { recursive: true })
    expect(s.set({})).toBe(true)
    expect(open().get()).toEqual(s.get())
  })

  it('what is on the disk already is not written again', () => {
    const s = open()
    s.set({ lastVersion: '1.0.6' })
    rmSync(file)
    expect(s.set({ lastVersion: '1.0.6' })).toBe(true)
    expect(readdirSync(dir)).toEqual([])
  })

  it.runIf(process.platform === 'win32')('one that another program has open is waited for', () => {
    writeFileSync(file, '{"lastVersion":"1.0.6"}')
    const held = openSync(file, constants.O_RDONLY | 0x10000000) // nobody else may read it
    const t = performance.now()
    expect(readState(file, [20, 30])).toEqual({})
    expect(performance.now() - t).toBeGreaterThan(40)
    closeSync(held)
    expect(readState(file, [20, 30])).toEqual({ lastVersion: '1.0.6' })
  })

  it('a damaged file means that nothing is known', () => {
    for (const text of ['', '{', '[]', 'null', '"x"']) {
      writeFileSync(file, text)
      expect(open().get(), text).toEqual({})
    }
  })

  it('every field is checked on its own, and what is not as expected is left out', () => {
    const good: UpdateState = {
      lastVersion: '1.0.6',
      lastCheck: 5,
      lastTry: 6,
      failures: 2,
      envelope: '{}',
      later: { version: '1.0.7', until: 9 },
      told: '1.0.7',
      pending: { from: '1.0.6', to: '1.0.7', hidden: false, at: 10 },
      resume: ['a'],
      news: { from: '1.0.5' },
      problem: { code: 'start-failed', version: '1.0.7' }
    }
    expect(sanitizeState(good)).toEqual(good)
    expect(
      sanitizeState({
        lastVersion: 'latest',
        lastCheck: '5',
        failures: -1,
        envelope: 'x'.repeat(70_000),
        later: { version: '1.0.7' },
        told: 7,
        pending: { from: '1.0.6' },
        resume: ['a', 7, 'x'.repeat(65)],
        news: { from: '<b>' },
        problem: { code: 'untrusted', version: '1.0.7' },
        more: true
      })
    ).toEqual({ resume: ['a'], news: {} })
    // Somebody can paste 2,000 links at once.
    expect(sanitizeState({ resume: Array.from({ length: 2000 }, (_, i) => String(i)) }).resume).toHaveLength(2000)
    expect(sanitizeState({ resume: Array.from({ length: 6000 }, (_, i) => String(i)) }).resume).toHaveLength(5000)
  })

  it('written by somebody else: no path, no number and no list gets further than it may', () => {
    const pending = (p: object): unknown => sanitizeState({ pending: { from: '1.0.6', to: '1.0.7', hidden: false, ...p } }).pending
    for (const to of ['..\\..\\x', '1.0.7\\..\\x', '1.0.7 ', '1.0.7\n', '１.0.7', '1', '1.0.7.8.9', '1234567.0', '', null, ['1.0.7'], { toString: () => '1.0.7' }]) {
      expect(pending({ to }), JSON.stringify(to)).toBeUndefined()
    }
    for (const at of [-1, '5', null, {}]) expect(pending({ at }), JSON.stringify(at)).toEqual({ from: '1.0.6', to: '1.0.7', hidden: false })
    for (const hidden of [1, 'true', {}, null]) expect(pending({ hidden }), JSON.stringify(hidden)).toEqual({ from: '1.0.6', to: '1.0.7', hidden: false })
    // A number that is too large for one (1e999) comes out of the file as Infinity.
    const read = (text: string): UpdateState => (writeFileSync(file, text), readState(file))
    expect(read('{"lastCheck":1e999,"lastTry":-1e999,"failures":1e999,"pending":{"from":"1.0.6","to":"1.0.7","at":1e999},"later":{"version":"1.0.7","until":1e999}}')).toEqual({
      pending: { from: '1.0.6', to: '1.0.7', hidden: false }
    })
    // A fraction as the number of failures would make the time of the next look no time at all.
    expect(read('{"failures":1.5}')).toEqual({})
    expect(read('{"__proto__":{"told":"1.0.7"},"constructor":1,"resume":{"length":3}}')).toEqual({})
    expect(read('{"told":"1.0.7","told":"1.0.8"}')).toEqual({ told: '1.0.8' })
    expect(read(`{"told":"1.0.7","resume":${'['.repeat(100_000)}${']'.repeat(100_000)}}`).resume ?? []).toEqual([])
  })
})

describe('how long ago', () => {
  const now = Date.parse('2026-12-20T08:00:00Z')
  it('a time that is missing or lies in the future says nothing, as if it had been for ever ago', () => {
    expect(since(now - 5000, now)).toBe(5000)
    expect(since(now + 5 * 60_000, now)).toBe(-5 * 60_000) // a clock is put right by a little
    expect(since(now + 5 * 60_000 + 1, now)).toBe(Infinity)
    expect(since(undefined, now)).toBe(Infinity)
  })
})

describe('room on the drives', () => {
  const MB = 1024 * 1024
  const size = 233 * MB
  const unpacked = 716 * MB
  const one = { updates: 'C:\\a\\updates', temp: 'C:\\Temp', install: 'c:\\b' }

  it('everything on one drive: the download, the archive and its content in %TEMP%, the new version and the installer’s copy', () => {
    expect([...needsPerDrive({ size, have: 0, unpacked }, one)]).toEqual([['c:\\', 3 * size + 2 * unpacked]])
  })

  it('what is fetched already counts no more', () => {
    expect([...needsPerDrive({ size, have: size, unpacked }, one).values()]).toEqual([2 * size + 2 * unpacked])
  })

  it('on another drive %TEMP% takes the old version as well', () => {
    const needs = needsPerDrive({ size, have: 0, unpacked }, { updates: 'D:\\u', temp: 'E:\\t', install: 'C:\\b' })
    expect(Object.fromEntries(needs)).toEqual({ 'd:\\': size, 'e:\\': size + 2 * unpacked, 'c:\\': size + unpacked })
  })

  it('names the drive that lacks most; a drive that cannot be asked is no reason to refuse', async () => {
    const dirs = { updates: 'D:\\u', temp: 'E:\\t', install: 'C:\\b' }
    const ask = (free: Record<string, number>): ReturnType<typeof missingSpace> =>
      missingSpace({ size, have: 0, unpacked }, dirs, async (root) => {
        if (!(root in free)) throw new Error('not ready')
        return free[root]
      })
    expect(await ask({ 'c:\\': 1e12, 'd:\\': 1e12, 'e:\\': 1e12 })).toMatchObject({ missing: 0 })
    expect(await ask({ 'c:\\': 0, 'd:\\': 0, 'e:\\': 0 })).toEqual({ missing: size + 2 * unpacked + 100 * MB, needs: size + 2 * unpacked + 100 * MB })
    expect(await ask({ 'd:\\': 1e12 })).toMatchObject({ missing: 0 })
    expect(await ask({})).toBeUndefined()
  })
})

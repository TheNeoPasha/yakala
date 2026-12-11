/**
 * Does the installer run? (src/main/core/running.ts) Asked with Windows' own tasklist about a copy of its own
 * sort.exe, which has no window and waits for its input; a virus scanner is played by a file that is held.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { closeSync, constants, copyFileSync, mkdtempSync, openSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isHeld, isListed, isListedSync, isRunning, isRunningSync, waitUntilRunning } from '../../src/main/core/running'

const windows = process.platform === 'win32'
/** Windows only: opened like this, nobody else may open the file (FILE_SHARE none). */
const EXCLUSIVE = 0x10000000
// tasklist knows programs by their names: another run of these tests on this computer must not have the same.
const NAME = `Yakala-Setup-1.0.${process.pid}.exe`

let dir = ''
let exe = ''
let child: ChildProcess | undefined
let held: number | undefined
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'yakala, a=b '))
  exe = join(dir, NAME)
  writeFileSync(exe, 'no program')
})
afterEach(() => {
  child?.kill()
  child = undefined
  if (held !== undefined) closeSync(held)
  held = undefined
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true, maxRetries: 10 })
})

const run = (): ChildProcess => {
  copyFileSync(join(process.env['SystemRoot'] ?? 'C:/Windows', 'System32', 'sort.exe'), exe)
  return (child = spawn(exe, [], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true }))
}
const hold = (): void => void (held = openSync(exe, constants.O_RDONLY | EXCLUSIVE))

describe.runIf(windows)('a program on this computer', () => {
  it('one that nobody has started does not run', async () => {
    for (const file of [exe, join(dir, 'nothing.exe')]) {
      expect(isHeld(file)).toBe(false)
      expect(await isRunning(file)).toBe(false)
      expect(isRunningSync(file)).toBe(false)
    }
    expect(await isListed(NAME)).toBe(false)
    expect(isListedSync(NAME, 5000)).toBe(false)
  })

  it('one that was started does, until it ends', async () => {
    const program = run()
    await expect.poll(() => isRunning(exe), { timeout: 10_000 }).toBe(true)
    expect(isRunningSync(exe)).toBe(true)
    expect(await isListed(NAME.toUpperCase())).toBe(true) // Windows does not care about capitals either
    expect(await isListed(NAME.slice(1))).toBe(false)
    program.stdin?.end()
    await expect.poll(() => isRunning(exe), { timeout: 10_000 }).toBe(false)
    expect(isRunningSync(exe)).toBe(false)
  })

  it('a file that a virus scanner holds looks the same, but Windows knows no such program', async () => {
    hold()
    expect(isHeld(exe)).toBe(true)
    expect(await isRunning(exe)).toBe(false)
    expect(isRunningSync(exe)).toBe(false)
  })
})

describe.runIf(windows)('Windows cannot be asked', () => {
  it('an error, an answer that takes too long, no tasklist at all: no answer, and nothing is thrown', async () => {
    expect(await isListed('a*b.exe')).toBeUndefined() // not a name, so tasklist refuses it
    expect(isListedSync('a*b.exe', 5000)).toBeUndefined()
    expect(await isListed(NAME, 1)).toBeUndefined()
    expect(isListedSync(NAME, 1)).toBeUndefined()
    vi.stubEnv('SystemRoot', dir)
    expect(await isListed(NAME)).toBeUndefined()
    expect(isListedSync(NAME, 5000)).toBeUndefined()
  })

  it('then the file that is held decides, at the start after a second look', async () => {
    const asked: string[] = []
    const nobody = async (name: string): Promise<undefined> => void asked.push(name)
    const nobodySync = (name: string): undefined => void asked.push(name)
    expect(await isRunning(exe, nobody)).toBe(false)
    expect(isRunningSync(exe, nobodySync)).toBe(false)
    expect(asked).toEqual([]) // nobody holds it: nobody is asked
    hold()
    expect(await isRunning(exe, nobody)).toBe(true)
    expect(isRunningSync(exe, nobodySync)).toBe(true)
    expect(asked).toEqual([NAME, NAME])
  })

  it('…and a scanner that is done meanwhile keeps nobody out', async () => {
    const scanner = new Worker(
      `const { closeSync, openSync } = require('node:fs')
       const { parentPort, workerData } = require('node:worker_threads')
       const fd = openSync(workerData.exe, ${constants.O_RDONLY | EXCLUSIVE})
       parentPort.postMessage('holds it')
       setTimeout(() => closeSync(fd), 250)`,
      { eval: true, workerData: { exe } }
    )
    await new Promise((r) => scanner.once('message', r))
    expect(isHeld(exe)).toBe(true)
    expect(isRunningSync(exe, () => undefined)).toBe(false)
    await scanner.terminate()
  })

  it('a start never waits for long', () => {
    hold()
    const t = performance.now()
    let patience = 0
    isRunningSync(exe, (_name, timeout) => void (patience = timeout))
    expect(performance.now() - t + patience).toBeLessThan(2300)
  })
})

describe('waiting for it', () => {
  /** Looks every `step` ms of a pretended time; `seen` says whether it runs at that moment. */
  async function wait(seen: (ms: number) => boolean, step = 100): Promise<{ started: boolean; after: number }> {
    let t = 0
    const started = await waitUntilRunning(exe, { everyMs: 0, now: () => t, running: () => seen((t += step)) })
    return { started, after: t }
  }

  it('only when it has been running for a moment without a break', async () => {
    expect(await wait((t) => t > 900)).toEqual({ started: true, after: 2500 })
  })

  it('what runs for a second only is no start', async () => {
    const r = await wait((t) => (t > 300 && t < 1300) || t > 5000)
    expect(r.started).toBe(true)
    expect(r.after).toBeGreaterThanOrEqual(6500)
  })

  it('it was there and is gone: no need to wait for the whole time', async () => {
    const r = await wait((t) => t > 300 && t < 1300)
    expect(r.started).toBe(false)
    expect(r.after).toBeLessThan(12_000)
  })

  it('nothing ever comes: a minute and a half', async () => {
    const r = await wait(() => false, 5000)
    expect(r.started).toBe(false)
    expect(r.after).toBeGreaterThanOrEqual(90_000)
  })

  it.runIf(windows)('the real thing: a program that is started meanwhile, and a file that is only held', async () => {
    const program = waitUntilRunning(exe, { everyMs: 50, steadyMs: 300, timeoutMs: 20_000 })
    setTimeout(run, 200)
    expect(await program).toBe(true)
    child!.stdin?.end()
    await expect.poll(() => isHeld(exe), { timeout: 10_000 }).toBe(false)
    hold()
    expect(await waitUntilRunning(exe, { everyMs: 50, steadyMs: 100, timeoutMs: 1000 })).toBe(false)
  })
})

/**
 * Does this program run? Yakala asks it about the installer: before it leaves for it, and when somebody
 * opens Yakala while the installer is at work (app-update.ts).
 *
 * Windows lets nobody open a program's file for writing while it runs. That is the quick first look, but a
 * virus scanner that reads a fresh file can hold it in the same way. So tasklist has the last word: it
 * names the programs that run. When it cannot be asked, the held file is all there is to go by.
 */
import { execFile, spawnSync } from 'node:child_process'
import { closeSync, openSync } from 'node:fs'
import { basename } from 'node:path'
import { system32 } from '../util/system32'

/** Is the file open somewhere in a way that keeps everybody from writing to it? */
export function isHeld(file: string): boolean {
  try {
    closeSync(openSync(file, 'r+'))
    return false
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EBUSY'
  }
}

const question = (name: string): string[] => ['/FI', `IMAGENAME eq ${name}`, '/FO', 'CSV', '/NH']
/** A line for each such process begins with the name in quotes. Everything else tasklist says is in the language of Windows. */
const names = (answer: string, name: string): boolean => answer.toLowerCase().includes(`"${name.toLowerCase()}"`)

/** Does a program with this file name run? Undefined: Windows could not be asked, or did not answer in time. */
export function isListed(name: string, timeout = 5000): Promise<boolean | undefined> {
  return new Promise((done) => {
    try {
      execFile(system32('tasklist.exe'), question(name), { windowsHide: true, timeout, encoding: 'latin1' }, (e, answer) => done(e ? undefined : names(answer, name)))
    } catch {
      done(undefined) // a rule of the computer's administrator refuses it at once
    }
  })
}

/** isListed() for the very start of Yakala, when nothing else may happen before the answer. */
export function isListedSync(name: string, timeout: number): boolean | undefined {
  const r = spawnSync(system32('tasklist.exe'), question(name), { windowsHide: true, timeout, encoding: 'latin1' })
  return r.status === 0 ? names(r.stdout, name) : undefined
}

export const isRunning = async (exe: string, listed: typeof isListed = isListed): Promise<boolean> => isHeld(exe) && (await listed(basename(exe))) !== false

/** isRunning() at the start, in less than two seconds whatever happens. */
export function isRunningSync(exe: string, listed: typeof isListedSync = isListedSync): boolean {
  if (!isHeld(exe)) return false
  const answer = listed(basename(exe), 1200)
  if (answer !== undefined) return answer
  // Once more after a moment: a virus scanner holds a file only briefly.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 700)
  return isHeld(exe)
}

/**
 * Waits until the program has been running for `steadyMs` without a break: one that is refused or ended at
 * once has not started. False when that does not happen within `timeoutMs`, or when the program was there
 * and has been gone again for `goneMs`.
 */
export async function waitUntilRunning(
  exe: string,
  o: { timeoutMs?: number; steadyMs?: number; goneMs?: number; everyMs?: number; running?: (exe: string) => boolean | Promise<boolean>; now?: () => number } = {}
): Promise<boolean> {
  const now = o.now ?? (() => performance.now())
  const running = o.running ?? isRunning
  const end = now() + (o.timeoutMs ?? 90_000)
  let since: number | undefined
  let lastSeen: number | undefined
  while (now() < end) {
    // Not often, and not at once: in the microseconds in which a look has the file open, Windows could not start it.
    await new Promise((r) => setTimeout(r, o.everyMs ?? 400))
    if (!(await running(exe))) {
      since = undefined
      if (lastSeen !== undefined && now() - lastSeen >= (o.goneMs ?? 10_000)) return false
    } else {
      lastSeen = now()
      since ??= lastSeen
      if (lastSeen - since >= (o.steadyMs ?? 1500)) return true
    }
  }
  return false
}

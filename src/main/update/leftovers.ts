/**
 * An installer moves the old version to %TEMP%\ns????.tmp\old-install and deletes it there. When an open AI
 * session still runs the old Yakala.exe (mcp/yakala-mcp.mjs), about 240 MB stay behind with every update, and
 * the installer never comes back for them. Yakala does. Nothing else in %TEMP% is touched. (When %TEMP% is on
 * another drive, that folder lies beside the one in which Yakala is installed.)
 */
import { lstat, open, readdir, rmdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import type { Logger } from '../contracts'

/** While an installer is at work, this can be the only copy of the old version. */
export const LEFT_FOR_MS = 10 * 60_000
/** The names are electron-builder's (templates/nsis/uninstaller.nsh) and the program's. */
const OLD = 'old-install'
const EXE = 'Yakala.exe'

/** Was the old version left here, long enough ago, and does nobody run it any more? Whatever cannot be told is a no. */
async function isLeft(dir: string, now: number): Promise<boolean> {
  try {
    const old = join(dir, OLD)
    const exe = join(old, EXE)
    const folders = [await lstat(dir), await lstat(old)]
    if (!folders.every((f) => f.isDirectory()) || !(await lstat(exe)).isFile()) return false
    // The folders are as old as the update. The files are not: they keep their times when they are moved.
    if (now - Math.max(...folders.flatMap((f) => [f.birthtimeMs, f.mtimeMs])) < LEFT_FOR_MS) return false
    // Windows lets nobody open a program for writing while it runs. (It can be renamed: that says nothing.)
    await (await open(exe, 'r+')).close()
    return true
  } catch {
    return false
  }
}

/** Deletes what is in the folder, all but `keep`. A link goes as what it is: what it leads to is not touched. */
async function empty(dir: string, keep?: string): Promise<void> {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name === keep) continue
    const path = join(dir, e.name)
    if (!e.isDirectory()) await unlink(path)
    else {
      await empty(path)
      await rmdir(path)
    }
  }
}

/** Clears away what updates have left in this folder. What is still in use, or cannot be deleted, stays for the next time. */
export async function clearLeftovers(temp: string, log: Pick<Logger, 'info' | 'warn'>, now = Date.now()): Promise<void> {
  for (const name of await readdir(temp).catch(() => [])) {
    const dir = join(temp, name)
    if (!/^ns\w*\.tmp$/i.test(name) || !(await isLeft(dir, now))) continue
    const old = join(dir, OLD)
    try {
      await empty(dir, OLD)
      // The program goes last: by it the rest is found again when something in between cannot be deleted.
      await empty(old, EXE)
      await unlink(join(old, EXE))
      await rmdir(old)
      await rmdir(dir)
      log.info(`deleted the old version that an update had left in ${name}`)
    } catch (err) {
      log.warn(`the old version in ${name} cannot be deleted yet:`, (err as NodeJS.ErrnoException).code)
    }
  }
}

/**
 * File-system helpers for the HTTP engine (Windows-aware: sharing violations are retried).
 */
import { mkdir, rename, rm, stat, statfs } from 'node:fs/promises'
import { EngineError } from '../../contracts'

const TRANSIENT = new Set(['EBUSY', 'EPERM', 'EACCES', 'EAGAIN'])

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export function fsCode(e: unknown): string {
  return typeof e === 'object' && e !== null && typeof (e as { code?: unknown }).code === 'string'
    ? (e as { code: string }).code
    : ''
}

/** Maps an fs error to the user-facing error codes. */
export function fsError(e: unknown, what: string): EngineError {
  const code = fsCode(e)
  const msg = e instanceof Error ? e.message : String(e)
  if (code === 'ENOSPC' || code === 'EDQUOT') return new EngineError('disk-full', `Not enough disk space (${what})`, msg)
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS' || code === 'EISDIR' || code === 'ENOTDIR')
    return new EngineError('permission', `Cannot write to the target folder (${what})`, msg)
  if (code === 'EBUSY') return new EngineError('permission', `Another program has the file open (${what})`, msg)
  if (code === 'ENAMETOOLONG') return new EngineError('permission', `The file path is too long (${what})`, msg)
  if (code === 'ENOENT') return new EngineError('permission', `The target folder is not available (${what})`, msg)
  return new EngineError('unknown', `File system error while ${what}: ${code || msg}`, msg)
}

export async function ensureDir(dir: string): Promise<void> {
  try {
    await mkdir(dir, { recursive: true })
  } catch (e) {
    throw fsError(e, 'creating the folder')
  }
}

/** Free bytes for the volume of `dir`, or undefined if the OS cannot tell. */
export async function freeSpace(dir: string): Promise<number | undefined> {
  try {
    const s = await statfs(dir)
    const free = Number(s.bavail) * Number(s.bsize)
    return Number.isFinite(free) ? free : undefined
  } catch {
    return undefined
  }
}

export async function exists(p: string): Promise<boolean> {
  try {
    await stat(p)
    return true
  } catch {
    return false
  }
}

/** Deletes a file, retrying for a few seconds while Windows still holds it open. Never throws. */
export async function removeFile(p: string, attempts = 12): Promise<boolean> {
  for (let i = 0; ; i++) {
    try {
      await rm(p, { force: true })
      return true
    } catch (e) {
      if (i >= attempts - 1 || !TRANSIENT.has(fsCode(e))) return false
      await sleep(Math.min(500, 20 * 2 ** i))
    }
  }
}

/** Renames, retrying while antivirus/indexers lock the fresh file (common right after a download). */
export async function renameRetry(from: string, to: string, attempts = 14): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      await rename(from, to)
      return
    } catch (e) {
      if (i >= attempts - 1 || !TRANSIENT.has(fsCode(e))) throw fsError(e, 'renaming the finished file')
      await sleep(Math.min(1000, 25 * 2 ** i))
    }
  }
}

/**
 * Small facts about this Windows user's computer that every AI-app adapter needs: the environment
 * (case-insensitive like Windows), the folders apps keep their settings in, and how Windows
 * compares paths. Pure Node, nothing is started here.
 */
import { stat } from 'node:fs/promises'
import { join, win32 } from 'node:path'

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** Windows does not care about the case of a variable's name; a copied environment object does ("Path"). */
export function envVar(env: NodeJS.ProcessEnv, name: string): string {
  const exact = env[name]
  if (exact) return exact
  const wanted = name.toLowerCase()
  for (const [key, value] of Object.entries(env)) if (value && key.toLowerCase() === wanted) return value
  return ''
}

/** "C:\…": not "bin" (relative), not "\bin" (relative to the current drive), not "\\host\share". */
export const DRIVE_PATH = /^[a-z]:[\\/]/i

/** A variable that names a folder, only when it is a full local path (a relative one means "wherever the app runs"). */
export function folderVar(env: NodeJS.ProcessEnv, name: string): string {
  const value = envVar(env, name).replace(/"/g, '').trim()
  return DRIVE_PATH.test(value) ? value : ''
}

/**
 * The folders of PATH that are searched: full local paths only. A relative entry means "wherever
 * the app happens to run", and even looking into \\host\share signs in to that host with the
 * user's Windows credentials.
 */
export function pathFolders(env: NodeJS.ProcessEnv): string[] {
  const seen = new Set<string>()
  const folders: string[] = []
  for (const entry of envVar(env, 'PATH').split(';')) {
    const folder = entry.replace(/"/g, '').trim()
    const key = folder.toLowerCase()
    if (!DRIVE_PATH.test(folder) || seen.has(key)) continue
    seen.add(key)
    folders.push(folder)
  }
  return folders
}

/** The user's roaming and local AppData folders; their usual places under the home folder when the variables are missing. */
export function appDataFolders(env: NodeJS.ProcessEnv, homeDir: string): { roaming: string; local: string } {
  return {
    roaming: folderVar(env, 'APPDATA') || join(homeDir, 'AppData', 'Roaming'),
    local: folderVar(env, 'LOCALAPPDATA') || join(homeDir, 'AppData', 'Local')
  }
}

/** cmd.exe, taskkill.exe … by their full path: a program of the same name elsewhere on PATH must not be the one that runs. */
export function systemFile(env: NodeJS.ProcessEnv, ...parts: string[]): string {
  return join(envVar(env, 'SystemRoot') || envVar(env, 'windir') || 'C:\\Windows', 'System32', ...parts)
}

export async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

export async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

/**
 * One letter the way Windows folds it to compare names: to upper case, one UTF-16 unit at a time.
 * A letter whose upper case is longer ("ß" → "SS") stays as it is. Upper, not lower, case: it
 * makes "ı" and "I" the same and keeps "İ" apart from "i", like the file system does (a user
 * folder can be called "Işık").
 */
const foldLetter = (c: string): string => {
  const upper = c.toUpperCase()
  return upper.length === 1 ? upper : c
}

/** The way Windows compares paths: upper and lower case are the same, and so are / and \. */
export function samePath(a: string, b: string): boolean {
  const fold = (p: string): string => Array.from(win32.normalize(p).replace(/\\+$/, ''), foldLetter).join('')
  return fold(a) === fold(b)
}

/**
 * Browser cookies → a short-lived Netscape cookies.txt for yt-dlp.
 * The file lives in the engine temp dir, is created with an unguessable name, and is deleted as
 * soon as the probe, or the download with all its runs, is over (also on error / kill), at a Windows session end even while it runs
 * (deleteCookieFilesSync), and what a crash left at the next start. Cookie values are never logged.
 */
import { randomBytes } from 'node:crypto'
import { readdirSync, rmSync } from 'node:fs'
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CookieRecord } from '../../../shared/types'

const FILE_PREFIX = 'yk-cookies-'
const clean = (s: string): string => s.replace(/[\t\r\n\0]/g, '')

/** One cookies.txt line, or null for records that cannot be expressed / are garbage. */
export function cookieLine(c: CookieRecord): string | null {
  if (!c || typeof c.name !== 'string' || typeof c.domain !== 'string') return null
  const name = clean(c.name)
  const rawDomain = clean(c.domain).trim().toLowerCase()
  if (!name || !rawDomain || /\s/.test(rawDomain)) return null
  const hostOnly = c.hostOnly ?? !rawDomain.startsWith('.')
  const bare = rawDomain.replace(/^\.+/, '')
  if (!bare) return null
  const domain = hostOnly ? bare : `.${bare}`
  const path = clean(typeof c.path === 'string' && c.path ? c.path : '/') || '/'
  const exp = typeof c.expirationDate === 'number' && Number.isFinite(c.expirationDate) ? Math.max(0, Math.floor(c.expirationDate)) : 0
  const value = clean(typeof c.value === 'string' ? c.value : '')
  return [
    `${c.httpOnly ? '#HttpOnly_' : ''}${domain}`,
    hostOnly ? 'FALSE' : 'TRUE',
    path,
    c.secure ? 'TRUE' : 'FALSE',
    String(exp),
    name,
    value
  ].join('\t')
}

export function toNetscapeCookies(cookies: readonly CookieRecord[]): string {
  const lines = ['# Netscape HTTP Cookie File', '# Written by Yakala for a single download; deleted right after.', '']
  for (const c of cookies) {
    const line = cookieLine(c)
    if (line) lines.push(line)
  }
  return lines.join('\n') + '\n'
}

export interface CookieFile {
  path: string
  dispose(): Promise<void>
}

/** Cookie files this process has written and not deleted yet: a running probe/download reads them. */
const live = new Set<string>()
const liveKey = (p: string): string => p.toLowerCase()

export async function writeCookieFile(cookies: readonly CookieRecord[], dir: string): Promise<CookieFile> {
  await mkdir(dir, { recursive: true })
  const path = join(dir, `${FILE_PREFIX}${randomBytes(12).toString('hex')}.txt`)
  live.add(liveKey(path))
  try {
    await writeFile(path, toNetscapeCookies(cookies), { encoding: 'utf8', mode: 0o600 })
  } catch (e) {
    live.delete(liveKey(path))
    await rm(path, { force: true }).catch(() => {})
    throw e
  }
  let disposed = false
  return {
    path,
    async dispose() {
      if (disposed) return
      disposed = true
      await rm(path, { force: true }).catch(() => {})
      live.delete(liveKey(path))
    }
  }
}

/**
 * Removes cookie files no probe/download of this process uses: what a crash, "End task", a power
 * loss or a killed session left behind. They hold the user's browser session, so they go at once,
 * however young — the temp dir belongs to this profile alone (one app instance per profile), so a
 * file this process did not write cannot belong to a running yt-dlp. (An age limit kept a crash's
 * file whenever the app was restarted within that time, i.e. almost always, for the whole session.)
 * `maxAgeMs` — only files at least this old.
 */
export async function sweepCookieFiles(dir: string, maxAgeMs = 0): Promise<number> {
  let names: string[]
  try {
    names = await readdir(dir)
  } catch {
    return 0
  }
  let removed = 0
  const now = Date.now()
  for (const n of names) {
    if (!n.startsWith(FILE_PREFIX)) continue
    const p = join(dir, n)
    if (live.has(liveKey(p))) continue
    try {
      const s = await stat(p)
      // No age limit: no clock comparison either (mtimeMs has sub-ms precision, Date.now() has not).
      if (s.isFile() && (maxAgeMs <= 0 || now - s.mtimeMs >= maxAgeMs)) {
        await rm(p, { force: true })
        removed++
      }
    } catch {
      /* gone */
    }
  }
  return removed
}

/**
 * Deletes every cookie file in `dir` at once, those of running probes and downloads too: for a
 * Windows session end, when the process may be gone before any await resolves and the session
 * takes yt-dlp with it. Never throws; a file still open (yt-dlp reads it when it starts) stays for
 * the next start's sweep. Returns how many were deleted.
 */
export function deleteCookieFilesSync(dir: string): number {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return 0
  }
  let removed = 0
  for (const n of names) {
    if (!n.startsWith(FILE_PREFIX)) continue
    const p = join(dir, n)
    try {
      rmSync(p, { force: true })
      live.delete(liveKey(p))
      removed++
    } catch {
      /* still open, or a folder: the next start's sweep */
    }
  }
  return removed
}

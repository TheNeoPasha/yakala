/**
 * Mark of the Web for downloaded programs, scripts, archives and documents: the NTFS
 * `Zone.Identifier` stream a browser writes, so SmartScreen / Office Protected View / Explorer's
 * archive propagation still protect a file the extension handed over from the browser (and that
 * "Aç" opens directly). Media files stay unmarked: Explorer no longer previews marked files, and
 * media are what people preview most. Best effort — FAT/exFAT drives have no streams.
 * Which types count lives in ../filetypes.ts, shared with the yt-dlp engine.
 */
import { stat, writeFile } from 'node:fs/promises'
import { needsMark } from '../filetypes'

export { isProgram, needsMark } from '../filetypes'

/** URL without query / fragment (signed URLs carry tokens). */
function plainUrl(url: string | undefined): string | undefined {
  if (!url) return undefined
  try {
    const u = new URL(url)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined
    return `${u.origin}${u.pathname}`
  } catch {
    return undefined
  }
}

/** Writes `<file>:Zone.Identifier` (ZoneId=3, Internet) for risky types on Windows. Never throws. */
export async function markFromInternet(filePath: string, url: string, pageUrl?: string): Promise<boolean> {
  if (process.platform !== 'win32' || !needsMark(filePath)) return false
  const lines = ['[ZoneTransfer]', 'ZoneId=3']
  const referrer = plainUrl(pageUrl)
  const host = plainUrl(url)
  if (referrer) lines.push(`ReferrerUrl=${referrer}`)
  if (host) lines.push(`HostUrl=${host}`)
  try {
    // Writing a stream of a missing file creates that file (empty): never leave a 0-byte file
    // behind when the download was moved or deleted right after the rename.
    if (!(await stat(filePath)).isFile()) return false
    await writeFile(`${filePath}:Zone.Identifier`, `${lines.join('\r\n')}\r\n`, 'utf8')
    return true
  } catch {
    return false
  }
}

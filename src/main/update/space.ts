/**
 * How much room an update takes while it runs, so that Yakala can say "not enough" before 230 MB are
 * fetched. The numbers follow electron-builder's one-click installer (templates/nsis): it unpacks its
 * archive into %TEMP%, moves the old version there too, copies the new one into the install folder and a
 * copy of itself to %LOCALAPPDATA% (which build/installer.nsh deletes again). When the installer runs out
 * of room halfway, the old version is gone already: so this is asked generously.
 */
import { statfs } from 'node:fs/promises'
import { parse } from 'node:path'

export interface SpaceNeed {
  /** Bytes of the installer, of what is there of it, and of the installed app. */
  size: number
  have: number
  unpacked: number
}

const MARGIN = 100 * 1024 * 1024

/** Bytes per drive ("c:\"): the updates folder, %TEMP% and the install folder may be on three. */
export function needsPerDrive(n: SpaceNeed, dirs: { updates: string; temp: string; install: string }): Map<string, number> {
  const drive = (p: string): string => parse(p).root.toLowerCase()
  const out = new Map<string, number>()
  const add = (p: string, bytes: number): void => void out.set(drive(p), (out.get(drive(p)) ?? 0) + bytes)
  add(dirs.updates, Math.max(0, n.size - n.have))
  // The archive and what comes out of it; on another drive than the install folder the old version as well.
  add(dirs.temp, n.size + n.unpacked + (drive(dirs.temp) === drive(dirs.install) ? 0 : n.unpacked))
  add(dirs.install, n.size + n.unpacked)
  return out
}

/** The drive that lacks most, or enough room everywhere (missing 0). Undefined when no drive could be asked. */
export async function missingSpace(
  n: SpaceNeed,
  dirs: { updates: string; temp: string; install: string },
  free: (root: string) => Promise<number> = async (root) => {
    const s = await statfs(root)
    return s.bavail * s.bsize
  }
): Promise<{ missing: number; needs: number } | undefined> {
  let worst: { missing: number; needs: number } | undefined
  for (const [root, bytes] of needsPerDrive(n, dirs)) {
    const needs = bytes + MARGIN
    const have = await free(root).catch(() => undefined)
    if (have === undefined) continue
    const missing = Math.max(0, needs - have)
    if (!worst || missing > worst.missing) worst = { missing, needs }
  }
  return worst
}

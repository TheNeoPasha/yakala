/**
 * Leaving another app's package (outside.ts): Yakala starts itself again as if from the desktop.
 * docs/specs/app-update.md, "Inside another app's package".
 */
import { app, shell } from 'electron'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { makeLink, openThroughExplorer } from './outside'
import { packLink } from './protocol'

/** On the command line of the Yakala that was started this way: it never does it again, wherever it finds itself. */
const FLAG = '--outside='
const LINK = join('yakala', 'start.lnk')
/** Explorer needs about a second, on a busy computer a few. */
const PATIENCE_MS = 10_000

/** Was this process started by startOutside()? Then it says so to the one that waits: it takes the shortcut away. */
export function arrivedOutside(argv: readonly string[] = process.argv): boolean {
  const flag = argv.find((a) => a.startsWith(FLAG))
  if (flag === undefined) return false
  const link = flag.slice(FLAG.length)
  try {
    // Nothing but the shortcut, whatever the command line says.
    if (link.endsWith(LINK)) rmSync(link, { force: true, maxRetries: 3 })
  } catch {
    /* the one that waits goes after a while all the same */
  }
  return true
}

/**
 * Starts Yakala again through Explorer with these arguments, and ends this process when that one is there.
 * False when it does not come (no shortcut, no Explorer): then this process holds the single-instance lock
 * again and can go on where it is.
 */
export async function startOutside(args: readonly string[], o: { open?: (link: string) => void; patienceMs?: number } = {}): Promise<boolean> {
  const link = join(app.getPath('temp'), LINK)
  try {
    await app.whenReady()
    mkdirSync(dirname(link), { recursive: true })
    const made = makeLink(process.execPath, [FLAG + link, ...args.map(packLink)], link, (path, fields) => shell.writeShortcutLink(path, 'create', fields))
    app.releaseSingleInstanceLock()
    const open = o.open ?? openThroughExplorer
    open(made)
    for (const end = Date.now() + (o.patienceMs ?? PATIENCE_MS); Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
      if (existsSync(link)) continue
      app.exit(0)
      return true
    }
  } catch {
    /* as if it had not come */
  }
  try {
    rmSync(link, { force: true })
  } catch {
    /* the next one is written over it */
  }
  if (app.requestSingleInstanceLock()) return false
  // Another one runs after all.
  app.exit(0)
  return true
}

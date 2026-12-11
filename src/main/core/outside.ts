/**
 * Starting a program so that it belongs to Windows' own desktop, not to whoever started Yakala.
 *
 * Yakala can be a child of an AI app that was installed as a package (MSIX: Claude Desktop). Windows
 * shows such an app and its children a private copy of AppData and HKEY_CURRENT_USER: an installer
 * started from there would install where Windows and every other program do not look. A child does not
 * even have the package's identity (GetCurrentPackageFullName says "none", Electron's
 * process.windowsStore is undefined), so it cannot be asked; only what happens to a new file shows it.
 *
 * What gets out is Explorer: explorer.exe hands the file to the desktop's own Explorer, which opens it
 * like a double click. It takes no arguments for the program, so a shortcut carries them. Measured on
 * Windows 11 (10.0.26300): spawn and shell.openPath stay inside, Explorer with a shortcut does not.
 */
import { spawn as nodeSpawn } from 'node:child_process'
import { existsSync, realpathSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** Where a file really is. Some RAM and network drives cannot say it: then where it was asked for. */
function realPath(file: string): string {
  try {
    return realpathSync.native(file)
  } catch {
    return file
  }
}

/**
 * The package whose private copy holds this file ("Claude_pzs8sxrjxfjjc"), or undefined. Give it a file
 * that Yakala has just made in its data folder: a folder that existed before is the real one even in
 * there, only new files go to the private copy.
 */
export function packageAround(newFile: string): string | undefined {
  return /\\AppData\\Local\\Packages\\([^\\]+)\\LocalCache\\(?:Local|LocalLow|Roaming)\\/i.exec(realPath(newFile))?.[1]
}

/** Electron's shell.writeShortcutLink(path, 'create', fields), after app.whenReady(). */
export type WriteLink = (path: string, link: { target: string; args: string; cwd: string }) => boolean

/** Quotes one argument the way Windows programs (and NSIS) read it. */
export const quoteArg = (a: string): string => (/^[^\s"]+$/.test(a) ? a : `"${a.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`)

/** Writes the shortcut `link` that starts `exe` with these arguments; answers its real path. Throws when it cannot be made. */
export function makeLink(exe: string, args: readonly string[], link: string, writeLink: WriteLink): string {
  // The real path: one that only exists in a private copy means nothing to the desktop's Explorer.
  const target = realPath(exe)
  rmSync(link, { force: true })
  if (!writeLink(link, { target, args: args.map(quoteArg).join(' '), cwd: dirname(target) }) || !existsSync(link)) throw new Error('the shortcut could not be made')
  return realPath(link)
}

/** Opens a file as a double click on the desktop would. `file` must exist: for a path it does not know Explorer opens the Documents folder. */
export function openThroughExplorer(file: string, o: { spawn?: typeof nodeSpawn; env?: NodeJS.ProcessEnv } = {}): void {
  const env = o.env ?? process.env
  // Always in quotes, which Node leaves out around a path without a space: Explorer reads a bare "," or
  // "=" as its own syntax, and opens the Documents folder instead.
  const child = (o.spawn ?? nodeSpawn)(join(env['SystemRoot'] ?? 'C:\\Windows', 'explorer.exe'), [`"${file}"`], {
    detached: true,
    stdio: 'ignore',
    windowsVerbatimArguments: true
  })
  child.on('error', () => undefined) // waitUntilRunning() (running.ts) finds out
  child.unref()
}

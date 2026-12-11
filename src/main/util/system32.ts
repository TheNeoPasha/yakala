/** Windows' own programs by their full path: one of the same name in the current folder or on PATH must not run instead. */
import { join } from 'node:path'

export function system32(name: string): string {
  return join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', name)
}

/**
 * What Windows PowerShell is started with: everything but the list of module folders. PowerShell 7 hands its own list to
 * every program started from it, and Windows PowerShell then finds Get-Process and the like in modules it cannot load.
 * Without the variable it takes the folders of Windows.
 */
export function windowsPowerShellEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => name.toLowerCase() !== 'psmodulepath'))
}

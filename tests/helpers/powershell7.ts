/**
 * The list of module folders (PSModulePath) of a program that was started from PowerShell 7, as far as it does harm: a
 * folder whose modules are called like those of Windows PowerShell and are only for PowerShell 7. PowerShell 7 itself need
 * not be on this computer.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const MODULES: Record<string, string[]> = {
  'Microsoft.PowerShell.Management': ['Get-Process', 'Stop-Process', 'Get-Content'],
  'Microsoft.PowerShell.Utility': ['Get-FileHash'],
  CimCmdlets: ['Get-CimInstance']
}

/** Makes the folder; answers with the value of the variable. */
export function powerShell7Modules(dir: string): string {
  for (const [name, commands] of Object.entries(MODULES)) {
    mkdirSync(join(dir, name), { recursive: true })
    writeFileSync(
      join(dir, name, `${name}.psd1`),
      [
        '@{',
        "ModuleVersion = '7.0.0.0'",
        "CompatiblePSEditions = @('Core')",
        "PowerShellVersion = '7.0'",
        `CmdletsToExport = @(${commands.map((c) => `'${c}'`).join(', ')})`,
        'FunctionsToExport = @()',
        'AliasesToExport = @()',
        '}',
        ''
      ].join('\r\n')
    )
  }
  return dir
}

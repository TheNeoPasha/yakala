/**
 * Which programs of this Windows session are running, asked only when the user clicks: Claude
 * Desktop rewrites its settings file while it runs (so it has to be quit before Yakala writes it),
 * and an app that reads its MCP servers only when it starts has to be restarted after connecting.
 *
 * PowerShell's Get-Process tells the path of each program (Claude Code's claude.exe and Claude
 * Desktop's Claude.exe have the same name); when PowerShell cannot be run, tasklist.exe tells the
 * names only. Neither starts anything else, and neither is ever asked at start-up.
 */
import type { spawn as nodeSpawn } from 'node:child_process'
import { windowsPowerShellEnv } from '../../util/system32'
import { runCli, type RunDeps } from './cli'
import { systemFile } from './system'

export interface RunningProgram {
  pid: number
  /** The file name without .exe, as Windows shows it ("Claude", "Cursor"). */
  name: string
  /** Unknown when only tasklist could tell. */
  path?: string
}

/** The programs of this session with one of these names (without .exe); null when it could not be told. */
export type ProcessLister = (names: readonly string[]) => Promise<RunningProgram[] | null>

const NAME = /^[A-Za-z0-9 ._-]{1,64}$/
const LIST_TIMEOUT_MS = 15_000
/** The last line of PowerShell's answer: it ran to its end. */
const LISTED = 'yakala-programs-listed'

/** PowerShell: id, name and path of each matching program in this session (PowerShell's own session is Yakala's). */
async function withPowerShell(names: readonly string[], run: RunDeps): Promise<RunningProgram[] | null> {
  const list = names.map((n) => `'${n}'`).join(',')
  // UTF-8 out: a path can have letters the console's code page does not. A name that has no program
  // running is an error PowerShell keeps (exit code 1) even when it is silenced, so the script says
  // itself that it got to its end.
  const script =
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8; $s = (Get-Process -Id $PID).SessionId; ' +
    `Get-Process -Name ${list} -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $s } | ` +
    `ForEach-Object { '{0}|{1}|{2}' -f $_.Id, $_.ProcessName, $_.Path }; '${LISTED}'; exit 0`
  const ran = await runCli(
    { path: systemFile(run.env, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), kind: 'exe' },
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { ...run, env: windowsPowerShellEnv(run.env) }
  )
  if (ran.code !== 0 || !ran.output.split(/\r?\n/).some((line) => line.trim() === LISTED)) return null
  const found: RunningProgram[] = []
  for (const line of ran.output.split(/\r?\n/)) {
    const m = /^(\d+)\|([^|]+)\|(.*)$/.exec(line.trim())
    if (m) found.push({ pid: Number(m[1]), name: m[2], path: m[3] || undefined })
  }
  return found
}

/** One CSV row of tasklist: "Image Name","PID","Session Name","Session#","Mem Usage". */
function csvCells(line: string): string[] {
  return [...line.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1].replace(/""/g, '"'))
}

/** tasklist.exe: names and ids only, of this session (the session of Yakala's own process). */
async function withTasklist(names: readonly string[], run: RunDeps): Promise<RunningProgram[] | null> {
  const tasklist = { path: systemFile(run.env, 'tasklist.exe'), kind: 'exe' as const }
  const self = await runCli(tasklist, ['/FO', 'CSV', '/NH', '/FI', `PID eq ${process.pid}`], run)
  const session = self.code === 0 ? self.output.split(/\r?\n/).map(csvCells).find((c) => c[1] === String(process.pid))?.[3] : undefined
  if (session === undefined) return null
  const found: RunningProgram[] = []
  for (const name of names) {
    const ran = await runCli(tasklist, ['/FO', 'CSV', '/NH', '/FI', `IMAGENAME eq ${name}.exe`, '/FI', `SESSION eq ${session}`], run)
    if (ran.code !== 0) return null
    for (const cells of ran.output.split(/\r?\n/).map(csvCells)) {
      if (cells.length >= 2 && /^\d+$/.test(cells[1]) && cells[0].toLowerCase() === `${name.toLowerCase()}.exe`) found.push({ pid: Number(cells[1]), name })
    }
  }
  return found
}

export function createProcessLister(env: NodeJS.ProcessEnv, spawn: typeof nodeSpawn): ProcessLister {
  const run: RunDeps = { env, spawn, timeoutMs: LIST_TIMEOUT_MS }
  return async (names) => {
    if (!names.length) return []
    if (!names.every((n) => NAME.test(n))) return null
    return (await withPowerShell(names, run)) ?? (await withTasklist(names, run))
  }
}

/** Whether a program is still running (signal 0 only asks; a process of another user answers EPERM). */
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

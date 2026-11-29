/**
 * The command-line programs of AI apps (claude, codex, code, gemini, copilot): finding them by
 * their files only, and running one of them once, without a shell. Nothing is ever started to
 * find out whether a program is there.
 */
import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { join } from 'node:path'
import { DRIVE_PATH, isFile, pathFolders, systemFile } from './system'

/** How long one run of an app's program may take. */
export const CLI_TIMEOUT_MS = 20_000
/** After a run was stopped for taking too long: how long to wait for it to be gone before answering anyway. */
const STOP_WAIT_MS = 2_000
/** After the program ended: how long its last words may still take to arrive. */
const LAST_WORDS_MS = 250
/** Only the first line of what the program prints is ever used: more than this is not kept. */
const MAX_OUTPUT_BYTES = 8 * 1024
/** A reason has to fit a toast. */
const MAX_REASON_CHARS = 200

export interface CliProgram {
  path: string
  /** A .cmd file (what an npm install puts on PATH) cannot be started directly: it needs cmd.exe. */
  kind: 'exe' | 'cmd'
}

export interface ProgramSpec {
  /** The file name without its extension: "codex", "code", "gemini" … */
  name: string
  /**
   * What is looked for on PATH, in this order (default: .exe, then .cmd). An .exe anywhere on PATH
   * comes before a .cmd: it starts directly, without cmd.exe in between. A PowerShell shim (.ps1)
   * or a file without an extension is never used.
   */
  kinds?: ReadonlyArray<'exe' | 'cmd'>
  /** Places its installers use that are not always on PATH, most likely first (full paths). */
  extra?: string[]
}

/** Finds an app's program by looking at files only: PATH (full local folders only), then the installers' own places. */
export async function findProgram(env: NodeJS.ProcessEnv, spec: ProgramSpec): Promise<CliProgram | null> {
  const folders = pathFolders(env)
  for (const kind of spec.kinds ?? ['exe', 'cmd']) {
    for (const folder of folders) {
      const path = join(folder, `${spec.name}.${kind}`)
      if (await isFile(path)) return { path, kind }
    }
  }
  for (const path of spec.extra ?? []) {
    const kind = /\.cmd$/i.test(path) ? 'cmd' : /\.exe$/i.test(path) ? 'exe' : undefined
    if (kind && DRIVE_PATH.test(path) && (await isFile(path))) return { path, kind }
  }
  return null
}

/* ---------------------------------------------------------------------------------- */
/* cmd.exe                                                                             */
/* ---------------------------------------------------------------------------------- */

/**
 * cmd.exe reads its command line as a script. Inside double quotes it still expands %NAME% (and
 * !NAME! when delayed expansion is on), a quote ends the quoting, and ^ & | < > are operators as
 * soon as the quoting is off by one. Text with any of these, with a line break or with another
 * control character is never handed to cmd.exe.
 */
export function unsafeForCmd(text: string): boolean {
  // eslint-disable-next-line no-control-regex
  return /["%!^&|<>\u0000-\u001f\u007f]/.test(text)
}

/** One argument in double quotes. A backslash right before the closing quote would escape it for the program reading its arguments, so trailing ones are doubled. */
function quoteForCmd(arg: string): string {
  return `"${arg.replace(/\\+$/, (tail) => tail + tail)}"`
}

/**
 * What cmd.exe is started with to run a .cmd file with these arguments; null when the file's path
 * or an argument is not safe for it (see unsafeForCmd).
 *   /d  no AutoRun script from the registry
 *   /s  only the outermost quotes of what follows /c are dropped, the rest is taken as written
 * Every word is quoted here, so the line has to reach cmd.exe untouched (windowsVerbatimArguments).
 */
export function cmdArgs(file: string, args: readonly string[]): string[] | null {
  const words = [file, ...args]
  if (words.some(unsafeForCmd)) return null
  return ['/d', '/s', '/c', `"${words.map(quoteForCmd).join(' ')}"`]
}

/**
 * An argument the way the program behind a .cmd file reads it back (CommandLineToArgvW): in
 * quotes, every quote written as \", and the backslashes right before a quote, or before the
 * closing one, doubled.
 */
export function quoteForProgram(arg: string): string {
  let out = '"'
  let slashes = 0
  for (const ch of arg) {
    if (ch === '\\') {
      slashes++
      continue
    }
    if (ch === '"') out += `${'\\'.repeat(slashes * 2 + 1)}"`
    else out += '\\'.repeat(slashes) + ch
    slashes = 0
  }
  return `${out}${'\\'.repeat(slashes * 2)}"`
}

/**
 * The same as cmdArgs for arguments that hold double quotes (VS Code's `code --add-mcp <json>`).
 * Each \" inside an argument switches cmd.exe's own quoting on or off, which is harmless only
 * while nothing cmd.exe interprets outside quotes is there at all: so % ! ^ & | < > and control
 * characters are refused anywhere, and the file's path may not hold a quote either.
 */
export function cmdArgsWithQuotes(file: string, args: readonly string[]): string[] | null {
  // eslint-disable-next-line no-control-regex
  const operators = /[%!^&|<>\u0000-\u001f\u007f]/
  if (unsafeForCmd(file) || args.some((a) => operators.test(a))) return null
  return ['/d', '/s', '/c', `"${[quoteForCmd(file), ...args.map(quoteForProgram)].join(' ')}"`]
}

/** Whether the program can be run with these arguments: a .cmd file only when cmd.exe would take them as written. */
export function canRun(cli: CliProgram, args: readonly string[], quotes = false): boolean {
  return cli.kind === 'exe' || (quotes ? cmdArgsWithQuotes(cli.path, args) : cmdArgs(cli.path, args)) !== null
}

/* ---------------------------------------------------------------------------------- */
/* Running a program                                                                   */
/* ---------------------------------------------------------------------------------- */

export interface CliRun {
  /** Exit code; null when the program did not run to its end. */
  code: number | null
  /** What it printed, errors first; each stream cut off after MAX_OUTPUT_BYTES. */
  output: string
  failure?: 'unsafe-path' | 'start-failed' | 'timeout'
}

export interface RunDeps {
  env: NodeJS.ProcessEnv
  spawn: typeof nodeSpawn
  timeoutMs: number
}

/**
 * Ends the program and everything it started. cmd.exe runs the real program as a child of its
 * own, and ending only cmd.exe would leave that one running: taskkill /T takes the whole tree.
 */
function endTree(child: ChildProcess, deps: RunDeps): void {
  const endChild = (): void => {
    try {
      child.kill()
    } catch {
      /* already gone */
    }
  }
  // Never by the number of a program that has ended: Windows hands the number to the next one.
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return
  try {
    const killer = deps.spawn(systemFile(deps.env, 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], {
      shell: false,
      windowsHide: true,
      stdio: 'ignore'
    })
    killer.once('error', endChild)
    killer.unref()
  } catch {
    endChild()
  }
}

/**
 * Runs a program once, without a shell and without a console window. `quotes`: an argument holds
 * double quotes (see cmdArgsWithQuotes); only matters for a .cmd file.
 */
export function runCli(cli: CliProgram, args: readonly string[], deps: RunDeps, quotes = false): Promise<CliRun> {
  let file = cli.path
  let argv = [...args]
  // No shell and no console window: the program gets exactly these arguments.
  const options: SpawnOptions = { env: deps.env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
  if (cli.kind === 'cmd') {
    const quoted = quotes ? cmdArgsWithQuotes(cli.path, args) : cmdArgs(cli.path, args)
    if (!quoted) return Promise.resolve({ code: null, output: '', failure: 'unsafe-path' })
    file = systemFile(deps.env, 'cmd.exe')
    argv = quoted
    options.windowsVerbatimArguments = true
  }
  return new Promise((resolve) => {
    const kept: Record<'stdout' | 'stderr', Buffer[]> = { stdout: [], stderr: [] }
    const size = { stdout: 0, stderr: 0 }
    const keep =
      (stream: 'stdout' | 'stderr') =>
      (chunk: Buffer): void => {
        // Past the limit the output is still read, just not kept: a full pipe would block the program.
        const room = MAX_OUTPUT_BYTES - size[stream]
        if (room <= 0) return
        kept[stream].push(chunk.subarray(0, room))
        size[stream] += Math.min(room, chunk.length)
      }
    let child: ChildProcess | undefined
    let settled = false
    let stopped = false
    let limit: NodeJS.Timeout | undefined
    let lastWords: NodeJS.Timeout | undefined
    const settle = (run: Omit<CliRun, 'output'>): void => {
      if (settled) return
      settled = true
      clearTimeout(limit)
      clearTimeout(lastWords)
      // Nothing more is read: whatever still holds the output must not keep it open on this side.
      child?.stdout?.destroy()
      child?.stderr?.destroy()
      resolve({ ...run, output: `${Buffer.concat(kept.stderr).toString('utf8')}\n${Buffer.concat(kept.stdout).toString('utf8')}` })
    }
    // A run that was stopped for taking too long stays "took too long", whatever it ended with.
    const ended = (code: number | null): void => settle(stopped ? { code: null, failure: 'timeout' } : { code })
    try {
      child = deps.spawn(file, argv, options)
    } catch {
      settle({ code: null, failure: 'start-failed' })
      return
    }
    const started = child
    started.stdout?.on('data', keep('stdout'))
    started.stderr?.on('data', keep('stderr'))
    started.once('error', () => settle({ code: null, failure: stopped ? 'timeout' : 'start-failed' }))
    // 'close' comes when the program has ended and nothing holds its output any more. Something it
    // left running in the background would hold it for as long as it lives, so after 'exit' the
    // last words get a moment and no more.
    started.once('close', ended)
    started.once('exit', (code) => {
      if (stopped) return ended(code)
      // It ended in time: from here on nothing is stopped any more.
      clearTimeout(limit)
      lastWords = setTimeout(() => ended(code), LAST_WORDS_MS)
    })
    limit = setTimeout(() => {
      stopped = true
      endTree(started, deps)
      // The answer waits until it is gone, so that what is read next is final; but not for long.
      limit = setTimeout(() => ended(null), STOP_WAIT_MS)
    }, deps.timeoutMs)
  })
}

/** What Node itself prints before a program's own words: "(node:1234) [DEP0040] DeprecationWarning: …" and "(Use `node --trace-deprecation …". */
const NODE_NOTICE = /^\((?:node:\d+\)|Use `node )/

/** The first line the program printed that says something: no colour codes, short enough for a toast. */
export function firstLine(output: string): string {
  for (const raw of output.split(/[\r\n]+/)) {
    // eslint-disable-next-line no-control-regex
    const line = raw.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()
    if (!line || NODE_NOTICE.test(line)) continue
    return line.length > MAX_REASON_CHARS ? `${line.slice(0, MAX_REASON_CHARS - 1)}…` : line
  }
  return ''
}

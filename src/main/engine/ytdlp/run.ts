/**
 * Thin process layer for yt-dlp (and the other binaries): args array, windowsHide, UTF-8 line
 * splitting, stderr ring buffer, timeout + AbortSignal, process-tree kill.
 *
 * Why a tree kill: yt-dlp starts ffmpeg and deno as children (and a one-file yt-dlp.exe is a
 * PyInstaller bootloader that starts the real Python process as a child of its own). Killing only
 * the parent leaves the download running.
 */
import { spawn, execFile, type ChildProcess } from 'node:child_process'
import { LineSplitter, RingBuffer } from './lines'

export interface RunOptions {
  exe: string
  args: string[]
  env?: NodeJS.ProcessEnv
  cwd?: string
  /** Kill after this many ms (result.timedOut = true). */
  timeoutMs?: number
  signal?: AbortSignal
  onStdoutLine?(line: string): void
  onStderrLine?(line: string): void
  /** Keep the whole stdout (for `-J`). */
  collectStdout?: boolean
  /** Number of stderr lines kept for error reporting. */
  stderrLines?: number
  /** Called once the process is spawned (pid known). */
  onSpawn?(pid: number | undefined): void
}

export interface RunResult {
  code: number | null
  signal: NodeJS.Signals | null
  stdout: string
  stderrTail: string[]
  timedOut: boolean
  aborted: boolean
  /** kill() was called. */
  killed: boolean
  durationMs: number
}

export interface RunHandle {
  readonly pid: number | undefined
  /** Resolves when the process has exited (never rejects for a non-zero exit). Rejects only if spawning failed. */
  readonly done: Promise<RunResult>
  /** Kills the whole process tree and waits until the process has exited. */
  kill(): Promise<void>
}

export function killTree(pid: number | undefined): Promise<void> {
  if (!pid) return Promise.resolve()
  if (process.platform === 'win32') {
    return new Promise((resolve) => {
      execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 15_000 }, () => resolve())
    })
  }
  try {
    process.kill(-pid, 'SIGKILL')
  } catch {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      /* already gone */
    }
  }
  return Promise.resolve()
}

export function run(opts: RunOptions): RunHandle {
  const started = Date.now()
  const stderrRing = new RingBuffer(opts.stderrLines ?? 60)
  const stdoutChunks: string[] = []
  let timedOut = false
  let aborted = false
  let killed = false
  let exited = false
  let child: ChildProcess

  try {
    child = spawn(opts.exe, opts.args, {
      env: opts.env ?? process.env,
      cwd: opts.cwd,
      windowsHide: true,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32'
    })
  } catch (err) {
    const failed = Promise.reject(err)
    failed.catch(() => {})
    return { pid: undefined, done: failed, kill: () => Promise.resolve() }
  }

  const outText = new TextDecoder('utf-8')
  const outLines = new LineSplitter((l) => {
    if (l) opts.onStdoutLine?.(l)
  })
  const errLines = new LineSplitter((l) => {
    if (!l) return
    stderrRing.push(l)
    opts.onStderrLine?.(l)
  })

  child.stdout?.on('data', (b: Buffer) => {
    if (opts.collectStdout) stdoutChunks.push(outText.decode(b, { stream: true }))
    if (opts.onStdoutLine) outLines.push(b)
  })
  child.stderr?.on('data', (b: Buffer) => errLines.push(b))

  let exitWaiters: Array<() => void> = []
  const kill = async (): Promise<void> => {
    if (exited) return
    killed = true
    await killTree(child.pid)
    if (!exited) {
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, 5000)
        exitWaiters.push(() => {
          clearTimeout(t)
          resolve()
        })
      })
    }
  }

  let timer: NodeJS.Timeout | undefined
  if (opts.timeoutMs && opts.timeoutMs > 0) {
    timer = setTimeout(() => {
      timedOut = true
      void kill()
    }, opts.timeoutMs)
  }
  const onAbort = (): void => {
    aborted = true
    void kill()
  }
  if (opts.signal) {
    if (opts.signal.aborted) onAbort()
    else opts.signal.addEventListener('abort', onAbort, { once: true })
  }

  const done = new Promise<RunResult>((resolve, reject) => {
    let spawnError: Error | undefined
    child.once('error', (err) => {
      spawnError = err
      // 'close' may never fire when spawn failed
      if (child.pid === undefined) finish(null, null)
    })
    child.once('spawn', () => opts.onSpawn?.(child.pid))
    const finish = (code: number | null, signal: NodeJS.Signals | null): void => {
      if (exited) return
      exited = true
      if (timer) clearTimeout(timer)
      opts.signal?.removeEventListener('abort', onAbort)
      outLines.end()
      errLines.end()
      if (opts.collectStdout) stdoutChunks.push(outText.decode())
      const waiters = exitWaiters
      exitWaiters = []
      waiters.forEach((w) => w())
      if (spawnError && child.pid === undefined) {
        reject(spawnError)
        return
      }
      resolve({
        code,
        signal,
        stdout: stdoutChunks.join(''),
        stderrTail: stderrRing.toArray(),
        timedOut,
        aborted,
        killed,
        durationMs: Date.now() - started
      })
    }
    child.once('close', (code, signal) => finish(code, signal))
  })

  return {
    get pid() {
      return child.pid
    },
    done,
    kill
  }
}

/** Runs a short command and returns trimmed stdout (+ stderr) — for `--version` style probes. */
export async function runQuick(
  exe: string,
  args: string[],
  opts: { env?: NodeJS.ProcessEnv; timeoutMs?: number } = {}
): Promise<{ code: number | null; stdout: string; stderr: string; durationMs: number }> {
  const lines: string[] = []
  const h = run({
    exe,
    args,
    env: opts.env,
    timeoutMs: opts.timeoutMs ?? 30_000,
    collectStdout: true,
    stderrLines: 200,
    onStderrLine: (l) => lines.push(l)
  })
  const r = await h.done
  return { code: r.code, stdout: r.stdout.trim(), stderr: lines.join('\n'), durationMs: r.durationMs }
}

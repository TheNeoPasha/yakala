/**
 * Thin process layer for yt-dlp (and the other binaries): args array, windowsHide, UTF-8 line
 * splitting, stderr ring buffer, timeout + AbortSignal, process-tree kill.
 *
 * Why a tree kill: yt-dlp starts ffmpeg and deno as children (and a one-file yt-dlp.exe is a
 * PyInstaller bootloader that starts the real Python process as a child of its own). Killing only
 * the parent leaves the download running.
 */
import { spawn, execFile, type ChildProcess } from 'node:child_process'
import { dirname, isAbsolute } from 'node:path'
import { system32 } from '../../util/system32'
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
  /** Kill when it prints more than this (result.tooMuch = 'output'): a few hundred bytes of manifest can list millions of parts. */
  maxStdoutBytes?: number
  /** Kill when it uses more memory than this (result.tooMuch = 'memory'); looked at only while `watch` says so. */
  memoryLimit?: MemoryLimit
  /** Number of stderr lines kept for error reporting. */
  stderrLines?: number
  /** Called once the process is spawned (pid known). */
  onSpawn?(pid: number | undefined): void
}

export interface MemoryLimit {
  bytes: number
  /** First look after this long: an ordinary run is over, or downloading, by then. */
  firstMs: number
  everyMs: number
  /** False: stop looking (bytes are flowing). */
  watch?(): boolean
}

/** What a yt-dlp run may use while it reads a page (measured: a YouTube video 100 MB, a 24-hour DASH stream in seven qualities 240 MB). */
export const YTDLP_MEMORY: MemoryLimit = { bytes: 2 * 1024 ** 3, firstMs: 8000, everyMs: 4000 }
export const TOO_MANY_PARTS = 'The page lists far too many parts to read'

export interface RunResult {
  /** Killed for printing or using too much (RunOptions.maxStdoutBytes, memoryLimit). */
  tooMuch?: 'output' | 'memory'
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
      execFile(system32('taskkill.exe'), ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 15_000 }, () => resolve())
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

/** Working set of a process in bytes; undefined when Windows does not say (it is over). */
export function memoryOf(pid: number): Promise<number | undefined> {
  if (process.platform !== 'win32') return Promise.resolve(undefined)
  return new Promise((resolve) => {
    execFile(system32('tasklist.exe'), ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 10_000 }, (err, out) => {
      // "yt-dlp.exe","1234","Console","1","1.081.344 K": the last column in kilobytes, written as the country does
      const m = err ? null : new RegExp(`"${pid}",.*"([\\d.,\\s\\u00a0\\u202f']+) ?[^"\\d]*"\\s*$`, 'm').exec(String(out))
      const kb = m ? Number(m[1].replace(/\D/g, '')) : NaN
      resolve(Number.isFinite(kb) && kb > 0 ? kb * 1024 : undefined)
    })
  })
}

export function run(opts: RunOptions): RunHandle {
  const started = Date.now()
  const stderrRing = new RingBuffer(opts.stderrLines ?? 60)
  const stdoutChunks: string[] = []
  let timedOut = false
  let aborted = false
  let killed = false
  let exited = false
  let tooMuch: RunResult['tooMuch']
  let printed = 0
  let child: ChildProcess

  try {
    child = spawn(opts.exe, opts.args, {
      env: opts.env ?? process.env,
      // Its own folder, not the one Yakala was started in: Windows looks for a program (yt-dlp's rtmpdump,
      // say) and for libraries in the current folder first, and that may be the Downloads folder.
      cwd: opts.cwd ?? (isAbsolute(opts.exe) ? dirname(opts.exe) : undefined),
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
    if (tooMuch) return
    printed += b.length
    if (opts.maxStdoutBytes !== undefined && printed > opts.maxStdoutBytes) {
      tooMuch = 'output'
      stdoutChunks.length = 0
      void kill()
      return
    }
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
  let memoryTimer: NodeJS.Timeout | undefined
  const limit = opts.memoryLimit
  if (limit) {
    const look = async (): Promise<void> => {
      if (exited || killed || limit.watch?.() === false || child.pid === undefined) return
      const used = await memoryOf(child.pid)
      if (exited || killed || limit.watch?.() === false) return
      if (used !== undefined && used > limit.bytes) {
        tooMuch = 'memory'
        void kill()
        return
      }
      memoryTimer = setTimeout(() => void look(), limit.everyMs)
      memoryTimer.unref?.()
    }
    memoryTimer = setTimeout(() => void look(), limit.firstMs)
    memoryTimer.unref?.()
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
      if (memoryTimer) clearTimeout(memoryTimer)
      opts.signal?.removeEventListener('abort', onAbort)
      const waiters = exitWaiters
      exitWaiters = []
      waiters.forEach((w) => w())
      let stdout = ''
      try {
        outLines.end()
        errLines.end()
        if (opts.collectStdout) stdoutChunks.push(outText.decode())
        stdout = stdoutChunks.join('')
      } catch (e) {
        // Nothing may keep `done` open: whoever waits for this run would wait for ever.
        reject(e)
        return
      }
      if (spawnError && child.pid === undefined) {
        reject(spawnError)
        return
      }
      resolve({
        code,
        signal,
        stdout,
        stderrTail: stderrRing.toArray(),
        timedOut,
        aborted,
        killed,
        durationMs: Date.now() - started,
        ...(tooMuch ? { tooMuch } : {})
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

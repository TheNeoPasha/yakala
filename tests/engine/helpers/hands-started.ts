/**
 * The yt-dlps that a test has started: it can end one from outside, as a virus scanner or the Task Manager does it. The test says
 * vi.mock('node:child_process', async (original) => (await import('./helpers/hands-started')).noted(await original())).
 */
import { join } from 'node:path'
import type { Video } from './hands'

type Processes = typeof import('node:child_process')
const started: Array<{ pid: number | undefined; line: string; over: boolean }> = []

/** node:child_process, which notes everything that is started. */
export function noted(real: Processes): Processes {
  const spawn = ((...a: Parameters<Processes['spawn']>) => {
    const p = real.spawn(...a)
    const it = { pid: p.pid, line: `${a[0]} ${(a[1] as string[] | undefined)?.join(' ') ?? ''}`, over: false }
    p.once('exit', () => (it.over = true))
    started.push(it)
    return p
  }) as Processes['spawn']
  return { ...real, default: { ...real, spawn }, spawn } as Processes
}

/** Ends the yt-dlp that works for `v` just now, by the folder it writes to. */
export function endYtDlp(v: Video): void {
  const its = started.filter((p) => !p.over && p.line.includes('yt-dlp.exe') && p.line.includes(join('out', v.id, 'parca'))).at(-1)
  try {
    if (its?.pid) process.kill(its.pid)
  } catch {
    // It is through just now.
  }
}

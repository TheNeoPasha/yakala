/** Yakala 1.0.5 from this checkout's history, for what it left unfinished (hands-*.test.ts). */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { end, silence, until, type Running } from './hands'
import { ROOT } from './media'

const COMMIT = '2a02938'

/** Not every checkout has it. */
export function have105(): boolean {
  try {
    execFileSync('git', ['cat-file', '-e', `${COMMIT}^{commit}`], { cwd: ROOT, stdio: 'ignore', windowsHide: true })
    return true
  } catch {
    return false
  }
}

/** Puts its sources into a new folder; where its "src" is. */
export function sourcesOf105(dir: string): string {
  mkdirSync(dir)
  writeFileSync(join(dir, 'x.tar'), execFileSync('git', ['archive', '--format=tar', COMMIT, 'src', 'engines.lock.json', 'package.json'], { cwd: ROOT, maxBuffer: 1 << 28, windowsHide: true }))
  execFileSync('tar', ['-xf', 'x.tar'], { cwd: dir, windowsHide: true })
  return join(dir, 'src')
}

/**
 * Pauses it as the update does. False: it was done before yt-dlp was gone. That cannot be when the site is `silent` from then on;
 * but then all that was on its way gets into the file in peace, and what 1.0.5 left by half is never seen.
 */
export async function paused105(run: Running, when: () => boolean, silent: boolean): Promise<boolean> {
  const came = await until(run, when)
  if (silent) silence(run.v)
  if (came) await run.task.pause()
  // With its name it is done, whatever the pause says.
  return !(await end(run)).result && !existsSync(join(run.v.dir, 'parca.mp4'))
}

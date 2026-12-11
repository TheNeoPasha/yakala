/**
 * A slow disk (hands-*.test.ts): ffmpeg reads its input only so many times as fast as it plays, so that putting a test video
 * together takes as long as it does with a film of some gigabytes. A pass-through in front of the real ffmpeg, compiled by the
 * compiler that every Windows has, into a folder of the test; the engine is given that folder.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EngineDeps } from '../../../src/main/engine/ytdlp/facade'
import { PIECES } from './hands'
import { bundledYtDlp, tool } from './media'

const SOURCE = `
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
class PassThrough {
  [DllImport("kernel32.dll")] static extern IntPtr GetCommandLineW();
  static int Main() {
    string me = Process.GetCurrentProcess().MainModule.FileName;
    string dir = Path.GetDirectoryName(me), name = Path.GetFileNameWithoutExtension(me);
    string raw = Marshal.PtrToStringUni(GetCommandLineW());
    int at = raw.StartsWith("\\"") ? raw.IndexOf('"', 1) + 1 : raw.IndexOf(' ');
    string args = at < 0 ? "" : raw.Substring(at).TrimStart();
    foreach (string file in Directory.GetFiles(dir, "*.slow")) {
      string[] it = Path.GetFileNameWithoutExtension(file).Split(' ');
      if (name == "ffmpeg" && (it[2] == "" || raw.Contains("\\\\" + it[2] + "\\\\"))) args = (" " + args).Replace(" -i ", " -readrate " + it[0] + " -readrate_initial_burst " + it[1] + " -i ");
    }
    Process p = Process.Start(new ProcessStartInfo(File.ReadAllText(Path.Combine(dir, name + ".txt")).Trim(), args) { UseShellExecute = false });
    p.WaitForExit();
    return p.ExitCode;
  }
}
`

export function haveCompiler(): string | undefined {
  const path = join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
  return existsSync(path) ? path : undefined
}

export interface Slow {
  binaries: EngineDeps['binaries']
  /** Times as fast as it plays (that is slower than it sounds: at 12 a minute of a test video takes about 40 s); undefined: as fast as it can. */
  speed(times: number | undefined): void
  /** It takes so many seconds for a test video in the folder of this name ("v7"). */
  takes(seconds: number | undefined, folder: string): void
}

export function slowFfmpeg(dir: string): Slow {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'x.cs'), SOURCE)
  for (const name of ['ffmpeg', 'ffprobe'] as const) {
    execFileSync(haveCompiler() as string, ['/nologo', '/optimize', `/out:${join(dir, `${name}.exe`)}`, join(dir, 'x.cs')], { windowsHide: true })
    writeFileSync(join(dir, `${name}.txt`), tool(name) as string)
  }
  const tools = { ytdlp: bundledYtDlp(), ffmpeg: join(dir, 'ffmpeg.exe'), ffprobe: join(dir, 'ffprobe.exe') }
  const status = { state: 'ready' as const, components: [] }
  const binaries = {
    init: async () => status,
    getStatus: () => status,
    update: async () => status,
    ready: async () => tools,
    current: () => tools,
    track: () => () => {},
    active: 0,
    processEnv: () => process.env,
    commonArgs: () => ({ ffmpegDir: dir, jsRuntimeArgs: ['--js-runtimes', `deno:${tool('deno')}`], cacheDir: join(dir, 'cache') }),
    sweepRuntimeTemp: async () => {}
  }
  /** Only the name of the file says something: nobody has to open one that is just being written. */
  const slow = (folder: string, how: [number, number] | 0 | undefined): void => {
    for (const n of readdirSync(dir)) if (n.endsWith(` ${folder}.slow`)) rmSync(join(dir, n))
    if (how) writeFileSync(join(dir, `${how.join(' ')} ${folder}.slow`), '')
  }
  return {
    binaries: binaries as unknown as EngineDeps['binaries'],
    speed: (times) => slow('', times && [times, 0.5]),
    // As fast as it plays, but for the beginning.
    takes: (seconds, folder) => slow(folder, seconds && [1, PIECES - seconds])
  }
}

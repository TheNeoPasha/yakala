/** Finding executables (bundled dir, PATH) and building child-process environments. */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { delimiter, join } from 'node:path'

export const EXE = process.platform === 'win32' ? '.exe' : ''

/** Reads an env var case-insensitively (Windows keeps "Path", not "PATH"). */
export function getEnv(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const key = Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase())
  return key ? env[key] : undefined
}

/** Sets an env var, replacing any differently-cased duplicate (two "Path" entries confuse Windows). */
export function setEnv(env: NodeJS.ProcessEnv, name: string, value: string): void {
  for (const k of Object.keys(env)) if (k.toLowerCase() === name.toLowerCase() && k !== name) delete env[k]
  env[name] = value
}

export function isFile(p: string | null | undefined): p is string {
  if (!p) return false
  try {
    return statSync(p).isFile()
  } catch {
    return false
  }
}

/** "C:\…": a relative entry means "wherever the app runs", and looking into \\host\share signs in to that host. */
const LOCAL_FOLDER = process.platform === 'win32' ? /^[a-z]:[\\/]/i : /^\//

/** First `<dir>/<name>` on PATH that exists, full local folders only. WindowsApps "app execution aliases" are skipped (0-byte stubs). */
export function findOnPath(name: string, pathValue: string | undefined = getEnv(process.env, 'PATH')): string | undefined {
  if (!pathValue) return undefined
  for (const raw of pathValue.split(delimiter)) {
    const dir = raw.trim().replace(/^"(.*)"$/, '$1')
    if (!LOCAL_FOLDER.test(dir) || /\\WindowsApps\\?$/i.test(dir)) continue
    const p = join(dir, name)
    if (isFile(p)) return p
  }
  return undefined
}

export interface BundledManifest {
  /** `dir`: the folder of the one-folder build (resources/bin/yt-dlp), absent for an older one-file yt-dlp.exe. */
  'yt-dlp'?: { version?: string; sha256?: string; dir?: string }
  ffmpeg?: { version?: string }
  ffprobe?: { version?: string }
  deno?: { version?: string }
}

/** resources/bin/manifest.json written by scripts/fetch-binaries.mjs (lets us skip spawning bundled binaries). */
export function readBundledManifest(dir: string | null): BundledManifest {
  if (!dir) return {}
  try {
    const p = join(dir, 'manifest.json')
    if (!existsSync(p)) return {}
    const j = JSON.parse(readFileSync(p, 'utf8')) as unknown
    return j && typeof j === 'object' ? (j as BundledManifest) : {}
  } catch {
    return {}
  }
}

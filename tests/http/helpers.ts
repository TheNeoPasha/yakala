import { mkdir, readFile, readdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { DownloadItem, DownloadProgress, DownloadRequest, Settings } from '../../src/shared/types'
import { DEFAULT_SETTINGS } from '../../src/shared/constants'
import type { TaskCallbacks } from '../../src/main/contracts'
import { sha256 } from './server'

export const ROOT = resolve(__dirname, '..', '..')

/** Fresh folder under test-output/http-<name>-<random>. */
export async function makeTempDir(name: string): Promise<string> {
  const dir = join(ROOT, 'test-output', `http-${name}-${randomBytes(3).toString('hex')}`)
  await mkdir(dir, { recursive: true })
  return dir
}

export async function removeDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

export function testSettings(over: Partial<Settings> = {}): Settings {
  return { ...DEFAULT_SETTINGS, downloadDir: ROOT, ...over }
}

let counter = 0
export function makeItem(url: string, outputDir: string, request: Partial<DownloadRequest> = {}, over: Partial<DownloadItem> = {}): DownloadItem {
  counter++
  return {
    id: `item-${counter}-${randomBytes(4).toString('hex')}`,
    kind: 'file',
    status: 'queued',
    request: { url, kind: 'file', source: 'app', ...request },
    title: 'test',
    outputDir,
    progress: { downloadedBytes: 0 },
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...over
  }
}

export interface Recorder {
  cb: TaskCallbacks
  progress: DownloadProgress[]
  statuses: string[]
  metas: Record<string, unknown>[]
  states: Record<string, unknown>[]
  lastState(): Record<string, unknown> | undefined
  maxConnections(): number
}

export function recorder(onProgress?: (p: DownloadProgress) => void): Recorder {
  const r: Recorder = {
    progress: [],
    statuses: [],
    metas: [],
    states: [],
    lastState: () => r.states[r.states.length - 1],
    maxConnections: () => Math.max(0, ...r.progress.map((p) => p.connections ?? 0)),
    cb: {
      onProgress: (p) => {
        r.progress.push(p)
        onProgress?.(p)
      },
      onStatus: (s) => void r.statuses.push(s),
      onMeta: (m) => void r.metas.push(m as Record<string, unknown>),
      onEngineState: (s) => void r.states.push(s)
    }
  }
  return r
}

export async function fileSha(path: string): Promise<string> {
  return sha256(await readFile(path))
}

export async function listDir(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).sort()
  } catch {
    return []
  }
}

/** Resolves when `cond` becomes true (polling), rejects after `timeoutMs`. */
export async function waitFor(cond: () => boolean, timeoutMs = 10_000, stepMs = 10): Promise<void> {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > timeoutMs) throw new Error('waitFor: timed out')
    await new Promise((r) => setTimeout(r, stepMs))
  }
}

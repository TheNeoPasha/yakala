/**
 * Test doubles for the API server: a scriptable fake DownloadManager, an in-memory settings
 * store, a logger that records every line, and a raw node:http client (fetch cannot set Host).
 */
import { request as httpRequest } from 'node:http'
import { createServer as createNetServer, type Server as NetServer } from 'node:net'
import { DEFAULT_SETTINGS } from '../../src/shared/constants'
import type {
  DownloadItem,
  DownloadRequest,
  ExtensionStatus,
  ExternalIntent,
  ManagerStats,
  ProbeRequest,
  ProbeResult,
  Settings
} from '../../src/shared/types'
import type { DownloadManager, Logger, SettingsStore } from '../../src/main/contracts'

export interface FakeManager extends DownloadManager {
  probeCalls: ProbeRequest[]
  addCalls: DownloadRequest[][]
  items: DownloadItem[]
  probeImpl: (req: ProbeRequest) => Promise<ProbeResult>
}

export function makeItem(req: DownloadRequest, id: string, status: DownloadItem['status'] = 'queued'): DownloadItem {
  const now = Date.now()
  return {
    id,
    kind: req.kind ?? 'media',
    status,
    request: req,
    title: req.title ?? 'Untitled',
    outputDir: 'C:\\Users\\test\\Downloads\\Yakala',
    progress: { downloadedBytes: 0 },
    createdAt: now,
    updatedAt: now
  }
}

export function fakeManager(): FakeManager {
  let seq = 0
  const m: FakeManager = {
    probeCalls: [],
    addCalls: [],
    items: [],
    probeImpl: async (req) => ({
      type: 'video',
      info: {
        url: req.url,
        id: 'abc',
        title: 'Test video',
        extractor: 'Generic',
        site: 'example',
        qualities: [{ id: 'best', kind: 'video', label: '1080p', ext: 'mp4', lossless: true, recommended: true }],
        formats: [{ id: '137', ext: 'mp4', hasVideo: true, hasAudio: false, height: 1080 }],
        subtitles: []
      }
    }),
    async init() {},
    list: () => [...m.items],
    get: (id) => m.items.find((i) => i.id === id),
    stats: (): ManagerStats => ({ active: 1, queued: 2, paused: 0, completed: 5, failed: 1, speed: 1234, percent: 40 }),
    probe: async (req) => {
      m.probeCalls.push(req)
      return m.probeImpl(req)
    },
    add: async (reqs) => {
      m.addCalls.push(reqs)
      const created = reqs.map((r) => {
        // mimic the manager's duplicate guard: same url + quality while active → existing item
        const dup = m.items.find(
          (i) =>
            i.request.url === r.url &&
            i.request.qualityId === r.qualityId &&
            i.status !== 'completed' &&
            // as the manager's guard: a program with the key is answered only with a program's download
            (r.source !== 'api' || (i.request.source === 'api' && !i.preKey))
        )
        if (dup) return dup
        const item = makeItem(r, `item-${++seq}`)
        m.items.unshift(item)
        return item
      })
      return created
    },
    take: async () => ({ ok: false, error: { code: 'unknown', message: 'not in this test' } }),
    async pause() {},
    async resume() {},
    async cancel() {},
    async retry() {},
    async remove() {},
    async pauseAll() {},
    async resumeAll() {},
    async clearFinished() {},
    async refreshFiles() {},
    onItems: () => () => {},
    onRemoved: () => () => {},
    onStats: () => () => {},
    onCompleted: () => () => {},
    onFailed: () => () => {},
    async dispose() {}
  }
  return m
}

export function fakeSettings(patch: Partial<Settings> = {}): SettingsStore & { current: Settings } {
  const store = {
    current: { ...DEFAULT_SETTINGS, downloadDir: 'C:\\Users\\test\\Downloads\\Yakala', ...patch },
    get: () => store.current,
    update: (p: Partial<Settings>) => {
      store.current = { ...store.current, ...p }
      return store.current
    },
    onChange: () => () => {},
    flush: async () => {}
  }
  return store
}

export interface RecordingLogger extends Logger {
  lines: string[]
}

export function recordingLogger(): RecordingLogger {
  const lines: string[] = []
  const make = (scope: string): Logger => {
    const write =
      (level: string) =>
      (...args: unknown[]): void => {
        lines.push(`${level} [${scope}] ${args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}`)
      }
    return { debug: write('debug'), info: write('info'), warn: write('warn'), error: write('error'), child: (s) => make(`${scope}:${s}`) }
  }
  return Object.assign(make('api'), { lines })
}

export interface Recorder {
  intents: ExternalIntent[]
  seen: ExtensionStatus[]
}

export interface RawResponse {
  status: number
  headers: Record<string, string | string[] | undefined>
  text: string
  json: () => Record<string, unknown>
}

export interface RawRequestOptions {
  method?: string
  path?: string
  headers?: Record<string, string>
  body?: string | Buffer
  /** Send the body with Transfer-Encoding: chunked in pieces of this size. */
  chunked?: number
}

export function raw(port: number, opts: RawRequestOptions = {}): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: '127.0.0.1', port, method: opts.method ?? 'POST', path: opts.path ?? '/v1/ping', headers: opts.headers, agent: false },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json: () => JSON.parse(text) })
        })
        res.on('error', reject)
      }
    )
    req.on('error', reject)
    if (opts.body !== undefined && opts.chunked) {
      const buf = Buffer.isBuffer(opts.body) ? opts.body : Buffer.from(opts.body)
      const size = opts.chunked
      let offset = 0
      const pump = (): void => {
        while (offset < buf.length) {
          const ok = req.write(buf.subarray(offset, offset + size))
          offset += size
          if (!ok) {
            req.once('drain', pump)
            return
          }
        }
        req.end()
      }
      pump()
    } else {
      req.end(opts.body)
    }
  })
}

/** Occupies 127.0.0.1:<port> with a bare TCP server. */
export function occupy(port: number): Promise<NetServer> {
  return new Promise((resolve, reject) => {
    const s = createNetServer()
    s.once('error', reject)
    s.listen({ port, host: '127.0.0.1' }, () => resolve(s))
  })
}

/**
 * A free port whose next 9 neighbours are free too (so fallback tests stay inside our own window).
 * Picked from 20000–46999: never the extension's discovery window (47821–47830, where the real-app
 * suites run) nor the 48xxx ports other areas' app runs use, and below Windows' ephemeral range.
 */
export async function freePortWindow(): Promise<number> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const base = 20_000 + Math.floor(Math.random() * 26_990)
    const held: NetServer[] = []
    try {
      for (let p = base; p < base + 10; p++) held.push(await occupy(p))
      return base
    } catch {
      /* try another window */
    } finally {
      await Promise.all(held.map((s) => new Promise((r) => s.close(r))))
    }
  }
  throw new Error('no free port window found')
}

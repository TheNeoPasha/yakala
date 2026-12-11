/**
 * For the tests of Yakala's own updates (src/main/update): throw-away keys, a release server on this
 * computer, and a computer on which Yakala is started again and again, with a clock of its own.
 * Nothing here reads the project's keys, asks the internet or starts a program.
 */
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AppUpdateStatus } from '../../src/shared/app-update'
import { keyId, SIGNED_PREFIX, type TrustedKey } from '../../src/main/update/manifest'
import type { UpdateState } from '../../src/main/update/state'
import { createUpdater, type AppUpdater, type UpdaterDeps } from '../../src/main/update/updater'

export const APP = 'app.yakala.desktop'
export const HOUR = 3600_000
/** When every computer of these tests is switched on. */
export const T0 = Date.parse('2026-12-20T08:00:00Z')

export interface Signer {
  privateKey: KeyObject
  trusted: TrustedKey
}

export function newSigner(): Signer {
  const k = generateKeyPairSync('ed25519')
  const spki = k.publicKey.export({ type: 'spki', format: 'der' })
  return { privateKey: k.privateKey, trusted: { id: keyId(spki), publicKey: spki.toString('base64') } }
}

/** A signed update file, put together here and not by the release scripts: the app's reader is tested against the format. */
export function envelope(payload: object | Buffer, signers: readonly Signer[], prefix = SIGNED_PREFIX): Buffer {
  const bytes = Buffer.isBuffer(payload) ? payload : Buffer.from(JSON.stringify(payload))
  const signed = Buffer.concat([Buffer.from(prefix), bytes])
  return Buffer.from(
    JSON.stringify({
      format: 1,
      payload: bytes.toString('base64'),
      signatures: signers.map((s) => ({ key: s.trusted.id, signature: sign(null, signed, s.privateKey).toString('base64') }))
    })
  )
}

export interface ReleaseServer {
  base: string
  /** Every address that was asked for. */
  hits: string[]
  /** The signed file that "latest" leads to; undefined: the release has none. */
  manifest: Buffer | undefined
  /** The status the signed file comes with. */
  status: number
  /** Milliseconds between the first KB of an installer and the rest. */
  slow: number
  /** What `npm run paket` and a release would put there. `serve`: another file than the signed one. */
  publish(version: string, o?: { signer?: Signer; windows?: string; from?: string; serve?: Buffer }): void
  close(): Promise<void>
}

export async function releaseServer(signer: Signer): Promise<ReleaseServer> {
  const installers = new Map<string, Buffer>()
  const http = createServer((q, s) => {
    server.hits.push(q.url ?? '')
    if (q.url === '/latest') {
      s.writeHead(302, { location: '/manifest' })
      return s.end()
    }
    if (q.url === '/manifest') {
      s.statusCode = server.manifest ? server.status : 404
      return s.end(server.manifest)
    }
    const body = installers.get(q.url ?? '')
    if (!body) {
      s.statusCode = 404
      return s.end()
    }
    const from = Number(/^bytes=(\d+)-$/.exec(q.headers.range ?? '')?.[1] ?? 0)
    s.writeHead(from ? 206 : 200, from ? { 'content-range': `bytes ${from}-${body.length - 1}/${body.length}` } : {})
    if (!server.slow) return s.end(body.subarray(from))
    s.write(body.subarray(from, from + 1000))
    setTimeout(() => s.end(body.subarray(from + 1000)), server.slow)
  })
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`
  const server: ReleaseServer = {
    base,
    hits: [],
    manifest: undefined,
    status: 200,
    slow: 0,
    publish(version, o = {}) {
      const exe = randomBytes(50_000)
      installers.set(`/Yakala-Setup-${version}.exe`, o.serve ?? exe)
      server.status = 200
      server.manifest = envelope(
        {
          app: APP,
          version,
          date: '2026-12-15',
          notes: { tr: [`${version} yeni`], en: [`${version} new`] },
          installer: { url: `${base}/Yakala-Setup-${version}.exe`, size: exe.length, sha256: createHash('sha256').update(exe).digest('hex'), unpacked: 100_000 },
          requires: { windows: o.windows ?? '10.0.10240', ...(o.from ? { yakala: o.from } : {}) }
        },
        [o.signer ?? signer]
      )
    },
    close: () =>
      new Promise<void>((r) => {
        http.closeAllConnections()
        http.close(() => r())
      })
  }
  return server
}

/** One computer: its disk, its clock, and Yakala, which is started anew with boot(). */
export class Computer {
  readonly dir = mkdtempSync(join(tmpdir(), 'yakala-update-'))
  disk: UpdateState = {}
  time = T0
  version = '1.0.6'
  /** The downloads that run. */
  running: string[] = []
  win: ReturnType<UpdaterDeps['window']> = { visible: true, focused: true }
  automatic = true
  /** What Windows says about the network, and what is true when that is something else. */
  online = true
  connected: boolean | undefined
  canSave = true
  /** Does the installer start when it is opened? */
  starts = true
  /** Who opened Yakala this time: the installer, or somebody else? */
  byInstaller = false
  missing = 0
  /** What Yakala did to the outside, in order. */
  did: string[] = []
  phases: string[] = []
  yakala!: AppUpdater
  private timers: Array<{ at: number; fn: () => void }> = []

  constructor(
    private readonly server: ReleaseServer,
    private readonly keys: readonly TrustedKey[]
  ) {}

  boot(over: Partial<UpdaterDeps> = {}): this {
    /** What Yakala knows: like the real store (state.ts) also what it could not save. */
    let known = this.disk
    this.timers = []
    this.phases = []
    this.did = []
    this.yakala = createUpdater({
      installed: { version: this.version, date: '2026-12-01', notes: { tr: ['a'], en: ['b'] } },
      onboarded: true,
      appId: APP,
      manifestUrl: `${this.server.base}/latest`,
      releasePage: (v) => `https://example.org/releases/tag/v${v}`,
      keys: this.keys,
      dir: join(this.dir, 'updates'),
      store: {
        get: () => structuredClone(known),
        set: (patch) => {
          known = JSON.parse(JSON.stringify({ ...known, ...patch })) as UpdateState
          if (this.canSave) this.disk = known
          return this.canSave
        }
      },
      fetch: (url, init) => ((this.connected ?? this.online) ? fetch(url, init) : Promise.reject(new TypeError('fetch failed'))),
      proxy: () => undefined,
      allowLoopback: true,
      automatic: () => this.automatic,
      online: () => this.online,
      windows: '10.0.19045',
      byInstaller: this.byInstaller,
      running: () => this.running.length,
      runningIds: () => [...this.running],
      resume: async (ids) => void this.did.push(`resume ${ids.join(',')}`),
      window: () => this.win,
      missingSpace: async (n) => ({ missing: this.missing, needs: 2 * (n.size + n.unpacked) }),
      installer: {
        prepare: (exe) => {
          this.did.push(existsSync(exe) ? 'link' : 'link to nothing')
          return 'the link'
        },
        open: (link) => void this.did.push(`open ${link}`),
        running: async () => this.starts
      },
      shutDown: async () => {
        this.did.push('shut down')
        this.running = []
      },
      exit: () => void this.did.push('exit'),
      relaunch: () => void this.did.push('relaunch'),
      tell: (what, v) => void this.did.push(`tell ${what} ${v}`),
      onStatus: (s) => {
        if (this.phases.at(-1) !== s.phase) this.phases.push(s.phase)
      },
      log: { info: () => undefined, warn: () => undefined },
      now: () => this.time,
      jitter: 0,
      setTimer: (fn, ms) => {
        const t = { at: this.time + ms, fn }
        this.timers.push(t)
        return { cancel: () => void (this.timers = this.timers.filter((x) => x !== t)) }
      },
      wait: async () => undefined,
      ...over
    })
    this.yakala.begin()
    return this
  }

  get status(): AppUpdateStatus {
    return this.yakala.status()
  }

  /** Does Yakala wait for something that comes within this time? */
  due(ms: number): boolean {
    return this.timers.some((t) => t.at <= this.time + ms)
  }

  /** Time goes by: what is due runs, and what it started is waited for. */
  async pass(ms: number): Promise<void> {
    const end = this.time + ms
    for (;;) {
      const t = this.timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0]
      if (!t) break
      this.timers = this.timers.filter((x) => x !== t)
      this.time = Math.max(this.time, t.at)
      t.fn()
      await this.settled()
    }
    this.time = end
  }

  /** Until nothing is under way any more (or Yakala is gone). */
  async settled(): Promise<void> {
    const busy = (): boolean => {
      const s = this.status
      return (!!s.checking || ['downloading', 'verifying', 'installing'].includes(s.phase)) && !this.did.includes('exit') && !this.did.includes('relaunch')
    }
    for (let i = 0; i < 2500; i++) {
      if (!busy()) return new Promise((r) => setImmediate(r)) // what follows right after it
      await new Promise((r) => setTimeout(r, 2))
    }
    throw new Error(`still ${this.status.phase} after 5 s`)
  }

  /** Looks (45 s after the start), then presses "Güncelle". */
  async update(when: 'idle' | 'now'): Promise<void> {
    if (!this.status.offer) await this.pass(60_000)
    void this.yakala.start(when)
    await this.settled()
  }

  /** The file names in <userData>\updates. */
  files(): string[] {
    try {
      return readdirSync(join(this.dir, 'updates')).sort()
    } catch {
      return []
    }
  }

  off(): void {
    this.yakala?.dispose()
    rmSync(this.dir, { recursive: true, force: true, maxRetries: 5 })
  }
}

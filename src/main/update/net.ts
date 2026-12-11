/**
 * The only two requests the updater makes: the small signed file, and the installer it names. Both go
 * through the network the shell hands over (Chromium's, engine/binaries/chromium-net.ts), so the proxy
 * setting and Windows' own proxy settings apply.
 *
 * Nothing here decides what is trusted: the first answer is worth its signature, the second its SHA-256.
 * This module keeps a server, a proxy or whoever sits in between from doing anything else: every hop is
 * https, hops are few, nothing is read beyond what is expected, and the requests tell nothing about the user.
 */
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { open, rm, stat } from 'node:fs/promises'
import { renameWithRetry } from '../core/store'
import type { EngineFetch } from '../engine/binaries/fetcher'
import { httpsUrl } from './manifest'

/** The same for everybody: no version, no language (Chromium would send the Windows one), no system. */
export const UPDATE_HEADERS = { 'User-Agent': 'Yakala', Accept: '*/*', 'Accept-Language': '*' } as const
const MAX_REDIRECTS = 5

export type NetProblem = 'unreachable' | 'not-found' | 'bad-redirect' | 'too-large' | 'mismatch' | 'disk-full' | 'cannot-write' | 'canceled'

export class NetError extends Error {
  readonly problem: NetProblem
  /** Worth another try by itself (a connection that broke, a server that is busy). */
  readonly retry: boolean
  constructor(problem: NetProblem, message: string, retry = false) {
    super(message)
    this.name = 'NetError'
    this.problem = problem
    this.retry = retry
  }
}

export interface NetDeps {
  fetch: EngineFetch
  proxy?: string
  /** Tests only: http://127.0.0.1 is accepted besides https. */
  allowLoopback?: boolean
}

/** One GET that follows redirects itself. Addresses are never logged: GitHub's download addresses carry a token. */
async function get(url: string, headers: Record<string, string>, d: NetDeps, signal: AbortSignal): Promise<Response> {
  let at = url
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const u = httpsUrl(at, d.allowLoopback)
    if (!u) throw new NetError('bad-redirect', hop ? 'sent on to an address that is not https' : 'not an https address')
    u.hash = ''
    const res = await d.fetch(u.href, { headers: { ...UPDATE_HEADERS, ...headers }, redirect: 'manual', signal }, d.proxy)
    const to = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null
    if (!to) return res
    await res.body?.cancel().catch(() => undefined)
    at = URL.canParse(to, u.href) ? new URL(to, u).href : to
  }
  throw new NetError('bad-redirect', 'too many redirects')
}

const statusError = (status: number): NetError =>
  status === 404 || status === 410 ? new NetError('not-found', `HTTP ${status}`) : new NetError('unreachable', `HTTP ${status}`, status === 408 || status === 429 || status >= 500)

const asNetError = (e: unknown, signal: AbortSignal): NetError => {
  const reason: unknown = signal.aborted ? signal.reason : e
  return reason instanceof NetError ? reason : new NetError('unreachable', e instanceof Error ? e.message : String(e), true)
}

/** A small file, whole, or an error: never more than `max` bytes, whatever the server says, sends or compresses. */
export async function getSmall(url: string, max: number, d: NetDeps & { timeoutMs?: number; signal?: AbortSignal }): Promise<Buffer> {
  const ctrl = new AbortController()
  const stop = (): void => ctrl.abort(new NetError('canceled', 'canceled'))
  if (d.signal?.aborted) stop()
  d.signal?.addEventListener('abort', stop, { once: true })
  const timer = setTimeout(() => ctrl.abort(new NetError('unreachable', 'no answer in time', true)), d.timeoutMs ?? 20_000)
  try {
    const res = await get(url, {}, d, ctrl.signal)
    if (res.status !== 200 || !res.body) throw statusError(res.status)
    const chunks: Uint8Array[] = []
    let n = 0
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      n += chunk.length
      if (n > max) throw new NetError('too-large', 'the answer is too large')
      chunks.push(chunk)
    }
    return Buffer.concat(chunks, n)
  } catch (e) {
    const err = asNetError(e, ctrl.signal)
    ctrl.abort(err) // ends a body that is still coming
    throw err
  } finally {
    clearTimeout(timer)
    d.signal?.removeEventListener('abort', stop)
  }
}

export async function sha256File(file: string): Promise<string> {
  const h = createHash('sha256')
  for await (const b of createReadStream(file, { highWaterMark: 1 << 20 })) h.update(b as Buffer)
  return h.digest('hex')
}

/** What a failed file operation means for the person: no room, or no right to write (or a virus scanner holds the file). */
export const writeError = (e: unknown): NetError => {
  const code = (e as NodeJS.ErrnoException).code ?? ''
  return code === 'ENOSPC' ? new NetError('disk-full', code) : new NetError('cannot-write', `${code} ${e instanceof Error ? e.message : String(e)}`.trim())
}

const pause = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((done) => {
    const t = setTimeout(done, ms)
    signal.addEventListener('abort', () => (clearTimeout(t), done()), { once: true })
  })

export interface InstallerDownload extends NetDeps {
  signal: AbortSignal
  onProgress?(received: number): void
  /** All bytes are there; the file is read once more from the disk. */
  onVerifying?(): void
  /** Tries in a row that got no further before it gives up (6). */
  attempts?: number
  connectTimeoutMs?: number
  idleTimeoutMs?: number
  wait?(ms: number, signal: AbortSignal): Promise<void>
}

/** Where an interrupted download waits. The hash is in the name: a part never continues another file. */
export const partOf = (dest: string, sha256: string): string => `${dest}.part-${sha256.slice(0, 12)}`

/**
 * Downloads the installer to `dest`. Its bytes go to partOf(dest), which a download that was interrupted
 * (now, or in an earlier run of the app) continues. Only a file of exactly the signed size and SHA-256
 * gets its real name: an .exe that was not checked never exists.
 */
export async function downloadInstaller(file: { url: string; size: number; sha256: string }, dest: string, d: InstallerDownload): Promise<void> {
  const part = partOf(dest, file.sha256)
  const have = async (): Promise<number> => (await stat(part).catch(() => undefined))?.size ?? 0
  const drop = (): Promise<void> => rm(part, { force: true }).catch(() => undefined)

  const fetchRest = async (from: number): Promise<void> => {
    const ctrl = new AbortController()
    const stop = (): void => ctrl.abort(new NetError('canceled', 'canceled'))
    if (d.signal.aborted) stop()
    d.signal.addEventListener('abort', stop, { once: true })
    let timer = setTimeout(() => ctrl.abort(new NetError('unreachable', 'no answer in time', true)), d.connectTimeoutMs ?? 30_000)
    const alive = (): void => {
      clearTimeout(timer)
      timer = setTimeout(() => ctrl.abort(new NetError('unreachable', 'the download stalled', true)), d.idleTimeoutMs ?? 60_000)
    }
    try {
      const res = await get(file.url, { 'Accept-Encoding': 'identity', ...(from ? { Range: `bytes=${from}-` } : {}) }, d, ctrl.signal)
      const range = /^bytes (\d+)-\d+\/(\d+|\*)$/.exec(res.headers.get('content-range') ?? '')
      const continued = res.status === 206 && !!range && Number(range[1]) === from
      if (from && (res.status === 416 || (res.status === 206 && !continued))) {
        // It cannot go on from here: from the beginning, then.
        await drop()
        throw new NetError('unreachable', `HTTP ${res.status}`, true)
      }
      if ((res.status !== 200 && !continued) || !res.body) throw statusError(res.status)
      // Another file (the page of a proxy, an installer that was exchanged) must not cost what is there already.
      const length = Number((continued ? range[2] : !res.headers.has('content-encoding') && res.headers.get('content-length')) || NaN)
      if (length >= 0 && length !== file.size) throw new NetError('not-found', `the file there has ${length} bytes, not the signed ${file.size}`)
      let received = continued ? from : 0
      const out = await open(part, received ? 'r+' : 'w').catch((e: unknown) => {
        throw writeError(e)
      })
      try {
        alive()
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
          alive()
          if (received + chunk.length > file.size) throw new NetError('mismatch', 'the server sends more than the installer has')
          await out.write(chunk, 0, chunk.length, received).catch((e: unknown) => {
            throw writeError(e)
          })
          received += chunk.length
          d.onProgress?.(received)
        }
      } finally {
        await out.close().catch(() => undefined)
      }
      if (received < file.size) throw new NetError('unreachable', 'the connection ended early', true)
    } catch (e) {
      const err = asNetError(e, ctrl.signal)
      ctrl.abort(err)
      throw err
    } finally {
      clearTimeout(timer)
      d.signal.removeEventListener('abort', stop)
    }
  }

  /** Bytes that were there before this call may be damaged: then it starts over once by itself. */
  let fromBefore = (await have()) > 0
  let tries = 0
  let best = 0
  for (;;) {
    if (d.signal.aborted) throw new NetError('canceled', 'canceled')
    const from = await have()
    try {
      if (from > file.size) throw new NetError('mismatch', 'more is there than the installer has')
      if (from < file.size) await fetchRest(from)
      d.onVerifying?.()
      if ((await sha256File(part)) !== file.sha256) throw new NetError('mismatch', 'the downloaded installer is not the signed one')
      break
    } catch (e) {
      const err = e instanceof NetError ? e : writeError(e)
      if (err.problem === 'mismatch') {
        await drop()
        if (!fromBefore) throw err
        fromBefore = false
        tries = best = 0
        continue
      }
      if (!err.retry) throw err
      // Progress buys new tries: only a download that gets nowhere gives up.
      const now = await have()
      tries = now > best ? 1 : tries + 1
      best = Math.max(best, now)
      if (tries >= (d.attempts ?? 6)) throw err
      await (d.wait ?? pause)(Math.min(30_000, 1000 * 2 ** tries), d.signal)
    }
  }
  try {
    await renameWithRetry(part, dest) // a virus scanner may look at the fresh file right now
  } catch (e) {
    throw writeError(e)
  }
}

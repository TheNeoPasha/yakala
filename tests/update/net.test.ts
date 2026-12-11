/**
 * The updater's two requests (src/main/update/net.ts) against a server on this computer that does what
 * servers, proxies and attackers do: redirects, broken connections, other files, endless answers. The
 * network is Node's here; scripts/smoke-update.mjs goes through Chromium's.
 */
import { createHash, randomBytes } from 'node:crypto'
import { closeSync, constants, existsSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { downloadInstaller, getSmall, NetError, partOf, writeError } from '../../src/main/update/net'

const KB64 = 64 * 1024
const file = randomBytes(3_000_000)
const sha256 = createHash('sha256').update(file).digest('hex')
/** Windows only: opened like this, nobody else may touch the file (FILE_SHARE none). */
const EXCLUSIVE = 0x10000000

type Mode = 'normal' | 'no-range' | 'cut' | 'always-cut' | 'cut-then-no-range' | 'cut-then-wrong-range' | 'ends-early' | 'stall' | 'busy' | 'gone' | 'more' | 'other' | 'page' | 'exchanged' | 'wrong-range' | 'no-such-range'
let mode: Mode = 'normal'
let hits: { url: string; headers: IncomingHttpHeaders }[] = []
/** What Yakala itself says in its requests. Node adds "any language" to them, Chromium would add that of Windows. */
let said: unknown[] = []
let server: Server
let base = ''

beforeAll(async () => {
  server = createServer((q, s) => {
    hits.push({ url: q.url ?? '', headers: q.headers })
    const to = (location: string): void => {
      s.writeHead(302, { location })
      s.end()
    }
    switch (q.url) {
      case '/latest':
        return to('/tag/manifest')
      case '/tag/manifest':
        return s.end('{"ok":1}')
      case '/to-http':
        return to('http://example.org/x')
      case '/to-user':
        return to('https://user:secret@example.org/x')
      case '/to-file':
        return to('file:///C:/Windows/win.ini')
      case '/loop':
        return to('/loop')
      case '/big':
        s.write(Buffer.alloc(40_000))
        return s.end(Buffer.alloc(40_000))
      case '/bomb':
        s.writeHead(200, { 'content-encoding': 'gzip' })
        return s.end(gzipSync(Buffer.alloc(30_000_000)))
      case '/never':
        s.writeHead(200)
        return s.write('{')
      case '/setup':
        return to('/cdn/setup?token=secret')
    }
    if (!q.url?.startsWith('/cdn/setup')) {
      s.statusCode = 404
      return s.end()
    }
    const from = Number(/^bytes=(\d+)-$/.exec(q.headers.range ?? '')?.[1] ?? NaN)
    if (mode === 'gone' || mode === 'busy') {
      s.statusCode = mode === 'gone' ? 404 : 503
      if (mode === 'busy') mode = 'normal'
      return s.end()
    }
    if (mode === 'more' || mode === 'other') {
      s.writeHead(200)
      return s.end(mode === 'more' ? Buffer.concat([file, Buffer.alloc(1000)]) : randomBytes(file.length))
    }
    if (mode === 'page') {
      s.writeHead(200, { 'content-type': 'text/html', 'content-length': 21 })
      return s.end('<html>Sign in</html>\n')
    }
    if (mode === 'exchanged') {
      s.writeHead(206, { 'content-range': `bytes ${from}-${file.length + 9}/${file.length + 10}` })
      return s.end(randomBytes(file.length + 10 - from))
    }
    if ((mode === 'wrong-range' || mode === 'no-such-range') && from) {
      s.writeHead(mode === 'wrong-range' ? 206 : 416, mode === 'wrong-range' ? { 'content-range': `bytes 0-${file.length - 1}/${file.length}` } : {})
      return s.end(mode === 'wrong-range' ? file : undefined)
    }
    if (mode === 'ends-early') {
      mode = 'normal'
      s.writeHead(200) // without a length: it looks like the end of the file
      return s.end(file.subarray(0, 1_000_000))
    }
    const ranged = Number.isFinite(from) && mode !== 'no-range'
    const body = ranged ? file.subarray(from) : file
    s.writeHead(ranged ? 206 : 200, { 'content-length': body.length, ...(ranged ? { 'content-range': `bytes ${from}-${file.length - 1}/${file.length}` } : {}) })
    if (mode === 'cut' || mode === 'cut-then-no-range' || mode === 'cut-then-wrong-range') {
      s.write(body.subarray(0, 1_000_000))
      mode = mode === 'cut' ? 'normal' : mode === 'cut-then-no-range' ? 'no-range' : 'wrong-range'
      return void setTimeout(() => s.destroy(), 80)
    }
    if (mode === 'always-cut' && body.length > 400_000) {
      s.write(body.subarray(0, 400_000))
      return void setTimeout(() => s.destroy(), 40)
    }
    if (mode === 'stall') {
      mode = 'normal'
      return s.write(body.subarray(0, 500_000))
    }
    s.end(body)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => {
  server.closeAllConnections()
  server.close()
})
beforeEach(() => {
  mode = 'normal'
  hits = []
  said = []
})

const net = { fetch: (url: string, init: RequestInit) => (said.push(init.headers), fetch(url, init)), allowLoopback: true }
const problemOf = (e: unknown): string => {
  if (e instanceof NetError) return e.problem
  throw e
}

describe('the small file', () => {
  const small = (path: string, o: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<string> => getSmall(base + path, KB64, { ...net, ...o }).then((b) => b.toString(), problemOf)

  it('is found through a redirect', async () => {
    expect(await small('/latest')).toBe('{"ok":1}')
  })

  it('the request says the same for everybody', async () => {
    await small('/latest')
    const same = { 'User-Agent': 'Yakala', Accept: '*/*', 'Accept-Language': '*' }
    expect(said).toEqual([same, same])
    for (const h of hits) {
      expect(h.headers['user-agent']).toBe('Yakala')
      expect(h.headers['cookie']).toBeUndefined()
      expect(h.headers['referer']).toBeUndefined()
    }
  })

  it('a redirect to http, to a user name, to a file, or in a circle is refused', async () => {
    for (const path of ['/to-http', '/to-user', '/to-file', '/loop']) expect(await small(path), path).toBe('bad-redirect')
    expect(hits.filter((h) => h.url === '/loop')).toHaveLength(6)
  })

  it('http is refused when it is not a test', async () => {
    expect(await getSmall(base + '/latest', 100, { fetch: net.fetch }).then(() => 'read', problemOf)).toBe('bad-redirect')
    expect(hits).toEqual([])
  })

  it('never more than the limit, also when it comes compressed', async () => {
    expect(await small('/big')).toBe('too-large')
    expect(await small('/bomb')).toBe('too-large')
  })

  it('an answer that never ends, no such file, nobody there, canceled', async () => {
    expect(await small('/never', { timeoutMs: 300 })).toBe('unreachable')
    expect(await small('/nothing')).toBe('not-found')
    expect(await getSmall('http://127.0.0.1:9/x', 100, net).then(() => 'read', problemOf)).toBe('unreachable')
    expect(await small('/never', { signal: AbortSignal.timeout(100) })).toBe('canceled')
  })
})

describe('the installer', () => {
  interface Run {
    result: string
    /** What is in the folder afterwards. */
    left: string[]
    whole: boolean
    /** Where each request began. */
    from: number[]
    /** Bytes of the part that is still there. */
    kept?: number
  }
  /** The most bytes that were there at any time. */
  let most = 0
  /** `held`: somebody else has the file `exe` open until a moment after the download is complete. */
  async function run(m: Mode, o: { part?: Buffer; exe?: Buffer; held?: boolean; stopAt?: number; idleTimeoutMs?: number; attempts?: number } = {}): Promise<Run> {
    mode = m
    hits = []
    most = 0
    const dir = mkdtempSync(join(tmpdir(), 'yakala-installer-'))
    try {
      const dest = join(dir, 'Yakala-Setup-1.0.7.exe')
      if (o.part) writeFileSync(partOf(dest, sha256), o.part)
      if (o.exe) writeFileSync(dest, o.exe)
      const held = o.held ? openSync(dest, constants.O_RDONLY | EXCLUSIVE) : undefined
      const stop = new AbortController()
      const result = await downloadInstaller({ url: `${base}/setup`, size: file.length, sha256 }, dest, {
        ...net,
        signal: stop.signal,
        wait: async () => undefined,
        attempts: o.attempts ?? 4,
        idleTimeoutMs: o.idleTimeoutMs ?? 5000,
        onVerifying: () => {
          if (held !== undefined) setTimeout(() => closeSync(held), 200)
        },
        onProgress: (n) => {
          most = Math.max(most, n)
          if (o.stopAt && n >= o.stopAt) stop.abort()
        }
      }).then(() => 'done', problemOf)
      return {
        result,
        left: readdirSync(dir).map((n) => n.replace(sha256.slice(0, 12), '<hash>')),
        whole: existsSync(dest) && readFileSync(dest).equals(file),
        from: hits.filter((h) => h.url.startsWith('/cdn')).map((h) => Number(/bytes=(\d+)/.exec(h.headers.range ?? '')?.[1] ?? 0)),
        ...(existsSync(partOf(dest, sha256)) ? { kept: statSync(partOf(dest, sha256)).size } : {})
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
  const EXE = 'Yakala-Setup-1.0.7.exe'

  it('is fetched, checked, and only then gets its name', async () => {
    expect(await run('normal')).toEqual({ result: 'done', left: [EXE], whole: true, from: [0] })
    expect(hits[0].headers['accept-encoding']).toBe('identity')
  })

  it('goes on where the connection broke, also on a server without ranges', async () => {
    const cut = await run('cut')
    expect(cut).toMatchObject({ result: 'done', whole: true })
    expect(cut.from[1]).toBeGreaterThan(0)
    expect(await run('cut-then-no-range')).toMatchObject({ result: 'done', whole: true })
    expect(await run('ends-early')).toMatchObject({ result: 'done', whole: true, from: [0, 1_000_000] })
  })

  it('a connection that breaks again and again, but always a little further on, gets there', async () => {
    const r = await run('always-cut', { attempts: 3 })
    expect(r).toMatchObject({ result: 'done', whole: true })
    expect(r.from.length).toBeGreaterThan(5)
  })

  it('goes on after Yakala was closed in between', async () => {
    expect(await run('normal', { part: file.subarray(0, 2_000_000) })).toMatchObject({ result: 'done', whole: true, from: [2_000_000] })
  })

  it('a stalled connection and a busy server are tried again', async () => {
    expect(await run('stall', { idleTimeoutMs: 300 })).toMatchObject({ result: 'done', whole: true })
    expect(await run('busy')).toMatchObject({ result: 'done', whole: true, from: [0, 0] })
  })

  it('gives up after a few tries that brought nothing', async () => {
    const dest = join(tmpdir(), 'yakala-never-made.exe')
    let tries = 0
    const refused = { ...net, fetch: async () => (tries++, Promise.reject(new Error('net::ERR_CONNECTION_REFUSED'))) }
    expect(await downloadInstaller({ url: `${base}/setup`, size: 10, sha256 }, dest, { ...refused, signal: new AbortController().signal, wait: async () => undefined }).then(() => 'done', problemOf)).toBe('unreachable')
    expect(tries).toBe(6)
  })

  it('a damaged part from before is found out and fetched anew, once', async () => {
    expect(await run('normal', { part: randomBytes(2_000_000) })).toMatchObject({ result: 'done', whole: true, from: [2_000_000, 0] })
    expect(await run('normal', { part: Buffer.alloc(file.length + 5) })).toMatchObject({ result: 'done', whole: true })
    // What was dropped does not count any more: on a bad line this is a download like any other.
    expect(await run('always-cut', { part: randomBytes(2_000_000), attempts: 3 })).toMatchObject({ result: 'done', whole: true })
  })

  it('another file of the same size is deleted and never gets its name', async () => {
    expect(await run('other')).toEqual({ result: 'mismatch', left: [], whole: false, from: [0] })
  })

  it('more bytes than were signed: stopped before they are written', async () => {
    expect(await run('more')).toMatchObject({ result: 'mismatch', left: [] })
    expect(most).toBeLessThanOrEqual(file.length)
    expect(await run('more', { part: file.subarray(0, 2_000_000) })).toMatchObject({ result: 'mismatch', left: [], from: [2_000_000, 0] })
  })

  it('a page in place of the file, or an installer that was exchanged: what is there already stays', async () => {
    const part = file.subarray(0, 2_000_000)
    for (const m of ['page', 'exchanged'] as const) expect(await run(m, { part }), m).toMatchObject({ result: 'not-found', left: [`${EXE}.part-<hash>`], kept: part.length, from: [2_000_000] })
    expect(await run('page')).toMatchObject({ result: 'not-found', left: [], from: [0] })
  })

  it('a server that cannot go on from there is asked for the whole file', async () => {
    const part = file.subarray(0, 2_000_000)
    for (const m of ['wrong-range', 'no-such-range'] as const) expect(await run(m, { part }), m).toMatchObject({ result: 'done', whole: true, from: [2_000_000, 0] })
    expect(await run('cut-then-wrong-range')).toMatchObject({ result: 'done', whole: true })
  })

  it('a file that an earlier try left under the final name is replaced', async () => {
    expect(await run('normal', { exe: randomBytes(1000) })).toMatchObject({ result: 'done', left: [EXE], whole: true })
  })

  it.runIf(process.platform === 'win32')('…also when a virus scanner has it open for a moment', async () => {
    expect(await run('normal', { exe: randomBytes(1000), held: true })).toMatchObject({ result: 'done', left: [EXE], whole: true })
  })

  it('a release that is gone is not asked for again', async () => {
    expect(await run('gone')).toEqual({ result: 'not-found', left: [], whole: false, from: [0] })
  })

  it('what cannot be written has two reasons for a person: no room, and everything else', () => {
    const problem = (code: string): string => writeError(Object.assign(new Error('x'), { code })).problem
    expect(problem('ENOSPC')).toBe('disk-full')
    for (const code of ['EACCES', 'EPERM', 'EBUSY', 'ENOENT']) expect(problem(code), code).toBe('cannot-write')
  })

  it('canceled: the part stays for the next time', async () => {
    expect(await run('normal', { stopAt: 1 })).toMatchObject({ result: 'canceled', left: [`${EXE}.part-<hash>`] })
  })
})

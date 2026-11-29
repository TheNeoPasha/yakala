/**
 * Security audit of the local API of the REAL app (the bridge run's isolated build/profile/downloads
 * in .r/bridge, API port 47821), with raw HTTP requests the way a hostile web page, a DNS-rebinding
 * page or a sloppy local tool would send them — and checks of what actually happens on disk and in
 * the app's log.
 *
 *   YAKALA_REAL_APP=1 npx vitest run tests/api/real-app-security
 *
 * Shares the run folder with tests/extension/real-app.e2e (a lock makes the two take turns).
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { EXTENSION_ORIGINS } from '../../src/shared/constants'
import type { DownloadItem } from '../../src/shared/types'
import {
  ensureRealMedia,
  launchRealApp,
  loadLaunchLib,
  lockRealRun,
  REAL_PORT as PORT,
  REAL_RUN as RUN,
  startRealSite,
  type LaunchedApp,
  type LaunchLib,
  type RealSite
} from '../extension/real-app'
import { raw, type RawRequestOptions, type RawResponse } from './helpers'

const enabled = process.env['YAKALA_REAL_APP'] === '1'
const EXT = EXTENSION_ORIGINS[0]
const SECRET = 'oturum-SIRRI-9f3k2'

describe.skipIf(!enabled)('real app: local API security audit', () => {
  let lib: LaunchLib
  let real: LaunchedApp
  let site: RealSite
  let unlock: (() => void) | undefined

  beforeAll(async () => {
    lib = await loadLaunchLib()
    unlock = await lockRealRun(lib)
    site = await startRealSite(ensureRealMedia())
    rmSync(lib.runPaths(RUN).downloads, { recursive: true, force: true })
    real = await launchRealApp(lib)
  }, 45 * 60_000) // includes waiting for the other real-app suite

  afterAll(async () => {
    try {
      await real?.app.close().catch(() => undefined)
      await site?.close()
    } finally {
      unlock?.()
    }
  }, 60_000)

  const req = (opts: RawRequestOptions & { json?: unknown }): Promise<RawResponse> => {
    const headers: Record<string, string> = { Host: `127.0.0.1:${PORT}`, ...(opts.headers ?? {}) }
    const body = opts.json !== undefined ? JSON.stringify(opts.json) : opts.body
    return raw(PORT, { ...opts, headers, body })
  }
  const ok = { 'Content-Type': 'application/json', 'X-Yakala-Client': 'extension/1.0.0', Origin: EXT }

  async function items(): Promise<DownloadItem[]> {
    return real.win.evaluate(() => (globalThis as unknown as { yakala: { list(): Promise<DownloadItem[]> } }).yakala.list())
  }

  async function settle(id: string): Promise<DownloadItem> {
    const [done] = await lib.waitForItems(real.win, [id], { timeoutMs: 120_000 })
    return done
  }

  /* -------------------------- who may talk to the API -------------------------- */

  test('foreign / null / spoofed origins are refused before anything runs', async () => {
    const before = (await items()).length
    const body = { request: { url: `${site.origin}/media/clip.mp4`, kind: 'file', qualityId: 'file' }, mode: 'quick' }
    for (const origin of ['https://evil.example', 'null', `http://127.0.0.1:${PORT}`, 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', `${EXT}.evil.example`, `${EXT}/`]) {
      const r = await req({ path: '/v1/download', headers: { ...ok, Origin: origin }, json: body })
      expect(r.status, origin).toBe(403)
      expect(r.headers['access-control-allow-origin'], origin).toBeUndefined()
    }
    expect((await items()).length).toBe(before)
  })

  test('DNS rebinding: any Host but 127.0.0.1/localhost with our port is refused', async () => {
    for (const host of [`evil.example:${PORT}`, '127.0.0.1', `127.0.0.1:${PORT + 1}`, `127.0.0.1.:${PORT}`, `localhost.evil.example:${PORT}`, `[::1]:${PORT}`, `0x7f000001:${PORT}`]) {
      const r = await req({ path: '/v1/ping', headers: { ...ok, Host: host }, json: {} })
      expect(r.status, host).toBe(403)
    }
    expect((await req({ path: '/v1/ping', headers: { ...ok, Host: `LOCALHOST:${PORT}` }, json: {} })).status).toBe(200)
  })

  test('CSRF: a page’s "simple" text/plain or form POST never reaches a handler', async () => {
    const before = (await items()).length
    const payload = JSON.stringify({ request: { url: `${site.origin}/media/clip.mp4`, kind: 'file' }, mode: 'quick' })
    // what <form method=post enctype=text/plain> / fetch(no-cors) from https://evil.example sends
    const simple = await req({ path: '/v1/download', headers: { 'Content-Type': 'text/plain;charset=UTF-8', Origin: 'https://evil.example' }, body: payload })
    expect(simple.status).toBe(403)
    const form = await req({ path: '/v1/download', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://evil.example' }, body: `x=${encodeURIComponent(payload)}` })
    expect(form.status).toBe(403)
    // even with no Origin at all (old browsers, privacy extensions) the custom header is required
    const noHeader = await req({ path: '/v1/download', headers: { 'Content-Type': 'application/json' }, body: payload })
    expect(noHeader.status).toBe(403)
    expect((await items()).length).toBe(before)
  })

  test('preflights: the extension gets the Private Network Access answer, web pages get nothing', async () => {
    const pre = (origin: string) =>
      req({
        method: 'OPTIONS',
        path: '/v1/download',
        headers: {
          Origin: origin,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'content-type,x-yakala-client',
          'Access-Control-Request-Private-Network': 'true'
        }
      })
    const ext = await pre(EXT)
    expect(ext.status).toBe(204)
    expect(ext.headers['access-control-allow-origin']).toBe(EXT)
    expect(ext.headers['access-control-allow-private-network']).toBe('true')
    const evil = await pre('https://evil.example')
    expect(evil.status).toBe(403)
    expect(evil.headers['access-control-allow-origin']).toBeUndefined()
    expect(evil.headers['access-control-allow-private-network']).toBeUndefined()
  })

  test('methods, sizes, framing and JSON are checked', async () => {
    for (const method of ['GET', 'HEAD', 'PUT', 'DELETE', 'TRACE', 'PATCH']) {
      expect((await req({ method, path: '/v1/ping', headers: ok })).status, method).toBe(405)
    }
    const big = Buffer.alloc(5 * 1024 * 1024, 0x20)
    expect((await req({ path: '/v1/ping', headers: ok, body: big })).status).toBe(413)
    expect((await req({ path: '/v1/ping', headers: ok, body: big, chunked: 64 * 1024 })).status).toBe(413)
    expect((await req({ path: '/v1/ping', headers: ok, body: '{"ext": ' })).status).toBe(400)
    expect((await req({ path: '/v1/ping', headers: ok, body: '[1,2]' })).status).toBe(400)
    expect((await req({ path: '/v1/ping', headers: { ...ok, 'Content-Type': 'text/plain' }, body: '{}' })).status).toBe(415)
    // request smuggling shapes are rejected by the HTTP parser itself
    const smuggle = await req({ path: '/v1/ping', headers: { ...ok, 'Content-Length': '2', 'Transfer-Encoding': 'chunked' }, body: '0\r\n\r\n' }).catch(() => ({ status: 0 }) as RawResponse)
    expect([0, 400]).toContain(smuggle.status)
    // the server is still fine afterwards
    expect((await req({ path: '/v1/ping', headers: ok, json: {} })).status).toBe(200)
  })

  test('header injection: CR/LF in forwarded header values, odd header names → 400', async () => {
    const base = { url: `${site.origin}/media/clip.mp4` }
    for (const headers of [{ Referer: `${site.origin}/\r\nX-Injected: 1` }, { 'X-A': 'a\nb' }, { 'Bad Name': 'x' }, { 'X-Nul': 'a\u0000b' }]) {
      const r = await req({ path: '/v1/probe', headers: ok, json: { request: { ...base, headers } } })
      expect(r.status, JSON.stringify(headers)).toBe(400)
    }
  })

  /* -------------------------- what reaches the disk -------------------------- */

  test('outputDir is ignored and traversal in filename / title / playlist title stays inside the download folder', async () => {
    const downloads = resolve(lib.runPaths(RUN).downloads)
    const evilDir = join(tmpdir(), 'yk-evil-out')
    // a distinct URL per case: the manager answers a repeated URL with the item it already has
    const send = (request: Record<string, unknown>, n: number) =>
      req({ path: '/v1/download', headers: ok, json: { request: { url: `${site.origin}/media/clip.mp4?case=${n}`, kind: 'file', qualityId: 'file', ...request }, mode: 'quick' } })
    const cases = [
      { outputDir: evilDir, filename: 'a' },
      { filename: '..\\..\\..\\..\\Windows\\Temp\\pwned' },
      { filename: '../../../../Users/Public/pwned' },
      { title: '..\\..\\..\\escape-by-title' },
      { filename: 'C:\\Windows\\Temp\\abs' },
      { filename: '\\\\evil-server\\share\\unc' },
      { filename: 'CON' },
      { filename: 'nul.txt' },
      { filename: 'trailing dots...   ' },
      { playlist: { id: 'pl', title: '..\\..\\..\\..\\Windows\\Temp', index: 1, count: 1 }, filename: 'in-playlist' }
    ]
    const ids: string[] = []
    const names: string[] = []
    for (const [n, c] of cases.entries()) {
      const r = await send(c, n)
      expect(r.status, JSON.stringify(c)).toBe(200)
      ids.push((r.json() as { items: Array<{ id: string }> }).items[0].id)
    }
    for (const [i, id] of ids.entries()) {
      const done = await settle(id)
      expect(done.status, JSON.stringify(cases[i])).toBe('completed')
      const file = resolve(done.filePath!)
      expect(file.startsWith(downloads + '\\'), `${JSON.stringify(cases[i])} → ${file}`).toBe(true)
      expect(existsSync(file)).toBe(true)
      expect(basename(file)).not.toMatch(/^(con|nul)(\.|$)/i)
      expect(dirname(file) === downloads || dirname(dirname(file)) === downloads).toBe(true)
      names.push(file.slice(downloads.length + 1))
    }
    expect(new Set(ids).size).toBe(cases.length)
    expect(new Set(names).size).toBe(cases.length)
    expect(existsSync(evilDir)).toBe(false)
    writeFileSync(join(lib.runPaths(RUN).base, 'traversal-names.json'), JSON.stringify(names, null, 2))
  }, 240_000)

  test('bidi overrides in a page title cannot disguise the saved file’s extension', async () => {
    // "Tatil<RLO>gpj.exe" would show in Explorer as "Tatil4pm.exe.jpg" once ".mp4" is appended
    const r = await req({
      path: '/v1/download',
      headers: ok,
      json: { request: { url: `${site.origin}/media/clip.mp4?case=bidi`, kind: 'file', qualityId: 'file', title: 'Tatil\u202Egpj.exe', filename: 'Tatil\u202Egpj.exe' }, mode: 'quick' }
    })
    expect(r.status).toBe(200)
    const id = (r.json() as { items: Array<{ id: string; title: string }> }).items[0].id
    const done = await settle(id)
    expect(done.status).toBe('completed')
    expect(basename(done.filePath!)).not.toMatch(/[\u202A-\u202E\u2066-\u2069]/)
    expect(done.title).not.toMatch(/[\u202A-\u202E\u2066-\u2069]/)
  }, 120_000)

  /* -------------------------- privacy -------------------------- */

  test('cookies never come back in answers and never reach the log', async () => {
    const cookies = [{ name: 'sid', value: SECRET, domain: '127.0.0.1', path: '/' }]
    const headers = { Referer: `${site.origin}/clip.html?token=${SECRET}`, Cookie: `sid=${SECRET}` }
    const probe = await req({ path: '/v1/probe', headers: ok, json: { request: { url: `${site.origin}/media/clip.mp4?sig=${SECRET}`, cookies, headers } } })
    expect(probe.status).toBe(200)
    expect(probe.text).not.toContain(SECRET.slice(0, 12) + '"') // the cookie value itself
    expect(JSON.stringify((probe.json() as { result: unknown }).result)).not.toMatch(/"cookie"|"set-cookie"/i)
    const dl = await req({
      path: '/v1/download',
      headers: ok,
      json: { request: { url: `${site.origin}/media/clip.mp4?n=2`, kind: 'file', qualityId: 'file', cookies, headers, title: 'çerez testi' }, mode: 'quick' }
    })
    expect(dl.status).toBe(200)
    expect(dl.text).not.toContain(SECRET)
    const status = await req({ path: '/v1/status', headers: ok, json: {} })
    expect(status.text).not.toContain(SECRET)
    await settle((dl.json() as { items: Array<{ id: string }> }).items[0].id)
    await real.win.waitForTimeout(1500) // log + store flush
    const log = readFileSync(real.paths.logFile, 'utf8')
    const store = readFileSync(join(real.paths.profile, 'downloads.json'), 'utf8')
    expect(log).toContain('download 200 127.0.0.1') // the API line: endpoint, status, host
    expect(log).not.toContain(SECRET)
    expect(store).not.toContain(`sid=${SECRET}`)
    expect(store).not.toMatch(new RegExp(`"value"\\s*:\\s*"${SECRET}"`))
  }, 120_000)
})

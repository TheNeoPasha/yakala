/**
 * The engine's own downloads (setup and updates of yt-dlp, FFmpeg, deno) go through the network the
 * shell hands over — Chromium's, binaries/chromium-net.ts — with the user's proxy setting (http,
 * https, socks4, socks5), else HTTPS_PROXY, HTTP_PROXY, ALL_PROXY, else the Windows proxy settings,
 * as 1.0.4 did through yt-dlp (that order, and the addresses refused: proxy-rules.test.ts).
 * Checksums stay required. Electron itself is not loaded here: a stand-in for its net.request /
 * session.setProxy answers as each test says (the real one was checked in Electron 45).
 */
import { afterAll, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { PassThrough } from 'node:stream'
import { createBinaries } from '../../src/main/engine/binaries'
import { chromiumProxy, createChromiumFetch, type ChromiumNet, type ChromiumProxyConfig } from '../../src/main/engine/binaries/chromium-net'
import { downloadFile, FFMPEG_RELEASE, fetchText, publishedSha256, resolveLatestTag, SOURCES, type EngineFetch } from '../../src/main/engine/binaries/fetcher'
import { DEFAULT_SETTINGS } from '../../src/shared/constants'
import { testLog } from './helpers/engine'
import { BUNDLED_BIN, bundledYtDlp, haveBinaries, ROOT } from './helpers/media'

const TMP = join(ROOT, 'test-output', 'engine-updater-proxy')
afterAll(() => rmSync(TMP, { recursive: true, force: true }))
let n = 0
const fresh = (name: string): string => {
  const d = join(TMP, `${name}-${++n}`)
  rmSync(d, { recursive: true, force: true })
  mkdirSync(d, { recursive: true })
  return d
}
const sha = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex')

describe('which proxy the engine downloads use', () => {
  it('the setting first, then HTTPS_PROXY … ALL_PROXY (as yt-dlp reads them), then the Windows settings', () => {
    expect(chromiumProxy('', {})).toEqual({ config: { mode: 'system' } })
    expect(chromiumProxy(undefined, { HTTPS_PROXY: 'http://10.0.0.9:3128' }).config).toEqual({ mode: 'fixed_servers', proxyRules: 'http://10.0.0.9:3128' })
    expect(chromiumProxy('', { all_proxy: 'proxy.lan:8080' }).config).toEqual({ mode: 'fixed_servers', proxyRules: 'http://proxy.lan:8080' })
    expect(chromiumProxy('', { HTTPS_PROXY: 'http://10.0.0.9:3128', NO_PROXY: '*' }).config).toEqual({ mode: 'system' })
    expect(chromiumProxy('', { HTTPS_PROXY: 'http://' }).config).toEqual({ mode: 'system' }) // no address
    expect(chromiumProxy('socks4://10.0.0.5:1080', { HTTPS_PROXY: 'http://10.0.0.9:3128' }).config).toEqual({ mode: 'fixed_servers', proxyRules: 'socks4://10.0.0.5:1080' })
    expect(chromiumProxy('socks5://10.0.0.5:1080', {}).config).toEqual({ mode: 'fixed_servers', proxyRules: 'socks5://10.0.0.5:1080' })
    expect(chromiumProxy('https://proxy.corp:443', {}).config).toEqual({ mode: 'fixed_servers', proxyRules: 'https://proxy.corp' })
    expect(chromiumProxy('', { HTTPS_PROXY: 'socks5h://10.0.0.5:1080' }).config).toEqual({ mode: 'fixed_servers', proxyRules: 'socks5://10.0.0.5:1080' })
  })

  it('a user name and password never go into Chromium’s rules: they answer the proxy; socks5 with one goes through Node', () => {
    expect(chromiumProxy('http://us%20er:p%40ss@10.0.0.9:3128', {})).toEqual({
      config: { mode: 'fixed_servers', proxyRules: 'http://10.0.0.9:3128' },
      username: 'us er',
      password: 'p@ss'
    })
    expect(chromiumProxy('socks5://u:p@10.0.0.5:1080', {})).toMatchObject({ viaNode: 'socks5://u:p@10.0.0.5:1080' })
    expect(chromiumProxy('socks4://u@10.0.0.5:1080', {}).viaNode).toBeUndefined()
    expect(() => chromiumProxy('http://[bad', {})).toThrow(/not a valid address/)
  })
})

/** A stand-in for Electron's ClientRequest: `serve` answers it once end() is called. */
class FakeRequest extends EventEmitter {
  headers: Record<string, string> = {}
  aborted = false
  constructor(
    readonly options: { url: string; method: string; redirect: 'follow' | 'manual' },
    private readonly serve: (r: FakeRequest) => void
  ) {
    super()
  }
  setHeader(name: string, value: string): void {
    this.headers[name] = value
  }
  abort(): void {
    this.aborted = true
  }
  end(): void {
    setImmediate(() => this.serve(this))
  }
  /** Emits a response (an IncomingMessage is a Readable); the body follows unless it is 'stall'. */
  reply(status: number, headers: Record<string, string>, body: Buffer | 'stall' = Buffer.alloc(0)): PassThrough {
    const res = Object.assign(new PassThrough(), { statusCode: status, statusMessage: status === 200 ? 'OK' : '', headers })
    this.emit('response', res)
    if (body === 'stall') res.write(Buffer.alloc(1024))
    else res.end(body)
    return res
  }
}

function fakeNet(serve: (r: FakeRequest) => void) {
  const requests: FakeRequest[] = []
  const proxies: ChromiumProxyConfig[] = []
  const net: ChromiumNet = {
    setProxy: async (config) => void proxies.push(config),
    request: (options) => {
      const r = new FakeRequest(options, serve)
      requests.push(r)
      return r
    }
  }
  return { net, requests, proxies }
}

describe('Chromium’s network (a stand-in for net.request)', () => {
  const zip = Buffer.from('a zip, as far as this test cares')
  const serve = (r: FakeRequest): void => {
    const path = new URL(r.options.url).pathname
    if (path === '/repo/releases/latest') {
      if (r.options.redirect === 'manual') r.emit('redirect', 302, 'GET', 'https://github.com/yt-dlp/yt-dlp/releases/tag/2026.11.23', {})
      else r.reply(200, {}, Buffer.from('<html>the tag page</html>'))
    } else if (path === '/sums') r.reply(200, {}, Buffer.from(`${sha(zip)}  yt-dlp_win.zip\n`))
    else if (path === '/zip') r.reply(200, { 'content-length': String(zip.length) }, zip)
    else if (path === '/stall') r.reply(200, { 'content-length': String(10 * 1024 * 1024) }, 'stall')
    else if (path === '/empty') r.reply(204, {})
    else if (path === '/broken') r.emit('error', new Error('net::ERR_CONNECTION_RESET'))
    else r.reply(404, {}, Buffer.from('not here'))
  }

  it('the latest tag from the redirect itself (net.fetch rejects a manual redirect), a checksum file, a verified download', async () => {
    const { net, requests, proxies } = fakeNet(serve)
    const fetch = createChromiumFetch(net, { env: {} })
    expect(await resolveLatestTag('https://example.invalid/repo', { fetch, proxy: '' })).toBe('2026.11.23')
    expect(requests[0].options).toEqual({ url: 'https://example.invalid/repo/releases/latest', method: 'GET', redirect: 'manual' })
    expect(requests[0].headers['User-Agent']).toMatch(/^Yakala\//)
    expect(requests[0].aborted).toBe(true) // the redirect is not followed
    expect(await publishedSha256('https://example.invalid/sums', 'yt-dlp_win.zip', { fetch })).toBe(sha(zip))
    const dest = join(fresh('dl'), 'yt-dlp_win.zip')
    expect(await downloadFile('https://example.invalid/zip', dest, { fetch, sha256: sha(zip) })).toEqual({ size: zip.length, sha256: sha(zip) })
    expect(readFileSync(dest)).toEqual(zip)
    // Redirects are followed by fetcher.ts itself, so that https stays https.
    expect(requests.slice(1).map((r) => r.options.redirect)).toEqual(['manual', 'manual'])
    // one session setting for all of them: the Windows proxy settings
    expect(proxies).toEqual([{ mode: 'system' }])
  })

  it('a redirect is followed over https only: a checksum that came in the clear would prove nothing', async () => {
    const to: Record<string, string> = {
      '/to-cdn': 'https://cdn.example.invalid/sums',
      '/relative': '/sums',
      '/down': 'http://cdn.example.invalid/sums',
      '/late': '/down',
      '/file': 'file:///C:/Windows/win.ini',
      '/round': '/round'
    }
    const { net, requests } = fakeNet((r) => {
      const { pathname, protocol } = new URL(r.options.url)
      expect(protocol, 'nothing is ever asked without https').toBe('https:')
      if (to[pathname]) r.emit('redirect', 302, 'GET', to[pathname], {})
      else serve(r)
    })
    const fetch = createChromiumFetch(net, { env: {} })
    const sums = `${sha(zip)}  yt-dlp_win.zip\n`
    expect(await fetchText('https://example.invalid/to-cdn', { fetch })).toBe(sums)
    expect(await fetchText('https://example.invalid/relative', { fetch })).toBe(sums)
    for (const path of ['/down', '/late', '/file']) await expect(fetchText(`https://example.invalid${path}`, { fetch }), path).rejects.toThrow(/without https/)
    const dir = fresh('down')
    await expect(downloadFile('https://example.invalid/down', join(dir, 'z.zip'), { fetch, sha256: sha(zip) })).rejects.toThrow(/without https/)
    expect(readdirSync(dir)).toEqual([])
    requests.length = 0
    await expect(fetchText('https://example.invalid/round', { fetch })).rejects.toThrow(/too many redirects/)
    expect(requests.length).toBeLessThan(15)
  })

  it('checksums stay required: a wrong one, a missing one, a 404 — nothing is installed', async () => {
    const { net } = fakeNet(serve)
    const fetch = createChromiumFetch(net, { env: {} })
    const dir = fresh('bad')
    await expect(downloadFile('https://example.invalid/zip', join(dir, 'z.zip'), { fetch, sha256: '0'.repeat(64) })).rejects.toThrow(/SHA-256 mismatch/)
    await expect(publishedSha256('https://example.invalid/none', 'yt-dlp_win.zip', { fetch })).rejects.toThrow(/not installing yt-dlp_win\.zip unverified/)
    await expect(fetchText('https://example.invalid/none', { fetch })).rejects.toThrow(/HTTP 404/)
    expect(readdirSync(dir)).toEqual([])
  })

  it('a stalled body ends as stalled (not as complete) and leaves nothing; an aborted call sends nothing; an error rejects', async () => {
    const { net, requests } = fakeNet(serve)
    const fetch = createChromiumFetch(net, { env: {} })
    const dir = fresh('stall')
    const t0 = Date.now()
    await expect(downloadFile('https://example.invalid/stall', join(dir, 's.zip'), { fetch, idleTimeoutMs: 300 })).rejects.toThrow(/download stalled/)
    expect(Date.now() - t0).toBeLessThan(5000)
    expect(requests[0].aborted).toBe(true)
    expect(readdirSync(dir)).toEqual([])
    const ctrl = new AbortController()
    ctrl.abort(new Error('mine'))
    await expect(fetchText('https://example.invalid/sums', { fetch, signal: ctrl.signal })).rejects.toThrow(/mine/)
    expect(requests).toHaveLength(1)
    await expect(fetchText('https://example.invalid/broken', { fetch })).rejects.toThrow(/ERR_CONNECTION_RESET/)
    const empty = await fetch('https://example.invalid/empty', { headers: {}, redirect: 'follow', signal: new AbortController().signal }, '')
    expect([empty.status, empty.body]).toEqual([204, null])
  })

  it('the session follows the setting: socks4 and back to the Windows settings, each set once', async () => {
    const { net, proxies } = fakeNet(serve)
    const fetch = createChromiumFetch(net, { env: {} })
    for (const proxy of ['', '', 'socks4://10.0.0.5:1080', 'socks4://10.0.0.5:1080', '', undefined]) await fetchText('https://example.invalid/sums', { fetch, proxy })
    expect(proxies).toEqual([{ mode: 'system' }, { mode: 'fixed_servers', proxyRules: 'socks4://10.0.0.5:1080' }, { mode: 'system' }])
  })

  it('a proxy that asks for a password gets the setting’s, once; a site that asks gets nothing', async () => {
    const answers: unknown[][] = []
    const { net } = fakeNet((r) => {
      const ask = (isProxy: boolean): void => void r.emit('login', { isProxy, scheme: 'basic' }, (...a: unknown[]) => answers.push(a))
      if (r.options.url.endsWith('/proxy')) {
        ask(true)
        ask(true) // refused, asked again: no second answer
      } else ask(false)
      r.reply(200, {}, Buffer.from('ok'))
    })
    const fetch = createChromiumFetch(net, { env: {} })
    await fetchText('https://example.invalid/proxy', { fetch, proxy: 'http://us%20er:p%40ss@10.0.0.9:3128' })
    await fetchText('https://example.invalid/site', { fetch, proxy: 'http://us%20er:p%40ss@10.0.0.9:3128' })
    expect(answers).toEqual([['us er', 'p@ss'], [], []])
  })

  it('socks5 with a user name: through Node’s fetch (undici), never Chromium', async () => {
    const { net, requests } = fakeNet(serve)
    const seen: Array<string | undefined> = []
    const viaNode: EngineFetch = async (_url, _init, proxy) => {
      seen.push(proxy)
      return new Response('via node')
    }
    const fetch = createChromiumFetch(net, { env: {}, viaNode })
    expect(await fetchText('https://example.invalid/sums', { fetch, proxy: 'socks5://u:p@10.0.0.5:1080' })).toBe('via node')
    expect(seen).toEqual(['socks5://u:p@10.0.0.5:1080'])
    expect(requests).toEqual([])
  })
})

/** The network the shell hands over, recording every request and the proxy it was asked with. */
function recording(answer: (url: string) => Response) {
  const seen: Array<{ url: string; proxy: string | undefined; redirect: string }> = []
  const fetch: EngineFetch = async (url, init, proxy) => {
    seen.push({ url, proxy, redirect: init.redirect })
    return answer(url)
  }
  return { fetch, seen }
}

describe('the binaries manager hands every download of its own to that network, with the proxy setting', () => {
  it('setup (nothing bundled, nothing on PATH): yt-dlp, FFmpeg and deno are asked for through it with the setting as it is now', async () => {
    const user = fresh('setup')
    const { fetch, seen } = recording(() => new Response('nothing here', { status: 404 }))
    let setting = 'socks4://10.0.0.5:1080'
    const b = createBinaries({
      userDataDir: user,
      bundledBinDir: null,
      tempDir: join(user, 'tmp'),
      log: testLog,
      systemPath: '',
      sources: { ytdlpRepo: 'https://example.invalid/repo' },
      fetch,
      proxy: () => setting
    })
    const s = await b.init()
    expect(s.state).toBe('error')
    expect(s.error?.code).toBe('engine-missing')
    expect(seen.map((r) => r.url).sort()).toEqual([`${SOURCES.denoRepo}/releases/latest`, FFMPEG_RELEASE.sumsUrl, 'https://example.invalid/repo/releases/latest'].sort())
    expect(new Set(seen.map((r) => r.proxy))).toEqual(new Set(['socks4://10.0.0.5:1080']))
    // "Tekrar dene" on the broken engine sets it up again, through the setting as it is then
    seen.length = 0
    setting = ''
    await b.update({ ...DEFAULT_SETTINGS, proxy: '' })
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.every((r) => r.proxy === undefined)).toBe(true)
    expect(readdirSync(join(user, 'bin')).filter((f) => f !== 'state.json')).toEqual([])
  }, 120_000)

  const real = haveBinaries() ? it : it.skip
  real('an update goes through it with the update’s own proxy, and a checksum that does not match installs nothing', async () => {
    const user = fresh('update')
    const bundled = fresh('update-res')
    symlinkSync(dirname(bundledYtDlp() as string), join(bundled, 'yt-dlp'), 'junction')
    writeFileSync(join(bundled, 'manifest.json'), JSON.stringify({ 'yt-dlp': { version: '2020.01.01', dir: 'yt-dlp' } }))
    const zip = Buffer.from('not the zip the checksum names')
    const { fetch, seen } = recording((url) => {
      if (url.endsWith('/releases/latest')) return new Response(null, { status: 302, headers: { location: 'https://github.com/yt-dlp/yt-dlp/releases/tag/2099.01.01' } })
      if (url.endsWith('/SHA2-256SUMS')) return new Response(`${'1'.repeat(64)}  yt-dlp_win.zip\n`)
      if (url.endsWith('/yt-dlp_win.zip')) return new Response(zip, { headers: { 'content-length': String(zip.length) } })
      return new Response(null, { status: 404 })
    })
    const b = createBinaries({
      userDataDir: user,
      bundledBinDir: bundled,
      tempDir: join(user, 'tmp'),
      log: testLog,
      allowDownload: false,
      systemPath: BUNDLED_BIN,
      sources: { ytdlpRepo: 'https://example.invalid/repo' },
      fetch,
      proxy: () => 'http://10.0.0.9:3128' // the setting at start; the update brings its own
    })
    expect((await b.init()).components.find((c) => c.name === 'yt-dlp')).toMatchObject({ version: '2020.01.01', source: 'bundled' })
    expect(seen).toEqual([]) // everything was there: nothing downloaded
    const s = await b.update({ ...DEFAULT_SETTINGS, proxy: 'socks4://10.0.0.5:1080' })
    expect(s.error?.message).toMatch(/^yt-dlp update failed: SHA-256 mismatch/)
    expect(seen).toEqual([
      { url: 'https://example.invalid/repo/releases/latest', proxy: 'socks4://10.0.0.5:1080', redirect: 'manual' },
      { url: 'https://example.invalid/repo/releases/download/2099.01.01/SHA2-256SUMS', proxy: 'socks4://10.0.0.5:1080', redirect: 'manual' },
      { url: 'https://example.invalid/repo/releases/download/2099.01.01/yt-dlp_win.zip', proxy: 'socks4://10.0.0.5:1080', redirect: 'manual' }
    ])
    expect(s.components.find((c) => c.name === 'yt-dlp')).toMatchObject({ version: '2020.01.01', source: 'bundled' })
    expect(readdirSync(join(user, 'bin')).filter((f) => f !== 'state.json')).toEqual([])
    expect(existsSync(join(user, 'bin', 'yt-dlp-2099.01.01'))).toBe(false)
  }, 120_000)
})

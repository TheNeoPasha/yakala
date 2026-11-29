/**
 * The engine after the second review of 1.0.5:
 * - R2-ENG-PROXYRULES: a proxy host that Chromium's rules would read differently ('=', ';' and ','
 *   are separators there) is refused with an error, whether it comes from the setting or from the
 *   environment, instead of the engine's downloads going without the proxy, or through another one.
 *   The Settings field refuses such a host too.
 * - R2-ENG-HTTPPROXY: HTTP_PROXY counts when HTTPS_PROXY is not set, as it does for yt-dlp. That is
 *   checked against the bundled yt-dlp too, through a stand-in proxy on 127.0.0.1 that forwards
 *   nothing.
 * - R2-PRIV-SHUTDOWN (the task named no test file of its own for it): at a Windows session end the
 *   files with the video details and the browser's cookies go at once, synchronously
 *   (engine.disposeSync).
 * Electron is not loaded: a stand-in answers for its net.request and session.setProxy, as in
 * updater-proxy.test.ts.
 */
import { afterAll, describe, expect, it } from 'vitest'
import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import type { CookieRecord, EngineStatus } from '../../src/shared/types'
import { normalizeProxy } from '../../src/main/core/settings'
import type { Binaries } from '../../src/main/engine/binaries'
import { chromiumProxy, createChromiumFetch, type ChromiumNet, type ChromiumProxyConfig } from '../../src/main/engine/binaries/chromium-net'
import { fetchText } from '../../src/main/engine/binaries/fetcher'
import { writeCookieFile } from '../../src/main/engine/ytdlp/cookies'
import { createEngineWith } from '../../src/main/engine/ytdlp/facade'
import { createInfoJsonStore, type ProbedInfo } from '../../src/main/engine/ytdlp/infojson'
import { testLog } from './helpers/engine'
import { bundledYtDlp, ROOT } from './helpers/media'

const TMP = join(ROOT, 'test-output', 'engine-proxy-rules')
afterAll(() => rmSync(TMP, { recursive: true, force: true }))
let n = 0
const fresh = (name: string): string => {
  const d = join(TMP, `${name}-${++n}`)
  rmSync(d, { recursive: true, force: true })
  mkdirSync(d, { recursive: true })
  return d
}

/**
 * The Settings field's own check, read from SettingsView.tsx: a component file, which the node
 * tests cannot import (no JSX here).
 */
const PROXY_RE = ((): RegExp => {
  const source = readFileSync(join(ROOT, 'src', 'renderer', 'src', 'features', 'settings', 'SettingsView.tsx'), 'utf8')
  const m = /^const PROXY_RE = \/(.+)\/([a-z]*)\s*$/m.exec(source)
  if (!m) throw new Error('PROXY_RE is not in SettingsView.tsx any more')
  return new RegExp(m[1], m[2])
})()

/** Values with a host Chromium's rules would misread: a typo of ':', or a value made to steer them. */
const HOSTILE = [
  'http://proxy=8080',
  'http://proxy=corp:8080',
  'http://proxy%3Dcorp:8080', // the URL parser makes '=' of %3D
  'http://a=b;https=evil:8080',
  'socks5://a=b;https=evil:1080',
  'http://proxy;8080',
  'http://proxy;corp:8080',
  'http://10.0.0,5:3128',
  'http://proxy,corp:3128'
]

describe('a proxy host Chromium’s rules would misread is refused, never taken as “no proxy” (R2-ENG-PROXYRULES)', () => {
  it('from the setting: an error that names it', () => {
    for (const v of HOSTILE) expect(() => chromiumProxy(v, {}), v).toThrow('the host name in the proxy setting may have only letters, digits, ".", "-" and "_"')
    // What an earlier build saved for the ':' typo (normalizeProxy added the port): refused all the same.
    expect(() => chromiumProxy('http://proxy=8080:80', {})).toThrow(/host name in the proxy setting/)
  })

  it('from the environment: HTTPS_PROXY, HTTP_PROXY and ALL_PROXY alike, with a scheme or without one', () => {
    for (const v of HOSTILE) {
      expect(() => chromiumProxy('', { HTTPS_PROXY: v }), v).toThrow('the host name in HTTPS_PROXY may have only letters, digits, ".", "-" and "_"')
      expect(() => chromiumProxy(undefined, { http_proxy: v }), v).toThrow(/host name in HTTP_PROXY/)
      expect(() => chromiumProxy('', { ALL_PROXY: v }), v).toThrow(/host name in ALL_PROXY/)
    }
    // As yt-dlp reads it: no scheme is http.
    expect(() => chromiumProxy('', { HTTPS_PROXY: 'proxy=8080' })).toThrow(/host name in HTTPS_PROXY/)
    // NO_PROXY=* still means none of them is read.
    expect(chromiumProxy('', { HTTPS_PROXY: 'http://a=b;https=evil:8080', NO_PROXY: '*' }).config).toEqual({ mode: 'system' })
  })

  it('a scheme Chromium’s rules do not know is refused too; socks is socks4, as yt-dlp reads it', () => {
    expect(() => chromiumProxy('', { HTTPS_PROXY: 'ftp://proxy.corp:21' })).toThrow('HTTPS_PROXY is not an http, https, socks4 or socks5 address')
    expect(() => chromiumProxy('ftp://proxy.corp:21', {})).toThrow('the proxy setting is not an http, https, socks4 or socks5 address')
    expect(chromiumProxy('', { HTTPS_PROXY: 'socks://10.0.0.5:1080' }).config).toEqual({ mode: 'fixed_servers', proxyRules: 'socks4://10.0.0.5:1080' })
    // An address without a host is no address, as before: the next one is read.
    expect(chromiumProxy('', { HTTPS_PROXY: 'socks5://' }).config).toEqual({ mode: 'system' })
    expect(() => chromiumProxy('socks5://', {})).toThrow('the proxy setting is not a valid address')
  })

  it('the download fails with that error before Chromium is asked anything: no session setting, no request', async () => {
    for (const [setting, env, error] of [
      ['http://a=b;https=evil:8080', {}, /host name in the proxy setting/],
      ['', { HTTPS_PROXY: 'http://proxy=8080' }, /host name in HTTPS_PROXY/]
    ] as const) {
      const { net, proxies, requests } = fakeNet()
      const fetch = createChromiumFetch(net, { env })
      await expect(fetchText('https://example.invalid/SHA2-256SUMS', { fetch, proxy: setting })).rejects.toThrow(error)
      expect(proxies).toEqual([])
      expect(requests).toEqual([])
    }
  })

  it('the Settings field refuses what the main process refuses, and what it accepts works all the way to Chromium', () => {
    for (const v of HOSTILE) expect(PROXY_RE.test(v), v).toBe(false)
    // socks4a / socks5h: the main process never saved them, so the field no longer says they are fine.
    for (const v of ['socks5h://127.0.0.1:1080', 'socks4a://127.0.0.1:1080']) {
      expect(PROXY_RE.test(v), v).toBe(false)
      expect(normalizeProxy(v), v).toBeNull()
    }
    const good: Array<[typed: string, rules: string]> = [
      ['http://proxy.corp:3128', 'http://proxy.corp:3128'],
      ['http://10.0.0.5:8080', 'http://10.0.0.5:8080'],
      ['https://Proxy.Corp', 'https://proxy.corp'],
      ['socks4://10.0.0.5:1080', 'socks4://10.0.0.5:1080'],
      ['socks5://my_proxy.lan:1080', 'socks5://my_proxy.lan:1080'],
      ['http://my-proxy.lan:3128/', 'http://my-proxy.lan:3128'],
      ['http://[::1]:8080', 'http://[::1]:8080'],
      ['http://us%20er:p%40ss@10.0.0.9:3128', 'http://10.0.0.9:3128']
    ]
    for (const [typed, rules] of good) {
      expect(PROXY_RE.test(typed), typed).toBe(true)
      const saved = normalizeProxy(typed)
      expect(saved, typed).toEqual(expect.any(String))
      expect(chromiumProxy(saved as string, {}).config, typed).toEqual({ mode: 'fixed_servers', proxyRules: rules })
    }
  })
})

describe('HTTP_PROXY when HTTPS_PROXY is not set, as yt-dlp reads them (R2-ENG-HTTPPROXY)', () => {
  const rules = (env: NodeJS.ProcessEnv, setting = ''): ChromiumProxyConfig => chromiumProxy(setting, env).config

  it('only HTTP_PROXY set: the engine’s downloads go through it (they went to the Windows settings before)', () => {
    expect(rules({ HTTP_PROXY: 'http://10.0.0.9:3128' })).toEqual({ mode: 'fixed_servers', proxyRules: 'http://10.0.0.9:3128' })
    expect(rules({ http_proxy: '10.0.0.9:3128' })).toEqual({ mode: 'fixed_servers', proxyRules: 'http://10.0.0.9:3128' })
  })

  it('yt-dlp’s order for an https link: HTTPS_PROXY, else HTTP_PROXY, else ALL_PROXY; the setting before all of them', () => {
    const all = { HTTPS_PROXY: 'http://10.0.0.1:3128', HTTP_PROXY: 'http://10.0.0.2:3128', ALL_PROXY: 'socks5://10.0.0.3:1080' }
    expect(rules(all)).toEqual({ mode: 'fixed_servers', proxyRules: 'http://10.0.0.1:3128' })
    expect(rules({ ...all, HTTPS_PROXY: undefined })).toEqual({ mode: 'fixed_servers', proxyRules: 'http://10.0.0.2:3128' })
    // An empty one counts as not set (yt-dlp, through Python, skips it too).
    expect(rules({ ...all, HTTPS_PROXY: '' })).toEqual({ mode: 'fixed_servers', proxyRules: 'http://10.0.0.2:3128' })
    expect(rules({ ALL_PROXY: all.ALL_PROXY })).toEqual({ mode: 'fixed_servers', proxyRules: 'socks5://10.0.0.3:1080' })
    expect(rules(all, 'socks4://10.0.0.5:1080')).toEqual({ mode: 'fixed_servers', proxyRules: 'socks4://10.0.0.5:1080' })
    // NO_PROXY=* turns HTTP_PROXY off as well: the Windows settings again.
    expect(rules({ HTTP_PROXY: all.HTTP_PROXY, no_proxy: '*' })).toEqual({ mode: 'system' })
  })

  it('through Chromium’s network (the stand-in): the session gets HTTP_PROXY, and the request goes out', async () => {
    const { net, proxies, requests } = fakeNet()
    const fetch = createChromiumFetch(net, { env: { HTTP_PROXY: 'http://10.0.0.9:3128' } })
    expect(await fetchText('https://example.invalid/SHA2-256SUMS', { fetch, proxy: '' })).toBe('ok')
    expect(proxies).toEqual([{ mode: 'fixed_servers', proxyRules: 'http://10.0.0.9:3128' }])
    expect(requests).toEqual(['https://example.invalid/SHA2-256SUMS'])
  })

  const ytdlp = bundledYtDlp()
  it.runIf(!!ytdlp)(
    'the bundled yt-dlp picks the same proxy for an https link (a stand-in on 127.0.0.1 that forwards nothing)',
    async () => {
      const https = await standInProxy()
      const http = await standInProxy()
      try {
        const cases: Array<[label: string, env: NodeJS.ProcessEnv, used: StandIn]> = [
          ['only HTTP_PROXY', { HTTP_PROXY: http.url }, http],
          // Nothing listens on port 9: had yt-dlp taken ALL_PROXY, no stand-in would have been asked.
          ['HTTP_PROXY and ALL_PROXY', { HTTP_PROXY: http.url, ALL_PROXY: 'socks5://127.0.0.1:9' }, http],
          ['HTTPS_PROXY and HTTP_PROXY', { HTTPS_PROXY: https.url, HTTP_PROXY: http.url }, https]
        ]
        for (const [label, proxies, used] of cases) {
          https.seen.length = 0
          http.seen.length = 0
          await runYtDlp(ytdlp as string, proxies)
          expect(used.seen, label).toContain('CONNECT example.invalid:443')
          expect((used === http ? https : http).seen, label).toEqual([])
          expect(chromiumProxy('', proxies).config, label).toEqual({ mode: 'fixed_servers', proxyRules: used.url })
        }
      } finally {
        https.server.close()
        http.server.close()
      }
    },
    120_000
  )
})

describe('a Windows session end: the files with the video details and the cookies go at once (R2-PRIV-SHUTDOWN)', () => {
  const COOKIE: CookieRecord = { name: 'sessionid', value: 'secret', domain: '.instagram.com', path: '/', secure: true, httpOnly: true }
  const info = (patch: Partial<ProbedInfo> = {}): ProbedInfo => ({
    text: JSON.stringify({ id: 'abc', title: 'A video', formats: [{ format_id: '18', url: 'https://media.example.com/v.mp4?sig=SIGNED' }] }),
    fingerprint: 'fp',
    formatIds: ['18'],
    withCookies: false,
    ...patch
  })
  const named = (dir: string, prefix: string): string[] => readdirSync(dir).filter((f) => f.startsWith(prefix))

  it('engine.disposeSync: what probes and a running download still use, and a crash’s leftovers, are gone before anything is awaited', async () => {
    const tempDir = fresh('session-end')
    const engineIn = (dir: string) => createEngineWith({ userDataDir: join(TMP, 'user'), bundledBinDir: null, tempDir: dir, log: testLog }, { binaries: noBinaries() })
    const engine = engineIn(tempDir)
    // A download's and a probe's cookie files, both still in use (not disposed).
    const download = await writeCookieFile([COOKIE], tempDir)
    const probe = await writeCookieFile([COOKIE], tempDir)
    // What a crash left: a video details file and a cookie file this process never wrote.
    writeFileSync(join(tempDir, 'yk-info-0123456789abcdef01234567.json'), '{"title":"A video"}')
    writeFileSync(join(tempDir, 'yk-cookies-feedfacecafebeef00112233.txt'), '# Netscape HTTP Cookie File\n')
    writeFileSync(join(tempDir, 'other.txt'), 'keep')
    mkdirSync(join(tempDir, 'rt'))
    expect(named(tempDir, 'yk-')).toHaveLength(4)
    engine.disposeSync()
    // Nothing was awaited: the process may end right here, as Windows ends it.
    expect(readdirSync(tempDir).sort()).toEqual(['other.txt', 'rt'])
    // What still ends afterwards finds nothing to trip over.
    await download.dispose()
    await probe.dispose()
    // Without a temp folder at all it does nothing, and never throws.
    const none = join(tempDir, 'none')
    expect(() => engineIn(none).disposeSync()).not.toThrow()
    expect(existsSync(none)).toBe(false)
  })

  it('the info store: every entry goes, also one a running download holds; nothing is handed out or written after it', async () => {
    const dir = fresh('info-store')
    const store = createInfoJsonStore(dir)
    await store.put(['https://www.example.com/watch?v=abc'], info())
    await store.put(['https://www.example.com/watch?v=def'], info({ withCookies: true }))
    const held = store.acquire(['https://www.example.com/watch?v=abc'], 'fp', ['18'])
    expect(held).toBeDefined()
    expect(named(dir, 'yk-info-')).toHaveLength(2)
    store.disposeSync()
    expect(named(dir, 'yk-info-')).toEqual([])
    expect(store.size).toBe(0)
    expect(store.acquire(['https://www.example.com/watch?v=def'], 'fp', ['18'])).toBeUndefined()
    // The download gives it back later, and a probe that ends meanwhile writes nothing.
    await held?.release()
    await store.put(['https://www.example.com/watch?v=ghi'], info())
    expect(named(dir, 'yk-info-')).toEqual([])
    expect(store.size).toBe(0)
  })
})

/* ------------------------------------------------------------------------------------ */

/** A stand-in for Electron's net: the session's proxy settings, and every request answered "ok". */
function fakeNet() {
  const proxies: ChromiumProxyConfig[] = []
  const requests: string[] = []
  const net: ChromiumNet = {
    setProxy: async (config) => void proxies.push(config),
    request: (options) => {
      requests.push(options.url)
      const req = Object.assign(new EventEmitter(), {
        setHeader: (): void => {},
        abort: (): void => {},
        end: (): void =>
          void setImmediate(() => {
            const res = Object.assign(new PassThrough(), { statusCode: 200, statusMessage: 'OK', headers: {} })
            req.emit('response', res)
            res.end(Buffer.from('ok'))
          })
      })
      return req
    }
  }
  return { net, proxies, requests }
}

/** Nothing installed: the facade without yt-dlp (facade.test.ts has the same). */
function noBinaries(): Binaries {
  const status: EngineStatus = { state: 'error', components: [], error: { code: 'engine-missing', message: 'Missing: yt-dlp' } }
  return {
    init: async () => status,
    getStatus: () => status,
    update: async () => status,
    ready: async () => ({}),
    current: () => ({}),
    track: () => () => {},
    active: 0,
    processEnv: () => ({ ...process.env }),
    commonArgs: () => ({ jsRuntimeArgs: [], cacheDir: '' }),
    sweepRuntimeTemp: async () => {}
  }
}

interface StandIn {
  server: Server
  url: string
  /** What it was asked, e.g. "CONNECT example.invalid:443". It answers 502 and forwards nothing. */
  seen: string[]
}

/** An HTTP proxy on 127.0.0.1 (a port the system picks) that refuses everything. */
async function standInProxy(): Promise<StandIn> {
  const seen: string[] = []
  const server = createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`)
    res.writeHead(502)
    res.end()
  })
  server.on('connect', (req, socket) => {
    seen.push(`CONNECT ${req.url}`)
    socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen }
}

/** The bundled yt-dlp on an https link with only these proxy variables (none of the user's own). */
async function runYtDlp(exe: string, proxies: NodeJS.ProcessEnv): Promise<void> {
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const k of Object.keys(env)) if (/_proxy$/i.test(k)) delete env[k]
  Object.assign(env, proxies)
  const args = ['--ignore-config', '--no-update', '--no-cache-dir', '--simulate', '--retries', '0', '--extractor-retries', '0', 'https://example.invalid/clip.mp4']
  const p = spawn(exe, args, { env, windowsHide: true, stdio: 'ignore' })
  const timer = setTimeout(() => p.kill(), 60_000)
  await new Promise<void>((resolve) => p.on('close', () => resolve()))
  clearTimeout(timer)
}

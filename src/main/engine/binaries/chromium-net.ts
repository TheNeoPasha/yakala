/**
 * The engine's own downloads (setup and updates of yt-dlp, FFmpeg, deno) over Chromium's network,
 * which the shell hands over: Electron's net.request on a session of their own. Node's fetch knows
 * neither the Windows proxy settings nor socks4. The proxy is picked the way yt-dlp picks one for
 * its own https downloads (and 1.0.4's updater, which was yt-dlp): the proxy setting first, then
 * HTTPS_PROXY, HTTP_PROXY, ALL_PROXY (the first one set; none of them when NO_PROXY is *), then the
 * Windows settings (PAC and auto-detection too). Every scheme Settings accepts works (http, https,
 * socks4, socks5). An address Chromium cannot take as it is — a host name with '=', ';' or ',',
 * another scheme — fails the download with an error: in Chromium's rules it would quietly mean no
 * proxy, or another one (see PROXY_HOST).
 * net.request rather than net.fetch: net.fetch rejects a manual redirect ("Redirect was cancelled")
 * and cannot answer a proxy that asks for a password. A socks5 proxy with a user name goes through
 * Node (undici): Chromium has no SOCKS5 authentication.
 *
 * Structural types only: this module does not load electron (contracts.ts).
 */
import { Readable } from 'node:stream'
import { getEnv } from './locate'
import { nodeFetch, type EngineFetch, type EngineRequest } from './fetcher'

export type ChromiumProxyConfig = { mode: 'system' } | { mode: 'fixed_servers'; proxyRules: string }

/** What is used of Electron's IncomingMessage (a stream.Readable at run time). */
export interface IncomingMessageLike {
  statusCode: number
  statusMessage: string
  headers: Record<string, string | string[]>
}

/** What is used of Electron's ClientRequest. */
export interface ClientRequestLike {
  setHeader(name: string, value: string): void
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on(event: string, listener: (...args: any[]) => void): unknown
  abort(): void
  end(): void
}

export interface ChromiumNet {
  /** setProxy of the engine's own session. */
  setProxy(config: ChromiumProxyConfig): Promise<void>
  /** net.request on that session. */
  request(options: { url: string; method: 'GET'; redirect: 'follow' | 'manual' }): ClientRequestLike
}

export interface ChromiumProxy {
  config: ChromiumProxyConfig
  /** For a proxy that asks for them (HTTP 407). */
  username?: string
  password?: string
  /** Set when Chromium cannot use the proxy (socks5 with a user name): Node's fetch goes through it. */
  viaNode?: string
}

/** Chromium's names for the schemes yt-dlp also reads from the environment (to yt-dlp, socks is socks4). */
const CHROMIUM_SCHEME: Record<string, string> = { 'socks5h:': 'socks5:', 'socks4a:': 'socks4:', 'socks:': 'socks4:' }
/** The schemes Chromium's rules know, which are the ones Settings accepts. */
const SCHEMES = new Set(['http:', 'https:', 'socks4:', 'socks5:'])

/**
 * A host Chromium's rules can hold: letters, digits, '.', '-' and '_', or an IPv6 address in
 * brackets. The URL parser lets '=', ';' and ',' into a host name (and makes '=' of %3D), but the
 * rules read them as separators: "http://a=b;https=evil:8080" sends the https downloads to evil,
 * "http://proxy=8080" sends them through no proxy at all.
 */
const PROXY_HOST = /^(?:[a-z\d._-]+|\[[\da-f:.]+\])$/i

/** yt-dlp's order for an https link (every download of the engine's is one): HTTP_PROXY stands in for a missing HTTPS_PROXY, ALL_PROXY comes last. */
const ENV_PROXIES = ['https_proxy', 'http_proxy', 'all_proxy'] as const

/** A proxy address as yt-dlp reads one (no scheme: http); undefined when it is none or no address (no host). */
function proxyUrl(raw: string | undefined): URL | undefined {
  const v = raw?.trim()
  if (!v) return undefined
  try {
    const u = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(v) ? v : `http://${v}`)
    return u.hostname ? u : undefined
  } catch {
    return undefined
  }
}

/**
 * The proxy of the engine's downloads: the setting, else HTTPS_PROXY, HTTP_PROXY or ALL_PROXY (as
 * yt-dlp reads them), else the Windows settings. Throws for an address Chromium's rules cannot hold
 * as it is, whether from the setting or from the environment.
 */
export function chromiumProxy(setting: string | undefined, env: NodeJS.ProcessEnv = process.env): ChromiumProxy {
  let u: URL | undefined
  /** Where the address comes from, for the error. */
  let source = 'the proxy setting'
  if (setting?.trim()) {
    u = proxyUrl(setting)
    if (!u) throw new Error('the proxy setting is not a valid address')
  } else if (getEnv(env, 'no_proxy')?.trim() !== '*') {
    for (const name of ENV_PROXIES) {
      u = proxyUrl(getEnv(env, name))
      if (!u) continue
      source = name.toUpperCase()
      break
    }
  }
  if (!u) return { config: { mode: 'system' } }
  const scheme = CHROMIUM_SCHEME[u.protocol.toLowerCase()] ?? u.protocol.toLowerCase()
  if (!SCHEMES.has(scheme)) throw new Error(`${source} is not an http, https, socks4 or socks5 address`)
  if (!PROXY_HOST.test(u.hostname)) throw new Error(`the host name in ${source} may have only letters, digits, ".", "-" and "_"`)
  const username = u.username ? decodeURIComponent(u.username) : undefined
  const password = u.password ? decodeURIComponent(u.password) : undefined
  const proxy: ChromiumProxy = {
    // Chromium refuses credentials in its rules (ERR_NO_SUPPORTED_PROXIES): they answer the proxy's 407.
    config: { mode: 'fixed_servers', proxyRules: `${scheme}//${u.host}` },
    username,
    password
  }
  if (username && scheme === 'socks5:') proxy.viaNode = `socks5:${u.href.slice(u.protocol.length)}`
  return proxy
}

/** EngineFetch over Chromium (see above). `env`: where HTTPS_PROXY, HTTP_PROXY, ALL_PROXY and NO_PROXY are read (tests). */
export function createChromiumFetch(net: ChromiumNet, o: { env?: NodeJS.ProcessEnv; viaNode?: EngineFetch } = {}): EngineFetch {
  let applied: string | undefined
  let applying: Promise<void> = Promise.resolve()
  const use = (config: ChromiumProxyConfig): Promise<void> => {
    const key = JSON.stringify(config)
    if (key !== applied) {
      applied = key
      applying = net.setProxy(config).catch((err: unknown) => {
        applied = undefined
        throw err
      })
    }
    return applying
  }
  return async (url, init, setting) => {
    const proxy = chromiumProxy(setting, o.env)
    if (proxy.viaNode) return (o.viaNode ?? nodeFetch)(url, init, proxy.viaNode)
    await use(proxy.config)
    return send(net, url, init, proxy)
  }
}

const NULL_BODY = new Set([204, 205, 304])

function send(net: ChromiumNet, url: string, init: EngineRequest, proxy: ChromiumProxy): Promise<Response> {
  const { signal } = init
  return new Promise<Response>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason)
      return
    }
    const req = net.request({ url, method: 'GET', redirect: init.redirect })
    let body: Readable | undefined
    const onAbort = (): void => {
      // The body ends with the reason (a stall, a timeout), not as if it were complete.
      body?.destroy(signal.reason instanceof Error ? signal.reason : new Error(String(signal.reason)))
      req.abort()
      reject(signal.reason)
    }
    signal.addEventListener('abort', onAbort, { once: true })
    const done = (): void => signal.removeEventListener('abort', onAbort)
    for (const [name, value] of Object.entries(init.headers)) req.setHeader(name, value)
    // Only a proxy that asks gets the user name and password of the setting, once: refused again, the
    // request ends with the proxy's 407 instead of asking without end.
    let answered = false
    req.on('login', (authInfo: { isProxy?: boolean } | undefined, callback: (username?: string, password?: string) => void) => {
      if (authInfo?.isProxy && proxy.username !== undefined && !answered) {
        answered = true
        callback(proxy.username, proxy.password ?? '')
      } else callback()
    })
    // A manual redirect is answered with the redirect itself, as Node's fetch does (the latest
    // release's tag is in its Location). In 'follow' mode Chromium follows on its own.
    if (init.redirect === 'manual') {
      req.on('redirect', (status: number, _method: string, location: string) => {
        done()
        req.abort()
        try {
          resolve(new Response(null, { status, headers: { location } }))
        } catch (err) {
          reject(err)
        }
      })
    }
    req.on('response', (res: IncomingMessageLike) => {
      const stream = res as unknown as Readable
      try {
        const headers = new Headers()
        for (const [name, value] of Object.entries(res.headers)) headers.set(name, Array.isArray(value) ? value.join(', ') : value)
        const head = { status: res.statusCode, statusText: res.statusMessage, headers }
        if (NULL_BODY.has(res.statusCode)) {
          done()
          stream.resume()
          resolve(new Response(null, head))
          return
        }
        body = stream
        stream.once('end', done)
        stream.once('error', done)
        resolve(new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, head))
      } catch (err) {
        done()
        stream.destroy?.()
        req.abort()
        reject(err)
      }
    })
    req.on('error', (err: Error) => {
      done()
      body?.destroy(err)
      reject(err)
    })
    req.end()
  })
}

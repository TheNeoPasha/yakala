/**
 * The look for DRM in an HLS list (ytdlp/probe.ts hlsMediaHasDrm) goes the way the person has set: through the
 * proxy, or, where the engine cannot use it (socks4), not at all. Asked around it, the site would see the
 * person's own address.
 */
import { createServer, request, type Server } from 'node:http'
import { connect, type AddressInfo, type Socket } from 'node:net'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { Dispatchers } from '../../src/main/engine/http/net'
import { hlsMediaHasDrm } from '../../src/main/engine/ytdlp/probe'
import type { YtInfo } from '../../src/main/engine/ytdlp/types'

const listen = (s: Server): Promise<number> => new Promise((r) => s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port)))
const KEY = { fairplay: '#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://x",KEYFORMAT="com.apple.streamingkeydelivery"', aes: '#EXT-X-KEY:METHOD=AES-128,URI="k.bin"' }
let site: Server
let proxy: Server
let origin: string
let viaProxy: string
/** The local ports of the proxy's connections to the site. */
const tunnels = new Set<number>()
let hits: { path: string; via: boolean; referer?: string; cookie?: string; bytes?: number }[] = []
const dispatchers = new Dispatchers()

beforeAll(async () => {
  site = createServer((q, r) => {
    const hit = { path: q.url!, via: q.headers['x-via'] === '1' || tunnels.has(q.socket.remotePort!), referer: q.headers.referer, cookie: q.headers.cookie, bytes: 0 }
    hits.push(hit)
    r.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' })
    if (q.url === '/endless.m3u8') {
      // A list without an end: the look must not read on.
      const line = `# ${'x'.repeat(1000)}\n`.repeat(64)
      const more = (): void => {
        while (!r.destroyed && r.write(line)) hit.bytes += line.length
        if (!r.destroyed) r.once('drain', more)
      }
      r.write('#EXTM3U\n')
      return more()
    }
    const key = q.url === '/aes.m3u8' ? KEY.aes : KEY.fairplay
    r.end(`#EXTM3U\n#EXT-X-TARGETDURATION:2\n${key}\n#EXTINF:2,\ns.ts\n#EXT-X-ENDLIST\n`)
  })
  origin = `http://127.0.0.1:${await listen(site)}`
  // Both ways of a proxy: the request itself with the whole address (what undici does for http), and a tunnel.
  proxy = createServer((q, r) => {
    const u = new URL(q.url!)
    q.pipe(
      request({ host: u.hostname, port: u.port, path: u.pathname, headers: { ...q.headers, 'x-via': '1' } }, (a) => {
        r.writeHead(a.statusCode!, a.headers)
        a.pipe(r)
      })
    )
  })
  proxy.on('connect', (q, client: Socket) => {
    const [host, port] = q.url!.split(':')
    const up = connect(Number(port), host, () => {
      tunnels.add(up.localPort!)
      client.write('HTTP/1.1 200 OK\r\n\r\n')
      up.pipe(client)
      client.pipe(up)
    })
    up.on('error', () => client.destroy())
    client.on('error', () => up.destroy())
  })
  viaProxy = `http://127.0.0.1:${await listen(proxy)}`
})
beforeEach(() => void (hits = []))
afterAll(async () => {
  await dispatchers.close()
  site.closeAllConnections()
  site.close()
  proxy.closeAllConnections()
  proxy.close()
})

const json = (path: string): YtInfo =>
  ({ formats: [{ format_id: 'hls-1', protocol: 'm3u8_native', url: `${origin}${path}`, http_headers: { Referer: 'https://page.example/', 'User-Agent': 'UA/1', Cookie: 'sid=1' } }] }) as unknown as YtInfo

it('no proxy set: straight to the site, with the stream’s own headers but no cookie', async () => {
  expect(await hlsMediaHasDrm(json('/v.m3u8'), ['hls-1'], { dispatchers })).toBe(true)
  expect(hits).toEqual([expect.objectContaining({ path: '/v.m3u8', via: false, referer: 'https://page.example/', cookie: undefined })])
})
it('a proxy is set: through it', async () => {
  expect(await hlsMediaHasDrm(json('/v.m3u8'), ['hls-1'], { dispatchers, proxy: viaProxy })).toBe(true)
  expect(hits.map((h) => h.via)).toEqual([true])
})
it('a proxy the engine cannot use, or one that is not there: not asked at all, and no verdict', async () => {
  for (const p of ['socks4://127.0.0.1:9', 'http://127.0.0.1:9']) expect(await hlsMediaHasDrm(json('/v.m3u8'), ['hls-1'], { dispatchers, proxy: p }), p).toBe(false)
  expect(hits).toEqual([])
})
it('plain AES-128 is no DRM; a list without an end is not read to its end', async () => {
  expect(await hlsMediaHasDrm(json('/aes.m3u8'), ['hls-1'], { dispatchers })).toBe(false)
  const t0 = Date.now()
  expect(await hlsMediaHasDrm(json('/endless.m3u8'), ['hls-1'], { dispatchers })).toBe(false)
  expect(Date.now() - t0).toBeLessThan(5500)
  expect(hits[1].bytes).toBeLessThan(64 * 1024 * 1024)
})
it('stopped by the caller', async () => {
  const ctrl = new AbortController()
  ctrl.abort()
  expect(await hlsMediaHasDrm(json('/v.m3u8'), ['hls-1'], { dispatchers }, ctrl.signal)).toBe(false)
  expect(hits).toEqual([])
})

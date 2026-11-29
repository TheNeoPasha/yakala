import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createHttpEngine } from '../../src/main/engine/http'
import type { HttpEngine } from '../../src/main/contracts'
import { EngineError } from '../../src/main/contracts'
import { nullLogger } from '../../src/main/util/logger'
import { randomData, startTestServer, type TestServer } from './server'

let server: TestServer
let engine: HttpEngine

beforeAll(async () => {
  server = await startTestServer()
  engine = createHttpEngine({ log: nullLogger, tempDir: '' })
  const data = randomData(3 * 1024 * 1024)
  server.files.set('/files/video.mp4', { data, contentType: 'video/mp4', etag: '"v1"' })
  server.files.set('/files/norange.bin', { data, ranges: false })
  server.files.set('/files/cd', {
    data,
    contentType: 'video/mp4',
    disposition: "attachment; filename=\"fallback.mp4\"; filename*=UTF-8''%C5%9Eark%C4%B1%20%C4%9F%C3%BC%C5%9F.mp4"
  })
  server.files.set('/page', { data: Buffer.from('<!doctype html><html><body>hi</body></html>'), contentType: 'text/html; charset=utf-8' })
  server.files.set('/live/master.m3u8', { data: Buffer.from('#EXTM3U\n#EXT-X-VERSION:3\n'), contentType: 'application/vnd.apple.mpegurl' })
  server.files.set('/live/pathonly.m3u8', { data: Buffer.from('#EXTM3U\n'), contentType: 'application/octet-stream' })
  server.files.set('/live/sniffme', { data: Buffer.from('#EXTM3U\n#EXTINF:4,\nseg0.ts\n'), contentType: 'text/plain' })
  server.files.set('/dash/manifest.mpd', { data: Buffer.from('<?xml version="1.0"?><MPD></MPD>'), contentType: 'application/dash+xml' })
  server.files.set('/files/empty.txt', { data: Buffer.alloc(0), contentType: 'text/plain' })
  server.files.set('/files/€ euro.zip', { data: Buffer.from('zip'), contentType: 'application/zip' })
  const redirect = (to: string) => (_req: unknown, res: import('node:http').ServerResponse) => {
    res.writeHead(302, { location: to }).end()
  }
  server.routes.set('/r1', redirect('/r2'))
  server.routes.set('/r2', redirect(`${server.url}/r3`))
  server.routes.set('/r3', redirect('files/video.mp4'))
  server.routes.set('/loop', redirect('/loop'))
  server.routes.set('/echo', (req, res) => {
    res.writeHead(200, { 'content-type': 'application/json', 'content-length': '2' }).end('{}')
    void req
  })
  server.routes.set('/slow', () => {
    /* never answers */
  })
})

afterAll(async () => {
  await engine.dispose()
  await server.close()
})

describe('HttpEngine.probe', () => {
  it('reports a resumable file with size, MIME and name', async () => {
    const r = await engine.probe(`${server.url}/files/video.mp4`)
    expect(r).toMatchObject({ status: 206, isFile: true, isHtml: false, contentType: 'video/mp4' })
    expect(r.manifest).toBeUndefined()
    expect(r.file).toMatchObject({ filename: 'video.mp4', size: 3 * 1024 * 1024, resumable: true, mime: 'video/mp4' })
    const last = server.log[server.log.length - 1]
    expect(last.range).toBe('bytes=0-0')
    expect(last.userAgent).toMatch(/Chrome\/\d+/)
  })

  it('reports non-resumable files when the server ignores ranges', async () => {
    const r = await engine.probe(`${server.url}/files/norange.bin`)
    expect(r.status).toBe(200)
    expect(r.file).toMatchObject({ size: 3 * 1024 * 1024, resumable: false })
  })

  it('uses Content-Disposition filename* (Turkish)', async () => {
    const r = await engine.probe(`${server.url}/files/cd`)
    expect(r.file?.filename).toBe('Şarkı ğüş.mp4')
  })

  it('decodes percent-encoded URL names', async () => {
    const r = await engine.probe(`${server.url}/files/%E2%82%AC%20euro.zip`)
    expect(r.file?.filename).toBe('€ euro.zip')
  })

  it('detects HTML pages', async () => {
    const r = await engine.probe(`${server.url}/page`)
    expect(r).toMatchObject({ isHtml: true, isFile: false })
    expect(r.file).toBeUndefined()
  })

  it('detects HLS by MIME type, by path and by sniffing the content', async () => {
    expect(await engine.probe(`${server.url}/live/master.m3u8`)).toMatchObject({ manifest: 'hls', isFile: false })
    expect(await engine.probe(`${server.url}/live/pathonly.m3u8`)).toMatchObject({ manifest: 'hls', isFile: false })
    expect(await engine.probe(`${server.url}/live/sniffme`)).toMatchObject({ manifest: 'hls', isFile: false })
  })

  it('detects DASH manifests', async () => {
    expect(await engine.probe(`${server.url}/dash/manifest.mpd`)).toMatchObject({ manifest: 'dash', isFile: false })
  })

  it('follows a redirect chain and reports the final URL', async () => {
    const r = await engine.probe(`${server.url}/r1`)
    expect(r.finalUrl).toBe(`${server.url}/files/video.mp4`)
    expect(r.file).toMatchObject({ filename: 'video.mp4', resumable: true, url: `${server.url}/r1` })
  })

  it('stops redirect loops', async () => {
    await expect(engine.probe(`${server.url}/loop`)).rejects.toMatchObject({ name: 'EngineError', code: 'network' })
  })

  it('returns HTTP errors as status, not as a file', async () => {
    const r = await engine.probe(`${server.url}/missing`)
    expect(r).toMatchObject({ status: 404, isFile: false })
  })

  it('handles empty files (416 for bytes=0-0)', async () => {
    const r = await engine.probe(`${server.url}/files/empty.txt`)
    expect(r.status).toBe(200)
    expect(r.file).toMatchObject({ size: 0 })
  })

  it('sends only matching cookies and the given headers', async () => {
    await engine.probe(`${server.url}/echo`, {
      headers: { Referer: 'https://page.example/watch' },
      cookies: [
        { name: 'sid', value: 'abc', domain: '127.0.0.1', path: '/', secure: false, httpOnly: true, hostOnly: true },
        { name: 'secure', value: 'no', domain: '127.0.0.1', path: '/', secure: true, httpOnly: false },
        { name: 'elsewhere', value: 'no', domain: 'example.com', path: '/', secure: false, httpOnly: false }
      ]
    })
    const last = server.log[server.log.length - 1]
    expect(last.cookie).toBe('sid=abc')
    expect(last.referer).toBe('https://page.example/watch')
  })

  it('times out and rejects invalid URLs', async () => {
    const t0 = Date.now()
    await expect(engine.probe(`${server.url}/slow`, { timeoutMs: 400 })).rejects.toMatchObject({ code: 'network' })
    expect(Date.now() - t0).toBeLessThan(3000)
    await expect(engine.probe('ftp://x/y')).rejects.toBeInstanceOf(EngineError)
  })

  it('reports SOCKS4 proxies as unsupported', async () => {
    await expect(engine.probe(`${server.url}/files/video.mp4`, { proxy: 'socks4://127.0.0.1:1080' })).rejects.toMatchObject({
      code: 'unsupported'
    })
  })
})

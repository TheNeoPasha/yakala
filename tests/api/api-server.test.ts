import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { createHmac } from 'node:crypto'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { API_PORT_DEFAULT, API_PORT_RANGE, EXTENSION_ORIGINS } from '../../src/shared/constants'
import type { CookieRecord, DownloadRequest, ProbeRequest, Settings } from '../../src/shared/types'
import { EngineError, type ApiServer } from '../../src/main/contracts'
import { candidatePorts, isAutoStartFolder, keyProof, startApiServer } from '../../src/main/core/api-server'
import {
  fakeManager,
  fakeSettings,
  freePortWindow,
  makeItem,
  occupy,
  raw,
  recordingLogger,
  type FakeManager,
  type RawRequestOptions,
  type Recorder,
  type RecordingLogger
} from './helpers'

const ORIGIN = EXTENSION_ORIGINS[0]
/** The local key of the server under test (core/api-token.ts). */
const KEY = '5ca1ab1e'.repeat(8)
const SECRET = 'S3CR3T-cookie-value-ç-ğ'
const TOKEN_PATH = '/videos/private-token-path-123'

let server: ApiServer
let manager: FakeManager
let settings: ReturnType<typeof fakeSettings>
let log: RecordingLogger
let rec: Recorder
let base: number

async function boot(patch: Partial<Settings> = {}): Promise<void> {
  manager = fakeManager()
  base = await freePortWindow()
  settings = fakeSettings({ apiPort: base, ...patch })
  log = recordingLogger()
  rec = { intents: [], seen: [] }
  server = await startApiServer({
    manager,
    settings,
    log,
    appVersion: '1.2.3',
    allowedOrigins: [...EXTENSION_ORIGINS],
    localToken: KEY,
    emitIntent: (i) => rec.intents.push(i),
    onExtensionSeen: (s) => rec.seen.push(s)
  })
}

/** A well-formed extension request. */
function call(endpoint: string, body: unknown, opts: RawRequestOptions = {}): ReturnType<typeof raw> {
  return raw(server.port, {
    path: `/v1/${endpoint}`,
    body: typeof body === 'string' ? body : JSON.stringify(body),
    ...opts,
    headers: {
      Host: `127.0.0.1:${server.port}`,
      Origin: ORIGIN,
      'Content-Type': 'application/json',
      'X-Yakala-Client': 'extension/1.0.0',
      ...opts.headers
    }
  })
}

const cookie: CookieRecord = {
  name: 'sid',
  value: SECRET,
  domain: '.example.com',
  path: '/',
  secure: true,
  httpOnly: true,
  hostOnly: false,
  expirationDate: 1_900_000_000.5,
  sameSite: 'lax'
}

afterEach(async () => {
  await server?.close()
})

describe('security checks', () => {
  beforeEach(() => boot())

  test('allowed extension origin → 200 with ACAO + Vary', async () => {
    const res = await call('ping', {})
    expect(res.status).toBe(200)
    expect(res.headers['access-control-allow-origin']).toBe(ORIGIN)
    expect(res.headers['vary']).toBe('Origin')
    expect(res.headers['content-type']).toBe('application/json; charset=utf-8')
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.json()).toMatchObject({ ok: true, app: 'yakala' })
  })

  test('no Origin (local tool) is allowed but gets no CORS headers', async () => {
    const res = await raw(server.port, {
      body: '{}',
      headers: { Host: `127.0.0.1:${server.port}`, 'Content-Type': 'application/json', 'X-Yakala-Client': 'cli/1' }
    })
    expect(res.status).toBe(200)
    expect(res.headers['access-control-allow-origin']).toBeUndefined()
  })

  test('missing client header → 403', async () => {
    const res = await call('ping', {}, { headers: { 'X-Yakala-Client': '' } })
    expect(res.status).toBe(403)
    expect(res.json()).toEqual({ ok: false, error: { code: 'forbidden', message: expect.stringMatching(/x-yakala-client/i) } })
  })

  test.each([
    'https://evil.example',
    'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    'null',
    `${ORIGIN}.evil.example`
  ])('foreign Origin %s → 403 without CORS headers', async (origin) => {
    const res = await call('ping', {}, { headers: { Origin: origin } })
    expect(res.status).toBe(403)
    expect(res.headers['access-control-allow-origin']).toBeUndefined()
    expect(res.json()).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    expect(rec.seen).toHaveLength(0)
  })

  test('bad Host → 403 (DNS-rebinding guard)', async () => {
    for (const host of ['evil.example', `evil.example:${base}`, `127.0.0.1:${base + 1}`, '127.0.0.1', `[::1]:${base}`]) {
      const res = await call('ping', {}, { headers: { Host: host } })
      expect(res.status, host).toBe(403)
    }
    const ok = await call('ping', {}, { headers: { Host: `LOCALHOST:${server.port}` } })
    expect(ok.status).toBe(200)
  })

  test('preflight from the extension → 204 with the full CORS set', async () => {
    const res = await raw(server.port, {
      method: 'OPTIONS',
      path: '/v1/probe',
      headers: {
        Host: `127.0.0.1:${server.port}`,
        Origin: ORIGIN,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type,x-yakala-client',
        'Access-Control-Request-Private-Network': 'true'
      }
    })
    expect(res.status).toBe(204)
    expect(res.headers).toMatchObject({
      'access-control-allow-origin': ORIGIN,
      vary: 'Origin',
      'access-control-allow-methods': 'POST, OPTIONS',
      'access-control-allow-headers': 'content-type, x-yakala-client',
      'access-control-allow-private-network': 'true',
      'access-control-max-age': '600'
    })
    expect(res.text).toBe('')
  })

  test('preflight from a foreign origin → 403 and no CORS headers', async () => {
    const res = await raw(server.port, {
      method: 'OPTIONS',
      path: '/v1/download',
      headers: { Host: `127.0.0.1:${server.port}`, Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' }
    })
    expect(res.status).toBe(403)
    expect(Object.keys(res.headers).filter((h) => h.startsWith('access-control-'))).toEqual([])
  })

  test('preflight without any Origin → 403', async () => {
    const res = await raw(server.port, { method: 'OPTIONS', path: '/v1/ping', headers: { Host: `127.0.0.1:${server.port}` } })
    expect(res.status).toBe(403)
  })

  test.each(['GET', 'PUT', 'DELETE', 'PATCH'])('%s → 405 with Allow', async (method) => {
    const res = await call('ping', undefined, { method, body: undefined })
    expect(res.status).toBe(405)
    expect(res.headers['allow']).toBe('POST, OPTIONS')
    expect(res.json()).toMatchObject({ ok: false, error: { code: 'method-not-allowed' } })
  })

  test('unknown endpoints → 404', async () => {
    for (const path of ['/v1/nope', '/v2/ping', '/', '/v1', '/v1/ping/extra', '/V1/PING']) {
      const res = await raw(server.port, {
        path,
        body: '{}',
        headers: {
          Host: `127.0.0.1:${server.port}`,
          Origin: ORIGIN,
          'Content-Type': 'application/json',
          'X-Yakala-Client': 'extension/1.0.0'
        }
      })
      expect(res.status, path).toBe(404)
      expect(res.json()).toMatchObject({ ok: false, error: { code: 'not-found' } })
    }
    // a query string or trailing slash is fine
    expect((await call('ping?x=1', {})).status).toBe(200)
    expect((await call('ping/', {})).status).toBe(200)
  })

  test('wrong Content-Type → 415', async () => {
    for (const ct of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data', 'application/json; charset=latin1']) {
      const res = await call('ping', {}, { headers: { 'Content-Type': ct } })
      expect(res.status, ct).toBe(415)
    }
    expect((await call('ping', {}, { headers: { 'Content-Type': 'Application/JSON; charset=UTF-8' } })).status).toBe(200)
  })

  test('body over 4 MB → 413 (Content-Length and chunked)', async () => {
    const big = JSON.stringify({ pad: 'x'.repeat(4 * 1024 * 1024 + 10) })
    const declared = await call('ping', big)
    expect(declared.status).toBe(413)
    expect(declared.json()).toMatchObject({ ok: false, error: { code: 'payload-too-large' } })
    const chunked = await call('ping', big, { chunked: 64 * 1024 })
    expect(chunked.status).toBe(413)
    // the server is still healthy afterwards
    expect((await call('ping', {})).status).toBe(200)
  })

  test('a body just under the limit is accepted', async () => {
    const body = JSON.stringify({ pad: 'x'.repeat(4 * 1024 * 1024 - 100) })
    expect((await call('ping', body)).status).toBe(200)
  })

  test('invalid JSON / non-object / invalid UTF-8 → 400', async () => {
    for (const body of ['{"a":', '[]', '"text"', '42', 'null']) {
      const res = await call('ping', body)
      expect(res.status, body).toBe(400)
      expect(res.json()).toMatchObject({ ok: false, error: { code: 'bad-request' } })
    }
    const badUtf8 = Buffer.concat([Buffer.from('{"a":"'), Buffer.from([0xc3, 0x28]), Buffer.from('"}')])
    expect((await call('ping', undefined, { body: badUtf8 })).status).toBe(400)
  })

  test('an empty body counts as {}', async () => {
    expect((await call('status', '')).status).toBe(200)
  })
})

describe('validation', () => {
  beforeEach(() => boot())

  test.each([
    ['missing request', {}],
    ['non-http url', { request: { url: 'javascript:alert(1)' } }],
    ['file url', { request: { url: 'file:///C:/Windows/win.ini' } }],
    ['url not a string', { request: { url: 42 } }],
    ['url with newline', { request: { url: 'https://a.example/x\nInjected: 1' } }],
    ['bad pageUrl', { request: { url: 'https://a.example/v', pageUrl: 'chrome://settings' } }],
    ['header with CRLF', { request: { url: 'https://a.example/v', headers: { Referer: 'https://a.example\r\nX-Evil: 1' } } }],
    ['bad header name', { request: { url: 'https://a.example/v', headers: { 'Bad Name': 'x' } } }],
    ['__proto__ header', { request: { url: 'https://a.example/v', headers: JSON.parse('{"__proto__":"x"}') } }],
    ['header value not string', { request: { url: 'https://a.example/v', headers: { Referer: 5 } } }],
    ['cookies not an array', { request: { url: 'https://a.example/v', cookies: {} } }],
    ['cookie without value', { request: { url: 'https://a.example/v', cookies: [{ name: 'a', domain: 'a.example' }] } }],
    ['too many cookies', { request: { url: 'https://a.example/v', cookies: Array.from({ length: 1001 }, () => cookie) } }],
    ['candidates not an array', { request: { url: 'https://a.example/v', candidates: 'x' } }],
    ['bad force', { request: { url: 'https://a.example/v', force: 'torrent' } }],
    ['titleHint too long', { request: { url: 'https://a.example/v', titleHint: 'ç'.repeat(2001) } }],
    ['url too long', { request: { url: `https://a.example/${'a'.repeat(17_000)}` } }]
  ])('probe rejects %s with 400', async (_name, body) => {
    const res = await call('probe', body)
    expect(res.status).toBe(400)
    expect(res.json()).toMatchObject({ ok: false, error: { code: 'bad-request' } })
    expect(manager.probeCalls).toHaveLength(0)
  })

  test.each([
    ['bad kind', { kind: 'torrent' }],
    ['bad qualityId', { qualityId: 'best; rm -rf' }],
    ['formatSelector with control chars', { formatSelector: 'bv*\u0000+ba' }],
    ['negative duration', { duration: -1 }],
    ['subtitles without enabled', { subtitles: { langs: ['tr'] } }],
    ['bad subtitle lang', { subtitles: { enabled: true, langs: ['tr,en;x'] } }],
    ['playlist without index', { playlist: { id: 'PL1', title: 'x', count: 3 } }]
  ])('download rejects %s with 400', async (_name, patch) => {
    const res = await call('download', { request: { url: 'https://a.example/v', ...patch } })
    expect(res.status).toBe(400)
    expect(manager.addCalls).toHaveLength(0)
  })

  test('download rejects an unknown mode', async () => {
    const res = await call('download', { request: { url: 'https://a.example/v' }, mode: 'later' })
    expect(res.status).toBe(400)
  })

  test('bidi overrides are stripped from page-supplied text (no "Tatil4pm.exe.jpg" file names)', async () => {
    // U+202E makes "Tatil\u202Egpj.exe" + ".mp4" display as "Tatil4pm.exe.jpg" in Explorer.
    const res = await call('download', {
      request: {
        url: 'https://a.example/v',
        title: 'Tatil\u202Egpj.exe',
        filename: 'Tatil\u202Egpj\u2066.exe',
        qualityLabel: '1080p\u202D',
        playlist: { id: 'PL1', title: 'Liste\u202Etxt.', index: 1, count: 2 }
      }
    })
    expect(res.status).toBe(200)
    const req = manager.addCalls[0][0]
    expect(req.title).toBe('Tatilgpj.exe')
    expect(req.filename).toBe('Tatilgpj.exe')
    expect(req.qualityLabel).toBe('1080p')
    expect(req.playlist?.title).toBe('Listetxt.')
    const probe = await call('probe', { request: { url: 'https://a.example/v', titleHint: '\u2067Başlık\u2069' } })
    expect(probe.status).toBe(200)
    expect(manager.probeCalls[0].titleHint).toBe('Başlık')
  })

  test('probe request is copied field by field: junk dropped, risky headers removed, blob: candidates skipped', async () => {
    const res = await call('probe', {
      request: {
        url: '  https://www.youtube.com/watch?v=abc  ',
        pageUrl: 'https://www.youtube.com/watch?v=abc',
        titleHint: '  Türkçe başlık\n— ÇĞİÖŞÜ çğıöşü  ',
        headers: { Referer: 'https://www.youtube.com/', Cookie: 'a=b', Connection: 'keep-alive', 'User-Agent': 'UA/1' },
        cookies: [cookie, { ...cookie, name: 'tabbed', value: 'a\tb' }],
        candidates: [
          { url: 'blob:https://www.youtube.com/123', kind: 'video' },
          { url: 'https://cdn.example/master.m3u8', kind: 'hls', size: 1234, headers: { Referer: 'https://www.youtube.com/' } },
          { url: 'https://cdn.example/x.bin', kind: 'weird' }
        ],
        noPlaylist: false,
        evil: 'should be dropped'
      }
    })
    expect(res.status).toBe(200)
    expect(manager.probeCalls).toHaveLength(1)
    const req = manager.probeCalls[0] as ProbeRequest & { evil?: unknown }
    expect(req.url).toBe('https://www.youtube.com/watch?v=abc')
    expect(req.titleHint).toBe('Türkçe başlık — ÇĞİÖŞÜ çğıöşü')
    expect(req.headers).toEqual({ Referer: 'https://www.youtube.com/', 'User-Agent': 'UA/1' })
    expect(req.cookies).toEqual([cookie]) // the cookie with a TAB cannot go into cookies.txt → dropped
    expect(req.candidates).toEqual([
      { url: 'https://cdn.example/master.m3u8', kind: 'hls', size: 1234, headers: { Referer: 'https://www.youtube.com/' } },
      { url: 'https://cdn.example/x.bin', kind: 'other' }
    ])
    expect(req.noPlaylist).toBe(false)
    expect(req.evil).toBeUndefined()
  })
})

describe('endpoints', () => {
  beforeEach(() => boot({ language: 'tr', defaultQuality: 'h1080' }))

  test('ping → app info + onExtensionSeen with version and browser', async () => {
    const res = await call('ping', { ext: { version: '1.0.0', browser: 'Chrome 158' } })
    expect(res.json()).toEqual({
      ok: true,
      app: 'yakala',
      version: '1.2.3',
      apiVersion: 'v1',
      language: 'tr',
      defaultQuality: 'h1080'
    })
    expect(rec.seen).toHaveLength(1)
    expect(rec.seen[0]).toMatchObject({ connected: true, version: '1.0.0', browser: 'Chrome 158' })
    expect(Math.abs((rec.seen[0].lastSeen ?? 0) - Date.now())).toBeLessThan(5_000)
  })

  test('ping reflects live settings (language follows the app)', async () => {
    settings.update({ language: 'en' })
    expect((await call('ping', {})).json()).toMatchObject({ language: 'en' })
  })

  test('only the extension counts as "connected": a local tool pinging to see if Yakala runs does not', async () => {
    // Seen for real on 2026-11-06: an "is it up?" ping from a script flipped the guide to
    // "Eklenti bağlandı" although no extension was installed, so the install steps vanished.
    // No Origin header: what curl, PowerShell or a test harness sends.
    const local = (endpoint: string, body: unknown, client: string): ReturnType<typeof raw> =>
      raw(server.port, {
        path: `/v1/${endpoint}`,
        body: JSON.stringify(body),
        headers: { Host: `127.0.0.1:${server.port}`, 'Content-Type': 'application/json', 'X-Yakala-Client': client }
      })
    expect((await local('ping', {}, 'install-check')).json()).toMatchObject({ ok: true, app: 'yakala' })
    expect((await local('status', {}, 'test/1')).status).toBe(200)
    expect((await local('ping', { ext: { version: '9.9.9', browser: 'Chrome 1' } }, 'install-check')).status).toBe(200)
    expect(rec.seen).toHaveLength(0)
    // The extension's own client header is enough without an Origin …
    await local('ping', { ext: { version: '1.0.0', browser: 'Chrome 158' } }, 'extension/1.0.0')
    expect(rec.seen).toHaveLength(1)
    // … and so is the extension's Origin with another client header.
    await call('status', {}, { headers: { 'X-Yakala-Client': 'some-tool/2' } })
    expect(rec.seen).toHaveLength(2)
  })

  test('every authorised request reports the extension as seen', async () => {
    await call('ping', { ext: { version: '1.0.0', browser: 'Edge 156' } })
    await call('status', {})
    await call('probe', { request: { url: 'https://a.example/v' } })
    await call('open', {})
    expect(rec.seen).toHaveLength(4)
    expect(rec.seen.at(-1)).toMatchObject({ connected: true, version: '1.0.0', browser: 'Edge 156' })
  })

  test('probe → manager.probe, raw formats stripped, cookies passed through but not echoed', async () => {
    manager.probeImpl = async (req) => ({
      type: 'video',
      info: {
        url: req.url,
        id: 'x',
        title: 'Başlık',
        extractor: 'Youtube',
        site: 'YouTube',
        qualities: [
          { id: 'best', kind: 'video', label: '4K', detail: 'AV1 · Opus', ext: 'mkv', lossless: true, recommended: true },
          { id: 'audio-mp3', kind: 'audio', label: 'MP3', ext: 'mp3', lossless: false }
        ],
        formats: [{ id: '401', ext: 'mp4', hasVideo: true, hasAudio: false }],
        subtitles: [{ lang: 'tr', auto: false }],
        headers: { Referer: 'https://www.youtube.com/', Cookie: `sid=${SECRET}` }
      }
    })
    const res = await call('probe', { request: { url: 'https://www.youtube.com/watch?v=x', cookies: [cookie] } })
    expect(res.status).toBe(200)
    const body = res.json() as { ok: boolean; result: { type: string; info: Record<string, unknown> } }
    expect(body.ok).toBe(true)
    expect(body.result.type).toBe('video')
    expect(body.result.info.formats).toEqual([])
    expect(body.result.info.qualities).toHaveLength(2)
    expect(body.result.info.subtitles).toEqual([{ lang: 'tr', auto: false }])
    expect(body.result.info.headers).toEqual({ Referer: 'https://www.youtube.com/' })
    expect(manager.probeCalls[0].cookies).toEqual([cookie])
    expect(res.text).not.toContain(SECRET)
  })

  test('probe → playlist results keep entries; the embedded video is slimmed too', async () => {
    manager.probeImpl = async () => ({
      type: 'playlist',
      playlist: {
        id: 'PL',
        url: 'https://www.youtube.com/playlist?list=PL',
        title: 'Liste',
        site: 'YouTube',
        count: 2,
        entries: [
          { id: 'a', url: 'https://www.youtube.com/watch?v=a', title: 'A', index: 1 },
          { id: 'b', url: 'https://www.youtube.com/watch?v=b', title: 'B', index: 2 }
        ]
      },
      video: {
        url: 'https://www.youtube.com/watch?v=a',
        id: 'a',
        title: 'A',
        extractor: 'Youtube',
        site: 'YouTube',
        qualities: [],
        formats: [{ id: '18', ext: 'mp4', hasVideo: true, hasAudio: true }],
        subtitles: []
      }
    })
    const body = (await call('probe', { request: { url: 'https://www.youtube.com/watch?v=a&list=PL' } })).json() as {
      result: { type: string; playlist: { count: number; entries: unknown[] }; video: { formats: unknown[] } }
    }
    expect(body.result.type).toBe('playlist')
    expect(body.result.playlist.entries).toHaveLength(2)
    expect(body.result.video.formats).toEqual([])
  })

  test('probe → a file result keeps the headers the download needs, never a Cookie', async () => {
    manager.probeImpl = async (req) => ({
      type: 'file',
      file: {
        url: req.url,
        filename: 'clip.mp4',
        size: 2_000_000,
        resumable: true,
        headers: { Referer: 'https://a.example/watch', Origin: 'https://a.example', Cookie: `sid=${SECRET}`, 'set-cookie': 'x=1' }
      }
    })
    const res = await call('probe', { request: { url: 'https://cdn.example/clip.mp4' } })
    expect(res.status).toBe(200)
    expect(res.text).not.toContain(SECRET)
    expect(res.json()).toEqual({
      ok: true,
      result: {
        type: 'file',
        file: { url: 'https://cdn.example/clip.mp4', filename: 'clip.mp4', size: 2_000_000, resumable: true, headers: { Referer: 'https://a.example/watch', Origin: 'https://a.example' } }
      }
    })
    manager.probeImpl = async (req) => ({ type: 'file', file: { url: req.url, filename: 'a.zip', resumable: false, headers: { Cookie: 'a=b' } } })
    expect((await call('probe', { request: { url: 'https://cdn.example/a.zip' } })).json()).toEqual({
      ok: true,
      result: { type: 'file', file: { url: 'https://cdn.example/a.zip', filename: 'a.zip', resumable: false } }
    })
  })

  test('probe → error results pass through; EngineError becomes an error result', async () => {
    manager.probeImpl = async () => ({ type: 'error', error: { code: 'drm', message: 'DRM protected' } })
    expect((await call('probe', { request: { url: 'https://netflix.com/title/1' } })).json()).toEqual({
      ok: true,
      result: { type: 'error', error: { code: 'drm', message: 'DRM protected' } }
    })
    manager.probeImpl = async () => {
      throw new EngineError('engine-missing', 'yt-dlp missing')
    }
    expect((await call('probe', { request: { url: 'https://a.example/v' } })).json()).toMatchObject({
      ok: true,
      result: { type: 'error', error: { code: 'engine-missing', message: 'yt-dlp missing' } }
    })
  })

  test('probe → unexpected failure is a 500 without stack or message details', async () => {
    manager.probeImpl = async () => {
      throw new Error(`boom at C:\\secret\\path ${SECRET}`)
    }
    const res = await call('probe', { request: { url: 'https://a.example/v' } })
    expect(res.status).toBe(500)
    expect(res.json()).toEqual({ ok: false, error: { code: 'internal', message: 'Internal error' } })
    expect(res.text).not.toContain('secret')
    expect(res.text).not.toContain('at ')
  })

  test('download quick → manager.add with source forced to extension and outputDir ignored', async () => {
    const request = {
      url: 'https://www.instagram.com/p/ABC123/',
      kind: 'media',
      qualityId: 'best',
      formatSelector: 'bv*+ba/b',
      title: 'Gönderi',
      thumbnail: 'data:image/png;base64,xxx',
      site: 'Instagram',
      duration: 12.5,
      qualityLabel: '1080p',
      expectedSize: 123456,
      pageUrl: 'https://www.instagram.com/',
      headers: { Referer: 'https://www.instagram.com/' },
      cookies: [cookie],
      noPlaylist: true,
      filename: '..\\..\\Startup\\evil',
      outputDir: 'C:\\Users\\test\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup',
      source: 'app'
    }
    const res = await call('download', { request, mode: 'quick' })
    expect(res.status).toBe(200)
    const body = res.json() as { ok: boolean; action: string; items: Array<Record<string, unknown>> }
    expect(body).toMatchObject({ ok: true, action: 'queued' })
    expect(body.items).toEqual([{ id: 'item-1', title: 'Gönderi', status: 'queued', duplicate: false }])
    expect(manager.addCalls).toHaveLength(1)
    const sent = manager.addCalls[0][0] as DownloadRequest & { outputDir?: string }
    expect(sent.source).toBe('extension')
    expect(sent.outputDir).toBeUndefined()
    expect(sent.thumbnail).toBeUndefined() // data: thumbnails are dropped, not fatal
    expect(sent.filename).not.toMatch(/[\\/]/)
    expect(sent).toMatchObject({
      url: 'https://www.instagram.com/p/ABC123/',
      kind: 'media',
      qualityId: 'best',
      formatSelector: 'bv*+ba/b',
      title: 'Gönderi',
      site: 'Instagram',
      duration: 12.5,
      qualityLabel: '1080p',
      expectedSize: 123456,
      pageUrl: 'https://www.instagram.com/',
      headers: { Referer: 'https://www.instagram.com/' },
      cookies: [cookie],
      noPlaylist: true
    })
    expect(res.text).not.toContain(SECRET)
    expect(rec.intents).toHaveLength(0)
  })

  test('download quick twice → the second answer is flagged as a duplicate', async () => {
    const request = { url: 'https://a.example/v', qualityId: 'best' }
    await call('download', { request })
    const body = (await call('download', { request })).json() as { items: Array<{ duplicate: boolean }> }
    expect(body.items[0].duplicate).toBe(true)
  })

  test('download ask → add intent with a ProbeRequest built from it; nothing queued', async () => {
    const res = await call('download', {
      mode: 'ask',
      request: {
        url: 'https://x.com/user/status/1',
        title: 'Tweet',
        pageUrl: 'https://x.com/home',
        headers: { Referer: 'https://x.com/home' },
        cookies: [cookie],
        noPlaylist: true
      },
      candidates: [{ url: 'https://video.twimg.com/a.m3u8', kind: 'hls' }]
    })
    expect(res.json()).toEqual({ ok: true, action: 'opened' })
    expect(manager.addCalls).toHaveLength(0)
    expect(rec.intents).toEqual([
      {
        type: 'add',
        autoProbe: true,
        source: 'extension',
        request: {
          url: 'https://x.com/user/status/1',
          pageUrl: 'https://x.com/home',
          titleHint: 'Tweet',
          headers: { Referer: 'https://x.com/home' },
          cookies: [cookie],
          candidates: [{ url: 'https://video.twimg.com/a.m3u8', kind: 'hls' }],
          noPlaylist: true
        }
      }
    ])
    expect(res.text).not.toContain(SECRET)
  })

  test("download without a quality while defaultQuality is 'ask' → opens the dialog", async () => {
    settings.update({ defaultQuality: 'ask' })
    expect((await call('download', { request: { url: 'https://a.example/v' } })).json()).toEqual({ ok: true, action: 'opened' })
    expect(rec.intents).toHaveLength(1)
    // …but an explicit quality still downloads right away
    expect((await call('download', { request: { url: 'https://a.example/v', qualityId: 'h720' } })).json()).toMatchObject({
      action: 'queued'
    })
    // …and a direct file has no quality to ask about
    expect(
      (await call('download', { request: { url: 'https://a.example/f.zip', kind: 'file' } })).json()
    ).toMatchObject({ action: 'queued' })
    expect(manager.addCalls).toHaveLength(2)
  })

  test("download without a quality and defaultQuality 'best' → queued (manager applies the default)", async () => {
    settings.update({ defaultQuality: 'best' })
    expect((await call('download', { request: { url: 'https://a.example/v' } })).json()).toMatchObject({ action: 'queued' })
    expect(manager.addCalls[0][0].qualityId).toBeUndefined()
  })

  test('open with a request → add intent; without → show; with a view → show that view', async () => {
    await call('open', { request: { url: 'https://vimeo.com/1', titleHint: 'Vimeo', cookies: [cookie] } })
    await call('open', {})
    await call('open', { view: 'downloads' })
    expect(rec.intents).toEqual([
      { type: 'add', autoProbe: true, source: 'extension', request: { url: 'https://vimeo.com/1', titleHint: 'Vimeo', cookies: [cookie] } },
      { type: 'show' },
      { type: 'show', view: 'downloads' }
    ])
    expect((await call('open', { view: 'nowhere' })).status).toBe(400)
  })

  test('open → 500 when the shell cannot deliver the intent', async () => {
    await server.close()
    manager = fakeManager()
    const port = await freePortWindow()
    server = await startApiServer({
      manager,
      settings: fakeSettings({ apiPort: port }),
      log: recordingLogger(),
      appVersion: '1',
      localToken: KEY,
      allowedOrigins: [...EXTENSION_ORIGINS],
      emitIntent: () => {
        throw new Error('no window')
      },
      onExtensionSeen: () => {
        throw new Error('listener bug') // must not break requests
      }
    })
    const res = await call('open', {})
    expect(res.status).toBe(500)
    expect(res.json()).toMatchObject({ ok: false, error: { code: 'internal' } })
    expect((await call('ping', {})).status).toBe(200)
  })

  test('status → stats + a short recent list without requests, paths or cookies', async () => {
    const now = Date.now()
    const req = (url: string): DownloadRequest => ({ url, source: 'extension', cookies: [cookie] })
    manager.items = [
      { ...makeItem(req('https://a.example/1'), 'done-old', 'completed'), updatedAt: now - 3 * 3600_000 },
      { ...makeItem(req('https://a.example/2'), 'done-new', 'completed'), updatedAt: now - 60_000, missingPieces: 2 },
      // (From an earlier download of the same row.)
      { ...makeItem(req('https://a.example/3'), 'paused', 'paused'), updatedAt: now - 1000, missingPieces: 3 },
      {
        ...makeItem(req('https://a.example/4'), 'running', 'downloading'),
        progress: { downloadedBytes: 500, totalBytes: 1000, percent: 50, speed: 2048, eta: 3 },
        filePath: 'C:\\Users\\test\\secret.mp4'
      }
    ]
    const res = await call('status', {})
    const body = res.json() as { stats: Record<string, number>; recent: Array<Record<string, unknown>> }
    expect(body.stats).toEqual(manager.stats())
    expect(body.recent.map((r) => r.id)).toEqual(['running', 'paused', 'done-new'])
    expect(body.recent[0]).toMatchObject({ status: 'downloading', percent: 50, speed: 2048, eta: 3, downloadedBytes: 500, totalBytes: 1000 })
    expect(body.recent.map((r) => r.missingPieces)).toEqual([undefined, undefined, 2])
    expect(res.text).not.toContain(SECRET)
    expect(res.text).not.toContain('secret.mp4')
    expect(res.text).not.toContain('request')
  })

  test('probes are limited to 4 in parallel; the rest wait their turn', async () => {
    let running = 0
    let peak = 0
    manager.probeImpl = async (req) => {
      running++
      peak = Math.max(peak, running)
      await new Promise((r) => setTimeout(r, 60))
      running--
      return { type: 'error', error: { code: 'unsupported', message: req.url } }
    }
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) => call('probe', { request: { url: `https://a.example/${i}` } }))
    )
    expect(results.every((r) => r.status === 200)).toBe(true)
    expect(peak).toBe(4)
    expect(manager.probeCalls).toHaveLength(10)
  })
})

describe('trusted local programs (no Origin + the local key), e.g. the MCP bridge', () => {
  let dir = ''
  beforeEach(async () => {
    await boot()
    dir = mkdtempSync(join(tmpdir(), 'yakala-api-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  /** A request without an Origin, as a program sends it; `key` is what it shows in X-Yakala-Token (null: nothing). */
  const program = (endpoint: string, body: unknown, key: string | null, client = 'mcp/1.0.0', extra: Record<string, string> = {}): ReturnType<typeof raw> =>
    raw(server.port, {
      path: `/v1/${endpoint}`,
      body: JSON.stringify(body),
      headers: {
        Host: `127.0.0.1:${server.port}`,
        'Content-Type': 'application/json',
        'X-Yakala-Client': client,
        ...(key === null ? {} : { 'X-Yakala-Token': key }),
        ...extra
      }
    })
  /** The MCP bridge: it read the key from the app's folder. */
  const local = (endpoint: string, body: unknown, client?: string): ReturnType<typeof raw> => program(endpoint, body, KEY, client)
  const url = 'https://www.youtube.com/watch?v=jNQXAC9IVRw'
  /** Some other program on this computer, not an AI connection. */
  const TOOL = 'video-tool/2.0'

  test('an AI connection without the key is told to reconnect, and nothing is queued: it could never learn where its file went', async () => {
    // The bridge of an older Yakala, still running in an open AI app session after an update.
    const reconnect = {
      ok: false,
      error: { code: 'key-required', message: "This AI connection was started by an older Yakala: restart the AI app's session or reload its MCP servers to reconnect to Yakala" }
    }
    for (const client of ['mcp/1.0.0', 'MCP/9']) {
      const res = await program('download', { request: { url, qualityId: 'compat-best' } }, null, client)
      expect(res.status, client).toBe(403)
      expect(res.json(), client).toEqual(reconnect)
      expect((await program('items', { ids: ['x'] }, null, client)).json(), client).toEqual(reconnect)
    }
    expect(manager.addCalls).toHaveLength(0)
    // Asking whether Yakala runs and looking at a page still work.
    expect((await program('ping', {}, null)).status).toBe(200)
    expect((await program('probe', { request: { url } }, null)).status).toBe(200)
  })

  test('without the key a program is no more than the extension: no folder, no file paths, no "already downloaded"', async () => {
    // "No Origin" alone proves nothing: another browser extension can strip that header from its own
    // requests. Choosing the Startup folder for a file it serves would then run its code at login.
    const file = join(dir, 'Video.mp4')
    writeFileSync(file, 'x')
    manager.items = [{ ...makeItem({ url, qualityId: 'compat-best', source: 'api' }, 'have', 'completed'), outputDir: dir, filePath: file }]
    settings.update({ downloadDir: dir })

    // (A program of its own: an AI connection without the key is refused outright, see below.)
    const folder = await program('download', { request: { url, outputDir: dir } }, null, TOOL)
    expect(folder.status).toBe(403)
    expect(folder.json()).toEqual({ ok: false, error: { code: 'key-required', message: 'Choosing the folder needs the local key (X-Yakala-Token)' } })
    const paths = await program('items', { ids: ['have'] }, null, TOOL)
    expect(paths.status).toBe(403)
    expect(paths.json()).toEqual({ ok: false, error: { code: 'key-required', message: 'File paths need the local key (X-Yakala-Token)' } })
    expect(paths.text).not.toContain('Video.mp4')
    expect(manager.addCalls).toHaveLength(0)

    // What any local tool could always do still works: ask, look, queue into Yakala's own folder.
    expect((await program('ping', {}, null, TOOL)).status).toBe(200)
    expect((await program('status', {}, null, TOOL)).status).toBe(200)
    const plain = await program('download', { request: { url, qualityId: 'compat-best' } }, null, TOOL)
    expect(plain.json()).toMatchObject({ ok: true, action: 'queued', items: [{ id: 'item-1', duplicate: false }] })
    // … as the extension would: it is not told apart from it (it may call itself that, too).
    expect(manager.addCalls[0][0]).toEqual({ url, qualityId: 'compat-best', source: 'extension' })
    expect(rec.seen).toHaveLength(0)
  })

  test('a wrong key is refused outright, on every endpoint; and the key is never accepted from a browser context', async () => {
    const wrong = ['0'.repeat(64), KEY.slice(0, -1), `${KEY}0`, KEY.toUpperCase(), '', ' ', 'undefined']
    for (const key of wrong) {
      for (const endpoint of ['ping', 'status', 'items', 'download']) {
        const res = await program(endpoint, { ids: ['x'], request: { url } }, key)
        expect(res.status, `${endpoint} with "${key.slice(0, 8)}…"`).toBe(403)
        expect(res.json()).toEqual({ ok: false, error: { code: 'invalid-key', message: 'Invalid local key' } })
      }
    }
    // The right key with the extension's Origin: something in a browser has it. Refuse, whatever it asks.
    const leaked = await program('ping', {}, KEY, 'extension/1.0.0', { Origin: ORIGIN })
    expect(leaked.status).toBe(403)
    expect(leaked.json()).toEqual({ ok: false, error: { code: 'invalid-key', message: 'Invalid local key' } })
    expect(manager.addCalls).toHaveLength(0)
    // A page could not even try: the preflight does not allow the header.
    const preflight = await raw(server.port, { method: 'OPTIONS', path: '/v1/items', headers: { Host: `127.0.0.1:${server.port}`, Origin: ORIGIN, 'Access-Control-Request-Headers': 'x-yakala-token' } })
    expect(String(preflight.headers['access-control-allow-headers'])).not.toMatch(/token/i)
    // The key itself appears in no answer and in no log line.
    expect(JSON.stringify([(await local('ping', {})).text, (await local('status', {})).text, log.lines])).not.toContain(KEY)
  })

  test('download: the source is "api", an existing folder may be chosen, and it is not the extension', async () => {
    const res = await local('download', { request: { url, qualityId: 'compat-best', outputDir: `  ${dir}  `, source: 'app' } })
    expect(res.status).toBe(200)
    expect(res.json()).toMatchObject({ ok: true, action: 'queued', items: [{ id: 'item-1', status: 'queued' }] })
    // (Where Windows says the folder is: on a machine whose TEMP is an 8.3 short path the long form.)
    expect(manager.addCalls[0][0]).toEqual({ url, qualityId: 'compat-best', outputDir: realpathSync.native(dir), source: 'api' })
    expect(rec.seen).toHaveLength(0)
  })

  test('download: the folder that was checked is the one used: a link is followed once and its target is kept', async () => {
    // Otherwise the link could be pointed somewhere else between the check and the download.
    const target = join(dir, 'Gerçek Klasör')
    mkdirSync(target)
    const link = join(dir, 'Kısayol')
    symlinkSync(target, link, 'junction')
    expect((await local('download', { request: { url, outputDir: link } })).status).toBe(200)
    expect(manager.addCalls[0][0].outputDir).toBe(realpathSync.native(target))
  })

  test('download: a folder that is missing, relative, a file or not a path is refused and nothing is queued', async () => {
    writeFileSync(join(dir, 'file.txt'), 'x')
    for (const outputDir of [join(dir, 'missing'), 'Videos\\Yakala', '..\\..\\Windows', '\\Windows\\Temp', 'C:', join(dir, 'file.txt'), `${dir}\u0000x`, 42, ['C:\\']]) {
      const res = await local('download', { request: { url, outputDir } })
      expect(res.status, String(outputDir)).toBe(400)
      expect(res.json(), String(outputDir)).toMatchObject({ ok: false, error: { code: 'bad-request', message: expect.stringMatching(/request\.outputDir/) } })
    }
    expect(manager.addCalls).toHaveLength(0)
  })

  test('download: a network or device path is refused before anything looks at it (Windows would log in to that server with the user’s credentials)', async () => {
    for (const outputDir of ['\\\\attacker.example\\share\\x', '\\\\127.0.0.1\\C$\\Users', '//attacker.example/share', '\\\\?\\C:\\Users', '\\\\.\\pipe\\yakala', '\\/attacker/x']) {
      const res = await local('download', { request: { url, outputDir } })
      expect(res.status, outputDir).toBe(400)
      expect(res.json(), outputDir).toEqual({ ok: false, error: { code: 'bad-request', message: 'Invalid request.outputDir: network paths are not accepted: use a drive letter (a mapped network drive works)' } })
    }
    expect(manager.addCalls).toHaveLength(0)
  })

  test('an AI connection sees only what it asked for: not the titles, ids or files of the user’s own downloads', async () => {
    // A web page may be steering the model; what the user downloads in the browser or the app stays private.
    const file = join(dir, 'Gizli Proje.mp4')
    writeFileSync(file, 'x')
    const own = (id: string, source: DownloadRequest['source'], status: 'completed' | 'downloading' = 'completed'): ReturnType<typeof makeItem> => {
      const it = { ...makeItem({ url, qualityId: 'compat-best', source }, id, status), title: `${source} işi`, outputDir: dir, filePath: file }
      it.progress = { downloadedBytes: 1, totalBytes: 1, percent: 100 }
      return it
    }
    manager.items = [own('from-browser', 'extension', 'downloading'), own('from-app', 'app'), own('from-assistant', 'api', 'downloading')]
    const recent = (await local('status', {})).json() as { recent: Array<{ id: string }> }
    expect(recent.recent.map((r) => r.id)).toEqual(['from-assistant'])
    expect((await local('items', { ids: ['from-browser', 'from-app', 'from-assistant'] })).json()).toMatchObject({ items: [{ id: 'from-assistant' }], missing: ['from-browser', 'from-app'] })
    // Not even the user's own finished download of the very link, quality and folder the AI app asks for: it
    // gets a download of its own, and the user's stays hidden.
    manager.items = [own('from-app', 'app')]
    expect((await local('download', { request: { url, qualityId: 'compat-best', outputDir: dir } })).json()).toMatchObject({ items: [{ id: 'item-1', duplicate: false }] })
    expect((await local('items', { ids: ['from-app'] })).json()).toMatchObject({ items: [], missing: ['from-app'] })
    expect(manager.addCalls).toHaveLength(1)
    // Another program with the key, and the extension, see the whole list as before.
    manager.items = [own('from-browser', 'extension', 'downloading'), own('from-assistant', 'api', 'downloading')]
    expect(((await local('status', {}, 'video-tool/2.0')).json() as { recent: unknown[] }).recent).toHaveLength(2)
    expect(((await call('status', {})).json() as { recent: unknown[] }).recent).toHaveLength(2)
  })

  test('a download of the same link still running that is not a program’s is never handed to an AI connection: it gets its own', async () => {
    // The user's, or one that a caller without the key queued (paused, with a title of its choice): they look the same.
    manager.items = [{ ...makeItem({ url, qualityId: 'compat-best', source: 'extension', title: 'Okunması gereken not' }, 'not-mine', 'paused'), outputDir: dir }]
    expect((await local('download', { request: { url, qualityId: 'compat-best', outputDir: dir } })).json()).toMatchObject({ items: [{ id: 'item-1', duplicate: false }] })
    expect((await local('items', { ids: ['not-mine'] })).json()).toMatchObject({ items: [], missing: ['not-mine'] })
    // Its own download still running is: asking again does not start another.
    expect((await local('download', { request: { url, qualityId: 'compat-best', outputDir: dir } })).json()).toMatchObject({ items: [{ id: 'item-1', duplicate: true }] })
  })

  test('a program’s download saved before the key (1.0.3, preKey) is never an AI app’s: not answered, not shown, not merged into', async () => {
    const file = join(dir, 'Video.mp4')
    writeFileSync(file, 'x')
    settings.update({ downloadDir: dir })
    const old = (id: string, status: 'completed' | 'paused'): ReturnType<typeof makeItem> => ({
      ...makeItem({ url, qualityId: 'compat-best', source: 'api' }, id, status),
      outputDir: dir,
      filePath: file,
      preKey: true
    })
    manager.items = [old('old-done', 'completed')]
    expect((await local('download', { request: { url, qualityId: 'compat-best' }, mode: 'reuse' })).json()).toEqual({ ok: true, action: 'none' })
    expect((await local('items', { ids: ['old-done'] })).json()).toMatchObject({ items: [], missing: ['old-done'] })
    expect(((await local('status', {})).json() as { recent: unknown[] }).recent).toEqual([])
    manager.items = [old('old-paused', 'paused')]
    expect((await local('download', { request: { url, qualityId: 'compat-best' } })).json()).toMatchObject({ items: [{ id: 'item-1', duplicate: false }] })
    // Another program with the key, and the extension, still see the whole list.
    expect(((await local('status', {}, 'video-tool/2.0')).json() as { recent: Array<{ id: string }> }).recent.map((r) => r.id)).toContain('old-paused')
  })

  test('a download a program leaves to the person (mode "ask") is the person’s: Yakala’s window builds it as "app"', async () => {
    // Otherwise the limits for programs would refuse what the person saw and confirmed.
    expect((await local('download', { request: { url, kind: 'file', filename: 'Kurulum.exe' }, mode: 'ask' })).json()).toEqual({ ok: true, action: 'opened' })
    expect(rec.intents.at(-1)).toMatchObject({ type: 'add', source: 'app' })
    expect(manager.addCalls).toHaveLength(0)
  })

  test('ping proves the app has this user’s key, without showing it; the proof is useless without the key', async () => {
    // Another Windows user's Yakala, or anything listening on these ports, must never be shown the key.
    const nonce = 'ab'.repeat(16)
    const res = (await program('ping', { nonce }, null)).json() as { proof?: string }
    // Of the port it listens on and the nonce: a proof passed on from another port is none there (tests/api/key-proof.test.ts).
    expect(res.proof).toBe(createHmac('sha256', KEY).update(`yakala-key-proof:${server.port}:${nonce}`).digest('hex'))
    expect(res.proof).toBe(keyProof(KEY, server.port, nonce))
    expect(JSON.stringify(res)).not.toContain(KEY)
    expect((await program('ping', {}, null)).json()).not.toHaveProperty('proof')
    for (const bad of ['short', 'x'.repeat(40), 42]) expect((await program('ping', { nonce: bad }, null)).status, String(bad)).toBe(400)
  })

  test('a blank folder is no folder (also without the key), and a folder Yakala may not look at is not called missing', async () => {
    for (const outputDir of ['', '   ']) {
      expect((await program('download', { request: { url, outputDir } }, null, TOOL)).status, JSON.stringify(outputDir)).toBe(200)
    }
    expect((await program('download', { request: { url, outputDir: 42 } }, null, TOOL)).json()).toMatchObject({ error: { code: 'bad-request', message: 'Invalid request.outputDir: expected a string' } })
  })

  test('download: a video of a playlist is not taken for the list’s page (every entry inherits it as pageUrl)', async () => {
    const file = join(dir, 'Video 2.mp4')
    writeFileSync(file, 'x')
    const page = 'https://www.youtube.com/watch?v=X&list=Y'
    const entry = { ...makeItem({ url: 'https://www.youtube.com/watch?v=2', pageUrl: page, qualityId: 'compat-best', source: 'api', playlist: { id: 'Y', title: 'Liste', index: 2, count: 3 } }, 'entry-2', 'completed'), outputDir: dir, filePath: file }
    entry.progress = { downloadedBytes: 1, totalBytes: 1, percent: 100 }
    manager.items = [entry]
    expect((await local('download', { request: { url: page, qualityId: 'compat-best', outputDir: dir } })).json()).toMatchObject({ items: [{ id: 'item-1', duplicate: false }] })
  })

  test('download: not even with the key into a folder Windows starts programs from, however the path gets there', async () => {
    // An AI connection acts on what an assistant was told, and a page can tell an assistant things.
    const startup = join(dir, 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup')
    const below = join(startup, 'Videolar')
    const allUsers = join(dir, 'ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'StartUp')
    const word = join(dir, 'AppData', 'Roaming', 'Microsoft', 'Word', 'STARTUP')
    const excel = join(dir, 'AppData', 'Roaming', 'Microsoft', 'Excel', 'XLSTART')
    for (const d of [below, allUsers, word, excel]) mkdirSync(d, { recursive: true })
    // A link elsewhere that leads there: what counts is where the files would really land.
    const detour = join(dir, 'Kurgu')
    symlinkSync(startup, detour, 'junction')
    for (const outputDir of [startup, `${startup}\\`, startup.toUpperCase(), startup.replace(/\\/g, '/'), below, allUsers, word, excel, detour, join(detour, 'Videolar')]) {
      const res = await local('download', { request: { url, outputDir } })
      expect(res.status, outputDir).toBe(400)
      expect(res.json(), outputDir).toEqual({ ok: false, error: { code: 'bad-request', message: 'Invalid request.outputDir: Windows starts what is in this folder: downloads cannot go there' } })
    }
    expect(manager.addCalls).toHaveLength(0)

    // Names that only look similar are ordinary folders.
    for (const name of ['Startup', 'My Startup Videos', join('Start Menu', 'Programs'), join('Start Menu', 'Programs', 'Startup videos')]) {
      const outputDir = join(dir, 'ok', name)
      mkdirSync(outputDir, { recursive: true })
      expect((await local('download', { request: { url: `${url}&f=${encodeURIComponent(name)}`, outputDir } })).status, name).toBe(200)
    }
    expect(isAutoStartFolder('C:\\Users\\x\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup')).toBe(true)
    expect(isAutoStartFolder('D:\\Startup\\Videos')).toBe(false)
  })

  test('download: whoever says it is the extension cannot choose the folder, with or without an Origin', async () => {
    await local('download', { request: { url, outputDir: dir } }, 'extension/1.0.0')
    await call('download', { request: { url: `${url}&t=1`, outputDir: dir } })
    expect(manager.addCalls.map((c) => c[0])).toEqual([
      { url, source: 'extension' },
      { url: `${url}&t=1`, source: 'extension' }
    ])
  })

  test('download: what is already downloaded (same link, quality and folder, file still there) is answered, not downloaded again', async () => {
    const file = join(dir, 'Video.mp4')
    writeFileSync(file, 'x')
    const done = (id: string, patch: Partial<DownloadRequest> = {}, outputDir = dir, filePath = file): ReturnType<typeof makeItem> => ({
      ...makeItem({ url, qualityId: 'compat-best', source: 'api', ...patch }, id, 'completed'),
      title: 'Video',
      outputDir,
      filePath
    })
    manager.items = [done('have')]
    const ask = (request: Record<string, unknown>, client?: string): ReturnType<typeof raw> => local('download', { request: { url, qualityId: 'compat-best', outputDir: dir, ...request } }, client)

    expect((await ask({})).json()).toEqual({ ok: true, action: 'queued', items: [{ id: 'have', title: 'Video', status: 'completed', duplicate: true }] })
    // The folder is compared the way Windows does: case and a trailing separator do not matter.
    expect((await ask({ outputDir: `${dir.toUpperCase()}\\` })).json()).toMatchObject({ items: [{ id: 'have', duplicate: true }] })
    expect(manager.addCalls).toHaveLength(0)

    // The manager stores the address the site reports and keeps the asked one as pageUrl.
    manager.items = [done('have', { url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw&canonical=1', pageUrl: url })]
    expect((await ask({})).json()).toMatchObject({ items: [{ id: 'have', duplicate: true }] })
    // Yakala's own download folder when the request names none.
    settings.update({ downloadDir: dir })
    expect((await local('download', { request: { url, qualityId: 'compat-best' } })).json()).toMatchObject({ items: [{ id: 'have', duplicate: true }] })
    expect(manager.addCalls).toHaveLength(0)

    // Anything else is a new download: another quality, folder or link, a file that is gone, an
    // unfinished item (the manager's own duplicate guard decides there), no quality, the extension.
    manager.items = [done('have')]
    const other = mkdtempSync(join(tmpdir(), 'yakala-api-other-'))
    try {
      const fresh: Array<() => Promise<unknown>> = [
        () => ask({ qualityId: 'best' }),
        () => ask({ outputDir: other }),
        () => ask({ url: `${url}&t=5` }),
        () => local('download', { request: { url, outputDir: dir } }),
        () => ask({}, 'extension/1.0.0')
      ]
      for (const [n, make] of fresh.entries()) {
        await make()
        expect(manager.addCalls, `case ${n}`).toHaveLength(n + 1)
      }
      manager.items = [done('gone', {}, dir, join(dir, 'Deleted.mp4')), { ...done('running'), status: 'downloading' }]
      const before = manager.addCalls.length
      await ask({})
      expect(manager.addCalls).toHaveLength(before + 1)
    } finally {
      rmSync(other, { recursive: true, force: true })
    }
  })

  test('download: "already downloaded" also for a link that is a file, for a folder spelled another way, and only while the file is unchanged', async () => {
    const file = join(dir, 'Klip.mp4')
    writeFileSync(file, 'x'.repeat(1000))
    const finished = (patch: Partial<DownloadRequest>, outputDir: string, kind: 'media' | 'file' = 'media'): ReturnType<typeof makeItem> => {
      const it = { ...makeItem({ url, source: 'api', ...patch }, 'have', 'completed'), title: 'Klip', outputDir, filePath: file, kind }
      it.progress = { downloadedBytes: 1000, totalBytes: 1000, percent: 100 }
      return it
    }
    const ask = (outputDir: string): ReturnType<typeof raw> => local('download', { request: { url, qualityId: 'compat-best', outputDir } })

    // A direct file is stored with the quality "file"; the bridge asks with its default quality.
    manager.items = [finished({ qualityId: 'file', kind: 'file' }, dir, 'file')]
    expect((await ask(dir)).json()).toMatchObject({ items: [{ id: 'have', duplicate: true }] })

    // Saved by 1.0.3 with another spelling of the same folder: still the same folder.
    mkdirSync(join(dir, 'sub'))
    for (const stored of [dir.replace(/\\/g, '/'), `${dir}\\.`, `${dir}\\sub\\..`, dir.replace(/\\/g, '\\\\')]) {
      manager.items = [finished({ qualityId: 'compat-best' }, stored)]
      expect((await ask(dir)).json(), stored).toMatchObject({ items: [{ id: 'have', duplicate: true }] })
    }
    expect(manager.addCalls).toHaveLength(0)

    // The file was replaced since (another size): it is not the download any more.
    manager.items = [finished({ qualityId: 'compat-best' }, dir)]
    writeFileSync(file, 'a different file')
    expect((await ask(dir)).json()).toMatchObject({ items: [{ id: 'item-1', duplicate: false }] })
    expect(manager.addCalls).toHaveLength(1)
  })

  test('download with mode "reuse": only what is downloaded already is answered; nothing is queued and no window opens', async () => {
    const file = join(dir, 'Video.mp4')
    writeFileSync(file, 'x')
    // "Always ask" opens Yakala's window for a request without a quality: never in this mode.
    settings.update({ defaultQuality: 'ask' })
    const reuse = (request: Record<string, unknown>): ReturnType<typeof raw> => local('download', { request: { url, outputDir: dir, ...request }, mode: 'reuse' })
    // The user's own download of the link, from Yakala's window, is never the answer, and stays hidden.
    manager.items = [{ ...makeItem({ url, qualityId: 'compat-best', source: 'app' }, 'users', 'completed'), title: 'Video', outputDir: dir, filePath: file }]
    expect((await reuse({ qualityId: 'compat-best' })).json()).toEqual({ ok: true, action: 'none' })
    expect((await local('items', { ids: ['users'] })).json()).toMatchObject({ items: [], missing: ['users'] })
    // The AI app's own earlier download of it is.
    manager.items = [{ ...makeItem({ url, qualityId: 'compat-best', source: 'api' }, 'have', 'completed'), title: 'Video', outputDir: dir, filePath: file }]
    expect((await reuse({ qualityId: 'compat-best' })).json()).toEqual({ ok: true, action: 'queued', items: [{ id: 'have', title: 'Video', status: 'completed', duplicate: true }] })
    expect((await local('items', { ids: ['have'] })).json()).toMatchObject({ items: [{ id: 'have', filePath: file }], missing: [] })
    // Another quality or link, or no quality at all: nothing to hand over, and nothing else happens.
    for (const other of [{ qualityId: 'best' }, { qualityId: 'compat-best', url: `${url}&t=5` }, {}]) {
      expect((await reuse(other)).json(), JSON.stringify(other)).toEqual({ ok: true, action: 'none' })
    }
    // A file that is gone, or was changed since, is no finished download any more.
    manager.items[0].progress = { downloadedBytes: 1, totalBytes: 1 }
    writeFileSync(file, 'changed')
    expect((await reuse({ qualityId: 'compat-best' })).json()).toEqual({ ok: true, action: 'none' })
    rmSync(file)
    expect((await reuse({ qualityId: 'compat-best' })).json()).toEqual({ ok: true, action: 'none' })
    expect(manager.addCalls).toHaveLength(0)
    expect(rec.intents).toHaveLength(0)

    // Only for a program with the key: the extension may not ask, nor may a program without the key.
    const ext = await call('download', { request: { url, qualityId: 'compat-best' }, mode: 'reuse' })
    expect(ext.status).toBe(403)
    expect(ext.json()).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    const keyless = await program('download', { request: { url, qualityId: 'compat-best' }, mode: 'reuse' }, null, TOOL)
    expect(keyless.status).toBe(403)
    expect(keyless.json()).toMatchObject({ ok: false, error: { code: 'key-required' } })
    // A folder a download would be refused for is no place where anything finished: "none", never the 400 a
    // download gets, so that a question that changes nothing cannot tell which folders exist.
    const startup = join(dir, 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup')
    mkdirSync(startup, { recursive: true })
    for (const outputDir of [join(dir, 'yok'), startup, file]) {
      const res = await reuse({ qualityId: 'compat-best', outputDir })
      expect(res.status, outputDir).toBe(200)
      expect(res.json(), outputDir).toEqual({ ok: true, action: 'none' })
    }
    // Syntax is still refused as usual: it tells nothing about the disk.
    expect((await reuse({ qualityId: 'compat-best', outputDir: '\\\\nas\\share' })).status).toBe(400)
    // A download is still told why its folder cannot be used.
    const missing = await local('download', { request: { url, qualityId: 'compat-best', outputDir: join(dir, 'yok') } })
    expect(missing.status).toBe(400)
    expect(missing.json()).toMatchObject({ ok: false, error: { code: 'bad-request', message: 'Invalid request.outputDir: the folder does not exist' } })
    expect(manager.addCalls).toHaveLength(0)
  })

  test('"the same link" is the link that was asked, never the page a download of the user\'s was started on', async () => {
    const video = join(dir, 'Video A.mp4')
    writeFileSync(video, 'x')
    const channel = 'https://www.youtube.com/@Kanal/videos'
    settings.update({ downloadDir: dir })
    const done = (id: string, request: DownloadRequest, filePath = video, kind: 'media' | 'file' = 'media'): ReturnType<typeof makeItem> => ({
      ...makeItem(request, id, 'completed'),
      title: id,
      outputDir: dir,
      filePath,
      kind
    })
    // Saved with the extension while on the channel page (pageUrl is the tab), and a browser download
    // handed over from a download page (pageUrl is the referrer).
    const klip = join(dir, 'klip.mp4')
    writeFileSync(klip, 'y')
    manager.items = [
      done('from-channel', { url: 'https://www.youtube.com/watch?v=A', pageUrl: channel, qualityId: 'compat-best', source: 'extension' }),
      done('handed-off', { url: 'https://cdn.example/klip.mp4', pageUrl: 'https://example.com/indir', qualityId: 'file', kind: 'file', source: 'extension' }, klip, 'file')
    ]
    for (const asked of [channel, 'https://example.com/indir']) {
      expect((await local('download', { request: { url: asked, qualityId: 'compat-best' }, mode: 'reuse' })).json(), asked).toEqual({ ok: true, action: 'none' })
    }
    // Asked to download the channel page itself, Yakala starts a download of it (which the bridge never
    // asks for: it refuses a channel after reading the page) instead of answering with video A …
    expect((await local('download', { request: { url: channel, qualityId: 'compat-best' } })).json()).toMatchObject({ items: [{ id: 'item-1', duplicate: false }] })
    // … and video A stays hidden from the AI connection.
    expect((await local('items', { ids: ['from-channel', 'handed-off'] })).json()).toMatchObject({ items: [], missing: ['from-channel', 'handed-off'] })
    // Not even by their own links: the user's downloads are never answered this way.
    expect((await local('download', { request: { url: 'https://www.youtube.com/watch?v=A', qualityId: 'compat-best' }, mode: 'reuse' })).json()).toEqual({ ok: true, action: 'none' })
    expect((await local('download', { request: { url: 'https://cdn.example/klip.mp4', qualityId: 'compat-best' }, mode: 'reuse' })).json()).toEqual({ ok: true, action: 'none' })
    // A program's own download keeps the link it asked for in pageUrl when the site reported another address.
    manager.items = [done('mine', { url: 'https://www.youtube.com/watch?v=B&feature=share', pageUrl: 'https://youtu.be/B', qualityId: 'compat-best', source: 'api' })]
    expect((await local('download', { request: { url: 'https://youtu.be/B', qualityId: 'compat-best' }, mode: 'reuse' })).json()).toMatchObject({ items: [{ id: 'mine', duplicate: true }] })
    // A video of a playlist only by its own link, never by the list's page, also for a program's own list.
    manager.items = [
      done('entry', { url: 'https://www.youtube.com/watch?v=C', pageUrl: 'https://www.youtube.com/playlist?list=PL1', playlist: { id: 'PL1', title: 'Liste', index: 1, count: 2 }, qualityId: 'compat-best', source: 'api' })
    ]
    expect((await local('download', { request: { url: 'https://www.youtube.com/playlist?list=PL1', qualityId: 'compat-best' }, mode: 'reuse' })).json()).toEqual({ ok: true, action: 'none' })
  })

  test('only a media file is ever answered as "already downloaded": not a document a program saved with 1.0.3', async () => {
    settings.update({ downloadDir: dir })
    const files = ['Kurulum.exe', 'Arşiv.zip', 'Rapor.pdf', 'kısayol.url'].map((name) => join(dir, name))
    for (const f of files) writeFileSync(f, 'x')
    for (const filePath of files) {
      const link = `https://cdn.example/${encodeURIComponent(filePath.split(/[\\\\/]/).pop() ?? '')}`
      manager.items = [{ ...makeItem({ url: link, qualityId: 'file', kind: 'file', source: 'api' }, 'own', 'completed'), outputDir: dir, filePath, kind: 'file' }]
      expect((await local('download', { request: { url: link, qualityId: 'compat-best' }, mode: 'reuse' })).json(), filePath).toEqual({ ok: true, action: 'none' })
      // Asked to download it, Yakala starts a new download (which the engine then refuses for a program).
      expect((await local('download', { request: { url: link, qualityId: 'compat-best' } })).json(), filePath).toMatchObject({ items: [{ duplicate: false }] })
    }
  })

  test('"the same folder" is the folder where Windows finds it, on both sides: a link and the folder it leads to are one', async () => {
    const real = join(dir, 'Kurgu')
    const link = join(dir, 'Kısayol')
    mkdirSync(real)
    symlinkSync(real, link, 'junction')
    const file = join(real, 'Video.mp4')
    writeFileSync(file, 'x')
    const done = (id: string, outputDir: string, source: DownloadRequest['source']): ReturnType<typeof makeItem> => ({
      ...makeItem({ url, qualityId: 'compat-best', source }, id, 'completed'),
      outputDir,
      filePath: file
    })
    // The AI app's download without a folder: in Yakala's own, written as the settings write it (the link). Asked
    // again naming the link or the real folder (stored resolved).
    settings.update({ downloadDir: link })
    manager.items = [done('in-own', link, 'api')]
    expect((await local('download', { request: { url, qualityId: 'compat-best', outputDir: link }, mode: 'reuse' })).json()).toMatchObject({ items: [{ id: 'in-own', duplicate: true }] })
    expect((await local('download', { request: { url, qualityId: 'compat-best', outputDir: real }, mode: 'reuse' })).json()).toMatchObject({ items: [{ id: 'in-own', duplicate: true }] })
    // The AI app's download into the link it named, stored resolved; asked again without a folder (Yakala's own, the link).
    manager.items = [done('assistants', realpathSync.native(real), 'api')]
    expect((await local('download', { request: { url, qualityId: 'compat-best' }, mode: 'reuse' })).json()).toMatchObject({ items: [{ id: 'assistants', duplicate: true }] })
    // Another folder is another folder.
    const other = join(dir, 'Başka')
    mkdirSync(other)
    expect((await local('download', { request: { url, qualityId: 'compat-best', outputDir: other }, mode: 'reuse' })).json()).toEqual({ ok: true, action: 'none' })
  })

  test('a program without the key is the extension; one with the key sends no pageUrl; nothing either of them queued can be planted as an answer', async () => {
    const clip = join(dir, 'clip.mp4')
    writeFileSync(clip, 'x')
    settings.update({ downloadDir: dir })
    const article = 'https://news.example/article'
    // Another extension that strips its Origin (no key), and a program with the key.
    await program('download', { request: { url: 'https://cdn.example/clip.mp4', kind: 'file', pageUrl: article, title: 'Haber videosu' } }, null, TOOL)
    await local('download', { request: { url: 'https://cdn.example/clip2.mp4', kind: 'file', pageUrl: article } }, TOOL)
    expect(manager.addCalls.map((c) => [c[0].source, c[0].pageUrl])).toEqual([
      ['extension', article],
      ['api', undefined]
    ])
    // What either of them made, finished in Yakala's own folder, is no answer for the article; and the AI
    // connection does not see what the one without the key queued.
    manager.items = [
      { ...makeItem({ url: 'https://cdn.example/clip.mp4', kind: 'file', qualityId: 'file', pageUrl: article, source: 'extension' }, 'keyless', 'completed'), outputDir: dir, filePath: clip, kind: 'file' },
      { ...makeItem({ url: 'https://cdn.example/clip2.mp4', kind: 'file', qualityId: 'file', source: 'api' }, 'keyed', 'completed'), outputDir: dir, filePath: clip, kind: 'file' }
    ]
    expect((await local('download', { request: { url: article, qualityId: 'compat-best' }, mode: 'reuse' })).json()).toEqual({ ok: true, action: 'none' })
    expect((await local('items', { ids: ['keyless', 'keyed'] })).json()).toMatchObject({ items: [{ id: 'keyed' }], missing: ['keyless'] })
    expect(((await local('status', {})).json() as { recent: Array<{ id: string }> }).recent.map((r) => r.id)).toEqual(['keyed'])
    // The extension's page is kept, as it always was: it is the page the user was on.
    await call('download', { request: { url: 'https://www.youtube.com/watch?v=A', pageUrl: 'https://www.youtube.com/', qualityId: 'best' } })
    expect(manager.addCalls.at(-1)?.[0]).toMatchObject({ pageUrl: 'https://www.youtube.com/', source: 'extension' })
  })

  test('a folder named through a link is queued where Windows really finds it, Yakala\'s own folder too: a link changed later cannot move it', async () => {
    const real = join(dir, 'Kurgu')
    const link = join(dir, 'Kısayol')
    mkdirSync(real)
    symlinkSync(real, link, 'junction')
    settings.update({ downloadDir: link })
    await local('download', { request: { url, qualityId: 'compat-best', outputDir: real } })
    await local('download', { request: { url: `${url}&t=1`, qualityId: 'compat-best', outputDir: link } })
    expect(manager.addCalls.map((c) => c[0].outputDir)).toEqual([realpathSync.native(real), realpathSync.native(real)])
    // Any other folder is queued where Windows really finds it.
    const other = join(dir, 'Başka')
    mkdirSync(other)
    await local('download', { request: { url: `${url}&t=2`, qualityId: 'compat-best', outputDir: other } })
    expect(manager.addCalls.at(-1)?.[0].outputDir).toBe(realpathSync.native(other))
  })

  test('a download whose file was marked missing (its drive came later) but is there, unchanged: handed over, and the mark refreshed', async () => {
    const file = join(dir, 'Video.mp4')
    writeFileSync(file, 'x')
    let refreshed = 0
    const asked: Array<string[] | undefined> = []
    // Later than the answer would come if it did not wait: only an awaited refresh has run by then.
    manager.refreshFiles = async (ids) => {
      asked.push(ids)
      await new Promise((r) => setTimeout(r, 100))
      refreshed++
      delete manager.items[0].fileMissing
    }
    manager.items = [{ ...makeItem({ url, qualityId: 'compat-best', source: 'api' }, 'have', 'completed'), outputDir: dir, filePath: file, fileMissing: true }]
    expect((await local('download', { request: { url, qualityId: 'compat-best', outputDir: dir }, mode: 'reuse' })).json()).toMatchObject({ items: [{ id: 'have', duplicate: true }] })
    expect(refreshed).toBe(1)
    // Only this download is looked at again: a file on a share that is offline can take each look many seconds.
    expect(asked).toEqual([['have']])
    const after = (await local('items', { ids: ['have'] })).json()
    expect(after).toMatchObject({ items: [{ id: 'have', filePath: file }] })
    expect(JSON.stringify(after)).not.toContain('fileMissing')
    // Not looked at again for a download whose mark is right.
    await local('download', { request: { url, qualityId: 'compat-best', outputDir: dir }, mode: 'reuse' })
    expect(refreshed).toBe(1)
  })

  test('items: the state of the given downloads; the file path only once the download is complete', async () => {
    const req = (u: string): DownloadRequest => ({ url: u, source: 'api', cookies: [cookie], headers: { Authorization: 'Bearer hidden' } })
    manager.items = [
      { ...makeItem(req(`https://a.example${TOKEN_PATH}`), 'done', 'completed'), title: 'Bitti', filePath: 'D:\\Kurgu\\Bitti.mp4', outputDir: 'D:\\Kurgu', qualityLabel: '1080p', qualityDetail: 'H.264 · AAC', site: 'YouTube', duration: 19 },
      { ...makeItem(req('https://b.example/v'), 'running', 'downloading'), filePath: 'D:\\Kurgu\\Yarim.mp4', progress: { downloadedBytes: 50, totalBytes: 200, percent: 25, speed: 10, eta: 15 } },
      { ...makeItem(req('https://c.example/v'), 'broken', 'failed'), error: { code: 'drm', message: 'This video is DRM protected', detail: 'stderr line with a path' } },
      { ...makeItem(req('https://d.example/v'), 'gone', 'completed'), filePath: 'D:\\Kurgu\\Silindi.mp4', fileMissing: true },
      { ...makeItem(req('https://e.example/v'), 'lacking', 'completed'), filePath: 'D:\\Kurgu\\Eksik.mp4', missingPieces: 2 },
      // What an earlier download of the same row lacked says nothing about this one.
      { ...makeItem(req('https://f.example/v'), 'again', 'paused'), missingPieces: 2 }
    ]
    const res = await local('items', { ids: ['done', 'running', 'broken', 'gone', 'lacking', 'again', 'nope', 'done'] })
    expect(res.status).toBe(200)
    expect(res.json()).toEqual({
      ok: true,
      items: [
        { id: 'done', title: 'Bitti', status: 'completed', kind: 'media', outputDir: 'D:\\Kurgu', filePath: 'D:\\Kurgu\\Bitti.mp4', site: 'YouTube', duration: 19, qualityLabel: '1080p', qualityDetail: 'H.264 · AAC', downloadedBytes: 0 },
        { id: 'running', title: 'Untitled', status: 'downloading', kind: 'media', outputDir: 'C:\\Users\\test\\Downloads\\Yakala', percent: 25, speed: 10, eta: 15, downloadedBytes: 50, totalBytes: 200 },
        { id: 'broken', title: 'Untitled', status: 'failed', kind: 'media', outputDir: 'C:\\Users\\test\\Downloads\\Yakala', downloadedBytes: 0, error: { code: 'drm', message: 'This video is DRM protected' } },
        { id: 'gone', title: 'Untitled', status: 'completed', kind: 'media', outputDir: 'C:\\Users\\test\\Downloads\\Yakala', filePath: 'D:\\Kurgu\\Silindi.mp4', fileMissing: true, downloadedBytes: 0 },
        { id: 'lacking', title: 'Untitled', status: 'completed', kind: 'media', outputDir: 'C:\\Users\\test\\Downloads\\Yakala', filePath: 'D:\\Kurgu\\Eksik.mp4', missingPieces: 2, downloadedBytes: 0 },
        { id: 'again', title: 'Untitled', status: 'paused', kind: 'media', outputDir: 'C:\\Users\\test\\Downloads\\Yakala', downloadedBytes: 0 }
      ],
      missing: ['nope']
    })
    // Not the request: no URLs, headers or cookies of the download leave through this endpoint.
    for (const secret of [SECRET, TOKEN_PATH, 'Bearer hidden', 'stderr line']) expect(res.text).not.toContain(secret)
    expect(rec.seen).toHaveLength(0)
  })

  test('items is refused to the extension: file paths never go to the browser side', async () => {
    manager.items = [{ ...makeItem({ url, source: 'api' }, 'done', 'completed'), filePath: 'D:\\Kurgu\\Bitti.mp4' }]
    for (const res of [await call('items', { ids: ['done'] }), await local('items', { ids: ['done'] }, 'extension/1.0.0')]) {
      expect(res.status).toBe(403)
      expect(res.json()).toEqual({ ok: false, error: { code: 'forbidden', message: 'File paths need the local key (X-Yakala-Token)' } })
      expect(res.text).not.toContain('Kurgu')
    }
  })

  test('items validates its ids', async () => {
    for (const ids of [undefined, [], 'done', [1], [''], [null], ['a\u0000b'], ['x'.repeat(101)], Array.from({ length: 51 }, (_, i) => `id-${i}`)]) {
      const res = await local('items', { ids })
      expect(res.status, JSON.stringify(ids)?.slice(0, 40)).toBe(400)
      expect(res.json()).toMatchObject({ ok: false, error: { code: 'bad-request', message: expect.stringMatching(/^Invalid ids/) } })
    }
    expect((await local('items', { ids: Array.from({ length: 50 }, (_, i) => `id-${i}`) })).status).toBe(200)
  })
})

describe('privacy of logs', () => {
  beforeEach(() => boot())

  test('logs carry endpoint, status and host only — never cookies, header values or URL paths', async () => {
    const url = `https://media.example.com${TOKEN_PATH}?token=TOPSECRETTOKEN`
    await call('probe', {
      request: { url, cookies: [cookie], headers: { Authorization: 'Bearer HEADERSECRET', Referer: 'https://ref.example/r' } }
    })
    await call('download', { request: { url, qualityId: 'best', cookies: [cookie] } })
    await call('open', { request: { url, cookies: [cookie] } })
    await call('probe', { request: { url: 'javascript:void(0)', cookies: [cookie] } }) // 400
    await call('ping', {}, { headers: { Origin: 'https://evil.example' } }) // 403
    const all = log.lines.join('\n')
    expect(all).toContain('probe 200 media.example.com')
    expect(all).toContain('download 200 media.example.com')
    for (const secret of [SECRET, 'TOPSECRETTOKEN', TOKEN_PATH, 'HEADERSECRET', 'ref.example', 'evil.example']) {
      expect(all).not.toContain(secret)
    }
  })
})

describe('ports & lifecycle', () => {
  test('until the saved list is loaded every endpoint but ping waits, so nothing known is downloaded again', async () => {
    // Seen with the packaged app: the AI connection started Yakala, its download arrived 20 ms
    // before the list was loaded, and the video was downloaded a fourth time.
    let loaded!: () => void
    const ready = new Promise<void>((done) => (loaded = done))
    manager = fakeManager()
    const port = await freePortWindow()
    server = await startApiServer({
      manager,
      settings: fakeSettings({ apiPort: port }),
      log: recordingLogger(),
      appVersion: '1',
      localToken: KEY,
      allowedOrigins: [...EXTENSION_ORIGINS],
      ready,
      emitIntent: () => {},
      onExtensionSeen: () => {}
    })
    expect((await call('ping', {})).status).toBe(200)
    const answers: string[] = []
    const pending = [call('status', {}), call('download', { request: { url: 'https://example.com/a.mp4' } })].map((p, i) => p.then(() => void answers.push(['status', 'download'][i])))
    await new Promise((r) => setTimeout(r, 300))
    expect(answers).toEqual([])
    expect(manager.addCalls).toHaveLength(0)
    loaded()
    await Promise.all(pending)
    expect(answers.sort()).toEqual(['download', 'status'])
    expect(manager.addCalls).toHaveLength(1)
  })

  test('a link that is too long says so', async () => {
    await boot()
    const res = await call('download', { request: { url: `https://example.com/${'a'.repeat(16_400)}` } })
    expect(res.json()).toEqual({ ok: false, error: { code: 'bad-request', message: 'Invalid request.url: longer than 16384 characters' } })
  })

  test('candidatePorts: the default window is exactly what the extension scans', () => {
    expect(candidatePorts(API_PORT_DEFAULT)).toEqual(Array.from({ length: API_PORT_RANGE }, (_, i) => API_PORT_DEFAULT + i))
    expect(candidatePorts(API_PORT_DEFAULT + 7)).toEqual([47828, 47829, 47830])
    expect(candidatePorts(50_000)).toHaveLength(API_PORT_RANGE)
    expect(candidatePorts(65_530)).toEqual([65530, 65531, 65532, 65533, 65534, 65535])
    expect(candidatePorts(Number.NaN)[0]).toBe(API_PORT_DEFAULT)
  })

  test('falls back to the next port when the configured one is taken', async () => {
    const port = await freePortWindow()
    const blockers = [await occupy(port), await occupy(port + 1)]
    try {
      manager = fakeManager()
      server = await startApiServer({
        manager,
        settings: fakeSettings({ apiPort: port }),
        log: recordingLogger(),
        appVersion: '1',
        localToken: KEY,
        allowedOrigins: [...EXTENSION_ORIGINS],
        emitIntent: () => {},
        onExtensionSeen: () => {}
      })
      expect(server.port).toBe(port + 2)
      const res = await call('ping', {})
      expect(res.status).toBe(200)
      // the Host check uses the port actually bound, not the configured one
      expect((await call('ping', {}, { headers: { Host: `127.0.0.1:${port}` } })).status).toBe(403)
    } finally {
      await Promise.all(blockers.map((b) => new Promise((r) => b.close(r))))
    }
  })

  test('throws a clear error when the whole window is taken', async () => {
    const port = await freePortWindow()
    const blockers = await Promise.all(Array.from({ length: API_PORT_RANGE }, (_, i) => occupy(port + i)))
    try {
      await expect(
        startApiServer({
          manager: fakeManager(),
          settings: fakeSettings({ apiPort: port }),
          log: recordingLogger(),
          appVersion: '1',
          localToken: KEY,
          allowedOrigins: [...EXTENSION_ORIGINS],
          emitIntent: () => {},
          onExtensionSeen: () => {}
        })
      ).rejects.toThrow(/No free port/)
    } finally {
      await Promise.all(blockers.map((b) => new Promise((r) => b.close(r))))
    }
  })

  test('close() frees the port (also with keep-alive connections) and is idempotent', async () => {
    await boot()
    const port = server.port
    await call('ping', {})
    await Promise.all([server.close(), server.close()])
    const again = await occupy(port)
    await new Promise((r) => again.close(r))
  })
})

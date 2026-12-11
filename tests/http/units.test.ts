import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import {
  chooseFileName,
  fileNameFromUrl,
  manifestKind,
  parseContentDisposition,
  repairLatin1,
  sniffBody
} from '../../src/main/engine/http/filename'
import { buildBaseHeaders, cookieHeaderFor, DEFAULT_USER_AGENT } from '../../src/main/engine/http/headers'
import { bytesBefore, classifyError, classifyStatus, parseContentRange, parseRetryAfter, strongEtag } from '../../src/main/engine/http/net'
import {
  confirmedBytes,
  connectionCount,
  pendingRanges,
  restoreSegments,
  splitEqual
} from '../../src/main/engine/http/segments'
import { SpeedMeter } from '../../src/main/engine/http/speed'
import { parseHttpState } from '../../src/main/engine/http/state'
import type { CookieRecord } from '../../src/shared/types'

const MiB = 1024 * 1024

describe('Content-Disposition', () => {
  it('decodes RFC 5987 filename* with Turkish characters', () => {
    expect(parseContentDisposition("attachment; filename*=UTF-8''%C5%9Eark%C4%B1%20%C4%9F%C3%BC%C5%9F.mp4")).toBe('Şarkı ğüş.mp4')
  })
  it('prefers filename* over filename', () => {
    expect(parseContentDisposition(`attachment; filename="fallback.mp4"; filename*=utf-8''%C4%B0stanbul.mp4`)).toBe('İstanbul.mp4')
  })
  it('handles quoted names with ; and escapes', () => {
    expect(parseContentDisposition('attachment; filename="a;b \\"c\\".zip"')).toBe('a;b "c".zip')
  })
  it('repairs raw UTF-8 bytes that arrived as latin1', () => {
    const raw = Buffer.from('attachment; filename="Çağrı öğün.pdf"', 'utf8').toString('latin1')
    expect(parseContentDisposition(raw)).toBe('Çağrı öğün.pdf')
    expect(repairLatin1('plain ascii')).toBe('plain ascii')
  })
  it('decodes percent-encoded UTF-8 inside a plain filename', () => {
    expect(parseContentDisposition('attachment; filename="%C3%BC%C3%A7.mp3"')).toBe('üç.mp3')
  })
  it('supports ISO-8859-1 ext values and RFC 2231 continuations', () => {
    expect(parseContentDisposition("attachment; filename*=iso-8859-1'en'%E9t%E9.txt")).toBe('été.txt')
    expect(parseContentDisposition("attachment; filename*0*=UTF-8''%C5%9Eark; filename*1*=%C4%B1.mp4")).toBe('Şarkı.mp4')
    // RFC 2231: a continuation without the trailing '*' is literal text, not percent-encoding.
    expect(parseContentDisposition("attachment; filename*0*=UTF-8''%C5%9Eark; filename*1=%41.mp4")).toBe('Şark%41.mp4')
    expect(parseContentDisposition('attachment; filename*0="part1"; filename*1="part2.bin"')).toBe('part1part2.bin')
  })
  it('strips directory parts (no path traversal)', () => {
    expect(parseContentDisposition('attachment; filename="../../etc/passwd"')).toBe('passwd')
    expect(parseContentDisposition('attachment; filename="C:\\\\Windows\\\\evil.exe"')).toBe('evil.exe')
  })
  it('returns undefined without a file name', () => {
    expect(parseContentDisposition('attachment')).toBeUndefined()
    expect(parseContentDisposition(undefined)).toBeUndefined()
  })
})

describe('file names', () => {
  it('decodes the last URL segment', () => {
    expect(fileNameFromUrl('https://x.com/a/%C5%9Eark%C4%B1%20bir.mp4?token=1')).toBe('Şarkı bir.mp4')
    expect(fileNameFromUrl('https://x.com/')).toBeUndefined()
  })
  it('chooses disposition → URL → download + MIME ext, sanitized', () => {
    expect(chooseFileName({ url: 'https://x.com/v/clip.mp4' })).toBe('clip.mp4')
    expect(chooseFileName({ url: 'https://x.com/', mime: 'video/mp4' })).toBe('download.mp4')
    expect(chooseFileName({ url: 'https://x.com/get/12345', mime: 'application/zip' })).toBe('12345.zip')
    expect(chooseFileName({ url: 'https://x.com/download.php?id=3', mime: 'video/webm' })).toBe('download.webm')
    expect(chooseFileName({ url: 'https://x.com/a', disposition: 'attachment; filename="bad:name?.mkv"' })).toBe('bad -name.mkv')
    expect(chooseFileName({ url: 'https://x.com/con.txt' })).toBe('_con.txt')
  })
  it('a server cannot disguise a program with a bidi override ("Fatura\\u202Efdp.exe" shows as "Faturaexe.pdf")', () => {
    expect(chooseFileName({ url: 'https://x.com/a', disposition: "attachment; filename*=UTF-8''Fatura%E2%80%AEfdp.exe" })).toBe('Faturafdp.exe')
    expect(chooseFileName({ url: 'https://x.com/%E2%81%A7Rapor%E2%80%AEcod.scr' })).toBe('Raporcod.scr')
    expect(chooseFileName({ url: 'https://x.com/a', disposition: "attachment; filename*=UTF-8''%C3%96zel%20%D7%A9%D7%9C%D7%95%D7%9D%20%F0%9F%8E%AC.zip" })).toBe('Özel שלום 🎬.zip')
  })
  it('detects manifests by MIME, path and content', () => {
    expect(manifestKind('application/vnd.apple.mpegurl', [])).toBe('hls')
    expect(manifestKind('application/octet-stream', ['https://x/master.m3u8?x=1'])).toBe('hls')
    expect(manifestKind('application/dash+xml', [])).toBe('dash')
    expect(manifestKind('', ['https://x/v.mpd'])).toBe('dash')
    expect(manifestKind('video/mp4', ['https://x/v.mp4'])).toBeUndefined()
    expect(sniffBody(Buffer.from('#EXTM3U\n#EXT-X-VERSION:3'))).toBe('hls')
    expect(sniffBody(Buffer.from('<?xml version="1.0"?>\n<MPD xmlns="urn:mpeg:dash:schema:mpd:2011">'))).toBe('dash')
    expect(sniffBody(Buffer.from('\uFEFF  <!DOCTYPE html><html>'))).toBe('html')
    expect(sniffBody(Buffer.from([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70]))).toBeUndefined()
  })
})

describe('headers and cookies', () => {
  it('builds browser-like headers and drops hop-by-hop / injected ones', () => {
    const h = buildBaseHeaders(
      { Referer: 'https://page.example/', Range: 'bytes=5-', Host: 'evil', 'X-Bad': 'a\r\nInjected: 1', 'Accept-Encoding': 'gzip' },
      'https://ignored.example/'
    )
    expect(h['user-agent']).toBe(DEFAULT_USER_AGENT)
    expect(h['referer']).toBe('https://page.example/')
    expect(h['range']).toBeUndefined()
    expect(h['host']).toBeUndefined()
    expect(h['x-bad']).toBeUndefined()
    expect(h['accept-encoding']).toBe('identity')
    expect(buildBaseHeaders(undefined, 'https://p.example/x')['referer']).toBe('https://p.example/x')
  })

  const now = Date.now()
  const cookie = (c: Partial<CookieRecord>): CookieRecord => ({
    name: 'n',
    value: 'v',
    domain: 'example.com',
    path: '/',
    secure: false,
    httpOnly: false,
    ...c
  })

  it('matches domain, host-only, path, secure and expiry', () => {
    const jar: CookieRecord[] = [
      cookie({ name: 'dom', domain: '.example.com' }),
      cookie({ name: 'host', domain: 'example.com', hostOnly: true }),
      cookie({ name: 'sub', domain: 'cdn.example.com', hostOnly: true }),
      cookie({ name: 'path', path: '/files' }),
      cookie({ name: 'deep', path: '/files/a' }),
      cookie({ name: 'sec', secure: true }),
      cookie({ name: 'old', expirationDate: now / 1000 - 10 }),
      cookie({ name: 'other', domain: 'other.com' }),
      cookie({ name: 'bad', value: 'x;y' })
    ]
    const names = (url: string): string[] =>
      (cookieHeaderFor(new URL(url), jar, now) ?? '')
        .split('; ')
        .filter(Boolean)
        .map((p) => p.split('=')[0])
    expect(names('http://example.com/files/a/b.mp4')).toEqual(['deep', 'path', 'dom', 'host'])
    expect(names('https://cdn.example.com/x')).toEqual(['dom', 'sub', 'sec'])
    expect(names('http://example.com/filesystem')).toEqual(['dom', 'host'])
    expect(names('http://notexample.com/')).toEqual([])
    expect(cookieHeaderFor(new URL('http://example.com/'), [], now)).toBeUndefined()
  })

  it('sends non-ASCII cookie values as UTF-8 bytes and refuses control characters', () => {
    const h = cookieHeaderFor(new URL('http://example.com/'), [cookie({ value: 'çğ€' }), cookie({ name: 'x', value: 'a\nb' })], now)!
    expect(Buffer.from(h, 'latin1').toString('utf8')).toBe('n=çğ€')
  })
})

describe('response helpers', () => {
  it('parses Content-Range', () => {
    expect(parseContentRange('bytes 0-0/1234')).toEqual({ start: 0, end: 0, total: 1234 })
    expect(parseContentRange('bytes 10-19/*')).toEqual({ start: 10, end: 19, total: undefined })
    expect(parseContentRange('bytes */0')).toEqual({ start: -1, end: -1, total: 0 })
    expect(parseContentRange('bytes 5-4/10')).toBeUndefined()
    expect(parseContentRange('items 0-1/2')).toBeUndefined()
  })
  it('bytesBefore: what to skip of an answer that begins early, and nothing of one that is not what it says', () => {
    const at = (range: string | undefined, length?: number): number | undefined =>
      bytesBefore({ ...(range && { 'content-range': range }), ...(length !== undefined && { 'content-length': String(length) }) }, 100, 50)
    expect(at('bytes 100-199/1000', 100)).toBe(0)
    expect(at('bytes 100-199/1000'), 'chunked').toBe(0)
    expect(at('bytes 100-149/*', 50), 'less than asked for').toBe(0)
    expect(at('bytes 60-199/1000', 140)).toBe(40)
    expect(at('bytes 40-199/1000', 160), 'too much to skip').toBeUndefined()
    expect(at('bytes 101-199/1000', 99), 'too late').toBeUndefined()
    expect(at('bytes 60-99/1000', 40), 'ends before it').toBeUndefined()
    expect(at(undefined, 100)).toBeUndefined()
    // The whole file under the range that was asked for, and the right piece under another one.
    expect(at('bytes 100-199/1000', 1000)).toBeUndefined()
    expect(at('bytes 60-199/1000', 100)).toBeUndefined()
    // A script that counts one too few still sends the right bytes.
    expect(at('bytes 100-199/1000', 99)).toBe(0)
  })
  it('parses Retry-After and ETags', () => {
    expect(parseRetryAfter('3')).toBe(3000)
    const now = Date.parse('2026-01-01T00:00:00Z')
    expect(parseRetryAfter('Thu, 01 Jan 2026 00:00:05 GMT', now)).toBe(5000)
    expect(parseRetryAfter('soon')).toBeUndefined()
    expect(strongEtag('W/"abc"')).toBeUndefined()
    expect(strongEtag('"abc"')).toBe('"abc"')
  })
  it('classifies statuses and network errors', () => {
    expect(classifyStatus(404)).toMatchObject({ code: 'not-found', retryable: false })
    expect(classifyStatus(410)).toMatchObject({ code: 'not-found', retryable: false })
    expect(classifyStatus(403)).toMatchObject({ code: 'login-required', retryable: false })
    expect(classifyStatus(401)).toMatchObject({ code: 'login-required', retryable: false })
    expect(classifyStatus(429, 2000)).toMatchObject({ code: 'rate-limited', retryable: true, retryAfterMs: 2000 })
    expect(classifyStatus(503)).toMatchObject({ code: 'network', retryable: true })
    expect(classifyStatus(500)).toMatchObject({ code: 'network', retryable: true })
    expect(classifyStatus(418)).toMatchObject({ code: 'unknown', retryable: false })
    expect(classifyError(Object.assign(new Error('reset'), { code: 'ECONNRESET' }))).toMatchObject({ code: 'network', retryable: true })
    expect(classifyError(Object.assign(new Error('dns'), { code: 'ENOTFOUND' }))).toMatchObject({ code: 'network', retryable: true })
    expect(classifyError(Object.assign(new Error('cert'), { code: 'CERT_HAS_EXPIRED' }))).toMatchObject({ retryable: false })
  })
})

describe('segments', () => {
  it('splits into equal parts that cover the file exactly', () => {
    const segs = splitEqual(10 * MiB + 3, 8)
    expect(segs).toHaveLength(8)
    expect(segs[0].start).toBe(0)
    expect(segs[7].end).toBe(10 * MiB + 2)
    for (let i = 1; i < segs.length; i++) expect(segs[i].start).toBe(segs[i - 1].end + 1)
  })
  it('chooses min(connections, ceil(size / 1 MB)) and one connection below 2 MB', () => {
    const opts = { threshold: 2 * MiB, unit: MiB }
    expect(connectionCount(1.5 * MiB, 8, opts)).toBe(1)
    expect(connectionCount(2 * MiB, 8, opts)).toBe(2)
    expect(connectionCount(5.5 * MiB, 8, opts)).toBe(6)
    expect(connectionCount(500 * MiB, 8, opts)).toBe(8)
    expect(connectionCount(500 * MiB, 32, opts)).toBe(32)
  })
  it('round-trips pending ranges and rejects inconsistent state', () => {
    const segs = splitEqual(4 * MiB, 4)
    segs[0].written = segs[0].end + 1
    segs[1].written = segs[1].start + 1000
    expect(confirmedBytes(segs, 4 * MiB)).toBe(MiB + 1000)
    const pending = pendingRanges(segs)
    expect(pending).toHaveLength(3)
    const restored = restoreSegments(pending, 4 * MiB)!
    expect(restored.map((s) => s.pos)).toEqual(pending.map((p) => p.pos))
    expect(restoreSegments([{ start: 0, end: 10, pos: 0 }, { start: 5, end: 20, pos: 5 }], 100)).toBeUndefined()
    expect(restoreSegments([{ start: 0, end: 200, pos: 0 }], 100)).toBeUndefined()
    expect(restoreSegments('x', 100)).toBeUndefined()
  })
})

describe('speed meter', () => {
  it('averages over the window and decays when stalled', () => {
    const m = new SpeedMeter(3000, 100)
    m.reset(0, 0)
    for (let t = 100; t <= 3000; t += 100) m.update((t / 1000) * 1_000_000, t)
    expect(m.speed(3000)).toBeCloseTo(1_000_000, -4)
    // 3 s without data → speed drops towards zero
    expect(m.speed(6100)!).toBeLessThan(50_000)
    const fresh = new SpeedMeter()
    fresh.reset(0, 0)
    expect(fresh.speed(100)).toBeUndefined()
  })
})

describe('engine state validation', () => {
  const dir = join('C:\\', 'Downloads', 'Yakala')
  const ok = {
    engine: 'http',
    v: 1,
    url: 'https://x/a.mp4',
    finalPath: join(dir, 'a.mp4'),
    partPath: join(dir, 'a.mp4.part'),
    size: 100,
    resumable: true,
    segments: [{ start: 0, end: 99, pos: 10 }],
    downloaded: 10
  }
  it('accepts valid state', () => {
    expect(parseHttpState(ok, dir)).toMatchObject({ size: 100, resumable: true })
  })
  it('rejects paths outside the folder or mismatched part paths', () => {
    expect(parseHttpState({ ...ok, finalPath: join('C:\\', 'Windows', 'a.mp4'), partPath: join('C:\\', 'Windows', 'a.mp4.part') }, dir)).toBeUndefined()
    expect(parseHttpState({ ...ok, partPath: join(dir, 'other.part') }, dir)).toBeUndefined()
    expect(parseHttpState({ ...ok, engine: 'ytdlp' }, dir)).toBeUndefined()
    expect(parseHttpState({ ...ok, size: -1 }, dir)).toBeUndefined()
    expect(parseHttpState(null, dir)).toBeUndefined()
  })
})

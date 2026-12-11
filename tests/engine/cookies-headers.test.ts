import { afterAll, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { cookieLine, sweepCookieFiles, toNetscapeCookies, writeCookieFile } from '../../src/main/engine/ytdlp/cookies'
import { headerArgs, sanitizeHeaders, withReferer } from '../../src/main/engine/ytdlp/headers'

const TMP = join(__dirname, '..', '..', 'test-output', 'engine-unit-cookies')
afterAll(() => rmSync(TMP, { recursive: true, force: true }))

describe('Netscape cookies.txt', () => {
  it('domain cookie, host-only cookie, HttpOnly, secure, session/expiry', () => {
    expect(cookieLine({ name: 'SID', value: 'abc', domain: '.youtube.com', path: '/', secure: true, httpOnly: true, expirationDate: 1893456000.5 })).toBe(
      '#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t1893456000\tSID\tabc'
    )
    expect(cookieLine({ name: 'pref', value: 'x=1', domain: 'www.example.com', path: '/a', secure: false, httpOnly: false, hostOnly: true })).toBe(
      'www.example.com\tFALSE\t/a\tFALSE\t0\tpref\tx=1'
    )
    // hostOnly=false without a leading dot gets one
    expect(cookieLine({ name: 'a', value: 'b', domain: 'example.com', path: '/', secure: false, httpOnly: false, hostOnly: false })?.startsWith('.example.com\tTRUE')).toBe(true)
  })

  it('strips tabs/newlines (no line injection), skips garbage, keeps Unicode values', () => {
    expect(cookieLine({ name: 'a\tb', value: 'x\ny\rz', domain: '.e.com', path: '/', secure: false, httpOnly: false })).toBe('.e.com\tTRUE\t/\tFALSE\t0\tab\txyz')
    expect(cookieLine({ name: '', value: 'x', domain: '.e.com', path: '/', secure: false, httpOnly: false })).toBeNull()
    expect(cookieLine({ name: 'a', value: 'x', domain: '', path: '/', secure: false, httpOnly: false })).toBeNull()
    expect(cookieLine({ name: 'dil', value: 'Türkçe ğüşiöç', domain: '.e.com', path: '/', secure: false, httpOnly: false })).toContain('Türkçe ğüşiöç')
    const txt = toNetscapeCookies([{ name: 'a', value: '1', domain: '.e.com', path: '/', secure: false, httpOnly: false }])
    expect(txt.startsWith('# Netscape HTTP Cookie File\n')).toBe(true)
  })

  it('file is written, then really deleted; stale files are swept', async () => {
    const f = await writeCookieFile([{ name: 'a', value: '1', domain: '.e.com', path: '/', secure: false, httpOnly: false }], TMP)
    expect(existsSync(f.path)).toBe(true)
    expect(readFileSync(f.path, 'utf8')).toContain('\ta\t1')
    await f.dispose()
    expect(existsSync(f.path)).toBe(false)
    await f.dispose() // idempotent

    mkdirSync(TMP, { recursive: true })
    const stale = join(TMP, 'yk-cookies-deadbeef.txt')
    writeFileSync(stale, 'x')
    const old = new Date(Date.now() - 3600_000)
    utimesSync(stale, old, old)
    writeFileSync(join(TMP, 'unrelated.txt'), 'keep')
    expect(await sweepCookieFiles(TMP)).toBe(1)
    expect(readdirSync(TMP)).toEqual(['unrelated.txt'])
  })

  it("a crashed session's cookie file is swept at once, however young; files in use are kept", async () => {
    const dir = join(TMP, 'crash')
    mkdirSync(dir, { recursive: true })
    // Left by a killed app a few seconds ago (the app was restarted right away, as people do).
    const leftover = join(dir, 'yk-cookies-0123456789abcdef01234567.txt')
    writeFileSync(leftover, '# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tsecret\n')
    // A probe/download of this process that is running right now.
    const running = await writeCookieFile([{ name: 'a', value: '1', domain: '.e.com', path: '/', secure: false, httpOnly: false }], dir)
    expect(await sweepCookieFiles(dir)).toBe(1)
    expect(existsSync(leftover)).toBe(false)
    expect(existsSync(running.path)).toBe(true)
    await running.dispose()
    expect(readdirSync(dir)).toEqual([])
  })
})

describe('headers', () => {
  it('drops hop-by-hop / transport / cookie headers, keeps Referer, UA, Origin', () => {
    const h = sanitizeHeaders({
      referer: 'https://page/',
      'User-Agent': 'Mozilla/5.0',
      Origin: 'https://page',
      // yt-dlp sends these headers to every host a page leads to: no password or token among them
      Authorization: 'Bearer SECRET',
      Cookie: 'SID=1',
      Host: 'x',
      Range: 'bytes=0-',
      'Accept-Encoding': 'br',
      Connection: 'keep-alive',
      ':authority': 'x',
      'X-Custom': 'ok'
    })
    expect(h).toEqual([
      ['Referer', 'https://page/'],
      ['User-Agent', 'Mozilla/5.0'],
      ['Origin', 'https://page'],
      ['X-Custom', 'ok']
    ])
    expect(headerArgs(h).slice(0, 2)).toEqual(['--add-headers', 'Referer:https://page/'])
  })

  it('no CRLF injection, bad names rejected, case-insensitive de-dup', () => {
    expect(sanitizeHeaders({ Referer: 'a\r\nX-Evil: 1' })).toEqual([['Referer', 'a  X-Evil: 1']])
    expect(sanitizeHeaders({ 'Bad Name': 'x', 'ok-name': 'y' })).toEqual([['Ok-Name', 'y']])
    expect(sanitizeHeaders({ referer: 'a', Referer: 'b' })).toEqual([['Referer', 'b']])
    expect(sanitizeHeaders(undefined)).toEqual([])
  })

  it('adds Referer = pageUrl for streams found on another page', () => {
    expect(withReferer([], 'https://news.example/article', 'https://cdn.example/master.m3u8')).toEqual([['Referer', 'https://news.example/article']])
    expect(withReferer([['Referer', 'x']], 'https://page', 'https://cdn')).toEqual([['Referer', 'x']])
    expect(withReferer([], 'https://same', 'https://same')).toEqual([])
    expect(withReferer([], 'https://same/post', 'https://same/post#yakala-video=2')).toEqual([])
    // A browser never sends what is behind the #, and a row's link may be the page the extension saw.
    expect(withReferer([], 'https://same/post#yakala-video=2:a', 'https://same/post#yakala-video=2:a')).toEqual([])
    expect(withReferer([], 'https://news.example/a#part', 'https://cdn.example/m.m3u8')).toEqual([['Referer', 'https://news.example/a']])
    expect(sanitizeHeaders({ Referer: 'https://x.example/p#yakala-video=2', Origin: 'https://x.example' })).toEqual([['Referer', 'https://x.example/p'], ['Origin', 'https://x.example']])
    expect(withReferer([], 'javascript:alert(1)', 'https://cdn')).toEqual([])
    expect(withReferer([], undefined, 'https://cdn')).toEqual([])
  })
})

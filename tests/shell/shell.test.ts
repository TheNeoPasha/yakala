import { describe, expect, it } from 'vitest'
import { findProtocolArg, parseProtocolUrl } from '../../src/main/core/protocol'
import { looksLikeVideoUrl } from '../../src/main/core/clipboard'
import { extractUrl, isHttpUrl, isLocalNetworkUrl, siteNameFromUrl } from '../../src/main/util/url'
import { sanitizeFileName, uniqueBaseName, isPathInside, escapeOutputTemplate } from '../../src/main/util/files'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

describe('protocol', () => {
  it('parses download links', () => {
    const intent = parseProtocolUrl(
      'yakala://download?url=' + encodeURIComponent('https://www.youtube.com/watch?v=jNQXAC9IVRw') + '&title=Me%20at%20the%20zoo'
    )
    expect(intent).toEqual({
      type: 'add',
      autoProbe: true,
      source: 'protocol',
      request: { url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw', titleHint: 'Me at the zoo', pageUrl: undefined }
    })
  })
  it('rejects non-http targets and unknown schemes', () => {
    expect(parseProtocolUrl('yakala://download?url=' + encodeURIComponent('file:///C:/Windows/system32/calc.exe'))).toEqual({ type: 'show' })
    expect(parseProtocolUrl('https://example.com')).toBeNull()
    expect(parseProtocolUrl('not a url')).toBeNull()
  })
  it('maps views', () => {
    expect(parseProtocolUrl('yakala://open')).toEqual({ type: 'show' })
    expect(parseProtocolUrl('yakala://settings')).toEqual({ type: 'show', view: 'settings' })
  })
  it('finds the deep link in argv', () => {
    expect(findProtocolArg(['C:\\Yakala.exe', '--hidden', 'yakala://open'])).toBe('yakala://open')
    expect(findProtocolArg(['C:\\Yakala.exe'])).toBeUndefined()
    // What came through a shortcut (tests/update/start-outside.test.ts) and is no link of ours.
    expect(findProtocolArg(['C:\\Yakala.exe', '--link=', '--link=%%', `--link=${Buffer.from('https://example.org/').toString('base64url')}`])).toBeUndefined()
  })
  it('a web page cannot make the app probe the local network: such links wait for a click', () => {
    const link = (u: string) => parseProtocolUrl('yakala://download?url=' + encodeURIComponent(u))
    for (const u of [
      'http://192.168.1.1/cgi-bin/reboot',
      'http://10.0.0.5/x.mp4',
      'http://172.20.1.1/',
      'http://127.0.0.1:48200/v1/status',
      'http://localhost:8080/',
      'http://[::1]/',
      'http://[fe80::1]/',
      'http://[fd12::3]/',
      'http://[::ffff:192.168.0.1]/',
      'http://0x7f.1/', // = 127.0.0.1
      'http://2130706433/', // = 127.0.0.1
      'http://169.254.169.254/latest/meta-data/',
      'http://router/admin',
      'http://nas.local/video.mp4',
      'http://media.lan/'
    ]) {
      expect(link(u), u).toMatchObject({ type: 'add', autoProbe: false, request: { url: u } })
    }
    for (const u of ['https://www.youtube.com/watch?v=x', 'https://cdn.example.com/a.mp4', 'http://8.8.8.8/x', 'https://[2606:4700::1111]/', 'https://172.32.0.1/'])
      expect(link(u), u).toMatchObject({ type: 'add', autoProbe: true })
  })
  it('odd links: spelling variants of local hosts stay gated, public IDN / punycode hosts probe, nothing throws', () => {
    const link = (u: string) => parseProtocolUrl('yakala://download?url=' + encodeURIComponent(u))
    // the URL parser normalises these to a local host before the gate looks at them
    for (const u of [
      'http://ＬＯＣＡＬＨＯＳＴ/', // full-width (IDNA maps it to "localhost")
      'http://①②⑦.0.0.1/', // circled digits → 127.0.0.1
      'http://localhost./',
      'http://ROUTER./admin',
      'http://0177.0.0.1/', // octal
      'http://127.1/',
      'http://[0:0:0:0:0:0:0:1]/',
      'http://[::ffff:7f00:1]/',
      'http://[::ffff:10.1.2.3]:8080/',
      'http://[FE80::abcd]/'
    ])
      expect(link(u), u).toMatchObject({ type: 'add', autoProbe: false })
    for (const u of ['https://xn--bcher-kva.example/video.mp4', 'https://bücher.example/a.mp4', 'https://www.youtube.com./watch?v=x'])
      expect(link(u), u).toMatchObject({ type: 'add', autoProbe: true })
    // unusable targets just show the app
    for (const raw of [
      'yakala://download?url=' + encodeURIComponent('http://[fe80::1%25eth0]/'), // zone ids are invalid URLs
      'yakala://download?url=' + encodeURIComponent('https://example.com/' + 'a'.repeat(9000)),
      'yakala://download?url=',
      'yakala://download?url=' + encodeURIComponent('javascript:alert(1)'),
      'yakala://download?url=%E0%A4%A' // broken percent-encoding
    ])
      expect(parseProtocolUrl(raw), raw).toEqual({ type: 'show' })
    // spelling variants of the deep link itself
    const target = encodeURIComponent('https://www.youtube.com/watch?v=jNQXAC9IVRw')
    for (const raw of [`YAKALA://DOWNLOAD?url=${target}`, `yakala:download?url=${target}`, `yakala://download/?url=${target}`, `yakala:///add?url=${target}`])
      expect(parseProtocolUrl(raw), raw).toMatchObject({ type: 'add', autoProbe: true, request: { url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw' } })
    expect(parseProtocolUrl('yakala://')).toEqual({ type: 'show' })
    expect(parseProtocolUrl('yakala://download?url=' + target + '&page=' + encodeURIComponent('file:///C:/x'))).toMatchObject({ request: { pageUrl: undefined } })
  })
  it('a deep-link title cannot smuggle bidi overrides or control characters into the Add dialog / file name', () => {
    const intent = parseProtocolUrl(
      'yakala://download?url=' + encodeURIComponent('https://cdn.example.com/download') + '&title=' + encodeURIComponent('Tatil\u202Egpj.exe\u0007\nİstanbul 🎬 שלום')
    )
    expect(intent).toMatchObject({ type: 'add', request: { titleHint: 'Tatilgpj.exe İstanbul 🎬 שלום' } })
    expect(parseProtocolUrl('yakala://download?url=' + encodeURIComponent('https://x.example/a') + '&title=%E2%80%AE%20')).toMatchObject({
      request: { titleHint: undefined }
    })
  })
})

describe('local network detection', () => {
  it('knows loopback, private, link-local and LAN names; public hosts are not local', () => {
    expect(isLocalNetworkUrl('http://100.64.0.1/')).toBe(true)
    expect(isLocalNetworkUrl('http://0.0.0.0/')).toBe(true)
    expect(isLocalNetworkUrl('http://sub.localhost/')).toBe(true)
    expect(isLocalNetworkUrl('http://printer.home.arpa/')).toBe(true)
    expect(isLocalNetworkUrl('https://example.com./')).toBe(false)
    expect(isLocalNetworkUrl('https://100.128.0.1/')).toBe(false)
    expect(isLocalNetworkUrl('https://192.169.0.1/')).toBe(false)
    expect(isLocalNetworkUrl('https://[2001:db8::1]/')).toBe(false)
    expect(isLocalNetworkUrl('not a url')).toBe(false)
  })
})

describe('clipboard heuristics', () => {
  it('reports video pages and media files', () => {
    expect(looksLikeVideoUrl('https://www.youtube.com/watch?v=abc')).toBe(true)
    expect(looksLikeVideoUrl('https://youtu.be/abc')).toBe(true)
    expect(looksLikeVideoUrl('https://www.instagram.com/reel/C1abc/')).toBe(true)
    expect(looksLikeVideoUrl('https://cdn.example.com/a/b/movie.mp4?sig=1')).toBe(true)
    expect(looksLikeVideoUrl('https://example.com/stream/master.m3u8')).toBe(true)
  })
  it('stays quiet for ordinary links', () => {
    expect(looksLikeVideoUrl('https://www.youtube.com/')).toBe(false)
    expect(looksLikeVideoUrl('https://www.youtube.com/results?search_query=x')).toBe(false)
    expect(looksLikeVideoUrl('https://github.com/yt-dlp/yt-dlp')).toBe(false)
    expect(looksLikeVideoUrl('https://news.example.com/article/123')).toBe(false)
  })
})

describe('url helpers', () => {
  it('extracts urls from text', () => {
    expect(extractUrl('bak: https://x.com/user/status/1 (harika)')).toBe('https://x.com/user/status/1')
    expect(extractUrl('no link here')).toBeNull()
    expect(isHttpUrl('ftp://a')).toBe(false)
  })
  it('names sites', () => {
    expect(siteNameFromUrl('https://m.youtube.com/watch?v=1')).toBe('YouTube')
    expect(siteNameFromUrl('https://www.example.org/x')).toBe('example.org')
  })
})

describe('file helpers', () => {
  it('sanitizes Windows-hostile names but keeps Turkish', () => {
    expect(sanitizeFileName('Şarkı: "Güzel" <Yaz>|?*')).toBe("Şarkı - 'Güzel' Yaz-")
    expect(sanitizeFileName('CON')).toBe('_CON')
    expect(sanitizeFileName('  ...  ')).toBe('video')
    expect(sanitizeFileName('a'.repeat(300)).length).toBe(180)
  })
  it('drops bidi overrides / embeddings / isolates ("Fatura\\u202Efdp.exe" would show as "Faturaexe.pdf"), keeps RTL text and emoji', () => {
    expect(sanitizeFileName('Fatura\u202Efdp')).toBe('Faturafdp')
    expect(sanitizeFileName('\u2067a\u2069\u202Ab\u202C\u202Dc\u202B\u2066\u2068')).toBe('abc')
    expect(sanitizeFileName('שלום עולם — مرحبا 🎬 İğüşçö')).toBe('שלום עולם — مرحبا 🎬 İğüşçö')
    expect(sanitizeFileName('\u202E')).toBe('video')
  })
  it('finds a free base name', () => {
    const dir = mkdtempSync(join(tmpdir(), 'yk-files-'))
    try {
      writeFileSync(join(dir, 'Video.mp4'), '')
      writeFileSync(join(dir, 'Video (2).f137.mp4.part'), '')
      expect(uniqueBaseName(dir, 'Video')).toBe('Video (3)')
      expect(uniqueBaseName(dir, 'Other')).toBe('Other')
      expect(uniqueBaseName(dir, 'Video', 'mkv')).toBe('Video')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
  it('path containment and template escaping', () => {
    expect(isPathInside('C:\\a\\b\\c.mp4', 'C:\\a')).toBe(true)
    expect(isPathInside('C:\\a\\..\\x.mp4', 'C:\\a')).toBe(false)
    expect(escapeOutputTemplate('100% gerçek')).toBe('100%% gerçek')
  })
})

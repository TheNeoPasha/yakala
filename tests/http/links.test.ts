/** What a link says about its own lifetime, and what an answer says when it is not the file (links.ts). */
import { describe, expect, it } from 'vitest'
import { isBrowserCheck, linkExpiry, looksLikePage, REFUSAL_HEAD, refusalOf, typedAsPage } from '../../src/main/engine/http/links'

const at = (iso: string): number => Date.parse(iso)
const page = (title: string): string => `<!DOCTYPE html><html lang="en"><head><title>${title}</title></head><body></body></html>`

describe('linkExpiry', () => {
  it('signed S3 and Google links: the date plus the seconds', () => {
    expect(linkExpiry('https://b.s3.amazonaws.com/a.mp4?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Date=20261202T101500Z&X-Amz-Expires=300&X-Amz-Signature=ab')).toBe(at('2026-12-02T10:20:00Z'))
    expect(linkExpiry('https://storage.googleapis.com/b/a.mp4?X-Goog-Date=20261202T101500Z&X-Goog-Expires=604800&X-Goog-Signature=ab')).toBe(at('2026-12-09T10:15:00Z'))
    expect(linkExpiry('https://b.s3.amazonaws.com/a.mp4?x-amz-date=20261202T101500Z&x-amz-expires=60')).toBe(at('2026-12-02T10:16:00Z'))
  })
  it('Azure, CloudFront, Akamai and the plain "expires" of signed links', () => {
    expect(linkExpiry('https://a.blob.core.windows.net/c/a.mp4?sv=2024-11-04&se=2026-12-02T11%3A00%3A00Z&sr=b&sig=ab%3D')).toBe(at('2026-12-02T11:00:00Z'))
    expect(linkExpiry('https://d1.cloudfront.net/a.mp4?Expires=1796209200&Signature=ab&Key-Pair-Id=K1')).toBe(1796209200_000)
    expect(linkExpiry('https://cdn.example/a.mp4?hdnts=exp=1796209200~acl=/*~hmac=ab')).toBe(1796209200_000)
    expect(linkExpiry('https://cdn.example/a.mp4?token=st=1~exp=1796209200~acl=*')).toBe(1796209200_000)
    expect(linkExpiry('https://cdn.example/a.mp4?e=1796209200&hash=ab')).toBe(1796209200_000)
    expect(linkExpiry('https://cdn.example/a.mp4?expires=1796209200123&sig=ab')).toBe(1796209200_123)
  })
  it('a number that is no date of a signature says nothing', () => {
    for (const url of [
      'https://shop.example/a.zip?e=1700000000',
      'https://cdn.example/a.mp4?expires=never&sig=ab',
      'https://cdn.example/a.mp4?se=tomorrow&sig=ab',
      'https://cdn.example/a.mp4?X-Amz-Date=20261302T996100Z&X-Amz-Expires=abc',
      'https://cdn.example/a.mp4',
      'not a url'
    ])
      expect(linkExpiry(url), url).toBeUndefined()
  })
})

describe('refusalOf', () => {
  const now = at('2026-12-02T12:00:00Z')
  const over = 'https://b.s3.amazonaws.com/a.mp4?X-Amz-Date=20261202T101500Z&X-Amz-Expires=300'
  const valid = 'https://b.s3.amazonaws.com/a.mp4?X-Amz-Date=20261202T115900Z&X-Amz-Expires=300'
  const ask = (status: number, o: { headers?: Record<string, string>; head?: string; urls?: string[] } = {}) => refusalOf({ status, headers: o.headers ?? {}, head: o.head, urls: o.urls ?? ['https://x.example/a.mp4'], now })

  it('a browser check says so in a header, whatever the status', () => {
    expect(ask(403, { headers: { 'cf-mitigated': 'challenge' } })).toBe('browser-check')
    expect(ask(503, { headers: { 'cf-mitigated': 'challenge' } })).toBe('browser-check')
    expect(ask(202, { headers: { 'x-amzn-waf-action': 'challenge' } })).toBe('browser-check')
    expect(ask(405, { headers: { 'x-amzn-waf-action': 'captcha' } })).toBe('browser-check')
    expect(ask(403, { headers: { 'cf-mitigated': 'block' } })).toBeUndefined()
  })
  it('… or in its title', () => {
    for (const t of ['Just a moment...', 'Attention Required! | Cloudflare', 'Checking your browser before accessing x', 'Verifying you are human', 'Making sure you&#39;re not a bot!', 'DDoS-Guard', 'Security check'])
      expect(ask(403, { head: page(t) }), t).toBe('browser-check')
    for (const t of ['Security check at the airport', 'Sign in', 'Robot check of our arms']) expect(isBrowserCheck({}, page(t)), t).toBe(false)
  })
  it('an expired link: by the words of the answer or by its own date', () => {
    expect(ask(403, { head: '<?xml version="1.0"?><Error><Code>AccessDenied</Code><Message>Request has expired</Message></Error>' })).toBe('link-expired')
    expect(ask(403, { urls: [over] })).toBe('link-expired')
    expect(ask(404, { urls: ['https://x.example/get?id=1', over] })).toBe('link-expired')
    expect(ask(403, { urls: [valid] })).toBeUndefined()
  })
  it('nothing for statuses that mean something else, and never a guess', () => {
    for (const s of [407, 408, 416, 429, 451, 500, 502, 503]) expect(ask(s, { urls: [over], head: 'Request has expired' }), String(s)).toBeUndefined()
    expect(ask(403)).toBeUndefined()
    expect(ask(404, { head: page('Not found') })).toBeUndefined()
  })
})

describe('typedAsPage: an answer that calls itself a page', () => {
  const html = (disposition?: string) => ({ 'content-type': 'text/html; charset=utf-8', ...(disposition ? { 'content-disposition': disposition } : {}) })
  it('where a file was expected', () => {
    expect(typedAsPage(html(), ['mp4'])).toBe(true)
    expect(typedAsPage({ 'content-type': 'application/xhtml+xml' }, [])).toBe(true)
    expect(typedAsPage({ 'content-type': 'video/mp4' }, ['mp4'])).toBe(false)
  })
  it('not when a page was asked for, by any of its names', () => {
    expect(typedAsPage(html(), ['html'])).toBe(false)
    expect(typedAsPage(html(), ['0', 'htm'])).toBe(false)
  })
  it('not when it names itself a download; a page has no file name, or one of a page', () => {
    expect(typedAsPage(html('attachment; filename="film.mp4"'), ['mp4'])).toBe(false)
    expect(typedAsPage(html('attachment'), ['mp4'])).toBe(false)
    expect(typedAsPage(html("inline; filename*=UTF-8''film.mp4"), ['mp4'])).toBe(false)
    expect(typedAsPage(html('inline'), ['mp4'])).toBe(true)
    expect(typedAsPage(html('inline; filename="giris.html"'), ['mp4'])).toBe(true)
  })
})

describe('looksLikePage: what it is in truth', () => {
  const look = (head: string | Buffer, exts: string[] = ['mp4'], headers = {}): boolean => looksLikePage(headers, Buffer.from(head as string), exts)
  const long = (start: string): string => start + 'satir\n'.repeat(REFUSAL_HEAD)

  it('a page, however it begins', () => {
    for (const start of [
      '<!doctype html>',
      '\uFEFF\r\n  <!DOCTYPE  HTML PUBLIC "-//W3C//DTD XHTML 1.0 Strict//EN">',
      '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>',
      '<html lang="tr">',
      '<!-- 2026 -->\n<html>',
      '<head>',
      '<br />\n<b>Warning</b>: fopen()',
      '<script>location = "/giris"</script>',
      '<p>'
    ])
      expect(look(long(start)), start).toBe(true)
  })
  it('nothing, blanks, a few words, or a page that came packed', () => {
    for (const all of ['', ' \r\n\t', 'one download at a time', 'Önce giriş yapmalısın.']) expect(look(all), all).toBe(true)
    expect(look(Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0]), ['mp4'], { 'content-encoding': 'gzip' })).toBe(true)
  })
  it('anything else is the file: bytes no text has, a long text, a short one where text was asked for', () => {
    expect(look(Buffer.from([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70]))).toBe(false)
    expect(look(Buffer.from('%PDF-1.7\n\u0000'))).toBe(false)
    expect(look(long('ad;tutar\n'))).toBe(false)
    expect(look('1\n00:00:01,000 --> 00:00:02,000\nMerhaba\n', ['srt'])).toBe(false)
    expect(look('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>', ['svg'])).toBe(false)
  })
  it('a hostile beginning costs no time', () => {
    const t0 = performance.now()
    look('<?xml ' + ' '.repeat(REFUSAL_HEAD))
    look('<'.repeat(REFUSAL_HEAD))
    look('<?xml>' + ' '.repeat(REFUSAL_HEAD))
    expect(performance.now() - t0).toBeLessThan(100)
  })
})

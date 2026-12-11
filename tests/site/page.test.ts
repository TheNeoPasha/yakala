/** The HTML of the site as scripts/build-site.mjs makes it from the texts: whole, well linked, and quiet on the network. */
import { describe, expect, it } from 'vitest'
// @ts-expect-error no type declarations
import { esc, pathOf, renderNotFound, renderPage, rich } from '../../site/page.mjs'
// @ts-expect-error no type declarations
import { TEXTS, tr } from '../../site/text/index.mjs'

type Text = typeof tr
const texts = TEXTS as Text[]

const REPO = 'https://github.com/TheNeoPasha/yakala'
const SITE = 'https://theneopasha.github.io/yakala/'
const options = {
  site: SITE,
  repo: REPO,
  version: '9.8.7',
  sizeMb: 123,
  download: `${REPO}/releases/latest/download/Yakala-Setup.exe`,
  sums: true,
  files: { css: 'site-0.css', js: 'site-0.js', fonts: ['a.woff2', 'b.woff2'], cyrillic: 'c.woff2' }
}
/** The release from before the site: no constant name, no list of checksums (releaseOf in scripts/build-site.mjs). */
const first = { version: '1.0.5', sizeMb: 222, download: `${REPO}/releases/download/v1.0.5/Yakala-Setup-1.0.5.exe`, sums: false }
const all = (html: string, re: RegExp): string[] => [...html.matchAll(re)].map((m) => m[1])
const page = (text: { lang: string }, release = {}): string => renderPage(text, { ...options, ...release, root: text.lang === 'tr' ? './' : '../' }) as string

describe.each(
  [{}, first].flatMap((release) => {
    const { version, sizeMb } = { ...options, ...release }
    return texts.map((t) => ({
      lang: t.lang,
      version,
      sizeMb,
      self: `${SITE}${pathOf(t.lang)}`,
      html: page(t, release),
      ids: t.lang === 'tr' ? ['indir', 'ai', 'guvenli-mi', 'gizlilik'] : ['download', 'ai', 'safe', 'privacy']
    }))
  })
)('the $lang page for $version', ({ lang, version, sizeMb, self, html, ids: promised }) => {
  it('has one heading of the first level and no gaps below it', () => {
    const levels = all(html, /<h([1-6])[ >]/g).map(Number)
    expect(levels.filter((l) => l === 1)).toHaveLength(1)
    for (let i = 1; i < levels.length; i++) expect(levels[i] - levels[i - 1], `heading ${i}`).toBeLessThanOrEqual(1)
  })

  it('says what it is, in which language and where', () => {
    expect(html).toContain(`<html lang="${lang}">`)
    expect(html).toContain(`<link rel="canonical" href="${self}">`)
    expect(all(html, /hreflang="([\w-]+)" href="https/g)).toEqual([...texts.map((t) => t.lang), 'x-default'])
    expect(all(html, /<link rel="alternate" hreflang="[\w-]+" href="([^"]+)">/g)).toEqual([...texts.map((t) => `${SITE}${pathOf(t.lang)}`), `${SITE}en/`])
    for (const p of ['type', 'site_name', 'locale', 'url', 'title', 'description', 'image', 'image:width', 'image:height', 'image:alt']) {
      expect(html, p).toMatch(new RegExp(`<meta property="og:${p}" content="[^"]+">`))
    }
  })

  it('has no unfilled place and no mark left over', () => {
    expect(html.replace(/<script type="application\/ld\+json">.*?<\/script>/s, '').replace(/<pre[\s\S]*?<\/pre>/, '')).not.toMatch(/[{}]/)
    expect(html).not.toMatch(/undefined|\[object|>null<|false|\*\*|\]\(/)
    expect(html).toContain(version)
    expect(html).toMatch(new RegExp(`${sizeMb}(&nbsp;| )(MB|МБ)`))
  })

  it('leads to every language under its own name, its own marked', () => {
    const menu = /<details class="langs" data-langs>[\s\S]*?<\/details>/.exec(html)![0]
    const root = lang === 'tr' ? './' : '../'
    expect(all(menu, /<a href="([^"]+)"/g)).toEqual(texts.map((t) => `${root}${pathOf(t.lang)}`))
    expect(all(menu, /hreflang="([\w-]+)" lang=/g)).toEqual(texts.map((t) => t.lang))
    expect(all(menu, /<a [^>]*>([^<]+)<\/a>/g)).toEqual(texts.map((t) => t.name))
    expect(all(menu, /hreflang="([\w-]+)"[^>]*aria-current="page"/g)).toEqual([lang])
    // The Cyrillic letters are loaded first only where the page is written in them.
    expect(html.includes('assets/c.woff2')).toBe(lang === 'ru')
  })

  it('links only to its own parts, its own files and the repository', () => {
    const ids = all(html, /\sid="([^"]+)"/g)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of promised) expect(ids).toContain(id)
    for (const part of all(html, /href="#([^"]+)"/g)) expect(ids, `#${part}`).toContain(part)
    for (const url of all(html, /(https?:\/\/[^\s"'<>)]+)/g)) {
      const known = url.startsWith(REPO) || url.startsWith(SITE) || url.startsWith('https://schema.org')
      expect(known, url).toBe(true)
    }
  })

  it('describes every picture and gives its size, so that nothing jumps', () => {
    for (const img of all(html, /(<img [^>]+>)/g)) {
      expect(img).toMatch(/\salt="/)
      expect(img).toMatch(/\swidth="\d+" height="\d+"/)
    }
  })

  it('allows nothing but its own files', () => {
    const policy = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)![1]
    expect(policy).toContain("default-src 'none'")
    expect(policy).toContain("connect-src 'none'")
    expect(policy).not.toMatch(/unsafe|https?:|data:|\*/)
    expect(html).not.toMatch(/\sstyle="|\son[a-z]+="/)
    // The one inline block is data for search engines; browsers do not run it.
    const inline = all(html, /<script(?![^>]*\ssrc=)([^>]*)>/g)
    expect(inline).toEqual([' type="application/ld+json"'])
  })

  it('tells search engines only what is true', () => {
    const data = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)![1]) as Record<string, unknown>
    expect(data).toMatchObject({ '@type': 'SoftwareApplication', softwareVersion: version, fileSize: `${sizeMb} MB`, offers: { price: '0' } })
    expect(Object.keys(data)).not.toContain('aggregateRating')
    expect(Object.keys(data)).not.toContain('review')
  })
})

describe('the page is about the release the button gives', () => {
  const button = (html: string): string[] => all(html, /<a class="btn" href="([^"]+)" data-download>/g)
  const answers = (html: string): string[] => all(html, /<details><summary>(.+?)<svg/g)

  /** Is version a newer than b? A text that came with a version is only on a site built for that one or a later one. */
  const newer = (a: string, b: string): boolean => {
    const [x, y] = [a, b].map((v) => v.split('.').map(Number))
    const i = x.findIndex((n, k) => n !== y[k])
    return i !== -1 && x[i] > y[i]
  }
  const shownIn = (version: string, items: ReadonlyArray<readonly string[]>): number => items.filter((x) => !x[2] || !newer(x[2], version)).length

  it.each(texts)('$lang: 1.0.5 gives its own file, and nothing is said about what came later', (t) => {
    const html = page(t, first)
    expect(button(html)).toEqual([first.download, first.download])
    expect(html).not.toMatch(/SHA256SUMS|Get-FileHash|data-copy\b/)
    expect(html).not.toContain('latest/download')
    for (const [title, text] of [t.safe.updates, ...t.privacy.items, ...t.faq.items].filter((x) => x[2])) {
      expect(html).not.toContain(title)
      expect(html).not.toContain(rich(text))
    }
    const shown = shownIn('1.0.5', t.faq.items)
    expect(answers(html)).toHaveLength(shown)
    expect(html).toContain(`${t.faq.title} <span class="n" aria-hidden="true">${shown}</span>`)
  })

  it.each(['1.0.6', '1.0.7', '1.0.10', '1.1.0', '2.0.0'])('%s: all that had come by then', (version) => {
    for (const t of texts) {
      const html = page(t, { version })
      expect(html).toContain(`${REPO}/releases/latest/download/SHA256SUMS.txt`)
      for (const [title, text, since] of [t.safe.updates, ...t.privacy.items, ...t.faq.items]) {
        const there = !since || !newer(since, version)
        expect(html.includes(title), title).toBe(there)
        expect(html.includes(rich(text)), title).toBe(there)
      }
      expect(answers(html)).toHaveLength(shownIn(version, t.faq.items))
    }
  })

  it('the check needs only the list: 1.0.5 has it too once the files are added to it', () => {
    const html = page(tr, { ...first, sums: true })
    expect(html).toContain('Get-FileHash')
    expect(html).not.toContain(tr.safe.updates[0])
  })
})

it('texts can carry bold words and safe links, nothing else', () => {
  expect(rich('**a** [b](https://c.d/e) [f](#g)')).toBe('<b>a</b> <a href="https://c.d/e">b</a> <a href="#g">f</a>')
  expect(rich('<img src=x onerror=alert(1)>')).toBe('&lt;img src=x onerror=alert(1)&gt;')
  expect(rich('[x](javascript:alert(1)) [y](http://a.b)')).not.toContain('<a')
})

it('keeps together what belongs together, outside of addresses', () => {
  expect(rich('222 MB, Ayarlar › Hakkında, yt-dlp.exe')).toBe('222&nbsp;MB, Ayarlar&nbsp;› Hakkında, <span class="nb">yt-dlp.exe</span>')
  expect(rich('[x](https://a.b/yt-dlp/yt-dlp)')).toBe('<a href="https://a.b/yt-dlp/yt-dlp">x</a>')
})

it('the page for unknown addresses works at any depth, in every language, Turkish and English first', () => {
  const html = renderNotFound(options) as string
  expect(html).toContain('<meta name="robots" content="noindex">')
  const parts = all(html, /<div lang="([\w-]+)">/g)
  expect(parts.slice(0, 2)).toEqual(['tr', 'en'])
  expect([...parts].sort()).toEqual(texts.map((t) => t.lang).sort())
  for (const t of texts) expect(html, t.lang).toContain(`<div lang="${t.lang}"><h1 class="lost-h">${esc(t.notFound.title)}</h1>`)
  const addresses = all(html, /(?:href|src)="([^"]+)"/g)
  expect(addresses.length).toBeGreaterThan(5)
  for (const a of addresses) expect(a).toMatch(/^\/yakala\//)
})

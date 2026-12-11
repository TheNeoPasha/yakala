/**
 * One real build of the site (scripts/build-site.mjs): every link leads somewhere, the sizes stay small, the
 * colours are the app's, the demo page is closed to the network, and the committed pictures are what
 * docs/specs/site.md says. Offline: the release is made up here.
 */
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { request } from 'node:http'
import { basename, dirname, extname, join, resolve } from 'node:path'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
// @ts-expect-error no type declarations
import { buildSite, DEMO_CSP, demoHtml, releaseOf, themeTokens, thisRelease } from '../../scripts/build-site.mjs'
// @ts-expect-error no type declarations
import { serveSite } from '../../scripts/lib/site.mjs'
// @ts-expect-error no type declarations
import { pathOf, slugOf } from '../../site/page.mjs'
// @ts-expect-error no type declarations
import { TEXTS } from '../../site/text/index.mjs'

const root = resolve(__dirname, '..', '..')
const read = (...p: string[]): string => readFileSync(join(root, ...p), 'utf8')
const out = join(root, 'test-output', `site-build-${process.pid}`)
const built = (file: string): string => readFileSync(join(out, file), 'utf8')
const KB = 1024
const REPO = 'https://github.com/TheNeoPasha/yakala'
/** Every language of the site, and its page from the site's root ('' for Turkish, 'pt-br/' …). */
const LANGS = (TEXTS as { lang: string }[]).map((t) => t.lang)
const PAGES = LANGS.map((lang) => `${pathOf(lang)}index.html`)

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name))
}

beforeAll(async () => {
  await buildSite({
    outDir: out,
    release: { ...thisRelease(), version: '9.8.7', sizeMb: 123 },
    vite: { logLevel: 'error' }
  })
}, 120_000)
afterAll(() => rmSync(out, { recursive: true, force: true }))

describe('the built site', () => {
  it.each([...PAGES, '404.html', 'demo/index.html'])('%s: every address of its own leads to a file', (page) => {
    const html = built(page)
    const single = [...html.matchAll(/\s(?:href|src|data-src|data-still)="([^"#?]+)[^"]*"/g)].map((m) => m[1])
    const sets = [...html.matchAll(/\ssrcset="([^"]+)"/g)].flatMap((m) => m[1].split(',').map((s) => s.trim().split(' ')[0]))
    const own = [...single, ...sets].filter((a) => !a.startsWith('https:'))
    expect(own.length).toBeGreaterThan(5)
    for (const a of own) {
      const file = a.startsWith('/yakala/') ? join(out, a.slice('/yakala/'.length)) : join(out, dirname(page), a)
      expect(existsSync(file), a).toBe(true)
    }
  })

  it('stays small', () => {
    const size = (f: string): number => statSync(f).size
    for (const page of PAGES) expect(size(join(out, page)), page).toBeLessThan(40 * KB)
    for (const f of files(join(out, 'assets'))) {
      if (extname(f) === '.css') expect(size(f), f).toBeLessThan(30 * KB)
      if (extname(f) === '.js') expect(size(f), f).toBeLessThan(8 * KB)
    }
    // Most of it is the pictures: about 1.3 MB for each language.
    expect(files(out).reduce((sum, f) => sum + size(f), 0)).toBeLessThan((3 + 1.5 * LANGS.length) * KB * KB)
  })

  it("has the app's colours in both themes", () => {
    const app = read('src', 'renderer', 'src', 'styles', 'index.css')
    const css = readFileSync(files(join(out, 'assets')).find((f) => f.endsWith('.css'))!, 'utf8')
    const variables = (text: string): Record<string, string> => Object.fromEntries([...text.matchAll(/(--yk-[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].replace(/\s+/g, ' ').trim()]))
    const light = css.slice(css.indexOf('@media (prefers-color-scheme: light)'))
    const dark = css.slice(0, css.length - light.length)
    for (const [theme, text] of [['dark', dark], ['light', light]] as const) {
      const wanted = variables(themeTokens(app, `:root[data-theme='${theme}']`))
      expect(Object.keys(wanted).length).toBeGreaterThan(20)
      expect(variables(text)).toMatchObject(wanted)
    }
    expect(css).not.toContain('@tokens')
    expect(css).not.toContain('{inter-')
    // The Russian page's letters are there.
    expect(css).toMatch(/url\('?inter-cyrillic-[0-9a-f]{10}\.woff2'?\)/)
  })

  it('the demo page turns the showcase on and lets nothing out', () => {
    const html = built('demo/index.html')
    expect([...html.matchAll(/Content-Security-Policy" content="([^"]+)"/g)].map((m) => m[1])).toEqual([DEMO_CSP])
    expect(DEMO_CSP).toContain("connect-src 'none'")
    expect(html).toContain('<meta name="yakala-demo" content="9.8.7" />')
    expect(html).toContain('<meta name="robots" content="noindex" />')
    expect(html).toMatch(/<div id="yk-demo"[^>]*>.*target="_top"/)
    expect(html).not.toMatch(/(?:src|href)="(?:\/|https?:)/)
    expect(html).not.toMatch(/<script(?![^>]*\ssrc=)/)
  })

  it('carries the licences and a map for search engines', () => {
    expect(built('lisanslar.txt')).toContain(REPO)
    expect(built('lisanslar.txt')).toMatch(/fontsource-variable\/inter/)
    expect(built('lisanslar.txt')).toMatch(/lucide-react/)
    const map = built('sitemap.xml')
    const site = 'https://theneopasha.github.io/yakala/'
    const pages = LANGS.map((lang) => `${site}${pathOf(lang)}`)
    expect([...map.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])).toEqual([site, ...pages.filter((p) => p !== site)])
    expect(map).toMatch(/<lastmod>\d{4}-\d\d-\d\d<\/lastmod>/)
    // Each page names every language's page, and the English one for everybody else.
    for (const url of map.split('<url>').slice(1)) {
      expect([...url.matchAll(/hreflang="([\w-]+)" href="([^"]+)"/g)].map((m) => [m[1], m[2]])).toEqual([...LANGS.map((l, i) => [l, pages[i]]), ['x-default', `${site}en/`]])
    }
  })
})

describe('the small server for looking at it', () => {
  it('answers as GitHub Pages does, only from its folder, whatever it is asked', async () => {
    const server = (await serveSite(join(out, 'en'), { base: '/yakala/' })) as { origin: string; url: string; close(): Promise<void> }
    /** The address as it is written here: fetch() would tidy it up first. */
    const ask = (path: string): Promise<string> =>
      new Promise((done, fail) => {
        request(server.origin, { path }, (res) => {
          res.resume()
          res.on('end', () => done([res.statusCode, res.headers.location].filter(Boolean).join(' ')))
        })
          .on('error', fail)
          .end()
      })
    try {
      expect(await ask('/yakala/')).toBe('200')
      expect(await ask('/yakala/?a=1')).toBe('200')
      expect(await ask('/yakala/yok')).toBe('404')
      expect(await ask('/')).toBe('404')
      for (const away of ['..%2findex.html', '..%5cindex.html', '%2e%2e%2f404.html']) expect(await ask(`/yakala/${away}`), away).toBe('403')
      expect([await ask('/yakala/%zz'), await ask('//yakala/'), await ask('*')]).toEqual(['400', '404', '404'])
      expect(await ask('/yakala/')).toBe('200')
    } finally {
      await server.close()
    }
    const whole = (await serveSite(out, { base: '/yakala/' })) as typeof server
    try {
      expect((await fetch(`${whole.url}en?a=1`, { redirect: 'manual' })).headers.get('location')).toBe('/yakala/en/?a=1')
      // A neighbour whose name only begins like the folder's.
      expect((await fetch(`${whole.url}..%2f${basename(out)}-x%2findex.html`)).status).toBe(403)
    } finally {
      await whole.close()
    }
  })
})

describe('what stops the build', () => {
  const index = read('src', 'renderer', 'index.html')

  it('a renderer page without what the demo changes', () => {
    expect(demoHtml(index, '1.2.3')).toContain('content="1.2.3"')
    expect(() => demoHtml(index.replace('<title>Yakala</title>', ''), '1.2.3')).toThrow(/index\.html changed.*demoHtml/)
    expect(() => demoHtml(index.replace('<div id="root"></div>', ''), '1.2.3')).toThrow(/demoHtml/)
    expect(() => demoHtml(index.replace('Content-Security-Policy', 'x'), '1.2.3')).toThrow(/Content-Security-Policy/)
  })

  it('a stylesheet without the themes', () => {
    expect(() => themeTokens(':root { --yk-app: #000; }', ":root[data-theme='dark']")).toThrow(/themeTokens/)
    expect(() => themeTokens(":root[data-theme='dark'] { --yk-app: #000; }", ":root[data-theme='dark']")).toThrow(/only 1 variables/)
  })

  it('a release without a version or an installer', () => {
    expect(() => releaseOf({ tag_name: 'nightly', assets: [] }, REPO)).toThrow(/no version tag: nightly/)
    expect(() => releaseOf({ tag_name: 'v1.0.6', assets: [{ name: 'notes.txt', size: 1 }] }, REPO)).toThrow(/no installer/)
  })

  it('a release from 1.0.6 on that lacks a file the READMEs link to', () => {
    const versioned = { name: 'Yakala-Setup-1.0.6.exe', size: 5 }
    const fixed = { name: 'Yakala-Setup.exe', size: 5 }
    const sums = { name: 'SHA256SUMS.txt', size: 1 }
    for (const v of ['1.0.6', '1.0.10', '2.0.0']) {
      expect(() => releaseOf({ tag_name: `v${v}`, assets: [{ ...versioned, name: `Yakala-Setup-${v}.exe` }, sums] }, REPO)).toThrow(/no Yakala-Setup\.exe.*npm run yayin/)
      expect(() => releaseOf({ tag_name: `v${v}`, assets: [versioned, fixed] }, REPO)).toThrow(/no SHA256SUMS\.txt.*npm run yayin/)
    }
  })
})

describe('the release the site is built for', () => {
  const constant = `${REPO}/releases/latest/download/Yakala-Setup.exe`
  const versioned = { name: 'Yakala-Setup-1.0.5.exe', size: 233_097_041 }
  const added = [{ name: 'Yakala-Setup.exe', size: 233_097_041 }, { name: 'SHA256SUMS.txt', size: 99 }]

  it('gives the constant address, and the versioned file of a release from before it', () => {
    const first = { version: '1.0.5', sizeMb: 222, download: `${REPO}/releases/download/v1.0.5/Yakala-Setup-1.0.5.exe`, sums: false }
    expect(releaseOf({ tag_name: 'v1.0.5', assets: [versioned] }, REPO)).toEqual(first)
    // When the owner adds the files under the new names to 1.0.5, the page uses them.
    expect(releaseOf({ tag_name: 'v1.0.5', assets: [versioned, added[0]] }, REPO)).toEqual({ ...first, download: constant })
    expect(releaseOf({ tag_name: 'v1.0.5', assets: [versioned, ...added] }, REPO)).toEqual({ ...first, download: constant, sums: true })
    const six = [{ name: 'Yakala-Setup-1.0.6.exe', size: 5 }, { name: 'Yakala-Setup.exe', size: 240 * KB * KB }, added[1]]
    expect(releaseOf({ tag_name: 'v1.0.6', assets: six }, REPO)).toEqual({ version: '1.0.6', sizeMb: 240, download: constant, sums: true })
  })

  it('may still be 1.0.5: the site has everything it needs, and no address that does not exist yet', async () => {
    const old = `${out}-1.0.5`
    try {
      await buildSite({ outDir: old, release: releaseOf({ tag_name: 'v1.0.5', assets: [versioned] }, REPO), demo: false })
      for (const page of PAGES) {
        const html = readFileSync(join(old, page), 'utf8')
        expect(html).toContain(`href="${REPO}/releases/download/v1.0.5/Yakala-Setup-1.0.5.exe"`)
        expect(html).not.toContain('releases/latest')
      }
    } finally {
      rmSync(old, { recursive: true, force: true })
    }
  })
})

describe('the sources', () => {
  it('lead to no person and no computer', () => {
    const text = /\.(?:html|css|js|mjs|txt|xml|yml|md|json)$/
    const sources = [...files(join(root, 'site')), ...files(join(root, '.github')), ...files(join(root, 'mcpb')), ...files(out)].filter((f) => text.test(f))
    expect(sources.length).toBeGreaterThan(20)
    for (const f of sources) {
      const body = readFileSync(f, 'utf8')
      expect(body.match(/[A-Z]:\\+Users\\+(?!Kullanici\b)[^\\\s'"`<]+/g), f).toBeNull()
      // Licence texts name their authors with addresses, and the app's bundle has the word "name@example".
      if (!/lisanslar\.txt$|[\\/]demo[\\/]assets[\\/]/.test(f)) expect(body.match(/[\w.+-]+@[\w-]+\.[a-z]{2,}/gi), f).toBeNull()
    }
  })
})

describe('the pictures', () => {
  const site = join(root, 'site')
  const wanted: [file: string, width: number, height: number, kb: number][] = [
    ['github.png', 1280, 640, 1000], // GitHub takes pictures under 1 MB
    // The buttons are the READMEs', which are in Turkish and English.
    ['img/dugme-tr.png', 504, 120, 20],
    ['img/dugme-en.png', 568, 120, 20],
    ...LANGS.map((l) => slugOf(l) as string).flatMap((lang): [string, number, number, number][] => [
      [`og-${lang}.png`, 1200, 630, 300],
      [`img/film-${lang}.webp`, 1000, 640, 1000],
      [`img/film-${lang}.still.webp`, 1000, 640, 80],
      ...(['dark', 'light'] as const).flatMap((theme): [string, number, number, number][] => [
        [`img/pencere-${lang}-${theme}.webp`, 2360, 1520, 200],
        [`img/pencere-${lang}-${theme}.1x.webp`, 1180, 760, 90],
        [`img/eklenti-${lang}-${theme}.webp`, 2000, 1280, 80]
      ])
    ])
  ]

  it('are all there, and only they', () => {
    const there = files(site)
      .filter((f) => /\.(?:png|webp)$/.test(f))
      .map((f) => f.slice(site.length + 1).replaceAll('\\', '/'))
    expect(there.sort()).toEqual(wanted.map(([f]) => f).sort())
  })

  it.each(wanted)('%s: %i × %i, at most %i KB, with no data about where it was made', async (file, width, height, kb) => {
    const path = join(site, file)
    expect(statSync(path).size).toBeLessThan(kb * KB)
    const m = await sharp(path).metadata()
    expect([m.width, m.height]).toEqual([width, height])
    expect([m.exif, m.xmp, m.iptc, m.tifftagPhotoshop]).toEqual([undefined, undefined, undefined, undefined])
  })

  it.each(LANGS)('the %s film moves, repeats and is short', async (lang) => {
    const m = await sharp(join(site, 'img', `film-${slugOf(lang)}.webp`), { animated: true }).metadata()
    expect(m.pages).toBeGreaterThan(50)
    expect(m.loop).toBe(0)
    const seconds = m.delay!.reduce((a, b) => a + b, 0) / 1000
    expect(seconds).toBeGreaterThan(8)
    expect(seconds).toBeLessThan(20)
  })
})

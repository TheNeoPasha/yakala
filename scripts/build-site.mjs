/**
 * Builds the project's site (https://<account>.github.io/yakala/) into out/site: a page in each language of the app
 * from site/ (the Turkish one at the root, the others in folders such as en/ and pt-br/), and the live demo, which is
 * the real interface with the mock API (vite.web.config.ts).
 *
 *   npm run site                 for the latest published release (asks GitHub for its version and size)
 *   npm run site -- --offline    with package.json's version: for working on the page, never to publish
 *   npm run site -- --serve      builds, then shows it at http://localhost:5175/yakala/ (with or without --offline)
 *
 * Publishing is .github/workflows/site.yml, started by hand (docs/specs/site.md). The output needs no server
 * and asks no other host for anything; the only links that leave it go to GitHub.
 */
import { createHash } from 'node:crypto'
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'vite'
import { hasSince, pathOf, renderNotFound, renderPage, slugOf } from '../site/page.mjs'
import { TEXTS } from '../site/text/index.mjs'
import { bundledPackages, noticesText } from './collect-licenses.mjs'
import { addressesOf, INSTALLER_ASSET, serveSite, SUMS_ASSET } from './lib/site.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

/** The release the page is about (PageOptions in site/page.mjs). @typedef {{ version: string, sizeMb: number, download: string, sums: boolean }} Release */

/** As if this folder's version were out, with all its files: for working on the page and for the pictures. @returns {Release} */
export const thisRelease = () => ({ version: pkg.version, sizeMb: 222, download: `${addressesOf(pkg).repo}/releases/latest/download/${INSTALLER_ASSET}`, sums: true })

/**
 * The latest release, from GitHub's answer to /repos/…/releases/latest. Before 1.0.6 a release had the installer
 * only under its versioned name, which the button then gives, and no list of checksums.
 * @returns {Release}
 */
export function releaseOf(answer, repo) {
  const version = /^v(\d+\.\d+\.\d+)$/.exec(answer?.tag_name ?? '')?.[1]
  if (!version) throw new Error(`the latest release has no version tag: ${answer?.tag_name}`)
  const asset = (name) => (answer.assets ?? []).find((a) => a.name === name)
  const fixed = asset(INSTALLER_ASSET)
  const file = fixed ?? asset(`Yakala-Setup-${version}.exe`)
  if (!file) throw new Error(`release v${version} has no installer`)
  const sums = !!fixed && !!asset(SUMS_ASSET)
  // The READMEs link to both names, so somebody has to notice.
  if (!sums && hasSince(version, '1.0.6')) throw new Error(`release v${version} has no ${fixed ? SUMS_ASSET : INSTALLER_ASSET}: upload everything in Paketler\\Yayin (npm run yayin)`)
  return {
    version,
    sizeMb: Math.round(file.size / 1024 / 1024),
    download: fixed ? `${repo}/releases/latest/download/${INSTALLER_ASSET}` : `${repo}/releases/download/v${version}/${file.name}`,
    sums
  }
}

async function latestRelease({ repo, account, name }) {
  const token = process.env.GITHUB_TOKEN
  const res = await fetch(`https://api.github.com/repos/${account}/${name}/releases/latest`, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'yakala-build-site', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    signal: AbortSignal.timeout(20_000)
  })
  if (!res.ok) throw new Error(`GitHub answered ${res.status} for the latest release (npm run site -- --offline works without it)`)
  return releaseOf(await res.json(), repo)
}

/** The variables of one theme of the app (src/renderer/src/styles/index.css), so that the site has its colours. */
export function themeTokens(css, selector) {
  const at = css.indexOf(`${selector} {`)
  if (at < 0) throw new Error(`src/renderer/src/styles/index.css has no "${selector}" rule any more: see themeTokens in scripts/build-site.mjs`)
  const from = css.indexOf('{', at) + 1
  const body = css.slice(from, css.indexOf('}', from)).replace(/\/\*[\s\S]*?\*\//g, '')
  const lines = body
    .split(';')
    .map((d) => d.trim().replace(/\s+/g, ' '))
    .filter((d) => /^(--yk-[\w-]+|color-scheme):/.test(d))
  if (lines.length < 20) throw new Error(`"${selector}" has only ${lines.length} variables: see themeTokens in scripts/build-site.mjs`)
  return lines.map((d) => `  ${d};`).join('\n')
}

/** The demo page's own policy: nothing it runs may reach any host, so a typed link cannot leave the page. */
export const DEMO_CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'"

/** Turns the renderer's index.html into the demo page; fails when that file no longer has what it changes. */
export function demoHtml(html, version) {
  const once = (from, to) => {
    const parts = html.split(from)
    if (parts.length !== 2) throw new Error(`src/renderer/index.html changed ("${from}"): see demoHtml in scripts/build-site.mjs`)
    html = parts.join(to)
  }
  const csp = /[ \t]*<meta\s+http-equiv="Content-Security-Policy"[\s\S]*?\/>\r?\n/.exec(html)?.[0]
  if (!csp) throw new Error('src/renderer/index.html has no Content-Security-Policy any more: see demoHtml in scripts/build-site.mjs')
  once(csp, '')
  once('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${DEMO_CSP}" />`)
  once(
    '<title>Yakala</title>',
    `<title>Yakala canlı demo · live demo</title>
    <meta name="robots" content="noindex" />
    <meta name="referrer" content="no-referrer" />
    <meta name="yakala-demo" content="${version}" />
    <link rel="icon" href="../favicon.svg" type="image/svg+xml" />
    <link rel="stylesheet" href="./bar.css" />
    <script src="./bar.js"></script>`
  )
  once('<div id="root"></div>', '<div id="yk-demo" role="note"><p></p><a href="../" target="_top"></a></div>\n    <div id="root"></div>')
  return html
}

/** The live demo: the browser preview of the interface with the showcase of the mock (src/renderer/src/mock/showcase.ts). */
export async function buildDemo(outDir, version, vite = {}) {
  await build({
    configFile: join(root, 'vite.web.config.ts'),
    base: './',
    logLevel: 'warn',
    ...vite,
    plugins: [{ name: 'yakala-demo-page', transformIndexHtml: { order: 'post', handler: (html) => demoHtml(html, version) } }],
    build: { outDir, emptyOutDir: true, chunkSizeWarningLimit: 1200 }
  })
  for (const f of ['bar.css', 'bar.js']) copyFileSync(join(root, 'site', 'demo', f), join(outDir, f))
}

/**
 * @param {{ outDir: string, release: Release, demo?: boolean, draft?: boolean, vite?: object }} o
 *   draft: pictures may be missing, because site-pictures.mjs is about to make them
 */
export async function buildSite({ outDir, release, demo = true, draft = false, vite }) {
  const { repo, site } = addressesOf(pkg)
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(join(outDir, 'assets'), { recursive: true })

  /** Files whose name changes with their content: browsers may keep them for ever. */
  const hashed = (name, ext, data) => {
    const file = `${name}-${createHash('sha256').update(data).digest('hex').slice(0, 10)}.${ext}`
    writeFileSync(join(outDir, 'assets', file), data)
    return file
  }
  const inter = join(root, 'node_modules', '@fontsource-variable', 'inter')
  const latin = hashed('inter-latin', 'woff2', readFileSync(join(inter, 'files', 'inter-latin-wght-normal.woff2')))
  const latinExt = hashed('inter-latin-ext', 'woff2', readFileSync(join(inter, 'files', 'inter-latin-ext-wght-normal.woff2')))
  // The Russian page's letters; the other pages fetch it only for the name in their language menu.
  const cyrillic = hashed('inter-cyrillic', 'woff2', readFileSync(join(inter, 'files', 'inter-cyrillic-wght-normal.woff2')))
  const app = readFileSync(join(root, 'src', 'renderer', 'src', 'styles', 'index.css'), 'utf8')
  const tokens = `:root {\n${themeTokens(app, ":root[data-theme='dark']")}\n}\n@media (prefers-color-scheme: light) {\n:root {\n${themeTokens(app, ":root[data-theme='light']")}\n}\n}`
  const css = readFileSync(join(root, 'site', 'site.css'), 'utf8')
    .replace('/* @tokens */', () => tokens)
    .replace('{inter-latin-ext}', latinExt)
    .replace('{inter-latin}', latin)
    .replace('{inter-cyrillic}', cyrillic)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\n\s*\n+/g, '\n')
  const files = { css: hashed('site', 'css', css), js: hashed('site', 'js', readFileSync(join(root, 'site', 'site.js'))), fonts: [latin, latinExt], cyrillic }

  const o = { site, repo, ...release, files }
  for (const t of TEXTS) {
    const dir = join(outDir, pathOf(t.lang))
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'index.html'), renderPage(t, { ...o, root: pathOf(t.lang) ? '../' : './' }))
  }
  writeFileSync(join(outDir, '404.html'), renderNotFound(o))

  for (const name of ['img', ...TEXTS.map((t) => `og-${slugOf(t.lang)}.png`)]) {
    const from = join(root, 'site', name)
    if (existsSync(from) || !draft) cpSync(from, join(outDir, name), { recursive: true })
  }
  copyFileSync(join(root, 'resources', 'icon.svg'), join(outDir, 'favicon.svg'))
  copyFileSync(join(root, 'resources', 'icon.png'), join(outDir, 'icon-512.png'))
  // Optional: files that go to the site's root as they are, such as the proof of ownership a search engine asks for.
  if (existsSync(join(root, 'site', 'root'))) cpSync(join(root, 'site', 'root'), outDir, { recursive: true })
  const pages = TEXTS.map((t) => [t.lang, `${site}${pathOf(t.lang)}`])
  const alternates = [...pages, ['x-default', `${site}en/`]].map(([lang, href]) => `<xhtml:link rel="alternate" hreflang="${lang}" href="${href}"/>`).join('')
  const day = new Date().toISOString().slice(0, 10)
  // The Turkish page first: it is the site's root.
  const first = (a, b) => Number(b[0] === 'tr') - Number(a[0] === 'tr')
  writeFileSync(
    join(outDir, 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n` +
      [...pages].sort(first).map(([, loc]) => `<url><loc>${loc}</loc><lastmod>${day}</lastmod>${alternates}</url>\n`).join('') +
      '</urlset>\n'
  )
  // The notices of what the site carries: the font, the icons and the packages in the demo. The same list as the app's.
  writeFileSync(
    join(outDir, 'lisanslar.txt'),
    `Yakala: GPL-3.0-or-later, Copyright © 2026 The Yakala Authors
Kaynak kodu / source code: ${repo}

${noticesText(bundledPackages())}
`
  )
  if (demo) await buildDemo(join(outDir, 'demo'), release.version, vite)
  return outDir
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const a = addressesOf(pkg)
  const offline = process.argv.includes('--offline')
  const release = offline ? thisRelease() : await latestRelease(a)
  const outDir = join(root, 'out', 'site')
  await buildSite({ outDir, release })
  console.log(`[site] out\\site for ${a.site} (Yakala ${release.version}, ${release.sizeMb} MB → ${release.download})`)
  if (offline) console.log('[site] --offline: only for looking at it. The published site is built for the latest release on GitHub.')
  if (process.argv.includes('--serve')) console.log(`[site] ${(await serveSite(outDir, { base: a.base, port: 5175 })).url}  (Ctrl+C ends it)`)
}

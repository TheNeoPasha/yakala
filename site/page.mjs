/**
 * The HTML of the site: one page per language, made from the texts in text/. No framework and nothing rendered
 * in the browser, so the whole page is there without JavaScript; site.js only adds comfort.
 *
 * The page is built like the app's own download list: the offer to download Yakala is a row of that list.
 */
import { TEXTS } from './text/index.mjs'

/** A language's part of file names and addresses: "tr", "pt-br". */
export const slugOf = (lang) => lang.toLowerCase()

/** Where a language's page is, from the site's root: the Turkish one at the root, the others in a folder ("pt-br/"). */
export const pathOf = (lang) => (lang === 'tr' ? '' : `${slugOf(lang)}/`)

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ENTITIES[c])

/** What belongs together stays on one line: a number and its unit, an arrow and the step before it, the engine's name. */
const together = (html) =>
  html
    .replace(/(\d) (MB|GB|МБ|ГБ)(?![\p{L}\p{N}])/gu, '$1&nbsp;$2')
    .replaceAll(' › ', '&nbsp;› ')
    .replace(/(?<![/\w])yt-dlp(?:\.exe)?/g, '<span class="nb">$&</span>')

/** **bold** and [text](address) in a text; everything else is escaped. An address is https or a #part of the page. */
export const rich = (s) =>
  together(esc(s))
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+|#[\w-]+)\)/g, '<a href="$2">$1</a>')

/** Is `version` the one that brought something, or a newer one? */
export const hasSince = (version, since) => version.localeCompare(since, 'en', { numeric: true }) >= 0

/** Icons in the app's style (Lucide, ISC: its notice goes into the site as lisanslar.txt, scripts/build-site.mjs). */
const ICON = {
  down: '<path d="M12 17V3"/><path d="m6 11 6 6 6-6"/><path d="M19 21H5"/>',
  gem: '<path d="M6 3h12l4 6-10 13L2 9Z"/><path d="M11 3 8 9l4 13 4-13-3-6"/><path d="M2 9h20"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  no: '<circle cx="12" cy="12" r="9"/><path d="m5.7 5.7 12.6 12.6"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  play: '<path d="m7 4 13 8-13 8Z"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>'
}
const icon = (name) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICON[name]}</svg>`

/** The logo's triangle and bar as the full stop of the headline. Turned by a quarter the triangle is a play button. */
const MARK =
  '<svg class="mark" viewBox="140 116 232 286" aria-hidden="true">' +
  '<path class="mark-tri" d="M168 150 344 150 256 296Z" fill="#7547ff" stroke="#7547ff" stroke-width="44" stroke-linejoin="round"/><rect class="mark-bar" x="148" y="352" width="216" height="44" rx="22" fill="#7547ff"/></svg>'

const count = (title, n) => `<h2>${esc(title)} <span class="n" aria-hidden="true">${n}</span></h2>`

/** A drawing of a warning that shows where to press. Deliberately not a copy of the real window. */
const dialog = (d) =>
  `<div class="dialog"><p class="dialog-title">${esc(d.title)}</p><p>${esc(d.text)}</p><p class="dialog-do">` +
  (d.button ? `<span class="press press-link">${esc(d.link)}</span><span class="then" aria-hidden="true">→</span><span class="press">${esc(d.button)}</span>` : `<span class="press">${esc(d.link)}</span>`) +
  `</p><p class="dialog-hint">${rich(d.hint)}</p></div>`

/**
 * @typedef {object} PageOptions
 * @property {string} root      from this page to the site's root: './' or '../'
 * @property {string} site      the site's address, ending in /
 * @property {string} repo      the repository's address, without a slash at the end
 * @property {string} version   the release the button gives
 * @property {number} sizeMb    its installer in MB, as Windows and the app count them (1024 × 1024)
 * @property {string} download  the installer's address
 * @property {boolean} sums     the release has the list of checksums, which the part about safety tells how to use
 * @property {{ css: string, js: string, fonts: string[], cyrillic?: string }} files  names under assets/: the fonts every
 *   page loads first, and the Cyrillic one that the Russian page does
 */

/** @param {object} t a text file (text/tr.mjs, text/en.mjs …)  @param {PageOptions} o */
export function renderPage(t, o) {
  const { root, site, repo, version, sizeMb, download, sums } = o
  const tr = t.lang === 'tr'
  const slug = slugOf(t.lang)
  const self = `${site}${pathOf(t.lang)}`
  const demo = `${root}demo/${tr ? '' : `?lang=${t.lang}`}`
  const fill = (s) => s.replaceAll('{version}', version).replaceAll('{size}', String(sizeMb)).replaceAll('{repo}', repo).replaceAll('{root}', root)
  const say = (s) => rich(fill(s))
  /** An entry may end with the version that brought what it says. The page is about the release it is built for. */
  const known = (entries) => entries.filter(([, , since]) => !since || hasSince(version, since))
  const logo = (size) => `<img src="${root}favicon.svg" width="${size}" height="${size}" alt="">`

  /** A picture with a dark and a light version (scripts/site-pictures.mjs makes them). */
  const shot = (name, { w, h, alt, small = false, lazy = true }) => {
    const src = (theme, size = '') => `${root}img/${name}-${slug}-${theme}${size}.webp`
    const set = (theme) => (small ? `${src(theme, '.1x')} ${w}w, ${src(theme)} ${w * 2}w` : src(theme))
    const sizes = small ? ' sizes="(max-width: 1220px) 92vw, 1120px"' : ''
    return (
      `<picture><source media="(prefers-color-scheme: light)" srcset="${set('light')}"${sizes}>` +
      `<img class="shot" src="${src('dark', small ? '.1x' : '')}"${small ? ` srcset="${set('dark')}"${sizes}` : ''} width="${w}" height="${h}" alt="${esc(alt)}"${lazy ? ' loading="lazy"' : ' fetchpriority="high"'} decoding="async"></picture>`
    )
  }

  /** The row that offers Yakala itself, and what to do once the browser has the file. */
  const getRow = (main) => {
    const g = t.get
    return `<div class="get"${main ? ` id="${tr ? 'indir' : 'download'}"` : ''} data-get>
      <div class="row get-row">
        <span class="thumb thumb-logo">${logo(44)}</span>
        <span class="row-text">
          <strong class="row-title">${esc(fill(g.title))}</strong>
          <span class="meta"><span>${esc(g.system)}</span><span>${esc(fill(g.size))}</span><span class="hide-s">${esc(g.from)}</span></span>
        </span>
        <a class="btn" href="${esc(download)}" data-download>${icon('down')}<span>${esc(g.button)}</span></a>
      </div>
      <div class="next" role="status" data-next hidden>
        <p><b>${esc(g.started)}</b></p>
        <ol>${g.steps.map((s) => `<li>${say(s)}</li>`).join('')}</ol>
        <p><a href="#${t.safe.id}">${esc(g.why)}</a></p>
      </div>
      <div class="elsewhere" data-elsewhere hidden>
        <p>${esc(g.elsewhere)}</p>
        <p class="elsewhere-do"><button type="button" class="btn" data-send data-copied="${esc(g.copied)}">${icon('send')}<span>${esc(g.send)}</span></button> <a href="${esc(download)}">${esc(g.anyway)}</a></p>
      </div>
    </div>`
  }

  const w = t.ways
  const questions = known(t.faq.items)
  const a = t.ai
  const film = `${root}img/film-${slug}`
  // The headline's second line stays together, with the mark as its full stop. On a phone a long one ("langsung
  // tangkap") may wrap before its last word, which keeps the mark (.hl in site.css).
  const second = t.hero.line2.split(' ')
  const last = `<span class="nb">${esc(second.at(-1))}<span class="sr">.</span>${MARK}</span>`
  const headline = `<span class="nb hl">${second.length > 1 ? `${esc(second.slice(0, -1).join(' '))} ` : ''}${last}</span>`
  // Every language under its own name: one that cannot be read is still found. A link, so it works without JavaScript.
  const languages = `<details class="langs" data-langs>
      <summary><span class="sr">${esc(t.nav.languages)}: </span>${icon('globe')}<span>${esc(t.name)}</span></summary>
      <ul>${TEXTS.map((x) => `<li><a href="${root}${pathOf(x.lang)}" hreflang="${x.lang}" lang="${x.lang}"${x.lang === t.lang ? ' aria-current="page"' : ''}>${esc(x.name)}</a></li>`).join('')}</ul>
    </details>`
  const body = `<a class="skip" href="#icerik">${esc(t.skip)}</a>
<header class="top wrap">
  <a class="brand" href="./" aria-current="page">${logo(28)}<span>Yakala</span></a>
  <nav aria-label="${esc(t.nav.label)}">
    <a class="hide-s" href="${demo}">${esc(t.nav.demo)}</a>
    <a class="hide-s" href="#ai">${esc(t.nav.ai)}</a>
    <a class="hide-s" href="#${t.safe.id}">${esc(t.nav.safe)}</a>
    <a class="hide-s" href="${repo}">${esc(t.nav.source)}</a>
  </nav>
  ${languages}
</header>
<main id="icerik">
  <section class="hero wrap">
    <h1>${esc(t.hero.line1)} ${headline}</h1>
    <p class="lead">${say(t.hero.lead)}</p>
    ${getRow(true)}
    <p class="under"><a href="${demo}" data-demo-link>${esc(t.hero.demo)}</a><span class="facts">${t.hero.facts.map((f) => `<span>${esc(f)}</span>`).join('')}</span></p>
  </section>

  <section class="stage wrap">
    <div class="window" data-window data-src="${demo}" data-title="${esc(t.window.frame)}">
      ${shot('pencere', { w: 1180, h: 760, alt: t.window.alt, small: true, lazy: false })}
      <a class="btn try" href="${demo}" data-try>${icon('play')}<span>${esc(t.window.try)}</span></a>
    </div>
    <p class="caption">${esc(t.window.caption)}</p>
  </section>

  <section class="ways wrap">
    <h2>${esc(w.title)}</h2>
    <article class="way">
      <div><h3>${esc(w.paste.title)}</h3><p>${say(w.paste.text)}</p><p class="small">${say(w.paste.note)}</p></div>
      <figure class="film">
        <picture><source media="(prefers-reduced-motion: reduce)" srcset="${film}.still.webp"><img class="shot" src="${film}.webp" width="1000" height="640" alt="${esc(w.paste.alt)}" loading="lazy" decoding="async" data-film data-still="${film}.still.webp"></picture>
        <button type="button" class="film-btn" data-film-btn data-play="${esc(w.paste.play)}" data-stop="${esc(w.paste.stop)}" hidden>${esc(w.paste.stop)}</button>
      </figure>
    </article>
    <article class="way">
      <div><h3>${esc(w.browser.title)}</h3><p>${say(w.browser.text)}</p><p class="small">${say(w.browser.note)}</p></div>
      <figure>${shot('eklenti', { w: 1000, h: 640, alt: w.browser.alt })}</figure>
    </article>
  </section>

  <section class="ai wrap" id="ai">
    <div class="ai-card">
      <div>
        <h2>${esc(a.title)}</h2>
        <p class="lead">${say(a.lead)}</p>
        <dl>${a.points.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${say(v)}</dd></div>`).join('')}</dl>
      </div>
      <div class="chat" data-inview>
        <div class="say say-you"><span class="who">${esc(a.you)}</span><p>${esc(a.ask)}</p></div>
        <div class="row chat-row">
          <span class="thumb thumb-sea" aria-hidden="true"><span>21:24</span></span>
          <span class="row-text">
            <strong class="row-title">${esc(a.row.title)}</strong>
            <span class="meta">${a.row.meta.map((m, i) => `<span${i === 1 ? ' class="chip"' : ''}>${esc(m)}</span>`).join('')}<span class="badge">${icon('gem')}${esc(a.row.lossless)}</span></span>
            <span class="bar" aria-hidden="true"><i></i></span>
            <span class="done">${icon('check')}${esc(a.row.done)}</span>
          </span>
        </div>
        <div class="say"><span class="who">${esc(a.app)}</span><p>${esc(a.answer)}<br><code>${esc(a.path)}</code></p></div>
      </div>
      <div class="ai-apps"><h3>${esc(a.appsTitle)}</h3><ul>${a.apps.map((x) => `<li>${esc(x)}</li>`).join('')}</ul><p class="small">${say(a.appsNote)}</p><p class="small">${say(a.developers)}</p></div>
    </div>
  </section>

  <section class="quality wrap">
    <div class="split">
      <div><h2>${esc(t.quality.title)}</h2><p>${say(t.quality.text)}</p></div>
      <ol class="stages" data-inview>${t.quality.stages.map(([k, v]) => `<li><span class="bar" aria-hidden="true"><i></i></span><span>${esc(k)}</span><span class="stage-what">${esc(v)}</span></li>`).join('')}</ol>
    </div>
    <div class="options">${t.quality.options.map((x, i) => `<div class="option${i === 1 ? ' option-on' : ''}"><h3>${esc(x.name)}</h3><p class="chips">${x.chips.map((c) => `<span>${esc(c)}</span>`).join('')}</p><p>${say(x.text)}</p></div>`).join('')}</div>
  </section>

  <section class="limits wrap">
    ${count(t.limits.title, t.limits.items.length)}
    <ul>${t.limits.items.map(([k, v]) => `<li class="row">${icon('no')}<span class="row-text"><strong class="row-title">${esc(k)}</strong><span class="row-note">${say(v)}</span></span></li>`).join('')}</ul>
  </section>

  <section class="safe wrap" id="${t.safe.id}">
    <h2>${esc(t.safe.title)}</h2>
    <p class="lead">${say(t.safe.text)}${sums ? ` ${say(t.safe.canCheck)}` : ''}</p>
    <div class="split">
      <div><h3>${esc(t.safe.whyTitle)}</h3><p>${say(t.safe.why)}</p><p>${say(t.safe.sac)}</p><p>${say(t.safe.antivirus)}</p></div>
      <div><h3>${esc(t.safe.doTitle)}</h3><div class="dialogs">${dialog(t.safe.dialogs.browser)}${dialog(t.safe.dialogs.windows)}</div></div>
    </div>${
      sums
        ? `
    <div class="check">
      <h3>${esc(t.safe.checkTitle)}</h3>
      <p>${say(t.safe.check)}</p>
      <div class="cmd"><pre tabindex="0"><code>${esc(t.safe.command)}</code></pre><button type="button" class="btn btn-2" data-copy data-copied="${esc(t.safe.copied)}" hidden><span>${esc(t.safe.copy)}</span></button></div>
      <div class="split"><p class="small">${say(t.safe.checkNote)}</p>${known([t.safe.updates]).map(([k, v]) => `<div><h3>${esc(k)}</h3><p class="small">${say(v)}</p></div>`).join('')}</div>
    </div>`
        : ''
    }
  </section>

  <section class="questions wrap">
    <div class="split">
      <div>
        ${count(t.faq.title, questions.length)}
        ${questions.map(([q, v]) => `<details><summary>${esc(q)}${icon('plus')}</summary><p>${say(v)}</p></details>`).join('\n        ')}
      </div>
      <div id="${t.privacy.id}">
        <h2>${esc(t.privacy.title)}</h2>
        ${known(t.privacy.items).map(([k, v]) => `<h3>${esc(k)}</h3><p>${say(v)}</p>`).join('\n        ')}
      </div>
    </div>
  </section>

  <section class="end wrap">
    <h2>${esc(t.end.title)}</h2>
    ${getRow(false)}
  </section>
</main>
<footer class="wrap">
  <ul>${t.end.links.map(([k, v]) => `<li><a href="${esc(fill(v))}">${esc(k)}</a></li>`).join('')}</ul>
  <p>${say(t.end.legal)}</p>
</footer>`

  const m = t.meta
  const head = `<meta name="description" content="${esc(m.description)}">
<link rel="canonical" href="${self}">
${TEXTS.map((x) => `<link rel="alternate" hreflang="${x.lang}" href="${site}${pathOf(x.lang)}">`).join('\n')}
<link rel="alternate" hreflang="x-default" href="${site}en/">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Yakala">
<meta property="og:locale" content="${t.locale}">
<meta property="og:url" content="${self}">
<meta property="og:title" content="${esc(m.ogTitle)}">
<meta property="og:description" content="${esc(m.ogDescription)}">
<meta property="og:image" content="${site}og-${slug}.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(m.ogAlt)}">
<meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'Yakala',
    url: self,
    image: `${site}icon-512.png`,
    description: m.description,
    applicationCategory: 'MultimediaApplication',
    operatingSystem: 'Windows 10, Windows 11',
    softwareVersion: version,
    fileSize: `${sizeMb} MB`,
    downloadUrl: download,
    license: `${repo}/blob/main/LICENSE`,
    isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'TRY' }
  }).replaceAll('<', '\\u003c')}</script>`
  return documentOf({ lang: t.lang, title: m.title, head, body, ...o })
}

/**
 * GitHub Pages serves 404.html for every unknown address, at any depth: so its addresses start at the host (/yakala/…).
 * It says it in every language: Turkish and English first, the others after them.
 */
export function renderNotFound(o) {
  const root = new URL(o.site).pathname
  const rank = (t) => ['tr', 'en'].indexOf(t.lang) >>> 0
  const order = [...TEXTS].sort((a, b) => rank(a) - rank(b))
  const part = (t) =>
    `<div lang="${t.lang}"><h1 class="lost-h">${esc(t.notFound.title)}</h1><p>${esc(t.notFound.text)}</p><p><a href="${root}${pathOf(t.lang)}">${esc(t.notFound.home)}</a></p></div>`
  return documentOf({ lang: 'tr', title: 'Yakala', head: '<meta name="robots" content="noindex">', body: `<main class="wrap lost">${order.map(part).join('')}</main>`, ...o, root })
}

/** Everything comes from this site: the policy makes the browser keep that promise too. */
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; frame-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'"

function documentOf({ lang, title, head, body, root, files }) {
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light">
<meta name="referrer" content="no-referrer">
<title>${esc(title)}</title>
<link rel="icon" href="${root}favicon.svg" type="image/svg+xml">
${[...files.fonts, ...(lang === 'ru' && files.cyrillic ? [files.cyrillic] : [])].map((f) => `<link rel="preload" href="${root}assets/${f}" as="font" type="font/woff2" crossorigin>`).join('\n')}
<link rel="stylesheet" href="${root}assets/${files.css}">
<script src="${root}assets/${files.js}" defer></script>
${head}
</head>
<body>
${body}
</body>
</html>
`
}

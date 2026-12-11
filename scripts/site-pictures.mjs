/**
 * Makes every picture of the README and the site anew, in each language of the site (npm run site:pictures):
 *
 *   site/img/pencere-<lang>-<theme>.webp   the main window (and .1x.webp at half the size)
 *   site/img/film-<lang>.webp              the short film (and .still.webp, its first picture)
 *   site/img/eklenti-<lang>-<theme>.webp   the browser extension on a sample page
 *   site/og-<lang>.png                     what a shared link shows; site/github.png for the repository's settings
 *   site/img/dugme-<lang>.png              the download button of the README (Turkish and English: the READMEs')
 *
 * <lang> is the language's part of addresses (slugOf in site/page.mjs: tr, en, de, pt-br …).
 *
 * Everything in them is the real interface with made-up data (src/renderer/src/mock/showcase.ts), filmed in
 * Playwright's Chromium from a local server. Nothing from this computer gets into a picture, and nothing goes
 * online. Run it when the interface has visibly changed, look at every picture, then commit them.
 * `-- pencere` (or film, eklenti, baglanti) makes only that kind; `-- --lang=de,ru` only those languages' pictures.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { slugOf } from '../site/page.mjs'
import { TEXTS } from '../site/text/index.mjs'
import { buildSite, thisRelease } from './build-site.mjs'
import { addressesOf, serveSite } from './lib/site.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const img = join(root, 'site', 'img')
/** The site's languages, Turkish and English first (they are the READMEs'), as the demo's ?lang= names them. */
const ALL_LANGS = TEXTS.map((t) => t.lang).sort((a, b) => (['tr', 'en'].indexOf(a) >>> 0) - (['tr', 'en'].indexOf(b) >>> 0))
/** The languages this run makes pictures of (makePictures' `langs`). */
let LANGS = ALL_LANGS
/** The locale Chromium is started in: the page's numbers and dates are the app's own anyway. */
const LOCALE = { tr: 'tr-TR', en: 'en-US', de: 'de-DE', es: 'es-ES', id: 'id-ID', it: 'it-IT', 'pt-BR': 'pt-BR', ru: 'ru-RU' }
const THEMES = ['dark', 'light']
const KINDS = ['pencere', 'film', 'eklenti', 'baglanti']
/** When every picture is taken, so that the rows say "9 dk önce" and "dün" in every run. */
const TIME = Date.parse('2026-12-02T14:30:00+03:00')
const done = (file) => console.log(`[pictures] ${file.slice(root.length + 1)}  ${Math.round(statSync(file).size / 1024)} KB`)

/** Waits for Chromium, but not for ever: on a busy computer an answer now and then never comes. */
function patiently(what, promise, ms = 20_000) {
  let timer
  const late = new Promise((_, fail) => (timer = setTimeout(() => fail(new Error(`${what}: no answer in ${ms / 1000} s`)), ms)))
  return Promise.race([promise, late]).finally(() => clearTimeout(timer))
}

/** One kind of pictures in a browser of its own; when that fails, twice more in a new one. Only the last try's errors count. */
async function inBrowser(make, errors) {
  for (let left = 2; ; left--) {
    // Drawn without the graphics card: the same pictures on every computer, also while another program keeps the card busy.
    const browser = await chromium.launch({ args: ['--disable-gpu'] })
    const found = []
    try {
      await make(browser, found)
      errors.push(...found)
      return
    } catch (e) {
      if (!left) throw e
      console.log(`[pictures] once more: ${e instanceof Error ? e.message.split('\n')[0] : e}`)
    } finally {
      await patiently('closing Chromium', browser.close()).catch(() => undefined)
    }
  }
}

/** Pages whose errors count, with the same place, time and random numbers in every run. */
async function openPage(browser, o, errors) {
  const page = await browser.newPage({ timezoneId: 'Europe/Istanbul', ...o })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && errors.push(m.text()))
  await page.addInitScript(() => {
    let x = 123456789
    Math.random = () => ((x ^= x << 13), (x ^= x >>> 17), (x ^= x << 5), (x >>> 0) / 4294967296)
  })
  return page
}

/** The demo without its note: the app's window alone. */
async function openDemo(browser, url, { lang, theme, width, height, scale }, errors) {
  const page = await openPage(browser, { viewport: { width, height }, colorScheme: theme, deviceScaleFactor: scale, locale: LOCALE[lang] ?? 'en-US' }, errors)
  await page.clock.install({ time: TIME })
  await page.clock.setFixedTime(TIME) // it stays that moment however long the page takes to load
  await page.goto(`${url}demo/?lang=${lang}&theme=${theme}&freeze=1&latency=700`)
  await page.addStyleTag({ content: '#yk-demo{display:none!important}' })
  await page.evaluate(() => document.fonts.ready)
  await page.locator('[role=row]').first().waitFor()
  await page.waitForTimeout(700)
  return page
}

/**
 * Takes the page's time into our hands: Playwright's clock for the scripts, each animation's own for CSS. Nothing moves
 * until the returned function moves it on, so it does not matter how fast the computer is.
 */
async function holdTime(page) {
  await page.clock.setSystemTime(TIME)
  await page.clock.pauseAt(TIME + 1_500)
  await page.evaluate(() => {
    const times = new WeakMap()
    window.__moveAnimations = (ms) => {
      for (const a of document.getAnimations()) {
        // One that is new began during this step. (A bar that is told its next width in every step starts over each time.)
        const t = (times.get(a) ?? 0) + ms
        times.set(a, t)
        a.pause()
        if (t < a.effect.getComputedTiming().endTime) a.currentTime = t
        else a.finish()
      }
    }
    window.__moveAnimations(0)
    return window.__yakalaMock.freeze(false)
  })
  return async (ms) => {
    await page.clock.runFor(ms)
    const step = page.evaluate(async (t) => {
      const message = () =>
        new Promise((r) => {
          const c = new MessageChannel()
          c.port1.onmessage = r
          c.port2.postMessage(0)
        })
      // React draws in messages, which no clock holds: two rounds later they are through.
      await message()
      await message()
      // Nor does a clock hold the decoding of a new <img>: the row of a finished video would be without its picture for a moment.
      await Promise.all([...document.images].filter((i) => i.getBoundingClientRect().top < innerHeight).map((i) => i.decode().catch(() => undefined)))
      await message()
      window.__moveAnimations(t)
    }, ms)
    await patiently('the next step', step)
  }
}

/** Windows 11's round corners, cut out, with a hairline so that the light window has an edge on a white page. */
async function windowPicture(png, file, theme, width) {
  const w = width
  const h = Math.round((width * 760) / 1180)
  const r = 8 * (width / 1180)
  const mask = Buffer.from(`<svg width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="${r}"/></svg>`)
  const edge = Buffer.from(`<svg width="${w}" height="${h}"><rect x=".5" y=".5" width="${w - 1}" height="${h - 1}" rx="${r}" fill="none" stroke="${theme === 'dark' ? '#fff' : '#000'}" stroke-opacity=".14"/></svg>`)
  const flat = await sharp(png).resize({ width: w, height: h }).composite([{ input: edge }]).png().toBuffer()
  // Without the preset WebP's smoothing bites notches into the progress bar.
  await sharp(flat).ensureAlpha().composite([{ input: mask, blend: 'dest-in' }]).webp({ preset: 'drawing', quality: 82, effort: 6, smartSubsample: true }).toFile(file)
  done(file)
}

async function windows(browser, url, errors) {
  for (const lang of LANGS) {
    for (const theme of THEMES) {
      const page = await openDemo(browser, url, { lang, theme, width: 1180, height: 760, scale: 2 }, errors)
      const move = await holdTime(page)
      for (let ms = 0; ms < 1000; ms += 100) await move(100)
      const png = await page.screenshot({ animations: 'allow' })
      await windowPicture(png, join(img, `pencere-${slugOf(lang)}-${theme}.webp`), theme, 2360)
      await windowPicture(png, join(img, `pencere-${slugOf(lang)}-${theme}.1x.webp`), theme, 1180)
      await page.close()
    }
  }
}

/**
 * The film: a link is pasted, "En uyumlu" is chosen, the video arrives. The page stands still while a picture is
 * taken, so the film runs evenly however slow the computer is.
 */
async function film(browser, url, lang, errors) {
  const STEP = 80 // 12.5 pictures a second
  const page = await openDemo(browser, url, { lang, theme: 'dark', width: 1000, height: 640, scale: 1 }, errors)
  // The second rule: a row gets a new <img> when its video is done, and that one must not fade in anew.
  await page.addStyleTag({ content: '#yk-cursor{position:fixed;z-index:2147483647;left:0;top:0;width:24px;height:24px;pointer-events:none;filter:drop-shadow(0 2px 3px rgb(0 0 0/.45))}[role=row] img{transition:none!important}' })
  await page.evaluate(() => {
    const cursor = document.createElement('div')
    cursor.id = 'yk-cursor'
    cursor.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 3l14 8.2-6.2 1.3L9.6 18.6z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>'
    document.body.append(cursor)
    // The two running rows would finish while the film hurries the new one on: it starts without them.
    return window.__yakalaMock.api.remove(['vitrin-1', 'vitrin-2'])
  })
  await page.waitForTimeout(700)
  const move = await holdTime(page)
  const cdp = await page.context().newCDPSession(page)
  const pictures = []
  const delays = []
  let at = { x: 760, y: 560 }
  /** Films `ms`, moving the pointer to `to`; `faster` also moves the simulated download on by that many times the time. */
  const roll = async (ms, { to, faster = 0 } = {}) => {
    const from = at
    const n = Math.max(1, Math.round(ms / STEP))
    for (let i = 1; i <= n; i++) {
      if (to) {
        const t = i / n
        const e = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2
        at = { x: Math.round(from.x + (to.x - from.x) * e), y: Math.round(from.y + (to.y - from.y) * e) }
        await page.mouse.move(at.x, at.y)
      }
      if (faster) await page.evaluate((t) => window.__yakalaMock.step(t), STEP * faster)
      await move(STEP)
      await page.evaluate(({ x, y }) => (document.getElementById('yk-cursor').style.transform = `translate(${x}px,${y}px)`), at)
      const picture = Buffer.from((await patiently('a picture', cdp.send('Page.captureScreenshot', { format: 'png' }))).data, 'base64')
      // A picture like the one before it only makes that one stay longer.
      if (pictures.at(-1)?.equals(picture)) delays[delays.length - 1] += STEP
      else {
        pictures.push(picture)
        delays.push(STEP)
      }
    }
  }
  const click = async () => {
    await page.mouse.down()
    await page.mouse.up()
  }
  const spot = async (locator) => {
    const b = await locator.boundingBox()
    if (!b) throw new Error(`film: not there any more: ${locator}`)
    return { x: Math.round(b.x + b.width * 0.6), y: Math.round(b.y + b.height * 0.55) }
  }
  const firstRow = () => page.locator('[role=row]').first().getAttribute('data-status')
  const dialog = page.getByRole('dialog')
  // The window's own word for its Download button, in the language it is filmed in.
  const download = await page.evaluate(() => window.__yakalaMock.words().add.download)

  await roll(700, { to: { x: 420, y: 74 } })
  await click()
  await roll(350)
  await page.evaluate(() => {
    const field = document.querySelector('input')
    const data = new DataTransfer()
    data.setData('text/plain', 'https://www.youtube.com/watch?v=ornek')
    field.focus()
    field.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await roll(1900)
  await roll(650, { to: await spot(dialog.getByRole('radio').filter({ hasText: 'H.264' }).first()) })
  await click()
  await roll(800)
  await roll(600, { to: await spot(dialog.getByRole('button', { name: download, exact: true })) })
  await roll(160)
  await click()
  await roll(500)
  await roll(400, { to: { x: 700, y: 330 } })
  await roll(3000, { faster: 11 })
  for (let i = 0; i < 60 && (await firstRow()) !== 'completed'; i++) {
    const running = (await firstRow()) === 'downloading'
    await roll(STEP, { faster: running ? 11 : 0 })
    if (!running) await move(120)
  }
  if ((await firstRow()) !== 'completed') throw new Error('film: the download did not finish')
  await roll(1900)
  await page.close()

  const file = join(img, `film-${slugOf(lang)}.webp`)
  await sharp(pictures, { join: { animated: true } }).webp({ quality: 75, effort: 5, smartSubsample: true, loop: 0, delay: delays }).toFile(file)
  done(file)
  const still = join(img, `film-${slugOf(lang)}.still.webp`)
  await sharp(pictures[0]).webp({ quality: 80, effort: 6 }).toFile(still)
  done(still)
  console.log(`[pictures] film-${slugOf(lang)}: ${delays.reduce((a, b) => a + b, 0) / 1000} s, ${pictures.length} pictures`)
}

/** What links to the site and the repository show, and the README's button: drawn with the site's own files. */
async function links(browser, url, errors) {
  const html = readFileSync(join(root, 'out', 'pictures', 'index.html'), 'utf8')
  const mark = /<svg class="mark"[\s\S]*?<\/svg>/.exec(html)?.[0]
  if (!mark) throw new Error('the page has no .mark any more: see links() in scripts/site-pictures.mjs')
  const base = `*{box-sizing:border-box;margin:0}html,body{width:100%;height:100%;overflow:hidden}body{font-family:'Inter Variable';font-feature-settings:'cv11','ss03';-webkit-font-smoothing:antialiased}`
  const draw = async ({ width, height, scale = 1, css, body, file, transparent = false }) => {
    const page = await openPage(browser, { viewport: { width, height }, deviceScaleFactor: scale, colorScheme: 'dark' }, errors)
    await page.goto(`${url}?blank`) // the site's own page: its font and pictures are there
    await page.evaluate((b) => (document.body.innerHTML = b), body)
    await page.evaluate((c) => {
      const sheet = new CSSStyleSheet()
      sheet.replaceSync(c)
      document.adoptedStyleSheets = [sheet]
    }, base + css)
    await page.evaluate(() => Promise.all([document.fonts.ready, ...[...document.images].map((i) => i.decode())]))
    await page.waitForTimeout(1400) // the mark lands
    // 256 colours are enough for a button.
    const png = transparent ? { palette: true, quality: 92, effort: 10, dither: 0.7 } : { compressionLevel: 9, adaptiveFiltering: true }
    await sharp(await page.screenshot({ omitBackground: transparent })).png(png).toFile(file)
    done(file)
    await page.close()
  }
  const card = (title, text, lang) =>
    `<div class="t"><div class="b"><img src="./favicon.svg" width="46" height="46">Yakala</div><h1>${title}${mark}</h1><p>${text}</p></div><img class="w" src="./img/pencere-${slugOf(lang)}-dark.webp">`
  const css = `body{background:#0b0b10;color:#f4f4f6}
.t{position:absolute;left:64px;top:56px}.b{display:flex;align-items:center;gap:14px;font-size:30px;font-weight:620;letter-spacing:-.02em}
h1{margin-top:34px;max-width:none;font-size:92px;line-height:.98;font-weight:680;letter-spacing:-.05em}h1 svg{width:.5em;height:.62em;margin-left:.1em;vertical-align:-.02em;overflow:visible}
p{margin-top:22px;font-size:27px;line-height:1.4;color:#a1a1aa}.w{position:absolute;left:64px;top:392px;width:1072px;height:auto;max-width:none}`
  const text = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
  for (const t of TEXTS.filter((x) => LANGS.includes(x.lang))) {
    // The headline of the page in two lines (the Turkish one breaks after its first word), and the line under it.
    const title = t.lang === 'tr' ? 'İnternetten<br>ne istersen yakala' : `${text(t.hero.line1)}<br>${text(t.hero.line2)}`
    await draw({ width: 1200, height: 630, css, body: card(title, text(t.meta.card), t.lang), file: join(root, 'site', `og-${slugOf(t.lang)}.png`) })
    // The buttons are the READMEs', which are in Turkish and English.
    if (t.lang !== 'tr' && t.lang !== 'en') continue
    const label = t.lang === 'tr' ? 'Windows için indir' : 'Download for Windows'
    const width = t.lang === 'tr' ? 252 : 284
    await draw({
      width,
      height: 60,
      scale: 2,
      transparent: true,
      css: `html,body{background:transparent!important}a{position:absolute;inset:3px 3px 5px;display:flex;align-items:center;justify-content:center;gap:11px;border-radius:13px;color:#fff;background:#7547ff;font-size:19px;font-weight:630;letter-spacing:-.01em;text-decoration:none}svg{width:21px;height:21px;fill:none;stroke:#fff;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}`,
      body: `<a><svg viewBox="0 0 24 24"><path d="M12 17V3"/><path d="m6 11 6 6 6-6"/><path d="M19 21H5"/></svg>${label}</a>`,
      file: join(img, `dugme-${t.lang}.png`)
    })
  }
  if (!LANGS.includes('en')) return
  await draw({
    width: 1280,
    height: 640,
    css: css.replace('width:1072px', 'width:1152px'),
    // GitHub's page opens in English: so does the picture a shared link to it shows.
    body: card('Anything on the web,<br>catch it', 'A free, open-source download manager for Windows', 'en'),
    file: join(root, 'site', 'github.png')
  })
}

/** The real extension in its own test browser (tests/site/extension-picture.test.ts). Needs ffmpeg (npm run fetch-bin). */
async function extension(tmp) {
  // Vitest's caches stay out of node_modules, which another folder of the project may be using at this moment.
  const r = spawnSync(process.execPath, [join(root, 'node_modules', 'vitest', 'vitest.mjs'), 'run', '--fsModuleCachePath=test-output/.fsm', '--cache=false', 'tests/site/extension-picture.test.ts'], {
    cwd: root,
    env: { ...process.env, YAKALA_PICTURES: tmp, YAKALA_PICTURE_LANGS: LANGS.join(',') },
    stdio: 'inherit',
    windowsHide: true
  })
  if (r.status !== 0) throw new Error('the pictures of the extension could not be taken (see above)')
  if (!existsSync(join(tmp, `eklenti-${slugOf(LANGS[0])}-dark.png`)))
    throw new Error("the pictures of the extension were skipped: Playwright's Chromium (npx playwright install chromium) or ffmpeg (npm run fetch-bin) is missing")
  for (const lang of LANGS) {
    for (const theme of THEMES) {
      const file = join(img, `eklenti-${slugOf(lang)}-${theme}.webp`)
      await sharp(join(tmp, `eklenti-${slugOf(lang)}-${theme}.png`)).webp({ quality: 80, effort: 6, smartSubsample: true }).toFile(file)
      done(file)
    }
  }
}

/** @param {{ only?: string, langs?: string[], vite?: object }} o */
export async function makePictures({ only = '', langs = ALL_LANGS, vite } = {}) {
  if (only && !KINDS.includes(only)) throw new Error(`there is no kind "${only}", only ${KINDS.join(', ')}`)
  const unknown = langs.filter((l) => !ALL_LANGS.includes(l))
  if (unknown.length || !langs.length) throw new Error(`no such language: ${unknown.join(', ')} (there are ${ALL_LANGS.join(', ')})`)
  LANGS = ALL_LANGS.filter((l) => langs.includes(l))
  const wanted = (kind) => !only || kind === only
  mkdirSync(img, { recursive: true })
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const outDir = join(root, 'out', 'pictures')
  const site = { outDir, release: thisRelease(), draft: true }
  await buildSite({ ...site, vite })
  const server = await serveSite(outDir, { base: addressesOf(pkg).base })
  const tmp = mkdtempSync(join(tmpdir(), 'yakala-pictures-'))
  const errors = []
  try {
    if (wanted('pencere')) await inBrowser((browser, found) => windows(browser, server.url, found), errors)
    if (wanted('film')) for (const lang of LANGS) await inBrowser((browser, found) => film(browser, server.url, lang, found), errors)
    if (wanted('eklenti')) await extension(tmp)
    if (wanted('baglanti')) {
      // They show the window's picture: take the one just made.
      await buildSite({ ...site, demo: false })
      await inBrowser((browser, found) => links(browser, server.url, found), errors)
    }
    if (errors.length) throw new Error(`the pages reported problems:\n  ${[...new Set(errors)].join('\n  ')}`)
  } finally {
    await server.close()
    rmSync(tmp, { recursive: true, force: true })
    rmSync(outDir, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2)
  const langs = args.find((a) => a.startsWith('--lang='))?.slice('--lang='.length).split(',')
  await makePictures({ only: args.find((a) => !a.startsWith('--')), ...(langs ? { langs } : {}) })
  console.log('[pictures] look at every one of them before committing: no real video, channel, person, file name or path may be in them')
}

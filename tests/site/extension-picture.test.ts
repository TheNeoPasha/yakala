/**
 * The picture of the browser extension for the README and the site: the real extension, in Playwright's
 * Chromium, on a made-up page of our own, talking to the tests' fake app (its own port window, never
 * 47821–47830). It is a test file only because the harness is TypeScript; it does nothing unless
 * YAKALA_PICTURES names the folder to write to (scripts/site-pictures.mjs sets it).
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { describe, expect, test } from 'vitest'
import { LANGS, localeOf } from '../../src/shared/languages'
import type { Lang, MediaInfo, QualityOption } from '../../src/shared/types'
import { dicts } from '../../src/renderer/src/i18n'
import { sceneThumb } from '../../src/renderer/src/mock/thumbs'
import { buttonState, ensureMedia, ffmpegAvailable, launchBrowser, panelState, QUALITIES, startApp, startSite, waitFor, type ChromeLike } from '../extension/harness'

declare const chrome: ChromeLike

const outDir = process.env['YAKALA_PICTURES']
/** The languages scripts/site-pictures.mjs asks for (all when it names none). */
const wanted = (process.env['YAKALA_PICTURE_LANGS'] ?? '').split(',').filter(Boolean)

/** The made-up page around the video, in the language of the picture (its title is the demo's sample: mock/showcase.ts). */
const TEXT: Record<Lang, { site: string; title: string; views: string }> = {
  tr: { site: 'Örnek site', title: 'Kayalıklarda Gün Batımı', views: 'Örnek video' },
  en: { site: 'Sample site', title: 'Sunset over the Cliffs', views: 'Sample video' },
  de: { site: 'Beispielseite', title: 'Sonnenuntergang über den Klippen', views: 'Beispielvideo' },
  es: { site: 'Sitio de ejemplo', title: 'Atardecer en los acantilados', views: 'Vídeo de ejemplo' },
  id: { site: 'Situs contoh', title: 'Matahari Terbenam di Tebing', views: 'Video contoh' },
  it: { site: 'Sito di esempio', title: 'Tramonto sulle scogliere', views: 'Video di esempio' },
  'pt-BR': { site: 'Site de exemplo', title: 'Pôr do sol nas falésias', views: 'Vídeo de exemplo' },
  ru: { site: 'Пример сайта', title: 'Закат над скалами', views: 'Пример видео' }
}

/** The sound rows as the engine names them (qualities.ts), with sizes that belong to a video of 12:34. */
const SOUND: Record<string, Partial<QualityOption>> = {
  audio: { label: 'Opus', detail: '160 kbps', filesize: 14_900_000 },
  'audio-m4a': { label: 'AAC', detail: '128 kbps', filesize: 12_100_000 }
}

const page_ = (lang: Lang, dark: boolean): string => {
  const t = TEXT[lang]
  const c = dark ? { bg: '#0f0f12', bar: '#17171c', line: '#26262e', fg: '#f1f1f4', mute: '#9a9aa5' } : { bg: '#f3f2ef', bar: '#ffffff', line: '#e4e2dd', fg: '#1b1b1f', mute: '#6a6a74' }
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>${t.title}</title><style>
  :root{color-scheme:${dark ? 'dark' : 'light'}}
  body{margin:0;font:15px/1.5 "Segoe UI",system-ui,sans-serif;background:${c.bg};color:${c.fg}}
  header{height:52px;display:flex;align-items:center;padding:0 28px;font-weight:650;background:${c.bar};border-bottom:1px solid ${c.line}}
  main{width:800px;margin:44px 0 0 52px}
  .v{position:relative}
  video{display:block;width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:18px}
  .art{position:absolute;inset:0;pointer-events:none;border-radius:14px;background:url('${sceneThumb('desert', 12)}') center/cover}
  h1{font-size:21px;margin:16px 0 2px}p{margin:0;color:${c.mute}}
  </style></head><body><header>${t.site}</header><main><div class="v"><video src="/media/v.mp4" muted loop autoplay playsinline></video><div class="art"></div></div><h1>${t.title}</h1><p>${t.views}</p></main></body></html>`
}

const canRun = !!outDir && ffmpegAvailable() && existsSync(chromium.executablePath())

describe.skipIf(!canRun)('the picture of the extension', () => {
  for (const lang of LANGS.filter((l) => !wanted.length || wanted.includes(l))) {
    for (const theme of ['dark', 'light'] as const) {
      test(`${lang}, ${theme}`, async () => {
        const site = await startSite(ensureMedia())
        const app = await startApp(site.origin)
        app.settings.update({ language: lang })
        const t = TEXT[lang]
        app.manager.probeImpl = async (req) => {
          const info: MediaInfo = {
            url: req.url,
            webpageUrl: req.url,
            id: 'ornek',
            title: t.title,
            extractor: 'Generic',
            site: t.site,
            duration: 754,
            thumbnail: `${site.origin}/vitrin-kapak.svg`,
            qualities: QUALITIES.filter((q) => !['h1440', 'audio-mp3'].includes(q.id)).map((q) => ({ ...q, ...SOUND[q.id] })),
            formats: [],
            subtitles: []
          }
          return { type: 'video', info }
        }
        const browser = await launchBrowser({ ports: app.portWindow, colorScheme: theme, scale: 2, locale: localeOf(lang) })
        try {
          if (app.override) await browser.sw.evaluate((ports) => chrome.storage.local.set({ apiPortsOverride: ports }), app.override)
          const page = await browser.context.newPage()
          await page.setViewportSize({ width: 1000, height: 640 })
          await page.route('**/vitrin.html', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: page_(lang, theme === 'dark') }))
          // The panel shows http(s) pictures only: the drawn scene gets an address of its own.
          await browser.context.route('**/vitrin-kapak.svg', (r) => r.fulfill({ contentType: 'image/svg+xml', body: decodeURIComponent(sceneThumb('desert', 12).split(',').slice(1).join(',')) }))
          await page.goto(`${site.origin}/vitrin.html`)
          await page.mouse.move(380, 300, { steps: 4 })
          await page.mouse.move(420, 330, { steps: 3 })
          const button = await waitFor(() => buttonState(page), (s) => !!s && s.shown, 8_000, 'the İndir button')
          const b = button!.box
          await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 3 })
          await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
          const panel = await waitFor(() => panelState(page), (p) => !!p && p.open && p.view === 'result', 10_000, 'the list of qualities')
          expect(panel!.text).toContain(dicts[lang].add.compatible)
          const row = panel!.rows.find((r) => r.quality === 'compat-h1080')!
          await page.mouse.move(row.box.x + row.box.width * 0.7, row.box.y + row.box.height / 2, { steps: 3 })
          await page.waitForTimeout(500)
          await page.screenshot({ path: join(outDir!, `eklenti-${lang.toLowerCase()}-${theme}.png`) })
        } finally {
          await browser.close()
          await app.stop()
          await site.close()
        }
      })
    }
  }
})

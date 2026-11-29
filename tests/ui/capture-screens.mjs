/**
 * Captures every UI screen of the browser preview (mock API) as PNGs.
 *
 *   node tests/ui/capture-screens.mjs [baseUrl] [filter]
 *
 * baseUrl defaults to http://localhost:5174 (start it with `npm run web`). Output goes to
 * test-output/ui/<name>-<theme>-<w>x<h>.png. `filter` keeps only scenarios whose name contains it.
 */
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const base = (process.argv[2] || 'http://localhost:5174').replace(/\/$/, '')
const filter = process.argv[3] || ''
const outDir = resolve('test-output/ui')
mkdirSync(outDir, { recursive: true })

const YT = 'https://www.youtube.com/watch?v=Kapadokya4K'
const PL = 'https://www.youtube.com/playlist?list=PLsaklicennetler'
const ZIP = 'https://cdn.example-files.net/Tatil_Fotograflari_2026.zip'
const DRM = 'https://www.netflix.com/watch/81234567'

/** name, query string, extra async steps(page), wait ms */
const scenarios = [
  { name: 'list', q: 'clipboard=0', wait: 1600, freeze: true },
  { name: 'list-toasts', q: '', wait: 5200, freeze: true },
  { name: 'empty', q: 'scenario=empty&clipboard=0', wait: 900 },
  { name: 'add-probing', q: `clipboard=0&latency=600000&probe=${encodeURIComponent(YT)}`, wait: 1400, freeze: true },
  { name: 'add-video', q: `clipboard=0&latency=200&probe=${encodeURIComponent(YT)}`, wait: 1500, freeze: true },
  {
    name: 'add-video-formats',
    q: `clipboard=0&latency=200&probe=${encodeURIComponent(YT)}`,
    wait: 1500,
    freeze: true,
    steps: async (page) => {
      await page.getByRole('button', { name: /Tüm formatlar|All formats/ }).click()
      await page.waitForTimeout(400)
      await page.locator('[role=dialog] .overflow-y-auto').first().evaluate((el) => el.scrollTo(0, 420))
      await page.waitForTimeout(200)
    }
  },
  { name: 'add-playlist', q: `clipboard=0&latency=200&probe=${encodeURIComponent(PL)}`, wait: 1500, freeze: true },
  { name: 'add-file', q: `clipboard=0&latency=200&probe=${encodeURIComponent(ZIP)}`, wait: 1500, freeze: true },
  { name: 'add-error', q: `clipboard=0&latency=200&probe=${encodeURIComponent(DRM)}`, wait: 1500, freeze: true },
  { name: 'settings', q: 'clipboard=0&view=settings', wait: 1200, freeze: true },
  {
    name: 'settings-engine',
    q: 'clipboard=0&view=settings',
    wait: 1200,
    freeze: true,
    steps: async (page) => {
      await page.getByRole('button', { name: /^Motor$|^Engine$/ }).click()
      await page.waitForTimeout(700)
    }
  },
  // Settings › Bağlantılar in the AI connection's states (the mock's ?ai=…).
  {
    name: 'settings-connections',
    q: 'clipboard=0&view=settings',
    wait: 1200,
    freeze: true,
    steps: async (page) => {
      await page.getByRole('button', { name: /^Bağlantılar$|^Connections$/ }).click()
      await page.waitForTimeout(700)
    }
  },
  {
    name: 'settings-connections-connected',
    q: 'clipboard=0&view=settings&ai=connected&ext=connected',
    wait: 1200,
    freeze: true,
    steps: async (page) => {
      await page.getByRole('button', { name: /^Bağlantılar$|^Connections$/ }).click()
      await page.waitForTimeout(700)
    }
  },
  {
    name: 'settings-connections-nocli',
    q: 'clipboard=0&view=settings&ai=nocli&ext=connected',
    wait: 1200,
    freeze: true,
    steps: async (page) => {
      await page.getByRole('button', { name: /^Bağlantılar$|^Connections$/ }).click()
      await page.waitForTimeout(700)
    }
  },
  { name: 'extension', q: 'clipboard=0&view=extension&ext=never', wait: 1200, freeze: true },
  { name: 'extension-connected', q: 'clipboard=0&view=extension&ext=connected', wait: 1500, freeze: true },
  { name: 'onboarding', q: 'clipboard=0&onboarding=1', wait: 1300, freeze: true },
  { name: 'engine-banner', q: 'clipboard=0&engine=updating', wait: 1200, freeze: true },
  {
    name: 'drop',
    q: 'clipboard=0',
    wait: 1000,
    freeze: true,
    steps: async (page) => {
      await page.evaluate(() => {
        const dt = new DataTransfer()
        dt.setData('text/uri-list', 'https://www.youtube.com/watch?v=x')
        window.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true }))
      })
      await page.waitForTimeout(500)
    }
  },
  {
    name: 'states',
    q: 'clipboard=0',
    wait: 1200,
    freeze: true,
    steps: async (page) => {
      await page.locator('[role=row]').nth(5).click({ position: { x: 400, y: 20 } })
      await page.getByRole('textbox', { name: /Video linki|Video link/ }).click()
      await page.locator('[role=row]').nth(2).hover({ position: { x: 500, y: 30 } })
      await page.waitForTimeout(350)
    }
  },
  {
    name: 'multi',
    q: 'clipboard=0',
    wait: 1200,
    freeze: true,
    steps: async (page) => {
      await page.getByRole('grid').focus()
      await page.keyboard.press('Control+A')
      await page.waitForTimeout(300)
    }
  },
  {
    name: 'sortmenu',
    q: 'clipboard=0',
    wait: 1200,
    freeze: true,
    steps: async (page) => {
      await page.getByRole('button', { name: /Yeni → eski|Newest first/ }).click()
      await page.waitForTimeout(300)
    }
  },
  {
    name: 'tooltip',
    q: 'clipboard=0',
    wait: 1200,
    freeze: true,
    steps: async (page) => {
      await page.getByText(/^Kayıpsız$|^Lossless$/).first().hover()
      await page.waitForTimeout(900)
    }
  },
  {
    name: 'select',
    q: 'clipboard=0&view=settings',
    wait: 1200,
    freeze: true,
    steps: async (page) => {
      await page.getByRole('combobox').first().click()
      await page.waitForTimeout(300)
    }
  },
  {
    name: 'settings-downloads',
    q: 'clipboard=0&view=settings',
    wait: 1200,
    freeze: true,
    steps: async (page) => {
      await page.getByRole('button', { name: /^İndirme$|^Downloads$/ }).click()
      await page.waitForTimeout(700)
    }
  },
  {
    name: 'settings-subtitles',
    q: 'clipboard=0&view=settings',
    wait: 1200,
    freeze: true,
    steps: async (page) => {
      await page.getByRole('button', { name: /^Altyazılar$|^Subtitles$/ }).click()
      await page.waitForTimeout(700)
    }
  },
  {
    name: 'details',
    q: 'clipboard=0',
    wait: 1200,
    freeze: true,
    steps: async (page) => {
      const row = page.locator('[role=row]').filter({ hasText: '#reels' })
      await row.scrollIntoViewIfNeeded()
      await row.getByRole('button', { name: /^Ayrıntılar$|^Details$/ }).click()
      await page.waitForTimeout(400)
    }
  },
  {
    name: 'confirm',
    q: 'clipboard=0',
    wait: 1200,
    freeze: true,
    steps: async (page) => {
      await page.locator('[role=row]').first().click({ position: { x: 400, y: 20 } })
      await page.keyboard.press('Delete')
      await page.waitForTimeout(400)
    }
  },
  { name: 'engine-error', q: 'clipboard=0&engine=error', wait: 1200, freeze: true },
  { name: 'toast-done', q: 'clipboard=0', wait: 9800, freeze: true },
  { name: 'en-list', q: 'clipboard=0&lang=en', wait: 1300, freeze: true },
  { name: 'en-add-video', q: `clipboard=0&lang=en&latency=200&probe=${encodeURIComponent(YT)}`, wait: 1500, freeze: true },
  {
    name: 'probing-row',
    q: 'clipboard=0',
    wait: 1000,
    freeze: false,
    steps: async (page) => {
      await page.evaluate(() => window.__yakalaMock.api.add([{ url: 'https://www.youtube.com/watch?v=quick1', source: 'extension' }]))
      await page.waitForTimeout(600)
      await page.evaluate(() => window.__yakalaMock.freeze(true))
    }
  },
  {
    name: 'menu',
    q: 'clipboard=0',
    wait: 1200,
    freeze: true,
    steps: async (page) => {
      const row = page.locator('[role=row]').nth(8)
      await row.click({ button: 'right', position: { x: 300, y: 30 } })
      await page.waitForTimeout(400)
    }
  }
]

const sizes = [
  [1280, 800],
  [900, 600]
]
const themes = ['dark', 'light']

const browser = await chromium.launch()
const errors = []
let count = 0
try {
  for (const s of scenarios) {
    if (filter && !s.name.includes(filter)) continue
    for (const theme of themes) {
      for (const [w, h] of sizes) {
        const page = await browser.newPage({ viewport: { width: w, height: h }, colorScheme: theme, deviceScaleFactor: 1 })
        page.on('pageerror', (e) => errors.push(`${s.name}/${theme}/${w}: ${e.message}`))
        page.on('console', (m) => {
          if (m.type() === 'error' || m.type() === 'warning') errors.push(`${s.name}/${theme}/${w} [${m.type()}] ${m.text()}`)
        })
        const sep = s.q ? '&' : ''
        await page.goto(`${base}/?theme=${theme}${sep}${s.q}`)
        await page.waitForTimeout(s.wait)
        if (s.freeze) await page.evaluate(() => window.__yakalaMock?.freeze(true))
        if (s.steps) await s.steps(page)
        const file = join(outDir, `${s.name}-${theme}-${w}x${h}.png`)
        await page.screenshot({ path: file })
        count++
        await page.close()
      }
    }
  }
} finally {
  await browser.close()
}
console.log(`captured ${count} screenshots into ${outDir}`)
if (errors.length) {
  console.log(`console errors/warnings (${errors.length}):`)
  for (const e of [...new Set(errors)]) console.log('  ' + e)
}

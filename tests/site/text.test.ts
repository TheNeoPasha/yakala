/**
 * The words of the site, the READMEs and the MCP bundle: the same in both languages, short enough for search
 * results and shared links, the app's own words for its buttons and stages, and nothing that
 * docs/specs/site.md (§1) forbids.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { en as appEn } from '../../src/renderer/src/i18n/en'
import { tr as appTr } from '../../src/renderer/src/i18n/tr'
import { AI_APP_IDS } from '../../src/shared/ai-setup'
// @ts-expect-error no type declarations
import { INSTALLER_ASSET, SUMS_ASSET } from '../../scripts/lib/site.mjs'
// @ts-expect-error no type declarations
import { bundleManifest } from '../../scripts/make-mcpb.mjs'
// @ts-expect-error no type declarations
import siteEn from '../../site/text/en.mjs'
// @ts-expect-error no type declarations
import siteTr from '../../site/text/tr.mjs'

const root = resolve(__dirname, '..', '..')
const read = (...p: string[]): string => readFileSync(join(root, ...p), 'utf8')
const pkg = JSON.parse(read('package.json')) as { version: string; description: string }

type Shape = string | Shape[] | { [k: string]: Shape }
/** What both languages must have in common: the parts and their order, and the versions that brought something. */
const shape = (v: unknown): Shape =>
  Array.isArray(v) ? v.map(shape) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)])) : /^\d+\.\d+\.\d+$/.test(String(v)) ? String(v) : typeof v
/** Every text in an object; functions (the app's dictionaries have some) are left out. */
const strings = (v: unknown): string[] => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : [])
const length = (s: string): number => [...s].length

/** Words in bold that are not the app's: keys, what Chrome, Edge and Windows say (docs/specs/site.md §2), the bridge's tools. */
const tools = (bundleManifest(pkg) as { tools: { name: string }[] }).tools.map((t) => t.name)
const languages = [
  { name: 'Turkish', site: siteTr, app: appTr, others: ['Ctrl+V', 'powershell', '…', 'Şüpheli dosyayı indir', 'Sakla', 'Daha fazla göster', 'Yine de sakla', 'Ek bilgi', 'Yine de çalıştır', 'Akıllı Uygulama Denetimi'] },
  { name: 'English', site: siteEn, app: appEn, others: ['Ctrl+V', 'powershell', '…', 'Download suspicious file', 'Keep', 'Show more', 'Keep anyway', 'More info', 'Run anyway', 'Smart App Control'] }
]
const bold = (v: unknown): string[] => [...strings(v).join('\n').matchAll(/\*\*(.+?)\*\*/g)].map((m) => m[1])

/** Everything people read outside the app, by where it stands. */
const published: Record<string, string> = {
  'site/text/tr.mjs': strings(siteTr).join('\n'),
  'site/text/en.mjs': strings(siteEn).join('\n'),
  'README.md': read('README.md'),
  'README.en.md': read('README.en.md'),
  'the bundle': strings(bundleManifest(pkg)).join('\n'),
  'package.json': pkg.description,
  // What the browser says about the extension in its own list.
  'the extension': ['tr', 'en'].map((lang) => (JSON.parse(read('extension', '_locales', lang, 'messages.json')) as { extDescription: { message: string } }).extDescription.message).join('\n'),
  'about, first start and the link field': [appTr, appEn].flatMap((d) => [d.settings.about.tagline, d.onboarding.welcomeText, ...strings(d.onboarding.features), d.paste.helper]).join('\n')
}

describe('the site in two languages', () => {
  it('has the same parts in both', () => {
    expect(shape(siteEn)).toEqual(shape(siteTr))
    expect([siteTr.lang, siteEn.lang]).toEqual(['tr', 'en'])
  })

  it.each(languages)('$name: titles and descriptions fit where they are shown', ({ site }) => {
    expect(length(site.meta.title)).toBeGreaterThanOrEqual(30)
    expect(length(site.meta.title)).toBeLessThanOrEqual(60)
    expect(length(site.meta.description)).toBeGreaterThanOrEqual(110)
    expect(length(site.meta.description)).toBeLessThanOrEqual(160)
    expect(length(site.meta.ogTitle)).toBeLessThanOrEqual(60)
    expect(length(site.meta.ogDescription)).toBeLessThanOrEqual(130)
  })

  it.each(languages)("$name: buttons, stages and qualities have the app's names", ({ site, app }) => {
    const plain = (s: string): string => s.replace(/…$/, '')
    expect(site.quality.stages.map(([s]: [string]) => s)).toEqual([app.row.video(1, 2), app.row.audio(2, 2), plain(app.row.merging)])
    expect(site.quality.options.map((o: { name: string }) => o.name)).toEqual([app.add.playlist.presets.best, app.add.compatible, app.add.audioOnly])
    expect(site.ai.row.lossless).toBe(app.row.lossless)
    expect(site.ai.row.done.split(' · ')[0]).toBe(app.row.completed)
    // What to do about a live stream, as Yakala says it when somebody pastes one.
    expect(strings(site.limits)).toContain(app.errors.live.hint)
  })

  it.each(languages)('$name: every button it names is there', ({ site, app, others }) => {
    const known = new Set([...strings(app), ...others, ...tools])
    expect(bold(site).length).toBeGreaterThan(10)
    expect(bold(site).filter((b) => !known.has(b))).toEqual([])
    expect(bold(site.ai.lead)).toEqual([app.settings.connections.aiConnect])
    expect(bold(site.ai.developers).sort()).toEqual([...tools].sort())
    expect(bold(site.safe.updates)).toEqual([app.update.update])
    expect(bold(site.privacy)).toEqual([app.update.about.auto])
    expect(strings(site.privacy).join('\n')).toContain(`${app.settings.title} › ${app.settings.sections.about}`)
    expect(bold(site.faq)).toContain(app.add.clip.open)
  })

  it.each(languages)('$name: the part of a README it leads to is there', ({ site }) => {
    const parts = [...strings(site).join('\n').matchAll(/\(\{repo\}\/blob\/main\/([\w.]+)#([^)]+)\)/g)].map((m) => [m[1], m[2]])
    expect(parts).toHaveLength(1)
    // The address GitHub gives a heading.
    const anchor = (heading: string): string => heading.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s/g, '-')
    for (const [file, part] of parts) expect([...read(file).matchAll(/^#+ (.+)$/gm)].map((m) => anchor(m[1])), file).toContain(part)
  })

  it.each(languages)('$name: the way past the warnings is the same wherever it stands', ({ site }) => {
    const { browser, windows } = site.safe.dialogs
    const inEdge: string[] = browser.hint.split(': ')[1].split(' › ')
    const inWindows: string[] = [windows.link, windows.button]
    expect(inEdge).toHaveLength(4)
    expect(site.get.steps.slice(0, 2).map((s: string) => bold(s))).toEqual([[browser.link, ...inEdge], inWindows])
    expect(site.get.steps[1]).toContain(`“${windows.title}”`)
    const readme = read(site.lang === 'tr' ? 'README.md' : 'README.en.md')
    for (const words of [windows.title, `**${browser.link}**`, ...[inEdge, inWindows].map((way) => way.map((w) => `**${w}**`).join(' → '))]) expect(readme).toContain(words)
  })

  it.each(languages)('$name: names as many AI apps as Yakala connects', ({ site }) => {
    expect(site.ai.apps).toHaveLength(AI_APP_IDS.length)
  })

  it.each(languages)('$name: the line for PowerShell names the files of a release', ({ site }) => {
    expect(site.safe.command).toContain(`(Get-FileHash ${INSTALLER_ASSET}).Hash ${SUMS_ASSET}`)
    const right = /\{ '([^']+)' \} else/.exec(site.safe.command)?.[1]
    expect(site.safe.checkNote).toContain(right)
  })
})

it('the product’s own sentence is the same in the app, in package.json and in the extension', () => {
  expect(pkg.description).toBe(appTr.settings.about.tagline)
  expect(published['the extension'].split('\n')).toEqual([
    'Gördüğün videoyu Yakala ile orijinal kalitesinde indir.',
    'Download the video you see in its original quality with Yakala.'
  ])
})

describe('what is never said', () => {
  /** What was found, with a few words around it: a failure names the sentence instead of printing a whole file. */
  const found = (text: string, words: RegExp): string[] => [...text.matchAll(new RegExp(`.{0,40}(?:${words.source}).{0,40}`, 'gi'))].map((m) => m[0])

  it.each(Object.entries(published))('%s promises nothing that is not kept', (_where, text) => {
    expect(found(text, /her videoyu|every video|any video|virüssüz|virus-?free|garantili|garanti eder|guarantee|%\s?100|100\s?%/)).toEqual([])
  })

  // yt-dlp --list-extractors has 1752 lines (2026.11.23), a good part of them several for one site or broken.
  it.each(Object.entries(published))('%s does not count sites by the thousand', (_where, text) => {
    expect(found(text, /\bbinlerce|thousands of|\b1[.,]?\d00\b/)).toEqual([])
  })

  it.each(Object.entries(published))('%s compares Yakala with nothing', (_where, text) => {
    expect(found(text, /alternatif|\balternative|rakip|competitor|better than|daha iyisi/)).toEqual([])
  })

  it.each(Object.entries(published))('%s has no em dash', (_where, text) => {
    expect(found(text, /—/)).toEqual([])
  })

  it.each(Object.entries(published))('%s: example folders are nobody’s', (_where, text) => {
    const folders = [...text.matchAll(/\b[A-Z]:\\+([^\\\s"'`,;:)]+)/g)].map((m) => m[1])
    expect(folders.filter((f) => !['Users', 'Videolar', 'Videos', 'src'].includes(f))).toEqual([])
  })

  it('"soon" is only said about the Firefox add-on, and only until it is there', () => {
    const list = join(root, 'resources', 'extension-firefox', 'updates.json')
    const shipped = existsSync(list) && /"version"/.test(readFileSync(list, 'utf8'))
    const soon = { tr: 'Firefox sürümü yakında çıkacak.', en: 'The Firefox version is coming soon.' }
    const texts: [string, string[]][] = [
      [strings(siteTr).join('\n'), [soon.tr]],
      [strings(siteEn).join('\n'), [soon.en]],
      // The GitHub page: English first, the Turkish text under it.
      [read('README.md'), [soon.en, soon.tr]],
      [read('README.en.md'), [soon.en]]
    ]
    for (const [text, sentences] of texts) {
      let rest = text
      for (const sentence of sentences) {
        expect(text.includes(sentence), sentence).toBe(!shipped)
        rest = rest.replace(sentence, '')
      }
      expect(rest).not.toMatch(/yakında|coming soon/i)
    }
  })
})

/**
 * The words of the site, the READMEs and the MCP bundle: the same in every language, short enough for search
 * results and shared links, the app's own words for its buttons and stages, and nothing that
 * docs/specs/site.md (§1) forbids.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { dicts } from '../../src/renderer/src/i18n'
import { tr as appTr } from '../../src/renderer/src/i18n/tr'
import { AI_APP_IDS } from '../../src/shared/ai-setup'
import { LANGUAGES } from '../../src/shared/languages'
import type { Lang } from '../../src/shared/types'
// @ts-expect-error no type declarations
import { INSTALLER_ASSET, SUMS_ASSET } from '../../scripts/lib/site.mjs'
// @ts-expect-error no type declarations
import { bundleManifest, LOCALES as BUNDLE_LOCALES, TEXT as BUNDLE_TEXT } from '../../scripts/make-mcpb.mjs'
// @ts-expect-error no type declarations
import { en as siteEn, TEXTS, tr as siteTr } from '../../site/text/index.mjs'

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

/** The bridge's tools, which the part for developers names in bold. */
const tools = (bundleManifest(pkg) as { tools: { name: string }[] }).tools.map((t) => t.name)

/**
 * What each language's page says that is not the app's: words in bold that are keys or what Chrome, Edge and Windows
 * say (docs/specs/site.md §2), its quotation marks, the Firefox sentence and its word for "soon", the folder of its
 * example paths, and the words that would promise, count or compare (§1).
 */
interface Words {
  others: string[]
  quotes: [string, string]
  soon: string
  soonWord: string
  folder: string
  never: { promise: RegExp; thousands: RegExp; compare: RegExp }
}
const WORDS: Record<Lang, Words> = {
  tr: {
    others: ['Ctrl+V', 'powershell', '…', 'Şüpheli dosyayı indir', 'Sakla', 'Daha fazla göster', 'Yine de sakla', 'Ek bilgi', 'Yine de çalıştır', 'Akıllı Uygulama Denetimi'],
    quotes: ['“', '”'],
    soon: 'Firefox sürümü yakında çıkacak.',
    soonWord: 'yakında',
    folder: 'Videolar',
    never: { promise: /her videoyu|virüssüz|garantili|garanti eder/, thousands: /\bbinlerce/, compare: /alternatif|rakip|daha iyisi/ }
  },
  en: {
    others: ['Ctrl+V', 'powershell', '…', 'Download suspicious file', 'Keep', 'Show more', 'Keep anyway', 'More info', 'Run anyway', 'Smart App Control'],
    quotes: ['“', '”'],
    soon: 'The Firefox version is coming soon.',
    soonWord: 'coming soon',
    folder: 'Videos',
    never: { promise: /every video|any video|virus-?free|guarantee/, thousands: /thousands of/, compare: /\balternative|competitor|better than/ }
  },
  id: {
    others: ['Ctrl+V', 'powershell', '…', 'Download file yang mencurigakan', 'Simpan', 'Tampilkan selengkapnya', 'Tetap simpan', 'Info selengkapnya', 'Tetap jalankan', 'Kontrol Aplikasi Cerdas'],
    quotes: ['“', '”'],
    soon: 'Versi Firefox segera hadir.',
    soonWord: 'segera',
    folder: 'Video',
    never: { promise: /setiap video|semua video|video apa pun|bebas virus|dijamin|menjamin|jaminan|garansi/, thousands: /\bribuan/, compare: /alternatif|pesaing|kompetitor|saingan|lebih baik dari/ }
  },
  'pt-BR': {
    others: ['Ctrl+V', 'powershell', '…', 'Baixar o arquivo suspeito', 'Manter', 'Mostrar mais', 'Manter mesmo assim', 'Mais informações', 'Executar assim mesmo', 'Controle Inteligente de Aplicativos'],
    quotes: ['“', '”'],
    soon: 'A versão para Firefox chega em breve.',
    soonWord: 'em breve',
    folder: 'Vídeos',
    never: { promise: /todo vídeo|todos os vídeos|qualquer vídeo|sem vírus|livre de vírus|garant/, thousands: /milhares|\bmil\b/, compare: /alternativ|concorrente|melhor do que|melhor que/ }
  },
  de: {
    others: ['Ctrl+V', 'powershell', '…', 'Verdächtige Datei herunterladen', 'Beibehalten', 'Mehr anzeigen', 'Trotzdem beibehalten', 'Weitere Informationen', 'Trotzdem ausführen', 'Intelligente App-Steuerung'],
    quotes: ['„', '“'],
    soon: 'Die Firefox-Version kommt bald.',
    soonWord: 'bald',
    folder: 'Videos',
    never: { promise: /jedes Video|jedem Video|virenfrei|garantiert|Garantie/, thousands: /tausende/, compare: /Alternative|Konkurrent|besser als/ }
  },
  es: {
    others: ['Ctrl+V', 'powershell', '…', 'Descargar archivo sospechoso', 'Conservar', 'Mostrar más', 'Mantener de todos modos', 'Más información', 'Ejecutar de todas formas', 'Control Inteligente de Aplicaciones'],
    quotes: ['«', '»'],
    soon: 'La versión para Firefox llegará pronto.',
    soonWord: 'pronto',
    folder: 'Vídeos',
    never: { promise: /cada vídeo|cualquier vídeo|todos los vídeos|sin virus|libre de virus|garantiza|garantizad/, thousands: /\bmiles de/, compare: /alternativa|competidor|rival|mejor que/ }
  },
  ru: {
    others: ['Ctrl+V', 'powershell', '…', 'Скачать подозрительный файл', 'Сохранить', 'Показать больше', 'Все равно сохранить', 'Подробнее', 'Выполнить в любом случае', 'Интеллектуальное управление приложениями'],
    quotes: ['«', '»'],
    soon: 'Версия для Firefox скоро появится.',
    soonWord: 'скоро',
    folder: 'Видео',
    never: { promise: /кажд\S* видео|любо\S* видео|без вирусов|гарантир/, thousands: /тысяч/, compare: /альтернатив|конкурент|лучше,? чем/ }
  },
  it: {
    others: ['Ctrl+V', 'powershell', '…', 'Scarica file sospetto', 'Mantieni', 'Mostra altro', 'Conserva comunque', 'Ulteriori informazioni', 'Esegui comunque', 'Controllo intelligente delle app'],
    quotes: ['“', '”'],
    soon: 'La versione per Firefox arriverà presto.',
    soonWord: 'presto',
    folder: 'Video',
    never: { promise: /qualsiasi video|ogni video|senza virus|privo di virus|garantito|garanzia|garantiamo/, thousands: /migliaia/, compare: /alternativa|concorrente|migliore di|meglio di/ }
  },
}
const languages = (TEXTS as { lang: Lang }[]).map((site) => ({ name: site.lang, site: site as typeof siteEn, app: dicts[site.lang], ...WORDS[site.lang] }))
const bold = (v: unknown): string[] => [...strings(v).join('\n').matchAll(/\*\*(.+?)\*\*/g)].map((m) => m[1])
/** The text of the bundle in each language, as an AI app shows it. */
const bundleText = (lang: string): string =>
  lang === 'en' ? strings(bundleManifest(pkg)).join('\n') : BUNDLE_TEXT[lang] ? [BUNDLE_TEXT[lang].description, BUNDLE_TEXT[lang].long('{repo}'), ...Object.values(BUNDLE_TEXT[lang].tools)].join('\n') : ''

/** What the browser says about the extension in its own list, in a language (its folder in _locales). */
const storeText = (lang: string): string =>
  (JSON.parse(read('extension', '_locales', lang.replace('-', '_'), 'messages.json')) as { extDescription: { message: string } }).extDescription.message

/** Everything people read outside the app, by where it stands, and in which language it is written. */
const published: [string, string, Lang][] = [
  ...languages.map(({ site }): [string, string, Lang] => [`site/text/${site.lang}.mjs`, strings(site).join('\n'), site.lang]),
  ['README.md', read('README.md'), 'tr'],
  ['README.md', read('README.md'), 'en'],
  ['README.en.md', read('README.en.md'), 'en'],
  ...languages.map(({ name }): [string, string, Lang] => [`the bundle (${name})`, bundleText(name), name]),
  ['package.json', pkg.description, 'tr'],
  ...languages.map(({ name }): [string, string, Lang] => [`the extension (${name})`, storeText(name), name]),
  ...languages.map(({ name, app }): [string, string, Lang] => [
    `about, first start and the link field (${name})`,
    [app.settings.about.tagline, app.onboarding.welcomeText, ...strings(app.onboarding.features), app.paste.helper].join('\n'),
    name
  ])
]

describe('the site in every language', () => {
  it('has the same parts in each', () => {
    for (const { site } of languages) expect(shape(site), site.lang).toEqual(shape(siteTr))
    expect([siteTr.lang, siteEn.lang]).toEqual(['tr', 'en'])
  })

  it('has a page for every language of the app, under the name the app gives it, in the order of its list', () => {
    expect(languages.map(({ site }) => [site.lang, site.name])).toEqual(LANGUAGES.map((l) => [l.code, l.name]))
    for (const { site } of languages) expect(site.locale, site.lang).toMatch(new RegExp(`^${site.lang.split('-')[0]}_[A-Z]{2}$`))
  })

  it('the AI bundle speaks every language of the app', () => {
    expect(Object.keys(BUNDLE_LOCALES).sort()).toEqual(LANGUAGES.map((l) => l.code).filter((l) => l !== 'en').sort())
    for (const { name } of languages) expect(bundleText(name), name).toMatch(/\S{3}/)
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

  it.each(languages)('$name: the way past the warnings is the same wherever it stands', ({ site, quotes: [open, close] }) => {
    const { browser, windows } = site.safe.dialogs
    const inEdge: string[] = browser.hint.split(': ')[1].split(' › ')
    const inWindows: string[] = [windows.link, windows.button]
    expect(inEdge).toHaveLength(4)
    expect(site.get.steps.slice(0, 2).map((s: string) => bold(s))).toEqual([[browser.link, ...inEdge], inWindows])
    expect(site.get.steps[1]).toContain(`${open}${windows.title}${close}`)
    // Only Turkish and English have a README.
    const readme = { tr: 'README.md', en: 'README.en.md' }[site.lang as string]
    if (!readme) return
    for (const words of [windows.title, `**${browser.link}**`, ...[inEdge, inWindows].map((way) => way.map((w) => `**${w}**`).join(' → '))]) expect(read(readme)).toContain(words)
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
  expect(['tr', 'en'].map(storeText)).toEqual(['Videoları orijinal kalitesinde, dosyaları daha hızlı Yakala ile indir.', 'Download videos in their original quality and files faster with Yakala.'])
  for (const { name } of languages) expect(storeText(name), name).not.toBe(name === 'en' ? '' : storeText('en'))
})

describe('what is never said', () => {
  /** What was found, with a few words around it: a failure names the sentence instead of printing a whole file. */
  const found = (text: string, words: RegExp): string[] => [...text.matchAll(new RegExp(`.{0,40}(?:${words.source}).{0,40}`, 'gi'))].map((m) => m[0])

  it.each(published)('%s promises nothing that is not kept', (_where, text, lang) => {
    expect(found(text, new RegExp(`${WORDS[lang].never.promise.source}|%\\s?100|100\\s?%`))).toEqual([])
  })

  // yt-dlp --list-extractors has 1752 lines (2026.11.23), a good part of them several for one site or broken.
  it.each(published)('%s does not count sites by the thousand', (_where, text, lang) => {
    expect(found(text, new RegExp(`${WORDS[lang].never.thousands.source}|\\b1[.,]?\\d00\\b`))).toEqual([])
  })

  it.each(published)('%s compares Yakala with nothing', (_where, text, lang) => {
    expect(found(text, WORDS[lang].never.compare)).toEqual([])
  })

  it.each(published)('%s has no em dash', (_where, text) => {
    expect(found(text, /—/)).toEqual([])
  })

  it.each(published)('%s: example folders are nobody’s', (_where, text) => {
    const folders = [...text.matchAll(/\b[A-Z]:\\+([^\\\s"'`,;:)]+)/g)].map((m) => m[1])
    const examples = ['Users', 'src', ...Object.values(WORDS).map((w) => w.folder)]
    expect(folders.filter((f) => !examples.includes(f))).toEqual([])
  })

  it('"soon" is only said about the Firefox add-on, and only until it is there', () => {
    const list = join(root, 'resources', 'extension-firefox', 'updates.json')
    const shipped = existsSync(list) && /"version"/.test(readFileSync(list, 'utf8'))
    const soon = { tr: 'Firefox sürümü yakında çıkacak.', en: 'The Firefox version is coming soon.' }
    const texts: [string, string[], RegExp][] = [
      // The word on its own: German "sobald" is no "bald".
      ...languages.map(({ site, soon: sentence, soonWord }): [string, string[], RegExp] => [strings(site).join('\n'), [sentence], new RegExp(`(?<!\\p{L})${soonWord}(?!\\p{L})`, 'iu')]),
      // The GitHub page: English first, the Turkish text under it.
      [read('README.md'), [soon.en, soon.tr], /yakında|coming soon/i],
      [read('README.en.md'), [soon.en], /coming soon/i]
    ]
    expect([WORDS.tr.soon, WORDS.en.soon]).toEqual([soon.tr, soon.en])
    for (const [text, sentences, word] of texts) {
      let rest = text
      for (const sentence of sentences) {
        expect(text.includes(sentence), sentence).toBe(!shipped)
        rest = rest.replace(sentence, '')
      }
      expect(rest).not.toMatch(word)
    }
  })
})

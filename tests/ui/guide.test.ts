/**
 * The extension install guide names buttons the user must find on the browser's own extensions
 * page. Labels checked against the browsers' Turkish UI strings (Locales/tr.pak): Chrome 157 and
 * Brave 1.99 show "Geliştirici modu" + "Paketlenmemiş öğe yükle"; Edge 156 shows
 * "Geliştirici modu" + "Açılmışı yükle" (its "Pack extension" is "Paket uzantısı").
 */
import { describe, expect, it } from 'vitest'
import type { ExtensionBrowser, ExtensionStatus } from '../../src/shared/types'
import {
  anotherBrowserConnected,
  brandOf,
  browserBrand,
  connectedBrowsers,
  geckoCopy,
  guideBrowser,
  guideBrowsers,
  guideCopy,
  orderBrowsers,
  remaining,
  setupStart,
  type GuideBrowser
} from '../../src/renderer/src/features/extension/guide'
import { dicts } from '../../src/renderer/src/i18n'
import { en } from '../../src/renderer/src/i18n/en'
import { tr } from '../../src/renderer/src/i18n/tr'

/** How each language quotes a label (the guide shows what stands between them in bold: emphasize in ExtensionView). */
const QUOTES: Record<string, [string, string]> = { tr: ['“', '”'], en: ['“', '”'], de: ['„', '“'], es: ['«', '»'], id: ['“', '”'], it: ['“', '”'], 'pt-BR': ['“', '”'], ru: ['«', '»'] }
const quoted = (lang: string, s: string): string => `${QUOTES[lang][0]}${s}${QUOTES[lang][1]}`

/** The user clicked it in step 1 (or it is the only browser installed). */
const sure = (id: GuideBrowser['id']): GuideBrowser => ({ id, certain: true })
/** Only the Windows default. */
const guess = (id: GuideBrowser['id']): GuideBrowser => ({ id, certain: false })

describe('extension guide copy', () => {
  it('Edge: its own Turkish button name and the left-menu Developer mode', () => {
    const c = guideCopy(tr, sure('edge'), ['chrome', 'edge'])
    expect(c.step3).toBe('“Açılmışı yükle” ile aşağıdaki klasörü seç')
    expect(c.loadUnpacked).toBe('Açılmışı yükle')
    expect(c.step2Text).toMatch(/sol menünün/i)
    expect(c.step2Text).not.toMatch(/sağ üst/i)
    expect(c.step3 + c.step3Text).not.toContain('Paketlenmemiş')
  })

  it('Chrome and Brave: "Paketlenmemiş öğe yükle", Developer mode top right', () => {
    for (const b of ['chrome', 'brave'] as const) {
      const c = guideCopy(tr, sure(b), ['chrome', 'edge', 'brave'])
      expect(c.step3).toBe('“Paketlenmemiş öğe yükle” ile aşağıdaki klasörü seç')
      expect(c.loadUnpacked).toBe('Paketlenmemiş öğe yükle')
      expect(c.step2Text).toMatch(/sağ üst/i)
      expect(c.step3Text).not.toContain('Açılmışı')
    }
  })

  it('step 3: copy the path first (the clipboard still holds the page address), then the browser’s button', () => {
    const c = guideCopy(tr, sure('chrome'), ['chrome'])
    expect(c.step3Text).toBe(
      'Önce aşağıdaki “Yolu kopyala” düğmesine bas. Sonra tarayıcıda “Paketlenmemiş öğe yükle” düğmesine bas, açılan pencerede alttaki “Klasör” kutusuna yapıştır (Ctrl+V) ve “Klasör Seç” düğmesine bas.'
    )
    // It names the copy button by its real label, before the browser's button, in every language.
    for (const [lang, d] of Object.entries(dicts)) {
      const text = guideCopy(d, sure('edge'), ['edge']).step3Text
      const copyAt = text.indexOf(quoted(lang, d.extension.copyPath))
      expect(copyAt, d.langName).toBeGreaterThanOrEqual(0)
      expect(copyAt, d.langName).toBeLessThan(text.indexOf(quoted(lang, d.extension.loadUnpackedEdge)))
    }
    // Not "the Yakala folder": Downloads\Yakala and the install folder are called Yakala too.
    for (const d of Object.values(dicts)) {
      for (const b of [undefined, sure('chrome'), guess('edge')]) {
        const c2 = guideCopy(d, b, ['chrome', 'edge'])
        expect(c2.step3 + c2.step3Text).not.toContain('Yakala')
      }
    }
  })

  it('the default browser is only a guess: its button, both Developer mode places and the other family’s name', () => {
    const chrome = guideCopy(tr, guess('chrome'), ['chrome', 'edge', 'brave'])
    expect(chrome.step3).toBe('“Paketlenmemiş öğe yükle” ile aşağıdaki klasörü seç')
    expect(chrome.loadUnpacked).toBe('Paketlenmemiş öğe yükle')
    expect(chrome.step2Text).toBe(tr.extension.step2Text)
    expect(chrome.step3Text).toBe(
      'Önce aşağıdaki “Yolu kopyala” düğmesine bas. Sonra tarayıcıda “Paketlenmemiş öğe yükle” düğmesine bas, açılan pencerede alttaki “Klasör” kutusuna yapıştır (Ctrl+V) ve “Klasör Seç” düğmesine bas. Edge’de “Paketlenmemiş öğe yükle” düğmesinin adı “Açılmışı yükle”.'
    )

    const edge = guideCopy(tr, guess('edge'), ['chrome', 'edge'])
    expect(edge.step3).toBe('“Açılmışı yükle” ile aşağıdaki klasörü seç')
    expect(edge.loadUnpacked).toBe('Açılmışı yükle')
    expect(edge.step2Text).toBe(tr.extension.step2Text)
    expect(edge.step3Text).toBe(
      'Önce aşağıdaki “Yolu kopyala” düğmesine bas. Sonra tarayıcıda “Açılmışı yükle” düğmesine bas, açılan pencerede alttaki “Klasör” kutusuna yapıştır (Ctrl+V) ve “Klasör Seç” düğmesine bas. Chrome ve Brave’de “Açılmışı yükle” düğmesinin adı “Paketlenmemiş öğe yükle”.'
    )

    // A note only when a browser of the other family is installed.
    expect(guideCopy(tr, guess('brave'), ['chrome', 'brave']).step3Text).not.toContain('Açılmışı')
    expect(guideCopy(tr, guess('edge'), ['edge']).step3Text).not.toContain('Paketlenmemiş')
  })

  it('no browser known yet: Chrome wording plus Edge’s name, only when Edge is installed', () => {
    const both = guideCopy(tr, undefined, ['chrome', 'edge'])
    expect(both.step3).toBe('“Paketlenmemiş öğe yükle” ile aşağıdaki klasörü seç')
    expect(both.step3Text).toMatch(/ Edge’de “Paketlenmemiş öğe yükle” düğmesinin adı “Açılmışı yükle”\.$/)
    expect(both.step2Text).toMatch(/Edge’de sol menünün/)
    expect(guideCopy(tr, undefined, ['chrome', 'brave']).step3Text).not.toContain('Açılmışı')
  })

  it('the notes name the button they talk about', () => {
    for (const note of [tr.extension.step3EdgeNote, tr.extension.step3ChromeNote]) {
      expect(note).not.toMatch(/bu düğme/i)
      expect(note).toContain(`“${tr.extension.loadUnpacked}”`)
      expect(note).toContain(`“${tr.extension.loadUnpackedEdge}”`)
    }
  })

  it('English: Edge also says "Load unpacked", so no extra note', () => {
    expect(guideCopy(en, sure('edge'), ['edge']).step3).toBe('Choose the folder below with “Load unpacked”')
    expect(guideCopy(en, undefined, ['chrome', 'edge']).step3Text).not.toMatch(/Edge|Chrome/)
    expect(guideCopy(en, guess('edge'), ['chrome', 'edge']).step3Text).not.toMatch(/Edge|Chrome/)
    expect(guideCopy(en, guess('chrome'), ['chrome', 'edge']).step3Text).not.toMatch(/Edge|Chrome/)
    expect(guideCopy(en, sure('chrome'), ['chrome']).step2Text).toMatch(/top right/i)
  })

  it('talks about the browser the user opened, or the only one installed: both certain', () => {
    expect(guideBrowser(['chrome', 'edge'], 'edge')).toEqual({ id: 'edge', certain: true })
    expect(guideBrowser(['chrome', 'edge'], null)).toBeUndefined()
    expect(guideBrowser(['edge'], null)).toEqual({ id: 'edge', certain: true })
    expect(guideBrowser(['chrome'], 'edge')).toEqual({ id: 'chrome', certain: true })
    expect(guideBrowser([], null)).toBeUndefined()
  })

  it('before a click it talks about the default browser (when installed), but not as a certainty', () => {
    expect(guideBrowser(['chrome', 'edge'], null, 'edge')).toEqual({ id: 'edge', certain: false })
    expect(guideBrowser(['chrome', 'edge'], 'chrome', 'edge')).toEqual({ id: 'chrome', certain: true })
    expect(guideBrowser(['chrome', 'brave'], null, 'edge')).toBeUndefined()
    // A single installed browser is certain, whatever the default says.
    expect(guideBrowser(['chrome'], null, 'edge')).toEqual({ id: 'chrome', certain: true })
    expect(guideBrowser(['edge'], null, 'edge')).toEqual({ id: 'edge', certain: true })
  })

  it('lists the default browser first and keeps the others in order', () => {
    const list = [{ id: 'chrome' as const }, { id: 'edge' as const }, { id: 'brave' as const }]
    expect(orderBrowsers(list, 'brave').map((b) => b.id)).toEqual(['brave', 'chrome', 'edge'])
    expect(orderBrowsers(list, 'edge').map((b) => b.id)).toEqual(['edge', 'chrome', 'brave'])
    expect(orderBrowsers(list, undefined).map((b) => b.id)).toEqual(['chrome', 'edge', 'brave'])
    expect(orderBrowsers(list, 'vivaldi').map((b) => b.id)).toEqual(['chrome', 'edge', 'brave'])
  })

  it('the step 3 text tells where to paste the path in the folder picker', () => {
    expect(guideCopy(tr, sure('chrome'), ['chrome']).step3Text).toMatch(/“Klasör” kutusuna .*Ctrl\+V.*“Klasör Seç”/)
    expect(guideCopy(en, sure('chrome'), ['chrome']).step3Text).toMatch(/“Folder” box.*Ctrl\+V.*“Select Folder”/)
  })

  it('Turkish: no suffix right after a quoted label (the quotes are dropped when shown bold)', () => {
    // “X”e would read as a bold X glued to a plain "e"; write “X” düğmesine instead.
    const texts: Array<[string, string]> = []
    const walk = (prefix: string, obj: object): void => {
      for (const [key, v] of Object.entries(obj)) {
        if (typeof v === 'function') texts.push([prefix + key, (v as (s: string) => string)('Firefox')])
        else if (v && typeof v === 'object') walk(`${prefix}${key}.`, v)
        else texts.push([prefix + key, String(v)])
      }
    }
    walk('', tr.extension)
    expect(texts.length).toBeGreaterThan(60)
    for (const [key, text] of texts) expect(text, key).not.toMatch(/”[\p{L}\p{N}]/u)
  })
})

describe('the other Chromium browsers', () => {
  it('Opera, Opera GX, Opera Air, Whale, Cốc Cốc draw a page of their own: Chrome’s words, and that the button may read differently', () => {
    for (const id of ['opera', 'opera-gx', 'opera-air', 'whale', 'coccoc'] as const) {
      const c = guideCopy(tr, sure(id), [id])
      expect(c.step3, id).toBe('“Paketlenmemiş öğe yükle” ile aşağıdaki klasörü seç')
      expect(c.step2Text, id).toMatch(/sağ üst/i)
      expect(c.step3Text.endsWith(tr.extension.step3LabelNote), id).toBe(true)
      expect(c.warning, id).toBeUndefined()
      expect(guideCopy(en, sure(id), [id]).step3Text.endsWith(en.extension.step3LabelNote), id).toBe(true)
    }
  })

  it('Vivaldi, Chromium, Thorium and Comet show Chromium’s own page: exactly Chrome’s words', () => {
    for (const id of ['vivaldi', 'chromium', 'thorium', 'comet'] as const) {
      expect(guideCopy(tr, sure(id), [id]), id).toEqual(guideCopy(tr, sure('chrome'), ['chrome']))
    }
  })

  it('Yandex: it turns such extensions off at every restart, and the guide says so before the user starts', () => {
    const sureYandex = guideCopy(tr, sure('yandex'), ['yandex'])
    expect(sureYandex.warning).toBe(tr.extension.yandexNote)
    expect(sureYandex.warning).toMatch(/her yeniden başlatmada/)
    expect(guideCopy(tr, guess('yandex'), ['yandex', 'chrome']).warning).toBe(tr.extension.yandexNote)
    expect(guideCopy(en, sure('yandex'), ['yandex']).warning).toMatch(/every time it restarts/)
    expect(guideCopy(tr, sure('chrome'), ['chrome']).warning).toBeUndefined()
  })

  it('Firefox installed next to Chrome is not "the other family" of the Edge note', () => {
    expect(guideCopy(tr, guess('edge'), ['edge', 'firefox']).step3Text).not.toContain('Paketlenmemiş')
    expect(guideCopy(tr, undefined, ['chrome', 'firefox']).step3Text).not.toContain('Açılmışı')
  })
})

describe('Firefox and its forks', () => {
  const list = [{ id: 'chrome' as const }, { id: 'firefox' as const }, { id: 'zen' as const }, { id: 'edge' as const }]

  it('are offered only when the build ships the signed add-on; else listed as coming', () => {
    expect(guideBrowsers(list, true)).toEqual({ offered: list, coming: [] })
    expect(guideBrowsers(list, false)).toEqual({ offered: [{ id: 'chrome' }, { id: 'edge' }], coming: [{ id: 'firefox' }, { id: 'zen' }] })
  })

  it('their own steps: add the file, “Ekle”, confirm the code — with the right Turkish endings', () => {
    expect(geckoCopy(tr, 'Firefox')).toEqual({
      step1: 'Eklentiyi Firefox’a ekle',
      step1Text: 'Aşağıdaki Firefox düğmesine bas. Yakala eklenti dosyasını Firefox’ta açar.',
      step2: 'Firefox’ta “Ekle” düğmesine bas',
      step2Text: expect.stringMatching(/^Firefox, Yakala’nın hangi izinleri istediğini gösterir/),
      step3: 'Bağlantıyı onayla',
      step3Text: expect.stringMatching(/^Firefox’ta araç çubuğundaki Yakala simgesine tıkla ve “Bağlan” düğmesine bas\. .*“Bağla” düğmesine bas\.$/)
    })
    expect(geckoCopy(tr, 'Zen').step1).toBe('Eklentiyi Zen’e ekle')
    expect(geckoCopy(tr, 'Zen').step2).toBe('Zen’de “Ekle” düğmesine bas')
    expect(geckoCopy(tr, 'LibreWolf').step1).toBe('Eklentiyi LibreWolf’a ekle')
    expect(geckoCopy(tr, 'Waterfox').step2).toBe('Waterfox’ta “Ekle” düğmesine bas')
    expect(geckoCopy(tr, 'Floorp').step2).toBe('Floorp’ta “Ekle” düğmesine bas')
    expect(geckoCopy(en, 'Firefox').step2).toBe('Click “Add” in Firefox')
  })

  it('the pairing dialog names the browser the add-on runs in, in natural Turkish', () => {
    expect(tr.extension.pairing.title('Firefox')).toBe('Firefox’taki Yakala eklentisi bağlanmak istiyor')
    expect(tr.extension.pairing.title('Zen')).toBe('Zen’deki Yakala eklentisi bağlanmak istiyor')
    expect(tr.extension.pairing.title('LibreWolf')).toBe('LibreWolf’taki Yakala eklentisi bağlanmak istiyor')
    expect(tr.extension.pairing.title(undefined)).toBe('Bir tarayıcıdaki Yakala eklentisi bağlanmak istiyor')
    expect(en.extension.pairing.title('Firefox')).toBe('The Yakala extension in Firefox wants to connect')
    expect(tr.extension.pairing.codeLabel).toBe('Tarayıcıdaki kod:')
    expect([tr.extension.pairing.allow, tr.extension.pairing.deny]).toEqual(['Bağla', 'Reddet'])
    // the extension reports "Firefox 161": the dialog uses the name alone
    expect(brandOf('Firefox 161')).toBe('Firefox')
    expect(brandOf('Opera GX 115')).toBe('Opera GX')
    expect(remaining(Date.UTC(2026, 0, 1, 0, 2), Date.UTC(2026, 0, 1))).toBe('2:00')
    expect(remaining(Date.UTC(2026, 0, 1, 0, 0, 5), Date.UTC(2026, 0, 1, 0, 0, 0, 100))).toBe('0:05')
    expect(remaining(0, 10)).toBe('0:00')
  })
})

describe('"Başka bir tarayıcıya kur": done once a new install connects', () => {
  const install = (key: string, browser: string, connected = true): ExtensionBrowser => ({ key, browser, family: 'chromium', lastSeen: 1, connected })
  const status = (...browsers: ExtensionBrowser[]): ExtensionStatus => ({ connected: browsers.some((b) => b.connected), browser: browsers[0]?.browser, browsers })

  it('Vivaldi calling itself Chrome is still the second browser: it is another install', () => {
    const start = setupStart(status(install('i:chrome', 'Chrome 142')))
    expect(anotherBrowserConnected(status(install('i:chrome', 'Chrome 142')), start)).toBe(false)
    expect(anotherBrowserConnected(status(install('i:vivaldi', 'Chrome 142'), install('i:chrome', 'Chrome 142')), start)).toBe(true)
    // the same install updating is not
    expect(anotherBrowserConnected(status(install('i:chrome', 'Chrome 143')), start)).toBe(false)
    // an old install that is not connected any more does not count
    expect(anotherBrowserConnected(status(install('i:old', 'Edge 120', false), install('i:chrome', 'Chrome 142')), start)).toBe(false)
  })

  it('an older main without install keys: by the browser’s name, as before', () => {
    const start = setupStart({ connected: true, browser: 'Chrome 141' })
    expect(start).toEqual({ browser: 'Chrome 141' })
    expect(anotherBrowserConnected({ connected: true, browser: 'Chrome 142' }, start)).toBe(false)
    expect(anotherBrowserConnected({ connected: true, browser: 'Edge 156' }, start)).toBe(true)
    expect(anotherBrowserConnected({ connected: false, browser: 'Edge 156' }, start)).toBe(false)
  })

  it('Settings names every connected browser', () => {
    expect(connectedBrowsers(status(install('i:f', 'Firefox 161'), install('i:c', 'Chrome 142'), install('i:o', 'Edge 120', false)))).toBe('Firefox 161, Chrome 142')
    expect(connectedBrowsers(status(install('i:a', 'Chrome 142'), install('i:b', 'Chrome 142')))).toBe('Chrome 142')
    expect(connectedBrowsers({ connected: true, browser: 'Chrome' })).toBe('Chrome')
  })
})

describe('browserBrand (is it another browser, or the same one after an update?)', () => {
  it('drops the version the extension reports', () => {
    expect(browserBrand('Chrome 141')).toBe(browserBrand('Chrome 142'))
    expect(browserBrand('Edge 156.0.3')).toBe('edge')
    expect(browserBrand('Brave 1.70')).toBe('brave')
    expect(browserBrand('Chrome 142')).not.toBe(browserBrand('Edge 142'))
    expect(browserBrand(undefined)).toBe('')
  })
})

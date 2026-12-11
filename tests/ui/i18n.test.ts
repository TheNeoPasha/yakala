import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LANGS, LANGUAGES } from '../../src/shared/languages'
import type { ErrorCode } from '../../src/shared/types'
import { dicts, errorText, getDict, languageName } from '../../src/renderer/src/i18n'
import { en } from '../../src/renderer/src/i18n/en'
import { tr } from '../../src/renderer/src/i18n/tr'

type Shape = string | number | Shape[] | { [k: string]: Shape }

/** Structural fingerprint: keys, value kinds, array lengths and function arity. */
function shape(v: unknown): Shape {
  if (typeof v === 'function') return `fn/${v.length}`
  if (Array.isArray(v)) return v.map(shape)
  if (v && typeof v === 'object') {
    const out: Record<string, Shape> = {}
    for (const k of Object.keys(v).sort()) out[k] = shape((v as Record<string, unknown>)[k])
    return out
  }
  return typeof v
}

function strings(v: unknown, path = ''): Array<[string, string]> {
  if (typeof v === 'string') return [[path, v]]
  if (Array.isArray(v)) return v.flatMap((x, i) => strings(x, `${path}[${i}]`))
  if (v && typeof v === 'object') return Object.entries(v).flatMap(([k, x]) => strings(x, path ? `${path}.${k}` : k))
  return []
}

const ERROR_CODES: ErrorCode[] = [
  'unsupported',
  'drm',
  'no-parts',
  'login-required',
  'private',
  'age-restricted',
  'geo-blocked',
  'not-found',
  'rate-limited',
  'pieces-refused',
  'network',
  'live',
  'disk-full',
  'permission',
  'engine-missing',
  'invalid-url',
  'link-expired',
  'browser-check',
  'not-a-file',
  'paused',
  'canceled',
  'unknown'
]

/** Every language but the original. */
const others = LANGS.filter((l) => l !== 'tr').map((l) => [l, dicts[l]] as const)

describe('dictionaries', () => {
  it.each(others)('%s mirrors the Turkish structure exactly', (_lang, d) => {
    expect(shape(d)).toEqual(shape(tr))
  })

  it('there is one for every language of the interface, named as the list of languages names it', () => {
    expect(Object.keys(dicts).sort()).toEqual([...LANGS].sort())
    for (const { code, name } of LANGUAGES) expect(dicts[code].langName, code).toBe(name)
  })

  it('has no empty strings (except intentionally empty error hints)', () => {
    for (const d of Object.values(dicts)) {
      for (const [path, s] of strings(d)) {
        if (/^errors\.(paused|canceled)\.hint$/.test(path)) continue
        expect(s.trim(), path).not.toBe('')
      }
    }
  })

  it('has a friendly message for every ErrorCode in every language', () => {
    for (const code of ERROR_CODES) {
      for (const d of Object.values(dicts)) {
        expect(d.errors[code].title.length, code).toBeGreaterThan(3)
      }
    }
    expect(errorText(tr, 'drm').title).toBe('Bu video DRM korumalı; indirilemez.')
    expect(errorText(tr, 'login-required').hint).toBe(
      'Tarayıcı eklentisiyle indir: eklenti, tarayıcındaki oturumunu yalnızca bu indirme için güvenle kullanır.'
    )
    expect(errorText(tr, 'network').hint).toBe('İnternet bağlantını kontrol et. Bağlantın varsa sorun sitede olabilir; biraz sonra tekrar dene.')
    expect(errorText(tr, undefined)).toBe(tr.errors.unknown)
  })

  it('interpolates Turkish texts naturally', () => {
    expect(tr.row.paused('%45')).toBe('Duraklatıldı · %45')
    expect(tr.row.video(1, 2)).toBe('Görüntü indiriliyor (1/2)')
    expect(tr.row.audio(2, 2)).toBe('Ses indiriliyor (2/2)')
    expect(tr.sidebar.activeSummary(3, '24,5 MB/sn')).toBe('3 indirme · 24,5 MB/sn')
    expect(tr.add.playlist.downloadN(12)).toBe('12 videoyu indir')
    expect(en.add.playlist.downloadN(1)).toBe('Download 1 video')
    expect(en.toast.startedMany(2)).toBe('2 downloads queued')
  })

  it('a finished video that lacks pieces: right for one and for many', () => {
    expect([1, 2, 1234].map((n) => tr.row.missingPieces(n))).toEqual([
      'Tamamlandı, ama sitede 1 parçası yoktu',
      'Tamamlandı, ama sitede 2 parçası yoktu',
      'Tamamlandı, ama sitede 1.234 parçası yoktu'
    ])
    expect([1, 2, 1234].map((n) => en.row.missingPieces(n))).toEqual([
      'Done, but the site did not have 1 piece of it',
      'Done, but the site did not have 2 pieces of it',
      'Done, but the site did not have 1,234 pieces of it'
    ])
    expect([1, 2].map((n) => tr.row.missingPiecesTip(n))).toEqual([
      'Site videonun bu parçasını vermedi. O yerde görüntü ya da ses atlayabilir. Başka bir kalitede yeniden indirirsen tam olabilir.',
      'Site videonun bu parçalarını vermedi. O yerlerde görüntü ya da ses atlayabilir. Başka bir kalitede yeniden indirirsen tam olabilir.'
    ])
    expect([1, 2].map((n) => en.row.missingPiecesTip(n))).toEqual([
      'The site did not give this piece of the video. Picture or sound may jump there. It may be whole if you download it again in another quality.',
      'The site did not give these pieces of the video. Picture or sound may jump there. It may be whole if you download it again in another quality.'
    ])
    // They are counted in the whole video that a part was cut from.
    expect(tr.row.missingPiecesTip(1, true)).toBe(`${tr.row.missingPiecesTip(1)} Eksik yer, indirdiğin kısmın dışında da kalıyor olabilir.`)
    expect(en.row.missingPiecesTip(2, true)).toBe(`${en.row.missingPiecesTip(2)} What is missing may also lie outside of the part you downloaded.`)
    // Several that finished together, some of them not whole.
    expect([1, 2].map((n) => tr.toast.completedSomeMissing(n))).toEqual(['İndirildi, ama 1 tanesinin parçaları eksik', 'İndirildi, ama 2 tanesinin parçaları eksik'])
    expect([1, 2].map((n) => en.toast.completedSomeMissing(n))).toEqual(['Downloaded, but 1 is missing pieces', 'Downloaded, but 2 are missing pieces'])
  })

  it('Settings › Bağlantılar: named in both languages; the extension and port rows moved there from Uygulama', () => {
    expect(tr.settings.sections.connections).toBe('Bağlantılar')
    expect(en.settings.sections.connections).toBe('Connections')
    // One label whether or not the extension is connected: it also sets it up in another browser.
    expect(tr.settings.connections.extensionInstall).toBe('Eklentiyi kur')
    expect(en.settings.connections.extensionInstall).toBe('Install the extension')
    // The connection of any AI app, not of one.
    expect(tr.settings.connections.ai).toBe('Yapay zekâ bağlantısı')
    expect(en.settings.connections.ai).toBe('AI apps')
    for (const d of Object.values(dicts)) {
      expect(Object.keys(d.settings.app).filter((k) => /extension|apiPort/.test(k)), d.langName).toEqual([])
      expect(d.settings.connections.apiPort.length).toBeGreaterThan(3)
    }
  })

  it('a browser that runs an old extension: what helps when closing it did not, in the words of the README', () => {
    const [told, read] = [tr.update.extensionOld('Edge', '1.1.0'), readFileSync(join(__dirname, '../../README.md'), 'utf8')]
    expect(told).toBe(
      'Edge eklentinin eski sürümünü (1.1.0) çalıştırıyor. Tarayıcıyı bir kez kapatıp aç. Olmazsa bilgisayarını yeniden başlat ya da uzantılar sayfasında Yakala’nın yenile düğmesine bas.'
    )
    const [toldEn, readEn] = [en.update.extensionOld('Edge', '1.1.0'), readFileSync(join(__dirname, '../../README.en.md'), 'utf8')]
    expect(toldEn).toBe(
      'Edge runs an old version of the extension (1.1.0). Close and open the browser once. If that does not help, restart the computer or press Yakala’s reload button on the browser’s extensions page.'
    )
    const plain = (s: string): string => s.replace(/’/g, "'")
    expect(read).toContain(/bilgisayarını yeniden .*$/.exec(plain(told))![0])
    expect(readEn).toContain(/restart the computer .*$/.exec(plain(toldEn))![0])
  })

  it('falls back to Turkish for unknown languages', () => {
    expect(getDict(undefined)).toBe(dicts.tr)
    expect(getDict('en')).toBe(dicts.en)
    for (const lang of LANGS) expect(getDict(lang), lang).toBe(dicts[lang])
  })

  it('a text with a count says it the way the language counts', () => {
    // German, Spanish, Italian and Portuguese: one and many. Russian: 1, 2–4 and 5+, with 11–14 among the many.
    for (const lang of ['de', 'es', 'it', 'pt-BR', 'ru'] as const) {
      const say = dicts[lang].row.connections
      expect(say(1), lang).not.toBe(say(2).replace('2', '1'))
    }
    const ru = dicts.ru.row.connections
    expect([1, 2, 5, 11, 21, 22, 25].map((n) => ru(n).replace(/^[\d\s\u00a0]+/, ''))).toEqual(
      [1, 2, 5, 5, 1, 2, 5].map((n) => ru(n).replace(/^[\d\s\u00a0]+/, ''))
    )
    // Thousands as each language writes them.
    expect(dicts.de.toolbar.selected(2000)).toMatch(/^2\.000\b/)
    expect(dicts['pt-BR'].toolbar.selected(2000)).toMatch(/^2\.000\b/)
    expect(dicts.id.toolbar.selected(2000)).toMatch(/^2\.000\b/)
  })

  it('localises subtitle language names', () => {
    expect(languageName('tr', 'en')).toBe('İngilizce')
    expect(languageName('tr', 'de')).toBe('Almanca')
    expect(languageName('en', 'tr')).toBe('Turkish')
    expect(languageName('tr', 'pt-BR')).toMatch(/Portekizce/)
    expect(languageName('tr', 'zz-unknown')).toBe('zz-unknown')
    // yt-dlp's "original language" auto captions
    expect(languageName('tr', 'en-orig')).toBe('İngilizce')
    expect(languageName('tr', 'pt_BR')).toMatch(/Portekizce/)
    expect(languageName('tr', 'x-weird!')).toBe('x-weird!')
    // In the language of the window, with a capital letter where the language writes it in a list.
    expect(languageName('de', 'en')).toBe('Englisch')
    expect(languageName('es', 'tr')).toBe('Turco')
    expect(languageName('pt-BR', 'de')).toBe('Alemão')
    expect(languageName('ru', 'en')).toBe('Английский')
    expect(languageName('id', 'en')).toBe('Inggris')
    expect(languageName('it', 'en')).toBe('Inglese')
  })
})

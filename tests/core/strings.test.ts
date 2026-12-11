/** The texts that the main process shows itself. */
import { describe, expect, it } from 'vitest'
import { formatSpeed, strings } from '../../src/main/core/strings'
import { dicts } from '../../src/renderer/src/i18n'
import { LANGS } from '../../src/shared/languages'

describe('the notification of a finished download', () => {
  it('one that lacks pieces is not announced like a whole one', () => {
    expect([undefined, 1, 2].map((n) => strings('tr').doneTitle(n))).toEqual(['İndirme tamamlandı', 'İndirildi, ama 1 parçası eksik', 'İndirildi, ama 2 parçası eksik'])
    expect([undefined, 1, 2].map((n) => strings('en').doneTitle(n))).toEqual(['Download complete', 'Downloaded, but 1 piece is missing', 'Downloaded, but 2 pieces are missing'])
  })

  it.each(LANGS)('%s: the window says the same', (lang) => {
    const { toast } = dicts[lang]
    expect([strings(lang).doneTitle(), strings(lang).doneTitle(1), strings(lang).doneTitle(2)]).toEqual([toast.completed, toast.completedMissing(1), toast.completedMissing(2)])
  })
})

describe('every language of the interface', () => {
  const kind = (v: unknown): string => (typeof v === 'function' ? `fn/${v.length}` : Array.isArray(v) ? `array/${v.length}` : typeof v)
  const shape = (o: object): [string, string][] => Object.entries(o).map(([k, v]) => [k, kind(v)])

  it.each(LANGS)('%s: has every text, with the same parameters, none empty', (lang) => {
    const T = strings(lang)
    expect(shape(T)).toEqual(shape(strings('tr')))
    for (const [k, v] of Object.entries(T)) if (typeof v === 'string') expect(v.trim(), k).not.toBe('')
    if (lang !== 'en') expect(T, lang).not.toBe(strings('en'))
  })

  it('the tray says the speed in the language’s units and numbers', () => {
    expect(formatSpeed(1.5 * 1024 * 1024, 'tr')).toBe('1,5 MB/sn')
    expect(formatSpeed(1.5 * 1024 * 1024, 'en')).toBe('1.5 MB/s')
    expect(formatSpeed(1.5 * 1024 * 1024, 'de')).toBe('1,5 MB/s')
    expect(formatSpeed(1.5 * 1024 * 1024, 'ru')).toMatch(/^1,5 МБ\/с$/)
  })
})

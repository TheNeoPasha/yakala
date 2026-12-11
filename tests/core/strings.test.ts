/** The texts that the main process shows itself. */
import { describe, expect, it } from 'vitest'
import { strings } from '../../src/main/core/strings'
import { dicts } from '../../src/renderer/src/i18n'

describe('the notification of a finished download', () => {
  it('one that lacks pieces is not announced like a whole one', () => {
    expect([undefined, 1, 2].map((n) => strings('tr').doneTitle(n))).toEqual(['İndirme tamamlandı', 'İndirildi, ama 1 parçası eksik', 'İndirildi, ama 2 parçası eksik'])
    expect([undefined, 1, 2].map((n) => strings('en').doneTitle(n))).toEqual(['Download complete', 'Downloaded, but 1 piece is missing', 'Downloaded, but 2 pieces are missing'])
  })

  it.each(['tr', 'en'] as const)('%s: the window says the same', (lang) => {
    const { toast } = dicts[lang]
    expect([strings(lang).doneTitle(), strings(lang).doneTitle(1), strings(lang).doneTitle(2)]).toEqual([toast.completed, toast.completedMissing(1), toast.completedMissing(2)])
  })
})

/**
 * The most compatible option ("En uyumlu": H.264 · AAC in MP4 for phones, TVs, messaging apps and
 * editing programs), honest "Önerilen" badges, the browser-extension route for sign-in errors,
 * and the list's hot-path helpers.
 */
import { describe, expect, it } from 'vitest'
import type { MediaInfo, QualityOption } from '../../src/shared/types'
import { progressOffset } from '../../src/renderer/src/components/ui/progress'
import { FLOATING_COLLISION_PADDING, TITLEBAR_HEIGHT } from '../../src/renderer/src/components/ui/safeArea'
import { editFriendlyOption, pickDefaultQuality } from '../../src/renderer/src/features/add/requests'
import { dicts } from '../../src/renderer/src/i18n'
import { en } from '../../src/renderer/src/i18n/en'
import { tr } from '../../src/renderer/src/i18n/tr'

/** How each language quotes a label (the guide shows what stands between them in bold: emphasize in ExtensionView). */
const QUOTES: Record<string, [string, string]> = { tr: ['“', '”'], en: ['“', '”'], de: ['„', '“'], es: ['«', '»'], id: ['“', '”'], it: ['“', '”'], 'pt-BR': ['“', '”'], ru: ['«', '»'] }
const quoted = (lang: string, s: string): string => `${QUOTES[lang][0]}${s}${QUOTES[lang][1]}`
import { friendlyVersion } from '../../src/renderer/src/lib/format'
import { needsBrowserSession, searchHaystack } from '../../src/renderer/src/lib/items'
import { youtubeVideo } from '../../src/renderer/src/mock/fixtures'
import { makeItem } from './helpers'

const yt = youtubeVideo('https://www.youtube.com/watch?v=abc')
const opt = (p: Partial<QualityOption> & Pick<QualityOption, 'id'>): QualityOption => ({ kind: 'video', label: p.id, ext: 'mp4', lossless: true, ...p })
const media = (qualities: QualityOption[]): MediaInfo => ({ ...yt, qualities })

describe('default quality pick', () => {
  it('pre-selects the H.264 · AAC row when the default is "En uyumlu"', () => {
    const pick = pickDefaultQuality(yt, { defaultQuality: 'compat-best' })
    expect(pick?.option.id).toBe('compat-best')
    expect(pick?.reason).toBe('default')
  })

  it('ignores a stale engine "recommended" flag (probe results are cached across settings changes)', () => {
    // Probed while the default was "compat-best", then the user switched back to "best".
    const stale = media(yt.qualities.map((q) => ({ ...q, recommended: q.id === 'compat-best' })))
    expect(pickDefaultQuality(stale, { defaultQuality: 'best' })).toMatchObject({ option: { id: 'best' }, reason: 'best' })
    // …and the other way round.
    const old = media(yt.qualities.map((q) => ({ ...q, recommended: q.id === 'best' })))
    expect(pickDefaultQuality(old, { defaultQuality: 'compat-best' })?.option.id).toBe('compat-best')
  })

  it('uses the best row itself when it already is H.264 · AAC', () => {
    const h264 = media([
      opt({ id: 'best', label: '1080p', vcodec: 'h264', acodec: 'aac', compatible: true, height: 1080, width: 1920 }),
      opt({ id: 'h720', label: '720p', vcodec: 'h264', acodec: 'aac', compatible: true, height: 720, width: 1280 })
    ])
    expect(pickDefaultQuality(h264, { defaultQuality: 'compat-best' })).toMatchObject({ option: { id: 'best' }, reason: 'default' })
  })

  it('never passes off another codec as the most compatible one: falls back to the best quality and says so', () => {
    const vp9 = media([
      opt({ id: 'best', label: '4K', vcodec: 'vp9', acodec: 'opus', ext: 'webm', height: 2160, width: 3840 }),
      opt({ id: 'h1080', label: '1080p', vcodec: 'vp9', acodec: 'opus', ext: 'webm', height: 1080, width: 1920 })
    ])
    expect(editFriendlyOption(vp9.qualities)).toBeUndefined()
    expect(pickDefaultQuality(vp9, { defaultQuality: 'compat-best' })).toMatchObject({ option: { id: 'best' }, reason: 'fallback' })
  })

  it('honours height defaults by the short side (vertical clips) and never goes above them', () => {
    const vertical = media([
      opt({ id: 'best', label: '1080p', height: 1920, width: 1080 }),
      opt({ id: 'h720', label: '720p', height: 1280, width: 720 })
    ])
    expect(pickDefaultQuality(vertical, { defaultQuality: 'h1080' })).toMatchObject({ option: { id: 'best' }, reason: 'default' })
    expect(pickDefaultQuality(vertical, { defaultQuality: 'h720' })?.option.id).toBe('h720')
    expect(pickDefaultQuality(yt, { defaultQuality: 'h2160' })).toMatchObject({ option: { id: 'best' }, reason: 'default' })
    const noLow = media([opt({ id: 'best', label: '4K', height: 2160, width: 3840 })])
    expect(pickDefaultQuality(noLow, { defaultQuality: 'h480' })).toMatchObject({ option: { id: 'best' }, reason: 'fallback' })
  })

  it('maps the audio defaults', () => {
    expect(pickDefaultQuality(yt, { defaultQuality: 'audio' })?.option.id).toBe('audio')
    expect(pickDefaultQuality(yt, { defaultQuality: 'audio-mp3' })?.option.id).toBe('audio-mp3')
    const m4aOnly = media([opt({ id: 'best', label: '1080p' }), opt({ id: 'audio-m4a', kind: 'audio', label: 'AAC', ext: 'm4a' })])
    expect(pickDefaultQuality(m4aOnly, { defaultQuality: 'audio' })?.option.id).toBe('audio-m4a')
  })

  it('works without a "best" id (sniffed streams): the engine pick or the first video', () => {
    const sniffed = media([opt({ id: 'h720', label: '720p' }), opt({ id: 'h1080', label: '1080p', recommended: true })])
    expect(pickDefaultQuality(sniffed, { defaultQuality: 'ask' })?.option.id).toBe('h1080')
    expect(pickDefaultQuality(media([]), { defaultQuality: 'best' })).toBeUndefined()
  })
})

/** Every string value of a dictionary, with its path (functions are left out). */
function strings(v: unknown, path = ''): Array<[string, string]> {
  if (typeof v === 'string') return [[path, v]]
  if (Array.isArray(v)) return v.flatMap((x, i) => strings(x, `${path}[${i}]`))
  if (v && typeof v === 'object') return Object.entries(v).flatMap(([k, x]) => strings(x, path ? `${path}.${k}` : k))
  return []
}

/** Where the H.264 · AAC MP4 opens, as each language says it. Editing is one example among others. */
const OPENS_ON = {
  tr: { phones: /telefon/i, tvs: /TV’/, messaging: /mesajlaşma uygulamaları/, editing: /kurgu programları/ },
  en: { phones: /phones/i, tvs: /TVs/, messaging: /messaging apps/, editing: /editing programs/ }
} as const

describe('copy', () => {
  it('names the H.264 · AAC option for everyone, with the same name everywhere, in both languages', () => {
    // Most people who download videos watch, keep and share them; few edit them.
    expect(tr.add.compatible).toBe('En uyumlu')
    expect(en.add.compatible).toBe('Most compatible')
    expect(tr.settings.general.qualities['compat-best']).toBe('En uyumlu (H.264 · AAC · MP4)')
    expect(en.settings.general.qualities['compat-best']).toBe('Most compatible (H.264 · AAC · MP4)')
    for (const [lang, d] of Object.entries(dicts)) {
      // The card badge, the playlist chip and the texts that point to the default quality.
      expect(d.add.playlist.presets.compat, lang).toBe(d.add.compatible)
      expect(d.settings.general.containerHints.mp4, lang).toContain(quoted(lang, d.add.compatible))
      expect(d.add.fallbackCompat, lang).toContain(quoted(lang, d.add.compatible))
      expect(d.add.editHint('1080p60'), lang).toContain('1080p60 · H.264 · AAC')
      expect(d.settings.general.qualities['compat-best'], lang).toBe(`${d.add.compatible} (H.264 · AAC · MP4)`)
    }
    // Settings no longer call "best" the recommendation: the default depends on what you do.
    expect(tr.settings.general.qualities.best).not.toMatch(/önerilen/i)
    expect(en.settings.general.qualities.best).not.toMatch(/recommended/i)
  })

  it('says the file opens on phones, TVs, messaging apps and editing programs, editing last', () => {
    for (const [lang, d] of [['tr', tr], ['en', en]] as const) {
      const where = OPENS_ON[lang]
      for (const text of [d.add.compatibleTip, d.add.playlist.presetCompatTip, d.add.editHint('1080p60'), d.onboarding.useEditHint]) {
        for (const re of Object.values(where)) expect(text).toMatch(re)
        expect(text.search(where.phones), text).toBeLessThan(text.search(where.editing))
      }
      // The card's tooltip still names the two editing programs people ask about.
      expect(d.add.compatibleTip).toMatch(/H\.264/)
      expect(d.add.compatibleTip).toMatch(/DaVinci Resolve/)
      expect(d.add.compatibleTip).toMatch(/Premiere/)
      expect(d.add.playlist.presetCompatTip).toMatch(/H\.264 · AAC/)
    }
    // MKV is not sold as Resolve-friendly (VP9 / Opus inside it often are not).
    expect(tr.settings.general.containerHints.mkv).not.toMatch(/Resolve/)
  })

  it('no text calls the option by its old editing-only name', () => {
    for (const d of [tr, en]) {
      for (const [path, s] of [...strings(d), ['add.editHint', d.add.editHint('1080p60')] as [string, string]]) {
        expect(s, path).not.toMatch(/Kurgu uyumlu|Kurgu için uyumlu|Kurgu \(Resolve|Edit-friendly|Editing \(Resolve/i)
      }
    }
  })

  it('points sign-in errors to the browser extension', () => {
    for (const d of [tr, en]) {
      for (const code of ['login-required', 'age-restricted', 'private', 'rate-limited'] as const) {
        expect(d.errors[code].hint, code).toMatch(/eklenti|extension/i)
      }
      expect(d.add.error.sessionConnected).toMatch(/İndir|Download/)
      expect(d.add.error.sessionInstall).toMatch(/eklenti|extension/i)
    }
    expect(tr.errors.drm.hint).not.toContain('DRM')
  })

  it('writes large counts the way each language does (a 2,000-item list is normal)', () => {
    expect(tr.toolbar.selected(2000)).toBe('2.000 seçili')
    expect(en.toolbar.selected(2000)).toBe('2,000 selected')
    expect(tr.toast.removed(2000)).toBe('2.000 öğe listeden kaldırıldı')
    expect(tr.add.playlist.selectedOf(1234, 2000)).toBe('1.234/2.000 seçili')
    expect(tr.add.playlist.count(12345)).toBe('12.345 video')
    // Small numbers are unchanged.
    expect(tr.toolbar.selected(12)).toBe('12 seçili')
    expect(tr.add.playlist.downloadN(10)).toBe('10 videoyu indir')
  })

  it('asks first-time users what matters more: the highest quality or a file that opens everywhere', () => {
    expect(tr.onboarding.useTitle).toBe('Senin için hangisi önemli?')
    expect(tr.onboarding.useWatch).toBe('En yüksek kalite')
    expect(tr.onboarding.useEdit).toBe('Her yerde açılsın')
    expect(en.onboarding.useTitle).toBe('What matters more to you?')
    expect(en.onboarding.useWatch).toBe('Highest quality')
    expect(en.onboarding.useEdit).toBe('Works everywhere')
    for (const d of Object.values(dicts)) {
      expect(d.onboarding.useEditHint, d.langName).toMatch(/H\.264 · AAC/)
      expect(d.onboarding.useEditHint, d.langName).toMatch(/1080p/)
      // The other answer states its trade-off in plain words.
      expect(d.onboarding.useWatchHint, d.langName).toMatch(/AV1/)
    }
    expect(tr.onboarding.useWatchHint).toMatch(/telefon/)
    expect(en.onboarding.useWatchHint).toMatch(/phones/)
  })

  it('routes only session problems to the extension', () => {
    expect(needsBrowserSession('login-required')).toBe(true)
    expect(needsBrowserSession('age-restricted')).toBe(true)
    expect(needsBrowserSession('private')).toBe(true)
    for (const code of ['drm', 'network', 'unsupported', 'rate-limited', 'unknown', undefined] as const) {
      expect(needsBrowserSession(code), String(code)).toBe(false)
    }
  })
})

describe('hot paths', () => {
  it('moves progress with a transform offset (0 % hidden, a sliver once started, 100 % full)', () => {
    expect(progressOffset(undefined)).toBe(-100)
    expect(progressOffset(Number.NaN)).toBe(-100)
    expect(progressOffset(0)).toBe(-100)
    expect(progressOffset(0.2)).toBeCloseTo(-98.5)
    expect(progressOffset(45)).toBe(-55)
    expect(progressOffset(100)).toBe(0)
    expect(progressOffset(140)).toBe(0)
  })

  it('caches the folded search text per item snapshot', () => {
    const a = makeItem({ title: 'Kapadokya ŞARKI' })
    const first = searchHaystack(a)
    expect(first).toContain('sarki')
    expect(searchHaystack(a)).toBe(first)
    // An update is a new object: the cache never serves an old title.
    const b = { ...a, title: 'Ege koyları' }
    expect(searchHaystack(b)).toContain('ege koylari')
  })

  it('keeps floating UI out of the 40 px caption-button strip', () => {
    expect(TITLEBAR_HEIGHT).toBe(40)
    expect(FLOATING_COLLISION_PADDING.top).toBeGreaterThan(TITLEBAR_HEIGHT)
  })

  it('shows FFmpeg nightly builds by their date', () => {
    expect(friendlyVersion('N-128448-g0f3d20ebf6-20261105')).toBe('2026.11.05')
    expect(friendlyVersion('2026.10.26')).toBe('2026.10.26')
    expect(friendlyVersion('7.1.1-essentials_build-www.gyan.dev')).toBe('7.1.1-essentials_build-www.gyan.dev')
    expect(friendlyVersion(undefined)).toBe('—')
  })
})

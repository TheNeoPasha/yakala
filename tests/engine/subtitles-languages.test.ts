/**
 * Which of YouTube's translated captions a video offers, and in which order, for each language of the interface
 * (buildSubtitles, subtitleLangsOf in src/shared/languages.ts). The videos are shaped as `yt-dlp -J` gives them while
 * probing (yt-dlp 2026.11.23): the automatic captions translated into every language under plain codes ("pt",
 * "pt-PT"), the spoken language also as "<code>-orig". Translations of uploaded subtitles ("pt-en") are only listed
 * when captions are downloaded, never in a probe.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildMediaInfo, buildSubtitles } from '../../src/main/engine/ytdlp/qualities'
import type { YtInfo, YtSubtitleEntry } from '../../src/main/engine/ytdlp/types'
import { defaultSettingsFor } from '../../src/shared/constants'
import { LANGS } from '../../src/shared/languages'
import type { Lang, Settings, SubtitleTrack } from '../../src/shared/types'

/** The languages YouTube translates captions into, as `yt-dlp --list-subs` listed them on 2026-12-11 (156). */
const YOUTUBE_TRANSLATES_INTO = (
  'ab aa af ak sq am ar hy as ay az bn ba eu be bho bs br bg my ca ceb zh-Hans zh-Hant co hr cs da dv nl dz en eo et ee fo fj ' +
  'fil fi fr gaa gl lg ka de el gn gu ht ha haw iw hi hmn hu is ig id iu ga it ja jv kl kn kk kha km rw ko kri ku ky lo la lv ' +
  'ln lt lua luo lb mk mg ms ml mt gv mi mr mn mfe ne new nso no ny oc or om os pam ps fa pl pt pt-PT pa qu ro rn ru sm sg sa ' +
  'gd sr crs sn sd si sk sl so st es su sw ss sv tg ta tt te th bo ti to ts tn tum tr tk uk ur ug uz ve vi war cy fy wo xh ' +
  'yi yo zu'
).split(' ')

const FIX = join(__dirname, '..', 'fixtures', 'ytdlp')
const load = (name: string): YtInfo => JSON.parse(readFileSync(join(FIX, `${name}.json`), 'utf8')) as YtInfo

const track = (code: string): YtSubtitleEntry[] => [{ ext: 'vtt', url: `https://www.youtube.com/api/timedtext?v=x&lang=${code}`, name: code }]

/** A video spoken in `spoken`, with YouTube's automatic captions (translated into every language) and these uploaded subtitles. */
function video(spoken: string, uploaded: string[] = [], language: string | null = null): YtInfo {
  const automatic: Record<string, YtSubtitleEntry[]> = { [`${spoken}-orig`]: track(spoken) }
  for (const code of YOUTUBE_TRANSLATES_INTO) automatic[code] = track(code)
  return { id: 'x', title: 'x', language, subtitles: Object.fromEntries(uploaded.map((c) => [c, track(c)])), automatic_captions: automatic }
}

/** A first start in `lang` (defaultSettingsFor), with these languages in Settings › Subtitles when given. */
function inLang(lang: Lang, langs?: string[]): Settings {
  const s = defaultSettingsFor(lang)
  return langs ? { ...s, subtitles: { ...s.subtitles, langs } } : s
}

const auto = (tracks: SubtitleTrack[]): string[] => tracks.filter((t) => t.auto).map((t) => t.lang)
const manual = (tracks: SubtitleTrack[]): string[] => tracks.filter((t) => !t.auto).map((t) => t.lang)

/** buildSubtitles of Yakala 1.0.6 (git 8528053): the measure for Turkish and English windows. */
function before107(json: YtInfo): SubtitleTrack[] {
  const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
  const langOrder = (lang: string): number => {
    const l = lang.toLowerCase()
    if (l === 'tr' || l.startsWith('tr-')) return 0
    if (l === 'en' || l.startsWith('en-')) return 1
    return 2
  }
  const tracks: SubtitleTrack[] = []
  const uploaded = json.subtitles && typeof json.subtitles === 'object' ? json.subtitles : {}
  for (const [lang, entries] of Object.entries(uploaded)) {
    if (!Array.isArray(entries) || !entries.length || ['live_chat', 'rechat', 'danmaku', 'comments'].includes(lang)) continue
    tracks.push({ lang, name: str(entries.find((e) => str(e?.name))?.name), auto: false })
  }
  const automatic = json.automatic_captions && typeof json.automatic_captions === 'object' ? json.automatic_captions : {}
  const keys = Object.keys(automatic)
  const videoLang = str(json.language)
  const keep = new Set<string>(['tr', 'en'])
  for (const k of keys) if (k.endsWith('-orig')) keep.add(k)
  if (videoLang) keep.add(videoLang)
  for (const lang of keys) {
    const entries = automatic[lang]
    if (!keep.has(lang) || !Array.isArray(entries) || !entries.length) continue
    tracks.push({ lang, name: str(entries.find((e) => str(e?.name))?.name), auto: true })
  }
  return tracks.sort((a, b) => Number(a.auto) - Number(b.auto) || langOrder(a.lang) - langOrder(b.lang) || a.lang.localeCompare(b.lang))
}

describe('subtitles follow the language of the interface (buildSubtitles)', () => {
  it('Turkish and English windows: exactly what Yakala 1.0.6 offered, whatever Settings › Subtitles picks', () => {
    const videos = [video('en'), video('de', ['en', 'de', 'pt-BR', 'es-419']), video('ja', [], 'ja'), load('youtube-zoo'), load('ted-subs')]
    for (const lang of ['tr', 'en'] as const)
      for (const langs of [undefined, ['tr', 'en', 'de', 'fr', 'pt-br'], ['ja'], []])
        for (const v of videos) expect(buildSubtitles(v, inLang(lang, langs))).toEqual(before107(v))
    // Written out once: Turkish, English and the original.
    expect(auto(buildSubtitles(video('en'), inLang('en')))).toEqual(['tr', 'en', 'en-orig'])
    expect(auto(buildSubtitles(video('ja', [], 'ja'), inLang('tr')))).toEqual(['tr', 'en', 'ja', 'ja-orig'])
  })

  it.each(['de', 'es', 'id', 'it', 'ru'] as const)('%s window: the captions translated into it and into English, its tracks first', (lang) => {
    const own = lang === 'es' ? 'es-419' : lang // YouTube's Latin American Spanish is one of the Spanish tracks
    const subs = buildSubtitles(video('fr', ['fr', 'en', own]), inLang(lang))
    expect(manual(subs)).toEqual([own, 'en', 'fr'])
    expect(auto(subs)).toEqual([lang, 'en', 'fr-orig'])
  })

  it('Brazilian Portuguese window: YouTube’s Portuguese ("pt"), not Portugal’s ("pt-PT"); Portuguese tracks first', () => {
    const subs = buildSubtitles(video('en', ['en', 'pt-PT', 'pt-BR']), inLang('pt-BR'))
    expect(manual(subs)).toEqual(['pt-BR', 'pt-PT', 'en'])
    expect(auto(subs)).toEqual(['pt', 'en', 'en-orig'])
    // TED writes the Brazilian subtitles "pt-br".
    expect(manual(buildSubtitles(load('ted-subs'), inLang('pt-BR'))).slice(0, 3)).toEqual(['pt', 'pt-br', 'en'])
  })

  it('every language: a first start offers the captions in its subtitle languages, its own first', () => {
    for (const lang of LANGS) {
      const want = lang === 'tr' || lang === 'en' ? ['tr', 'en', 'fr-orig'] : [lang === 'pt-BR' ? 'pt' : lang, 'en', 'fr-orig']
      expect(auto(buildSubtitles(video('fr'), inLang(lang))), lang).toEqual(want)
    }
  })

  it('also the languages picked in Settings › Subtitles, in any case', () => {
    const subs = buildSubtitles(video('en'), inLang('de', ['de', 'en', 'fr', 'zh-hans', 'PT-pt']))
    expect(auto(subs)).toEqual(['de', 'en', 'en-orig', 'fr', 'pt-PT', 'zh-Hans'])
    // Without German among them the window's language still counts.
    expect(auto(buildSubtitles(video('en'), inLang('ru', ['uk'])))).toEqual(['ru', 'en', 'en-orig', 'uk'])
  })

  it('a real probe ("Me at the zoo"): a German window gets the German automatic captions a Turkish one never did', () => {
    const zoo = load('youtube-zoo')
    expect(auto(buildSubtitles(zoo, inLang('tr')))).toEqual(['en'])
    expect(manual(buildSubtitles(zoo, inLang('tr')))).toEqual(['en', 'de'])
    expect(auto(buildSubtitles(zoo, inLang('de')))).toEqual(['de', 'en'])
    expect(manual(buildSubtitles(zoo, inLang('de')))).toEqual(['de', 'en'])
    // The probe's whole answer is built with the settings it was given.
    expect(auto(buildMediaInfo(zoo, inLang('de')).subtitles)).toEqual(['de', 'en'])
    expect(auto(buildMediaInfo(zoo, inLang('tr')).subtitles)).toEqual(['en'])
  })
})

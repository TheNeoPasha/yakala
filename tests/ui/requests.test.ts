import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, defaultSettingsFor } from '../../src/shared/constants'
import type { CookieRecord, FileInfo, Lang, SubtitleOptions, SubtitleTrack } from '../../src/shared/types'
import {
  buildFileRequest,
  buildPlaylistRequests,
  buildSubtitleOptions,
  buildVideoRequest,
  defaultPlaylistPreset,
  defaultQualityOption,
  defaultSubtitleKeys,
  fileSite,
  formatHeadline,
  playlistShortfall,
  shortCodec,
  sortSubtitleTracks,
  subtitleKey,
  type AddContext
} from '../../src/renderer/src/features/add/requests'
import { tr } from '../../src/renderer/src/i18n/tr'
import { playlist, youtubeVideo } from '../../src/renderer/src/mock/fixtures'

const info = youtubeVideo('https://www.youtube.com/watch?v=abc')
const cookies: CookieRecord[] = [{ name: 'SID', value: 'x', domain: '.youtube.com', path: '/', secure: true, httpOnly: true }]
const ctx: AddContext = {
  request: { url: 'https://www.youtube.com/watch?v=abc', pageUrl: 'https://www.youtube.com/watch?v=abc&t=4', cookies },
  source: 'extension'
}

describe('default selection', () => {
  it('pre-selects the engine recommendation', () => {
    expect(defaultQualityOption(info, { defaultQuality: 'best' })?.id).toBe('best')
    expect(defaultQualityOption(info, { defaultQuality: 'ask' })?.id).toBe('best')
  })
  it('honours the user default when that quality exists', () => {
    expect(defaultQualityOption(info, { defaultQuality: 'h1080' })?.id).toBe('h1080')
    expect(defaultQualityOption(info, { defaultQuality: 'audio-mp3' })?.id).toBe('audio-mp3')
  })
  it('takes the highest row below a missing height, like the engine does', () => {
    // "1440p" means "at most 1440p": a 4K video without a 1440p row gets 1080p, not 4K.
    const small = { ...info, qualities: info.qualities.filter((q) => q.id !== 'h1440') }
    expect(defaultQualityOption(small, { defaultQuality: 'h1440' })?.id).toBe('h1080')
  })
  it('maps settings to a playlist preset', () => {
    expect(defaultPlaylistPreset({ defaultQuality: 'h720' })).toBe('h720')
    expect(defaultPlaylistPreset({ defaultQuality: 'h1440' })).toBe('best')
    expect(defaultPlaylistPreset({ defaultQuality: 'ask' })).toBe('best')
  })
})

describe('subtitles', () => {
  const tracks = sortSubtitleTracks(info.subtitles, 'tr')
  it('orders tr and en first, manual before auto', () => {
    expect(tracks.map(subtitleKey)).toEqual(['tr|m', 'tr|a', 'en|m', 'en|a', 'de|m', 'ja|m'])
    // An English window keeps the same order, as before 1.0.7.
    expect(sortSubtitleTracks(info.subtitles, 'en')).toEqual(tracks)
  })
  it('puts the tracks of the interface language first, then English', () => {
    const order = (lang: Lang): string[] => sortSubtitleTracks(info.subtitles, lang).map(subtitleKey)
    expect(order('de')).toEqual(['de|m', 'en|m', 'en|a', 'ja|m', 'tr|m', 'tr|a'])
    // Every language: its own (regional ones too, "es-419", "pt-BR"), manual before auto, then English.
    const many: SubtitleTrack[] = [
      { lang: 'en', auto: false },
      { lang: 'tr', auto: false },
      { lang: 'ja', auto: false },
      { lang: 'es-419', auto: false },
      { lang: 'pt-BR', auto: false },
      { lang: 'pt-PT', auto: false },
      { lang: 'it', auto: false },
      { lang: 'en', auto: true },
      { lang: 'tr', auto: true },
      { lang: 'de', auto: true },
      { lang: 'es', auto: true },
      { lang: 'id', auto: true },
      { lang: 'it', auto: true },
      { lang: 'pt', auto: true },
      { lang: 'ru', auto: true },
      { lang: 'ru-orig', auto: true }
    ]
    const first = (lang: Lang, n: number): string[] => sortSubtitleTracks(many, lang).slice(0, n).map(subtitleKey)
    expect(first('de', 4)).toEqual(['de|a', 'en|m', 'en|a', 'es-419|m'])
    expect(first('es', 4)).toEqual(['es-419|m', 'es|a', 'en|m', 'en|a'])
    expect(first('id', 4)).toEqual(['id|a', 'en|m', 'en|a', 'es-419|m'])
    expect(first('it', 4)).toEqual(['it|m', 'it|a', 'en|m', 'en|a'])
    expect(first('pt-BR', 5)).toEqual(['pt-BR|m', 'pt-PT|m', 'pt|a', 'en|m', 'en|a'])
    expect(first('ru', 4)).toEqual(['ru|a', 'ru-orig|a', 'en|m', 'en|a'])
    for (const lang of ['tr', 'en'] as const) expect(first(lang, 5)).toEqual(['tr|m', 'tr|a', 'en|m', 'en|a', 'es-419|m'])
  })
  it('pre-selects from settings', () => {
    expect(defaultSubtitleKeys(tracks, { ...DEFAULT_SETTINGS.subtitles, enabled: false })).toEqual([])
    expect(defaultSubtitleKeys(tracks, { enabled: true, langs: ['en', 'tr'], embed: true, auto: false })).toEqual(['en|m', 'tr|m'])
    const autoOnly = tracks.filter((t) => t.auto)
    expect(defaultSubtitleKeys(autoOnly, { enabled: true, langs: ['tr'], embed: true, auto: false })).toEqual([])
    expect(defaultSubtitleKeys(autoOnly, { enabled: true, langs: ['tr'], embed: true, auto: true })).toEqual(['tr|a'])
  })
  it('a first start in another language pre-selects its tracks and the English ones (once subtitles are on)', () => {
    const on = (lang: Lang, auto = false): SubtitleOptions => ({ ...defaultSettingsFor(lang).subtitles, enabled: true, auto })
    expect(defaultSubtitleKeys(sortSubtitleTracks(info.subtitles, 'de'), on('de'))).toEqual(['de|m', 'en|m'])
    expect(defaultSubtitleKeys(tracks, on('tr'))).toEqual(['tr|m', 'en|m'])
    expect(defaultSubtitleKeys(tracks, on('en'))).toEqual(['tr|m', 'en|m'])
    // Brazilian: the site's "pt-BR" track; YouTube's Portuguese ("pt") only where automatic captions are wanted.
    const br: SubtitleTrack[] = [
      { lang: 'en', auto: false },
      { lang: 'pt-BR', auto: false },
      { lang: 'pt', auto: true },
      { lang: 'ru', auto: true }
    ]
    expect(defaultSubtitleKeys(sortSubtitleTracks(br, 'pt-BR'), on('pt-BR'))).toEqual(['pt-BR|m', 'en|m'])
    expect(defaultSubtitleKeys(sortSubtitleTracks(br, 'pt-BR'), on('pt-BR', true))).toEqual(['pt-BR|m', 'pt|a', 'en|m'])
    expect(defaultSubtitleKeys(sortSubtitleTracks(br, 'ru'), on('ru', true))).toEqual(['ru|a', 'en|m'])
  })
  it('builds SubtitleOptions', () => {
    expect(buildSubtitleOptions([], new Set(['tr|m']), true)).toBeUndefined()
    expect(buildSubtitleOptions(tracks, new Set(), true)).toEqual({ enabled: false, langs: [], embed: true, auto: false })
    expect(buildSubtitleOptions(tracks, new Set(['tr|m', 'en|a']), false)).toEqual({ enabled: true, langs: ['tr', 'en'], embed: false, auto: true })
  })
})

describe('video request', () => {
  it('passes the engine selector, display metadata and the intent context', () => {
    const best = info.qualities.find((q) => q.id === 'best')!
    const subs = buildSubtitleOptions(info.subtitles, new Set(['tr|m']), true)
    const { request, detail } = buildVideoRequest(info, { kind: 'option', option: best }, subs, ctx)
    expect(request).toMatchObject({
      url: info.url,
      kind: 'media',
      qualityId: 'best',
      formatSelector: best.formatSelector,
      qualityLabel: '4K60',
      expectedSize: best.filesize,
      title: info.title,
      thumbnail: info.thumbnail,
      site: 'YouTube',
      duration: info.duration,
      source: 'extension',
      pageUrl: ctx.request.pageUrl,
      cookies,
      subtitles: { enabled: true, langs: ['tr'], embed: true, auto: false }
    })
    expect(request.outputDir).toBeUndefined()
    expect(detail).toBe('AV1 · Opus · HDR')
  })
  it('drops subtitles for audio and sets the chosen folder', () => {
    const mp3 = info.qualities.find((q) => q.id === 'audio-mp3')!
    const subs = buildSubtitleOptions(info.subtitles, new Set(['tr|m']), true)
    const { request } = buildVideoRequest(info, { kind: 'option', option: mp3 }, subs, { ...ctx, outputDir: 'D:\\Müzik' })
    expect(request.subtitles).toBeUndefined()
    expect(request.outputDir).toBe('D:\\Müzik')
  })
  it('uses fmt:<id> for an exact format row', () => {
    const f = info.formats.find((x) => x.id === '399')!
    const { request, detail } = buildVideoRequest(info, { kind: 'format', format: f }, undefined, ctx)
    expect(request.qualityId).toBe('fmt:399')
    expect(request.formatSelector).toBeUndefined()
    expect(request.qualityLabel).toBe('1080p60')
    expect(detail).toBe('AV1')
  })
  it('names codecs and headlines', () => {
    expect(shortCodec('avc1.64002a')).toBe('H.264')
    expect(shortCodec('av01.0.13M.10')).toBe('AV1')
    expect(shortCodec('mp4a.40.2')).toBe('AAC')
    expect(shortCodec('none')).toBe('')
    expect(formatHeadline({ id: 'x', ext: 'mp4', width: 1080, height: 1920, fps: 30, hasVideo: true, hasAudio: false })).toBe('1080p')
    expect(formatHeadline({ id: 'x', ext: 'mp4', width: 3840, height: 2160, fps: 60, hasVideo: true, hasAudio: false })).toBe('4K60')
    expect(formatHeadline({ id: 'x', ext: 'm4a', tbr: 129.5, hasVideo: false, hasAudio: true })).toBe('130 kbps')
  })
})

describe('playlist requests', () => {
  const pl = playlist('https://www.youtube.com/playlist?list=PL1')
  it('creates one request per selected, available entry with playlist info', () => {
    const picked = new Set(pl.entries.map((e) => e.id))
    const out = buildPlaylistRequests(pl, picked, 'h720', ctx, { audio: 'Ses' })
    expect(out).toHaveLength(pl.entries.filter((e) => !e.unavailable).length)
    expect(out[0].request).toMatchObject({
      kind: 'media',
      qualityId: 'h720',
      qualityLabel: '720p',
      playlist: { id: pl.id, title: pl.title, index: 1, count: pl.count },
      source: 'extension',
      cookies
    })
  })
  it('skips unselected entries and labels audio presets', () => {
    const out = buildPlaylistRequests(pl, new Set(['pl-2', 'pl-7']), 'audio', ctx, { audio: 'Ses' })
    expect(out.map((o) => o.request.url)).toEqual([pl.entries[1].url])
    expect(out[0].request.qualityLabel).toBe('Ses')
    const mp3 = buildPlaylistRequests(pl, new Set(['pl-1']), 'audio-mp3', ctx, { audio: 'Ses' })
    expect(mp3[0].detail).toBe('MP3')
  })
})

describe('file request', () => {
  const file: FileInfo = { url: 'https://x.test/a.zip', filename: 'Kurulum Dosyası.zip', size: 1234, resumable: true }
  it('keeps the probed name unless the user edited it', () => {
    const same = buildFileRequest(file, 'Kurulum Dosyası', 'zip', 'Kurulum Dosyası', ctx)
    expect(same.request).toMatchObject({ kind: 'file', qualityId: 'file', title: 'Kurulum Dosyası.zip', expectedSize: 1234 })
    expect(same.request.filename).toBeUndefined()
    const edited = buildFileRequest(file, 'Yeni ad', 'zip', 'Kurulum Dosyası', ctx)
    expect(edited.request.filename).toBe('Yeni ad')
    expect(edited.request.title).toBe('Yeni ad.zip')
  })

  it('says when a list has more videos than the dialog lists', () => {
    // Real case: a channel's uploads list (11,571 videos); the engine lists the first 1,000, so
    // "Tüm liste (11.571)" must not silently become "1.000 videoyu indir".
    const entries = Array.from({ length: 1000 }, (_, i) => ({ id: `v${i}`, url: `https://www.youtube.com/watch?v=v${i}`, title: `V${i}`, index: i + 1 }))
    expect(playlistShortfall({ count: 11_571, entries })).toEqual({ listed: 1000, total: 11_571 })
    expect(playlistShortfall({ count: 12, entries: entries.slice(0, 12) })).toBeNull()
    expect(playlistShortfall({ count: 0, entries: entries.slice(0, 3) })).toBeNull()
    expect(tr.add.playlist.partial(1000, 11_571)).toBe('Bu listede 11.571 video var; burada 1.000 tanesi listelendi.')
  })

  it('names the site the link came from, not the server it redirected to', () => {
    // Real case: archive.org/download/… answers from a storage node (dn710604.ca.archive.org);
    // the row said "dn710604.ca.archive.org" and its thumbnail letter was "D".
    const redirected: FileInfo = {
      url: 'https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4',
      finalUrl: 'https://dn710604.ca.archive.org/0/items/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4',
      filename: 'big_buck_bunny_720p_surround.mp4',
      resumable: true
    }
    expect(fileSite(redirected)).toBe('archive.org')
    const built = buildFileRequest(redirected, 'big_buck_bunny_720p_surround', 'mp4', 'big_buck_bunny_720p_surround', { request: { url: redirected.url }, source: 'app' })
    expect(built.request.site).toBe('archive.org')
    expect(built.request.url).toBe(redirected.url)
    expect(fileSite({ url: 'not a url', finalUrl: 'https://www.cdn.test/a.zip' })).toBe('cdn.test')
  })
})

/**
 * Quality rows from real (trimmed) `yt-dlp -J` fixtures captured with yt-dlp 2026.10.26 + deno.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { QualityOption, Settings } from '../../src/shared/types'
import { DEFAULT_SETTINGS } from '../../src/shared/constants'
import {
  buildMedia,
  buildMediaInfo,
  buildSubtitles,
  isGenericTitle,
  planForFormat,
  predictVideoExt,
  rungLabel,
  rungOf,
  snapRung,
  toFmts
} from '../../src/main/engine/ytdlp/qualities'
import { isValidSelector } from '../../src/main/engine/ytdlp/selectors'
import type { YtInfo } from '../../src/main/engine/ytdlp/types'

const FIX = join(__dirname, '..', 'fixtures', 'ytdlp')
const load = (name: string): YtInfo => JSON.parse(readFileSync(join(FIX, `${name}.json`), 'utf8')) as YtInfo
const S = (patch: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, ...patch })
const byId = (qs: QualityOption[], id: string): QualityOption | undefined => qs.find((q) => q.id === id)

function invariants(qs: QualityOption[]): void {
  expect(qs.filter((q) => q.recommended)).toHaveLength(1)
  expect(new Set(qs.map((q) => q.id)).size).toBe(qs.length)
  expect(qs.filter((q) => q.kind === 'video').length).toBeLessThanOrEqual(7)
  for (const q of qs) {
    expect(isValidSelector(q.formatSelector)).toBe(true)
    expect(q.ext).toMatch(/^[a-z0-9]{2,5}$/)
    expect(q.lossless).toBe(q.id !== 'audio-mp3')
  }
}

describe('ladder & labels', () => {
  it('rungs', () => {
    expect(rungOf(1920, 1080)?.rung).toBe(1080)
    expect(rungOf(1080, 1920)).toEqual({ rung: 1080, short: 1080, portrait: true })
    expect(rungOf(1920, 804)?.rung).toBe(1080) // 2.39:1 scope
    expect(rungOf(3840, 1608)?.rung).toBe(2160)
    expect(rungOf(1440, 1080)?.rung).toBe(1080) // 4:3
    expect(rungOf(608, 1080)?.rung).toBe(480) // YouTube calls it 480p
    expect(rungOf(1080, 1080)?.rung).toBe(1080)
    expect(rungOf(undefined, 1072)?.rung).toBe(1080)
    expect(snapRung(718)).toBe(720)
    expect(snapRung(100)).toBe(100)
  })
  it('labels', () => {
    expect(rungLabel(4320)).toBe('8K')
    expect(rungLabel(2160, 60)).toBe('4K60')
    expect(rungLabel(1440, 59.94)).toBe('1440p60')
    expect(rungLabel(1080, 30)).toBe('1080p')
    expect(rungLabel(720, 29.97)).toBe('720p')
    expect(rungLabel(undefined)).toBe('Video')
  })
})

describe('YouTube 4K HDR (AV1 / VP9.2 / H.264 + Opus / AAC)', () => {
  const json = load('youtube-4k-hdr')

  it('auto: best = AV1 HDR 4K60 + Opus in MKV, exact sizes, per-height rows, H.264 compat row', () => {
    const { info, plans } = buildMedia(json, S())
    invariants(info.qualities)
    const best = byId(info.qualities, 'best')!
    expect(best).toMatchObject({ label: '4K60', vcodec: 'av1', acodec: 'opus', hdr: true, ext: 'mkv', width: 3840, height: 2160, recommended: true, detail: 'AV1 · Opus · HDR' })
    expect(best.filesize).toBe(132538966 + 846074) // 701 + 251
    expect(best.filesizeApprox).toBe(false)
    expect(best.formatSelector).toBe('701+251/bv*+ba/b')
    expect(plans.best).toEqual({ ext: 'mkv', extractAudio: false, parts: 2, merge: 'mkv' })
    expect(info.qualities.filter((q) => q.kind === 'video').map((q) => q.id)).toEqual(['best', 'h1440', 'h1080', 'h720', 'h480', 'h360', 'compat-best'])
    const compat = byId(info.qualities, 'compat-best')!
    expect(compat).toMatchObject({ label: '1080p60', vcodec: 'h264', acodec: 'aac', ext: 'mp4', compatible: true, detail: 'H.264 · AAC' })
    expect(compat.formatSelector?.startsWith('299+140/')).toBe(true)
    expect(info.site).toBe('YouTube')
    expect(info.extractor).toBe('Youtube')
    expect(info.duration).toBe(45)
  })

  it('audio rows: original Opus (.opus), AAC (.m4a, compatible), MP3 conversion', () => {
    const { info, plans } = buildMedia(json, S())
    expect(byId(info.qualities, 'audio')).toMatchObject({ kind: 'audio', label: 'Opus', ext: 'opus', acodec: 'opus', lossless: true, bitrate: 149 })
    expect(plans.audio.extractAudio).toBe(true)
    expect(byId(info.qualities, 'audio-m4a')).toMatchObject({ label: 'AAC', ext: 'm4a', compatible: true, lossless: true })
    expect(byId(info.qualities, 'audio-mp3')).toMatchObject({ label: 'MP3', detail: '320 kbps', ext: 'mp3', lossless: false, filesizeApprox: true })
    expect(byId(info.qualities, 'audio-mp3')?.filesize).toBe(320 * 45 * 125)
  })

  it('mp4 container: rows built from H.264/H.265/AV1 + AAC → all MP4', () => {
    const { info, plans } = buildMedia(json, S({ container: 'mp4' }))
    invariants(info.qualities)
    const best = byId(info.qualities, 'best')!
    expect(best).toMatchObject({ vcodec: 'av1', acodec: 'aac', ext: 'mp4' })
    expect(best.formatSelector?.startsWith('701+140/')).toBe(true)
    for (const q of info.qualities.filter((x) => x.kind === 'video')) expect(q.ext).toBe('mp4')
    expect(plans.best.merge).toBe('mp4')
  })

  it('mkv container: every video row is MKV', () => {
    const { info } = buildMedia(json, S({ container: 'mkv' }))
    for (const q of info.qualities.filter((x) => x.kind === 'video' && x.id !== 'compat-best')) expect(q.ext).toBe('mkv')
    expect(byId(info.qualities, 'compat-best')?.ext).toBe('mp4') // compat always forces MP4
  })

  it('defaultQuality steers the recommendation', () => {
    const rec = (dq: Settings['defaultQuality']): string | undefined => buildMediaInfo(json, S({ defaultQuality: dq })).qualities.find((q) => q.recommended)?.id
    expect(rec('best')).toBe('best')
    expect(rec('h1080')).toBe('h1080')
    expect(rec('h2160')).toBe('best') // top row is 4K
    expect(rec('audio')).toBe('audio')
    expect(rec('audio-mp3')).toBe('audio-mp3')
    expect(rec('ask')).toBe('best')
  })

  it('raw format list: yt-dlp order (worst → best, the UI reverses it), storyboards dropped', () => {
    const info = buildMediaInfo(json, S())
    // The Add dialog's "all formats" table does `[...formats].reverse()` to show the best first.
    expect(info.formats[info.formats.length - 1].id).toBe('701')
    expect(info.formats[0].hasVideo || info.formats[0].hasAudio).toBe(true)
    const pos = (id: string): number => info.formats.findIndex((f) => f.id === id)
    expect(pos('694')).toBeLessThan(pos('701')) // 144p60 AV1 HDR before 4K60 AV1 HDR
    expect(pos('139')).toBeLessThan(pos('251')) // 48k AAC before Opus 251
    expect(info.formats.some((f) => f.id.startsWith('sb'))).toBe(false)
    const f251 = info.formats.find((f) => f.id === '251')!
    expect(f251).toMatchObject({ hasVideo: false, hasAudio: true, acodec: 'opus', ext: 'webm' })
    const f337 = info.formats.find((f) => f.id === '337')!
    expect(f337).toMatchObject({ hasVideo: true, hasAudio: false, vcodec: 'vp9', hdr: true, height: 2160 })
  })
})

describe('YouTube Short (vertical 1080×1920)', () => {
  const json = load('youtube-short')
  it('labels use the short side; 608×1080 lands in the 480p rung; rules filter on width', () => {
    const { info } = buildMedia(json, S())
    invariants(info.qualities)
    const best = byId(info.qualities, 'best')!
    expect(best).toMatchObject({ label: '1080p', width: 1080, height: 1920 })
    expect(byId(info.qualities, 'h720')).toMatchObject({ label: '720p', width: 720, height: 1280 })
    const h480 = byId(info.qualities, 'h480')!
    expect(h480.label).toBe('480p')
    expect(h480.width).toBe(608)
    expect(h480.formatSelector).toContain('bv*[width<=608][aspect_ratio<1]+ba')
    expect(byId(info.qualities, 'compat-best')).toMatchObject({ vcodec: 'h264', width: 1080, height: 1920, ext: 'mp4' })
  })
})

describe('YouTube "Me at the zoo" (subtitles, progressive H.264 compat)', () => {
  const json = load('youtube-zoo')
  it('best AV1+Opus 240p in MKV; compat row is the progressive format 18', () => {
    const { info } = buildMedia(json, S())
    invariants(info.qualities)
    expect(byId(info.qualities, 'best')).toMatchObject({ label: '240p', vcodec: 'av1', ext: 'mkv', formatSelector: '395+251/bv*+ba/b' })
    expect(byId(info.qualities, 'compat-best')?.formatSelector?.startsWith('18/')).toBe(true)
    expect(info.title).toBe('Me at the zoo')
    expect(info.uploader).toBe('jawed')
    expect(info.thumbnail).toMatch(/^https:\/\//)
  })
  it('subtitles: manual first, then auto captions (original + tr/en only)', () => {
    const subs = buildSubtitles(json, S())
    expect(subs.filter((s) => !s.auto).map((s) => s.lang)).toEqual(['en', 'de'])
    expect(subs.filter((s) => s.auto).every((s) => ['en', 'tr', 'en-orig'].includes(s.lang) || s.lang.endsWith('-orig'))).toBe(true)
  })
})

describe('other sites', () => {
  it('Vimeo: HLS video-only + audio rendition with undeclared codec → MP4 merge, approx size', () => {
    const { info, plans } = buildMedia(load('vimeo'), S())
    invariants(info.qualities)
    const best = byId(info.qualities, 'best')!
    expect(best).toMatchObject({ label: '720p', vcodec: 'h264', ext: 'mp4', filesizeApprox: true })
    expect(best.filesize).toBeGreaterThan(1_000_000)
    expect(plans.best).toMatchObject({ ext: 'mp4', merge: 'mp4', parts: 2 })
    expect(info.qualities.map((q) => q.id)).toEqual(['best', 'h480', 'h360', 'h240', 'audio', 'audio-mp3'])
    expect(info.site).toBe('Vimeo')
  })

  it('Dailymotion: HLS-only progressive variants (single file each, no merge)', () => {
    const { info, plans } = buildMedia(load('dailymotion-hls'), S())
    invariants(info.qualities)
    expect(byId(info.qualities, 'best')).toMatchObject({ label: '1080p', detail: 'H.264 · AAC', ext: 'mp4', compatible: true })
    expect(plans.best).toMatchObject({ parts: 1 })
    expect(plans.best.merge).toBeUndefined()
    expect(byId(info.qualities, 'compat-best')).toBeUndefined() // best is already H.264/AAC/MP4
    const audio = byId(info.qualities, 'audio')!
    expect(audio).toMatchObject({ ext: 'm4a', acodec: 'aac' })
    expect(audio.bitrate).toBeUndefined() // the variant's tbr is NOT the audio bitrate
  })

  it('SoundCloud: audio-only site → only audio rows, the original is recommended', () => {
    const { info } = buildMedia(load('soundcloud-audio'), S())
    invariants(info.qualities)
    expect(info.qualities.map((q) => q.id)).toEqual(['audio', 'audio-mp3'])
    expect(byId(info.qualities, 'audio')).toMatchObject({ recommended: true, ext: 'm4a', label: 'AAC', bitrate: 96 })
  })

  it('Streamable: progressive-only MP4s', () => {
    const { info } = buildMedia(load('streamable-progressive'), S())
    invariants(info.qualities)
    expect(info.qualities.filter((q) => q.kind === 'video').map((q) => [q.id, q.label, q.ext])).toEqual([
      ['best', '720p', 'mp4'],
      ['h360', '360p', 'mp4']
    ])
    expect(byId(info.qualities, 'best')?.filesize).toBe(19286494)
  })

  it('9gag: single progressive WebM → plan says webm (no thumbnail embedding)', () => {
    const { info, plans } = buildMedia(load('9gag-webm'), S())
    expect(byId(info.qualities, 'best')).toMatchObject({ ext: 'webm', vcodec: 'vp9', label: '240p' })
    expect(plans.best.ext).toBe('webm')
  })

  it('TED: 30+ subtitle languages, tr and en first', () => {
    const info = buildMediaInfo(load('ted-subs'), S())
    expect(info.subtitles.slice(0, 2).map((s) => s.lang)).toEqual(['tr', 'en'])
    expect(info.subtitles.length).toBeGreaterThan(30)
  })

  it('Twitch clip: one format with height only and unknown codecs', () => {
    const { info } = buildMedia(load('twitch-clip'), S())
    expect(byId(info.qualities, 'best')).toMatchObject({ label: '1080p', ext: 'mp4' })
  })
})

describe('synthetic edge cases', () => {
  const base: YtInfo = { id: 'x', title: 'X', extractor_key: 'Generic', webpage_url: 'https://cdn.example.com/master.m3u8', duration: 100 }

  it('generic manifest title → titleHint', () => {
    const info = buildMediaInfo({ ...base, title: 'master', formats: [{ format_id: '0', ext: 'mp4', vcodec: 'avc1.64001f', acodec: 'mp4a.40.2', width: 1280, height: 720 }] }, S(), { titleHint: 'Güzel Bir Video' })
    expect(info.title).toBe('Güzel Bir Video')
    expect(isGenericTitle('index')).toBe(true)
    expect(isGenericTitle('videoplayback')).toBe(true)
    expect(isGenericTitle('abc', undefined, 'https://x.com/abc.m3u8')).toBe(true)
    expect(isGenericTitle('Me at the zoo')).toBe(false)
  })

  it('exotic audio (E-AC-3 audio-only) is kept as-is: no -x', () => {
    const { info, plans } = buildMedia({ ...base, formats: [
      { format_id: 'v', ext: 'mp4', vcodec: 'avc1.640028', acodec: 'none', width: 1920, height: 1080, tbr: 5000 },
      { format_id: 'a', ext: 'mp4', vcodec: 'none', acodec: 'ec-3', tbr: 384 }
    ] }, S())
    expect(byId(info.qualities, 'best')).toMatchObject({ ext: 'mp4', acodec: 'eac3', detail: 'H.264 · E-AC-3' })
    expect(plans.audio).toEqual({ ext: 'mp4', extractAudio: false, parts: 1 })
  })

  it('H.265 + AAC → MP4 in auto mode (yt-dlp alone would pick MKV; we force --merge-output-format mp4)', () => {
    const { info, plans } = buildMedia({ ...base, formats: [
      { format_id: 'v', ext: 'mp4', vcodec: 'hvc1.2.4.L153.B0', acodec: 'none', width: 3840, height: 2160, tbr: 15000 },
      { format_id: 'a', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', tbr: 128 }
    ] }, S())
    expect(byId(info.qualities, 'best')).toMatchObject({ ext: 'mp4', vcodec: 'h265', label: '4K' })
    expect(plans.best.merge).toBe('mp4')
  })

  it('MP3 source: no separate MP3 conversion row', () => {
    const { info } = buildMedia({ ...base, formats: [{ format_id: 'mp3', ext: 'mp3', vcodec: 'none', acodec: 'mp3', abr: 192 }] }, S())
    expect(info.qualities.map((q) => q.id)).toEqual(['audio'])
    expect(byId(info.qualities, 'audio')).toMatchObject({ ext: 'mp3', label: 'MP3', lossless: true })
  })

  it('live streams are flagged', () => {
    const info = buildMediaInfo({ ...base, is_live: true, formats: [{ format_id: 'hls', ext: 'mp4', vcodec: 'avc1', acodec: 'mp4a', height: 720, width: 1280 }] }, S())
    expect(info.isLive).toBe(true)
  })

  it('DRM-flagged formats are not offered', () => {
    const fmts = toFmts({ ...base, formats: [{ format_id: 'drm', ext: 'mp4', vcodec: 'avc1', acodec: 'mp4a', has_drm: true }, { format_id: 'ok', ext: 'mp4', vcodec: 'avc1', acodec: 'mp4a', has_drm: 'maybe' }] })
    expect(fmts.map((f) => f.id)).toEqual(['ok'])
  })

  it('fmt:<id> plans: video-only gets merged with the best audio', () => {
    const fmts = toFmts(load('youtube-4k-hdr'))
    expect(planForFormat(fmts, '337', S())).toEqual({ ext: 'mkv', extractAudio: false, parts: 2, merge: 'mkv' }) // VP9 + Opus
    expect(planForFormat(fmts, '299', S({ container: 'mp4' }))).toMatchObject({ ext: 'mp4', merge: 'mp4' })
    expect(planForFormat(fmts, '251', S())).toEqual({ ext: 'webm', extractAudio: false, parts: 1 })
    expect(planForFormat(fmts, '18', S())).toMatchObject({ ext: 'mp4', parts: 1 })
    expect(planForFormat(fmts, 'nope', S())).toBeUndefined()
  })

  it('predictVideoExt: unknown audio codec in an MP4/TS rendition counts as AAC', () => {
    const [v, a] = toFmts({ ...base, formats: [
      { format_id: 'v', ext: 'mp4', vcodec: 'avc1.64001f', acodec: 'none', width: 1280, height: 720 },
      { format_id: 'a', ext: 'mp4', vcodec: 'none' }
    ] })
    expect(predictVideoExt([v, a], 'auto')).toBe('mp4')
    expect(predictVideoExt([v, a], 'mkv')).toBe('mkv')
    expect(predictVideoExt([v], 'auto')).toBe('mp4')
  })
})

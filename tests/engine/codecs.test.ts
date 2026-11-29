import { describe, expect, it } from 'vitest'
import {
  displayAcodec,
  displayVcodec,
  extractAudioBestExt,
  getCompatibleExt,
  isHdr,
  normalizeAcodec,
  normalizeVcodec
} from '../../src/main/engine/ytdlp/codecs'

describe('codec normalization', () => {
  it.each([
    ['avc1.64001F', 'h264'],
    ['avc1.4D401E', 'h264'],
    ['avc3.640028', 'h264'],
    ['h264', 'h264'],
    ['hev1.1.6.L93.B0', 'h265'],
    ['hvc1.2.4.L153.B0', 'h265'],
    ['dvh1.08.06', 'h265'],
    ['av01.0.08M.08', 'av1'],
    ['av01.0.13M.10.0.110.09.16.09.0', 'av1'],
    ['vp09.00.40.08', 'vp9'],
    ['vp09.02.51.10.01.09.16.09.00', 'vp9'],
    ['vp9', 'vp9'],
    ['vp9.2', 'vp9'],
    ['vp8', 'vp8'],
    ['none', 'none'],
    ['', undefined],
    [null, undefined]
  ])('video %s → %s', (raw, out) => expect(normalizeVcodec(raw)).toBe(out))

  it.each([
    ['mp4a.40.2', 'aac'],
    ['mp4a.40.5', 'aac'],
    ['aac', 'aac'],
    ['opus', 'opus'],
    ['vorbis', 'vorbis'],
    ['ec-3', 'eac3'],
    ['ac-3', 'ac3'],
    ['mp3', 'mp3'],
    ['mp4a.6B', 'mp3'],
    ['flac', 'flac'],
    ['none', 'none'],
    [undefined, undefined]
  ])('audio %s → %s', (raw, out) => expect(normalizeAcodec(raw)).toBe(out))

  it('display names', () => {
    expect(displayVcodec('h264')).toBe('H.264')
    expect(displayVcodec('h265')).toBe('H.265')
    expect(displayVcodec('av1')).toBe('AV1')
    expect(displayVcodec('vp9')).toBe('VP9')
    expect(displayVcodec('none')).toBeUndefined()
    expect(displayAcodec('aac')).toBe('AAC')
    expect(displayAcodec('opus')).toBe('Opus')
    expect(displayAcodec('eac3')).toBe('E-AC-3')
  })

  it('HDR from dynamic_range', () => {
    expect(isHdr({ dynamic_range: 'HDR10' })).toBe(true)
    expect(isHdr({ dynamic_range: 'HLG' })).toBe(true)
    expect(isHdr({ dynamic_range: 'SDR' })).toBe(false)
    expect(isHdr({})).toBe(false)
  })
})

describe("yt-dlp's get_compatible_ext (port)", () => {
  const mp4mkv = ['mp4', 'mkv']
  it('H.264 + AAC → mp4', () => {
    expect(getCompatibleExt({ vcodecs: ['avc1.64001F'], acodecs: ['mp4a.40.2'], vexts: ['mp4'], aexts: ['m4a'], preferences: mp4mkv })).toBe('mp4')
  })
  it('AV1 + AAC → mp4, AV1 + Opus → mkv', () => {
    expect(getCompatibleExt({ vcodecs: ['av01.0.08M.08'], acodecs: ['mp4a.40.2'], vexts: ['mp4'], aexts: ['m4a'], preferences: mp4mkv })).toBe('mp4')
    expect(getCompatibleExt({ vcodecs: ['av01.0.08M.08'], acodecs: ['opus'], vexts: ['mp4'], aexts: ['webm'], preferences: mp4mkv })).toBe('mkv')
  })
  it('HEVC (hvc1) + AAC → mkv with mp4/mkv (verified against yt-dlp 2026.10.26), mp4 when forced', () => {
    expect(getCompatibleExt({ vcodecs: ['hvc1.1.6.L93.90'], acodecs: ['mp4a.40.2'], vexts: ['mp4'], aexts: ['m4a'], preferences: mp4mkv })).toBe('mkv')
    expect(getCompatibleExt({ vcodecs: ['hvc1.1.6.L93.90'], acodecs: ['mp4a.40.2'], vexts: ['mp4'], aexts: ['m4a'], preferences: ['mp4'] })).toBe('mp4')
  })
  it('unknown audio codec → mkv with mp4/mkv, mp4 without preferences (ext match)', () => {
    expect(getCompatibleExt({ vcodecs: ['avc1.64001f'], acodecs: [null], vexts: ['mp4'], aexts: ['mp4'], preferences: mp4mkv })).toBe('mkv')
    expect(getCompatibleExt({ vcodecs: ['avc1.64001f'], acodecs: [null], vexts: ['mp4'], aexts: ['mp4'] })).toBe('mp4')
  })
  it('VP9 + Opus: webm without preferences, mkv with mp4/mkv', () => {
    expect(getCompatibleExt({ vcodecs: ['vp9'], acodecs: ['opus'], vexts: ['webm'], aexts: ['webm'] })).toBe('webm')
    expect(getCompatibleExt({ vcodecs: ['vp9'], acodecs: ['opus'], vexts: ['webm'], aexts: ['webm'], preferences: mp4mkv })).toBe('mkv')
  })
  it('several audio streams always mkv', () => {
    expect(getCompatibleExt({ vcodecs: ['avc1'], acodecs: ['mp4a', 'mp4a'], vexts: ['mp4'], aexts: ['m4a', 'm4a'], preferences: mp4mkv })).toBe('mkv')
  })
})

describe('-x --audio-format best outcome', () => {
  it.each([
    ['m4a', 'aac', 'm4a'],
    ['mp4', 'aac', 'm4a'],
    ['webm', 'opus', 'opus'],
    ['ogg', 'vorbis', 'ogg'],
    ['mp3', 'mp3', 'mp3'],
    ['webm', 'vorbis', 'ogg'],
    ['mp4', 'eac3', null],
    ['mkv', 'dts', null]
  ])('%s/%s → %s', (ext, codec, out) => expect(extractAudioBestExt(ext, codec)).toBe(out))
})

import { describe, expect, it } from 'vitest'
import type { QualityOption } from '../../src/shared/types'
import { chooseQuality } from '../../src/main/core/manager'

// The rows yt-dlp gives for "Me at the zoo" (only 240p exists), as the engine builds them.
const zoo: QualityOption[] = [
  { id: 'best', kind: 'video', label: '240p', detail: 'AV1 · Opus', height: 240, ext: 'mkv', lossless: true, recommended: true, formatSelector: '395+251/bv*+ba/b' },
  { id: 'h144', kind: 'video', label: '144p', detail: 'VP9 · Opus', height: 144, ext: 'mkv', lossless: true, formatSelector: '598+251/x' },
  { id: 'compat-best', kind: 'video', label: '240p', detail: 'H.264 · AAC', height: 240, ext: 'mp4', lossless: true, compatible: true, formatSelector: '133+140/y' },
  { id: 'audio', kind: 'audio', label: 'Opus', ext: 'opus', lossless: true, formatSelector: '251' },
  { id: 'audio-mp3', kind: 'audio', label: 'MP3', ext: 'mp3', lossless: false }
]

describe('chooseQuality', () => {
  it('returns the exact row', () => {
    expect(chooseQuality(zoo, 'h144')?.id).toBe('h144')
    expect(chooseQuality(zoo, 'compat-best')?.id).toBe('compat-best')
  })

  it('caps plain heights with the original-codec row', () => {
    expect(chooseQuality(zoo, 'h720')?.id).toBe('best')
    expect(chooseQuality(zoo, 'h1080')?.detail).toBe('AV1 · Opus')
  })

  it('a height below every stream gets the smallest stream, not the largest', () => {
    // Seen through the AI connection: "360p" of a video that starts at 1080p came as 2160p.
    expect(chooseQuality(zoo, 'h100')?.id).toBe('h144')
    const tall: QualityOption[] = [
      { id: 'best', kind: 'video', label: '2160p', height: 2160, ext: 'mkv', lossless: true, recommended: true },
      { id: 'h1440', kind: 'video', label: '1440p', height: 1440, ext: 'mkv', lossless: true },
      { id: 'h1080', kind: 'video', label: '1080p', height: 1080, ext: 'mp4', lossless: true },
      { id: 'audio', kind: 'audio', label: 'Opus', ext: 'opus', lossless: true }
    ]
    expect(chooseQuality(tall, 'h360')?.id).toBe('h1080')
    // "En uyumlu" keeps its rule: no H.264 row that small → the engine decides.
    expect(chooseQuality(zoo.filter((o) => !o.compatible), 'compat-h100')).toBeUndefined()
  })

  it('never answers an "En uyumlu" request with an AV1/VP9/Opus row', () => {
    const q = chooseQuality(zoo, 'compat-h720')
    expect(q?.id).toBe('compat-best')
    expect(q?.detail).toBe('H.264 · AAC')
    // No H.264 row at all → no row, so the engine applies its own compat rule.
    const noCompat = zoo.filter((o) => !o.compatible)
    expect(chooseQuality(noCompat, 'compat-h720')).toBeUndefined()
    expect(chooseQuality(noCompat, 'compat-best')).toBeUndefined()
  })

  it('"En uyumlu" on a site whose best streams already are H.264 + AAC (no compat-best row) gets the best compatible row', () => {
    // The rows the engine builds for a plain HLS stream: "best" is H.264 + AAC, so no compat-best row.
    const hls: QualityOption[] = [
      { id: 'best', kind: 'video', label: '720p', detail: 'H.264 · AAC', height: 720, ext: 'mp4', lossless: true, compatible: true, recommended: true, formatSelector: '2800/bv*+ba/b' },
      { id: 'h360', kind: 'video', label: '360p', detail: 'H.264 · AAC', height: 360, ext: 'mp4', lossless: true, compatible: true, formatSelector: '1100/b' },
      { id: 'audio', kind: 'audio', label: 'AAC', ext: 'm4a', lossless: true, compatible: true, formatSelector: '2800/ba/b' }
    ]
    expect(chooseQuality(hls, 'compat-best')).toMatchObject({ id: 'best', label: '720p', detail: 'H.264 · AAC' })
    // The highest compatible row wins, also over a recommended lower one; the recommended one among equals.
    const rows: QualityOption[] = [
      { id: 'best', kind: 'video', label: '1080p', detail: 'VP9 · Opus', height: 1080, ext: 'mkv', lossless: true },
      { id: 'h720', kind: 'video', label: '720p', detail: 'H.264 · AAC', height: 720, ext: 'mp4', lossless: true, compatible: true },
      { id: 'h720b', kind: 'video', label: '720p', detail: 'H.264 · AAC', height: 720, ext: 'mp4', lossless: true, compatible: true, recommended: true },
      { id: 'h480', kind: 'video', label: '480p', detail: 'H.264 · AAC', height: 480, ext: 'mp4', lossless: true, compatible: true, recommended: false }
    ]
    expect(chooseQuality(rows, 'compat-best')?.id).toBe('h720b')
    // Its own row still comes first.
    expect(chooseQuality(zoo, 'compat-best')?.id).toBe('compat-best')
  })

  it('leaves missing audio variants to the engine', () => {
    expect(chooseQuality(zoo, 'audio-m4a')).toBeUndefined()
    expect(chooseQuality(zoo, 'audio')?.id).toBe('audio')
  })

  it('falls back to the recommended row for unknown ids and nothing for raw formats', () => {
    expect(chooseQuality(zoo, undefined)?.id).toBe('best')
    expect(chooseQuality(zoo, 'fmt:137')).toBeUndefined()
    expect(chooseQuality([], 'best')).toBeUndefined()
  })
})

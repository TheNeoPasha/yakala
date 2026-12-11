/**
 * yt-dlp format selectors for the quality-id vocabulary (see QualityId in shared/types.ts).
 *
 * Every rule for a video ends in `bv*+ba/b`, every one for sound in `ba/b`, so a selector can never
 * "find nothing" while there is a format to download (`fmt:<id>` is that one and no other). Height
 * rules handle vertical videos: a 1080×1920 Short is "1080p", which `[height<=1080]` alone would get
 * wrong, so the portrait branch filters on the width.
 */
import type { Settings } from '../../../shared/types'
import { HEIGHT_QUALITIES } from '../../../shared/constants'

/** Selectors handed back by the UI / extension must match this (spec), else the rule selector is used. */
export const SELECTOR_RE = /^[\w\-+/[\]<>=!*^$~.,:() '"]{1,400}$/

/** Format ids we accept in `fmt:<id>` (yt-dlp ids look like 137, 251-drc, hls-1080p, dash-video=4000000). */
export const FORMAT_ID_RE = /^[\w.\-=]{1,120}$/

export type Container = Settings['container']

export type QualityKind =
  | { type: 'best' }
  | { type: 'height'; height: number }
  | { type: 'compat'; height?: number }
  | { type: 'audio'; variant: 'best' | 'm4a' | 'mp3' }
  | { type: 'format'; formatId: string }

export function parseQualityId(id: string | undefined | null): QualityKind | null {
  const q = (id ?? '').trim()
  if (!q || q === 'best') return { type: 'best' }
  let m = /^h(\d{2,4})$/.exec(q)
  if (m) return { type: 'height', height: Number(m[1]) }
  if (q === 'compat-best' || q === 'compat') return { type: 'compat' }
  m = /^compat-h(\d{2,4})$/.exec(q)
  if (m) return { type: 'compat', height: Number(m[1]) }
  if (q === 'audio') return { type: 'audio', variant: 'best' }
  if (q === 'audio-m4a') return { type: 'audio', variant: 'm4a' }
  if (q === 'audio-mp3') return { type: 'audio', variant: 'mp3' }
  if (q.startsWith('fmt:')) {
    const formatId = q.slice(4)
    return FORMAT_ID_RE.test(formatId) ? { type: 'format', formatId } : null
  }
  return null
}

export function isValidSelector(s: unknown): s is string {
  return typeof s === 'string' && SELECTOR_RE.test(s)
}

/** 16:9 box width for a "p" value: 1080 → 1920, 480 → 854, 240 → 427. */
export function boxWidth(p: number): number {
  return Math.ceil((p * 16) / 9)
}

/**
 * Largest short side that the picker still labels as rung `p`: labels floor to the ladder with a
 * 3 % tolerance (qualities.ts snapRung), so 480×272 is "240p" and 1920×1200 is "1080p". Rules
 * built without a probe (playlist presets, quick downloads) must accept the same range, or "240p"
 * would skip a 272-line file and fall through to the best (720p) one.
 */
export function rungCeiling(p: number): number {
  const higher = HEIGHT_QUALITIES.map((q) => q.height as number)
    .filter((h) => h > p)
    .sort((a, b) => a - b)[0]
  return higher ? Math.max(p, Math.ceil(higher * 0.97) - 1) : p
}

/** Video part filter for the MP4-compatible mode (anything but VP8/VP9: H.264, H.265, AV1). */
const MP4_V = '[vcodec!^=vp]'
const MP4_A = '[acodec^=mp4a]'

/**
 * "Rung ≤ p": portrait formats first (width ≤ short), then landscape inside the 16:9 box of p,
 * then plain height (formats without width / aspect ratio), then best overall.
 * `short` is the largest short side seen in that rung for this video (608 for YouTube's 608×1080
 * "480p" rung, 804 for a 1920×804 scope "1080p"); without a probe it is the rung's ceiling.
 */
export function heightRule(p: number, container: Container = 'auto', short: number = rungCeiling(p)): string {
  const s = Math.max(1, Math.round(short))
  const w = boxWidth(Math.max(p, s))
  if (container === 'mp4') {
    return [
      `bv*[width<=${s}][aspect_ratio<1]${MP4_V}+ba${MP4_A}`,
      `bv*[height<=${s}][width<=${w}]${MP4_V}+ba${MP4_A}`,
      `b[ext=mp4][height<=${s}]`,
      heightRule(p, 'auto', s)
    ].join('/')
  }
  return [
    `bv*[width<=${s}][aspect_ratio<1]+ba`,
    `bv*[height<=${s}][width<=${w}]+ba`,
    `bv*[height<=${s}]+ba`,
    `b[width<=${s}][aspect_ratio<1]`,
    `b[height<=${s}]`,
    'bv*+ba/b'
  ].join('/')
}

export function bestRule(container: Container = 'auto'): string {
  if (container === 'mp4') return `bv*${MP4_V}+ba${MP4_A}/b[ext=mp4]/bv*+ba/b`
  return 'bv*+ba/b'
}

/** H.264 + AAC (MP4 that plays and edits everywhere), still the original streams. */
export function compatRule(p?: number): string {
  if (!p) {
    return [
      'bv*[vcodec^=avc]+ba[acodec^=mp4a]',
      'bv*[vcodec^=avc]+ba[acodec=aac]',
      'b[vcodec^=avc]',
      'b[ext=mp4]',
      'bv*+ba/b'
    ].join('/')
  }
  const s = rungCeiling(p)
  const w = boxWidth(s)
  return [
    `bv*[vcodec^=avc][width<=${s}][aspect_ratio<1]+ba[acodec^=mp4a]`,
    `bv*[vcodec^=avc][height<=${s}][width<=${w}]+ba[acodec^=mp4a]`,
    `b[vcodec^=avc][height<=${s}]`,
    `b[ext=mp4][height<=${s}]`,
    heightRule(p, 'auto')
  ].join('/')
}

export function audioRule(variant: 'best' | 'm4a' | 'mp3'): string {
  if (variant === 'm4a') return 'ba[acodec^=mp4a]/ba[acodec=aac]/ba/b'
  return 'ba/b'
}

/** `fmt:<id>`: video-only ids get the best audio merged; audio-only / progressive ids collapse to themselves. */
export function formatRule(formatId: string): string {
  return `${formatId}+ba/${formatId}`
}

/** The rule selector for a quality id (used when no engine-generated selector came back). */
export function ruleSelector(kind: QualityKind, container: Container = 'auto'): string {
  switch (kind.type) {
    case 'best':
      return bestRule(container)
    case 'height':
      return heightRule(kind.height, container)
    case 'compat':
      return compatRule(kind.height)
    case 'audio':
      return audioRule(kind.variant)
    case 'format':
      return formatRule(kind.formatId)
  }
}

/** Prefixes exact format ids (what the user saw in the picker) to a rule fallback. */
export function withExactIds(ids: ReadonlyArray<string | undefined | null>, rule: string): string {
  const clean = ids.filter((x): x is string => !!x && FORMAT_ID_RE.test(x))
  if (!clean.length) return rule
  const exact = clean.join('+')
  const sel = `${exact}/${rule}`
  return isValidSelector(sel) ? sel : rule
}

import { describe, expect, it } from 'vitest'
import {
  bestRule,
  boxWidth,
  compatRule,
  formatRule,
  heightRule,
  isValidSelector,
  parseQualityId,
  ruleSelector,
  SELECTOR_RE,
  withExactIds
} from '../../src/main/engine/ytdlp/selectors'

describe('quality ids', () => {
  it.each([
    ['best', { type: 'best' }],
    [undefined, { type: 'best' }],
    ['h2160', { type: 'height', height: 2160 }],
    ['h1080', { type: 'height', height: 1080 }],
    ['h540', { type: 'height', height: 540 }],
    ['compat-best', { type: 'compat' }],
    ['compat-h1080', { type: 'compat', height: 1080 }],
    ['audio', { type: 'audio', variant: 'best' }],
    ['audio-m4a', { type: 'audio', variant: 'm4a' }],
    ['audio-mp3', { type: 'audio', variant: 'mp3' }],
    ['fmt:137', { type: 'format', formatId: '137' }],
    ['fmt:251-drc', { type: 'format', formatId: '251-drc' }],
    ['fmt:hls-fastly_skyfire-2644', { type: 'format', formatId: 'hls-fastly_skyfire-2644' }],
    ['fmt:dash-video=4000000', { type: 'format', formatId: 'dash-video=4000000' }]
  ])('%s', (id, kind) => expect(parseQualityId(id)).toEqual(kind))

  it('rejects junk', () => {
    expect(parseQualityId('fmt:137;rm -rf')).toBeNull()
    expect(parseQualityId('fmt:a/b')).toBeNull()
    expect(parseQualityId('nonsense')).toBeNull()
  })
})

describe('selector validation', () => {
  it('accepts every engine-generated selector, rejects shell-ish input', () => {
    for (const s of [bestRule(), bestRule('mp4'), heightRule(1080), heightRule(1080, 'mp4'), heightRule(480, 'auto', 608), compatRule(), compatRule(720), formatRule('137')]) {
      expect(s.length).toBeLessThanOrEqual(400)
      expect(isValidSelector(s)).toBe(true)
    }
    expect(isValidSelector('bv*+ba/b')).toBe(true)
    expect(isValidSelector('bv*[vcodec~=\'^avc\']+ba')).toBe(true)
    expect(isValidSelector('best; calc.exe')).toBe(false)
    expect(isValidSelector('a|b')).toBe(false)
    expect(isValidSelector('x'.repeat(401))).toBe(false)
    expect(isValidSelector('')).toBe(false)
    expect(isValidSelector(undefined)).toBe(false)
    expect(SELECTOR_RE.test('bv*[height<=1080]+ba/b')).toBe(true)
  })

  it('every rule ends with the universal fallback', () => {
    for (const s of [heightRule(720), heightRule(720, 'mp4'), compatRule(), compatRule(480), bestRule('mp4')]) expect(s.endsWith('bv*+ba/b')).toBe(true)
  })
})

describe('height rules', () => {
  it('16:9 box widths', () => {
    expect(boxWidth(1080)).toBe(1920)
    expect(boxWidth(720)).toBe(1280)
    expect(boxWidth(480)).toBe(854)
    expect(boxWidth(2160)).toBe(3840)
  })

  it('portrait branch first (a 1080×1920 Short is "1080p"), then landscape inside the box', () => {
    // with the short side the probe saw in that rung
    const r = heightRule(1080, 'auto', 1080)
    expect(r.split('/')[0]).toBe('bv*[width<=1080][aspect_ratio<1]+ba')
    expect(r.split('/')[1]).toBe('bv*[height<=1080][width<=1920]+ba')
    expect(r).toContain('b[height<=1080]')
  })

  it('without a probe the rule covers the whole rung the picker would label "1080p" (up to 1396 lines)', () => {
    const r = heightRule(1080)
    expect(r.split('/')[0]).toBe('bv*[width<=1396][aspect_ratio<1]+ba')
    expect(r.split('/')[1]).toBe('bv*[height<=1396][width<=2482]+ba')
    expect(compatRule(240).split('/')[1]).toBe('bv*[vcodec^=avc][height<=349][width<=621]+ba[acodec^=mp4a]')
  })

  it('uses the short side seen in the rung (608 for YouTube\'s 608×1080 "480p")', () => {
    const r = heightRule(480, 'auto', 608)
    expect(r.split('/')[0]).toBe('bv*[width<=608][aspect_ratio<1]+ba')
  })

  it('mp4 mode prefers H.264/H.265/AV1 + AAC, then falls back', () => {
    const r = heightRule(720, 'mp4', 720)
    expect(r.split('/')[0]).toBe('bv*[width<=720][aspect_ratio<1][vcodec!^=vp]+ba[acodec^=mp4a]')
    expect(r.endsWith('bv*+ba/b')).toBe(true)
  })

  it('rule selector per quality id', () => {
    expect(ruleSelector({ type: 'best' })).toBe('bv*+ba/b')
    expect(ruleSelector({ type: 'audio', variant: 'best' })).toBe('ba/b')
    expect(ruleSelector({ type: 'audio', variant: 'm4a' })).toBe('ba[acodec^=mp4a]/ba[acodec=aac]/ba/b')
    expect(ruleSelector({ type: 'format', formatId: '137' })).toBe('137+ba/137')
  })

  it('exact ids first, then the rule; invalid ids are dropped', () => {
    expect(withExactIds(['701', '251'], 'bv*+ba/b')).toBe('701+251/bv*+ba/b')
    expect(withExactIds(['18'], 'bv*+ba/b')).toBe('18/bv*+ba/b')
    expect(withExactIds(['bad id;'], 'bv*+ba/b')).toBe('bv*+ba/b')
    expect(withExactIds([], 'ba/b')).toBe('ba/b')
  })
})

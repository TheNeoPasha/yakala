import { describe, expect, it } from 'vitest'
import { createFormatter } from '../../src/renderer/src/lib/format'

const KB = 1024
const MB = 1024 * KB
const GB = 1024 * MB
const tr = createFormatter('tr')
const en = createFormatter('en')

describe('bytes', () => {
  it('formats Turkish sizes with a decimal comma (binary units like Explorer)', () => {
    expect(tr.bytes(0)).toBe('0 B')
    expect(tr.bytes(512)).toBe('512 B')
    expect(tr.bytes(1.5 * KB)).toBe('1,5 KB')
    expect(tr.bytes(12.34 * MB)).toBe('12,3 MB')
    expect(tr.bytes(512 * MB)).toBe('512 MB')
    expect(tr.bytes(1.2 * GB)).toBe('1,2 GB')
    expect(tr.bytes(2 * GB)).toBe('2 GB')
  })
  it('marks estimates and handles bad input', () => {
    expect(tr.bytes(1.2 * GB, { approx: true })).toBe('~1,2 GB')
    expect(tr.bytes(undefined)).toBe('—')
    expect(tr.bytes(Number.NaN)).toBe('—')
    expect(tr.bytes(-5)).toBe('—')
  })
  it('never shows "1024 KB" right below a unit boundary', () => {
    expect(tr.bytes(MB - 1)).toBe('1 MB')
  })
  it('uses a decimal point in English', () => {
    expect(en.bytes(1.2 * GB)).toBe('1.2 GB')
  })
})

describe('speed', () => {
  it('keeps one decimal below 100 so the width does not jump', () => {
    expect(tr.speed(12.3 * MB)).toBe('12,3 MB/sn')
    expect(tr.speed(2 * MB)).toBe('2,0 MB/sn')
    expect(tr.speed(150 * MB)).toBe('150 MB/sn')
    expect(en.speed(12.3 * MB)).toBe('12.3 MB/s')
  })
  it('handles zero / missing speed', () => {
    expect(tr.speed(0)).toBe('0 B/sn')
    expect(tr.speed(undefined)).toBe('0 B/sn')
    expect(tr.speed(800)).toBe('800 B/sn')
  })
})

describe('eta', () => {
  it('uses short Turkish units', () => {
    expect(tr.eta(45)).toBe('45 sn')
    expect(tr.eta(80)).toBe('1 dk 20 sn')
    expect(tr.eta(600)).toBe('10 dk')
    expect(tr.eta(3600)).toBe('1 sa')
    expect(tr.eta(3720)).toBe('1 sa 2 dk')
    expect(tr.eta(90_000)).toBe('1 gün 1 sa')
    expect(tr.eta(0.2)).toBe('1 sn')
  })
  it('English and invalid values', () => {
    expect(en.eta(80)).toBe('1 min 20 s')
    expect(en.eta(3720)).toBe('1 h 2 min')
    expect(tr.eta(undefined)).toBe('')
    expect(tr.eta(-1)).toBe('')
  })
})

describe('length of a part', () => {
  it('says every second, also of a long one', () => {
    expect([1, 30, 60, 80, 600, 754, 3600, 3605, 5159].map(tr.length)).toEqual(['1 sn', '30 sn', '1 dk', '1 dk 20 sn', '10 dk', '12 dk 34 sn', '1 sa', '1 sa 5 sn', '1 sa 25 dk 59 sn'])
    expect([en.length(754), en.length(3723)]).toEqual(['12 min 34 s', '1 h 2 min 3 s'])
    // Times have thousandths; what is shown never becomes "1 dk 60 sn".
    expect([tr.length(119.7), tr.length(29.999999999999996)]).toEqual(['2 dk', '30 sn'])
  })
})

describe('duration', () => {
  it('formats media durations', () => {
    expect(tr.duration(225)).toBe('3:45')
    expect(tr.duration(3723)).toBe('1:02:03')
    expect(tr.duration(7)).toBe('0:07')
    expect(tr.duration(undefined)).toBe('')
  })
})

describe('relative time', () => {
  const now = new Date(2026, 10, 6, 15, 0, 0).getTime()
  it('Turkish', () => {
    expect(tr.relative(now - 10_000, now)).toBe('az önce')
    expect(tr.relative(now - 2 * 60_000, now)).toBe('2 dk önce')
    expect(tr.relative(now - 3 * 3600_000, now)).toBe('3 sa önce')
    expect(tr.relative(new Date(2026, 10, 5, 10, 0, 0).getTime(), now)).toBe('dün')
    expect(tr.relative(now - 3 * 86400_000, now)).toBe('3 gün önce')
    expect(tr.relative(new Date(2026, 9, 12, 12, 0, 0).getTime(), now)).toMatch(/^12 Eki/)
    expect(tr.relative(new Date(2025, 9, 12, 12, 0, 0).getTime(), now)).toMatch(/2025/)
  })
  it('English', () => {
    expect(en.relative(now - 2 * 60_000, now)).toBe('2 min ago')
    expect(en.relative(now - 3 * 86400_000, now)).toBe('3 days ago')
    expect(en.relative(new Date(2026, 10, 5, 10, 0, 0).getTime(), now)).toBe('yesterday')
  })
})

describe('percent', () => {
  it('puts the percent sign first in Turkish', () => {
    expect(tr.percent(45)).toBe('%45')
    expect(en.percent(45)).toBe('45%')
  })
  it('never shows 100 % before the end and clamps', () => {
    expect(tr.percent(99.6)).toBe('%99')
    expect(tr.percent(100)).toBe('%100')
    expect(tr.percent(150)).toBe('%100')
    expect(tr.percent(-3)).toBe('%0')
    expect(tr.percent(undefined)).toBe('')
  })
})

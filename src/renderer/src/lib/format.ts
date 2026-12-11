/**
 * Number / size / time formatting for the UI (pure, no DOM), in each language's own way. Turkish rules: decimal
 * comma ("1,2 GB"), percent sign first ("%45"), short units ("12,3 MB/sn", "1 dk 20 sn", "2 dk önce").
 * Sizes use binary multiples (1 KB = 1024 B) like Windows Explorer.
 */
import { localeOf } from '../../../shared/languages'
import type { Lang } from '../../../shared/types'

/**
 * Engine component versions as people read them. FFmpeg nightly ids
 * ("N-128448-g0f3d20ebf6-20261105") become their build date ("2026.11.05"), like yt-dlp's
 * own versions; anything else is shown as it is.
 */
export function friendlyVersion(version: string | undefined): string {
  if (!version) return '—'
  const m = /^N-\d+-g[0-9a-f]+-(\d{4})(\d{2})(\d{2})$/i.exec(version)
  return m ? `${m[1]}.${m[2]}.${m[3]}` : version
}

export interface Formatter {
  readonly lang: Lang
  /** 1234567 → "1,2 MB". `approx` prefixes "~". */
  bytes(n: number | undefined | null, opts?: { approx?: boolean }): string
  /** bytes/s → "12,3 MB/sn" */
  speed(bytesPerSec: number | undefined | null): string
  /** seconds remaining → "1 dk 20 sn", "1 sa 2 dk", "45 sn" */
  eta(seconds: number | undefined | null): string
  /** how long a part is, to the second → "30 sn", "12 dk 34 sn", "1 sa 5 sn" */
  length(seconds: number): string
  /** media duration → "3:45", "1:02:03" */
  duration(seconds: number | undefined | null): string
  /** epoch ms → "az önce", "2 dk önce", "dün", "12 Eki" */
  relative(epochMs: number, now?: number): string
  /** 0..100 → "%45" (tr) / "45%" (en) */
  percent(value: number | undefined | null): string
  /** 1234.5 → "1.234,5" */
  number(n: number, maxFractionDigits?: number): string
}

interface UnitWords {
  units: readonly string[]
  perSec: string
  sec: string
  min: string
  hour: string
  day: string
  justNow: string
  ago: (s: string) => string
  days: (n: number) => string
  yesterday: string
}

const WORDS: Record<Lang, UnitWords> = {
  tr: {
    units: ['B', 'KB', 'MB', 'GB', 'TB'],
    perSec: '/sn',
    sec: 'sn',
    min: 'dk',
    hour: 'sa',
    day: 'gün',
    justNow: 'az önce',
    ago: (s) => `${s} önce`,
    days: (n) => `${n} gün`,
    yesterday: 'dün'
  },
  en: {
    units: ['B', 'KB', 'MB', 'GB', 'TB'],
    perSec: '/s',
    sec: 's',
    min: 'min',
    hour: 'h',
    day: 'd',
    justNow: 'just now',
    ago: (s) => `${s} ago`,
    days: (n) => (n === 1 ? '1 day' : `${n} days`),
    yesterday: 'yesterday'
  },
  // As Chrome's download list says it: "vor 2 Min.", "noch 1 Std.".
  de: {
    units: ['B', 'KB', 'MB', 'GB', 'TB'],
    perSec: '/s',
    sec: 'Sek.',
    min: 'Min.',
    hour: 'Std.',
    day: 'Tg.',
    justNow: 'gerade eben',
    ago: (s) => `vor ${s}`,
    days: (n) => (n === 1 ? '1 Tag' : `${n} Tagen`),
    yesterday: 'gestern'
  },
  es: {
    units: ['B', 'KB', 'MB', 'GB', 'TB'],
    perSec: '/s',
    sec: 's',
    min: 'min',
    hour: 'h',
    day: 'd',
    justNow: 'ahora mismo',
    ago: (s) => `hace ${s}`,
    days: (n) => (n === 1 ? '1 día' : `${n} días`),
    yesterday: 'ayer'
  },
  id: {
    units: ['B', 'KB', 'MB', 'GB', 'TB'],
    perSec: '/dtk',
    sec: 'dtk',
    min: 'mnt',
    hour: 'jam',
    day: 'hari',
    justNow: 'baru saja',
    ago: (s) => `${s} yang lalu`,
    days: (n) => `${n} hari`,
    yesterday: 'kemarin'
  },
  it: {
    units: ['B', 'KB', 'MB', 'GB', 'TB'],
    perSec: '/s',
    sec: 's',
    min: 'min',
    hour: 'h',
    day: 'g',
    justNow: 'adesso',
    ago: (s) => `${s} fa`,
    days: (n) => (n === 1 ? '1 giorno' : `${n} giorni`),
    yesterday: 'ieri'
  },
  'pt-BR': {
    units: ['B', 'KB', 'MB', 'GB', 'TB'],
    perSec: '/s',
    sec: 's',
    min: 'min',
    hour: 'h',
    day: 'd',
    justNow: 'agora mesmo',
    ago: (s) => `há ${s}`,
    days: (n) => (n === 1 ? '1 dia' : `${n} dias`),
    yesterday: 'ontem'
  },
  // Russian Windows and browsers write the units in Cyrillic: "1,2 МБ", "12 МБ/с".
  ru: {
    units: ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'],
    perSec: '/с',
    sec: 'сек.',
    min: 'мин.',
    hour: 'ч',
    day: 'дн.',
    justNow: 'только что',
    ago: (s) => `${s} назад`,
    days: (n) => `${n} ${ruCount(n, 'день', 'дня', 'дней')}`,
    yesterday: 'вчера'
  }
}

/** The Russian form for a count: 1, 21 день · 2–4, 22 дня · 5–20, 25 дней. */
function ruCount(n: number, one: string, few: string, many: string): string {
  const [ten, hundred] = [n % 10, n % 100]
  return ten === 1 && hundred !== 11 ? one : ten >= 2 && ten <= 4 && (hundred < 12 || hundred > 14) ? few : many
}

const cache = new Map<Lang, Formatter>()

export function getFormatter(lang: Lang): Formatter {
  let f = cache.get(lang)
  if (!f) {
    f = createFormatter(lang)
    cache.set(lang, f)
  }
  return f
}

function isNum(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n)
}

export function createFormatter(lang: Lang): Formatter {
  const w = WORDS[lang] ?? WORDS.tr
  const locale = localeOf(lang)
  const nf0 = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 })
  const nf01 = new Intl.NumberFormat(locale, { minimumFractionDigits: 0, maximumFractionDigits: 1 })
  const nf11 = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  const pct = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 })
  const dateSameYear = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' })
  const dateOtherYear = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' })

  const scale = (n: number): [number, string] => {
    let v = n
    let i = 0
    while (v >= 1024 && i < w.units.length - 1) {
      v /= 1024
      i++
    }
    // Avoid "1.024 KB" style results right below a unit boundary after rounding.
    if (v >= 1023.95 && i < w.units.length - 1) {
      v /= 1024
      i++
    }
    return [v, w.units[i]]
  }

  const bytes: Formatter['bytes'] = (n, opts) => {
    if (!isNum(n) || n < 0) return '—'
    const prefix = opts?.approx ? '~' : ''
    if (n < 1024) return `${prefix}${nf0.format(n)} ${w.units[0]}`
    const [v, unit] = scale(n)
    const text = v >= 100 ? nf0.format(v) : nf01.format(v)
    return `${prefix}${text} ${unit}`
  }

  const speed: Formatter['speed'] = (bps) => {
    if (!isNum(bps) || bps <= 0) return `0 ${w.units[0]}${w.perSec}`
    if (bps < 1024) return `${nf0.format(bps)} ${w.units[0]}${w.perSec}`
    const [v, unit] = scale(bps)
    // A fixed decimal keeps the width steady while the value ticks.
    const text = v >= 100 ? nf0.format(v) : nf11.format(v)
    return `${text} ${unit}${w.perSec}`
  }

  const eta: Formatter['eta'] = (seconds) => {
    if (!isNum(seconds) || seconds < 0) return ''
    const s = Math.max(1, Math.round(seconds))
    if (s < 60) return `${s} ${w.sec}`
    const days = Math.floor(s / 86400)
    const hours = Math.floor((s % 86400) / 3600)
    const mins = Math.floor((s % 3600) / 60)
    const secs = s % 60
    if (days > 0) return hours > 0 ? `${days} ${w.day} ${hours} ${w.hour}` : `${days} ${w.day}`
    if (hours > 0) return mins > 0 ? `${hours} ${w.hour} ${mins} ${w.min}` : `${hours} ${w.hour}`
    // Seconds only matter while the wait is short.
    if (mins < 10 && secs > 0) return `${mins} ${w.min} ${secs} ${w.sec}`
    return `${mins} ${w.min}`
  }

  const length: Formatter['length'] = (seconds) => {
    const s = Math.round(seconds)
    const parts: Array<[number, string]> = [[Math.floor(s / 3600), w.hour], [Math.floor((s % 3600) / 60), w.min], [s % 60, w.sec]]
    return parts
      .filter(([n]) => n > 0)
      .map(([n, unit]) => `${n} ${unit}`)
      .join(' ')
  }

  const duration: Formatter['duration'] = (seconds) => {
    if (!isNum(seconds) || seconds < 0) return ''
    const s = Math.round(seconds)
    const h = Math.floor(s / 3600)
    const m = Math.floor((s % 3600) / 60)
    const sec = s % 60
    const pad = (x: number): string => String(x).padStart(2, '0')
    return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`
  }

  const relative: Formatter['relative'] = (epochMs, now = Date.now()) => {
    if (!isNum(epochMs)) return ''
    const diff = Math.max(0, now - epochMs)
    const sec = diff / 1000
    if (sec < 45) return w.justNow
    const min = Math.round(sec / 60)
    if (min < 60) return w.ago(`${Math.max(1, min)} ${w.min}`)
    const hours = Math.round(min / 60)
    if (hours < 24) return w.ago(`${hours} ${w.hour}`)
    const startOfToday = new Date(now)
    startOfToday.setHours(0, 0, 0, 0)
    const startOfYesterday = startOfToday.getTime() - 86400_000
    if (epochMs >= startOfYesterday && epochMs < startOfToday.getTime()) return w.yesterday
    const days = Math.max(2, Math.round(hours / 24))
    if (days < 7) return w.ago(w.days(days))
    const d = new Date(epochMs)
    return d.getFullYear() === new Date(now).getFullYear() ? dateSameYear.format(d) : dateOtherYear.format(d)
  }

  const percent: Formatter['percent'] = (value) => {
    if (!isNum(value)) return ''
    const clamped = Math.min(100, Math.max(0, value))
    // Never show 100 % before the item is really done.
    const shown = clamped > 99 && clamped < 100 ? 99 : Math.floor(clamped)
    return pct.format(shown / 100)
  }

  const number: Formatter['number'] = (n, maxFractionDigits = 0) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: maxFractionDigits }).format(n)

  return { lang, bytes, speed, eta, length, duration, relative, percent, number }
}

/** How a release's day and the Windows it needs are written. */
import { localeOf } from '../../../../shared/languages'
import type { Lang } from '../../../../shared/types'

/** "10.0.22000" as people know it: "11", or "10 (19045)" when only the build tells versions apart. */
export function windowsName(version: string | undefined): string {
  const build = Number(version?.split('.')[2])
  if (!Number.isFinite(build)) return version ?? ''
  return build === 22000 ? '11' : `${build > 22000 ? '11' : '10'} (${build})`
}

/** "15 Aralık 2026"; nothing for a day that is none. */
export function longDate(day: string, lang: Lang): string {
  const d = new Date(`${day}T12:00:00Z`)
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat(localeOf(lang), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d)
}

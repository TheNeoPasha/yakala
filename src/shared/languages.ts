/**
 * The languages of the interface: the app, the browser extension and the site speak each of them. Turkish is
 * the original and English the second; the others were added in 1.0.7. Types and pure functions only.
 */
import type { Lang } from './types'

export interface LanguageInfo {
  code: Lang
  /** The language's own name for itself, as a list of languages shows it. */
  name: string
  /** The locale numbers, dates and units are written in. */
  locale: string
}

/** In the order a list of languages shows them: by their own names, Latin letters first. */
export const LANGUAGES: readonly LanguageInfo[] = [
  { code: 'id', name: 'Bahasa Indonesia', locale: 'id-ID' },
  { code: 'de', name: 'Deutsch', locale: 'de-DE' },
  { code: 'en', name: 'English', locale: 'en-US' },
  { code: 'es', name: 'Español', locale: 'es-ES' },
  { code: 'it', name: 'Italiano', locale: 'it-IT' },
  { code: 'pt-BR', name: 'Português (Brasil)', locale: 'pt-BR' },
  { code: 'tr', name: 'Türkçe', locale: 'tr-TR' },
  { code: 'ru', name: 'Русский', locale: 'ru-RU' }
]

export const LANGS: readonly Lang[] = LANGUAGES.map((l) => l.code)

export const isLang = (v: unknown): v is Lang => typeof v === 'string' && (LANGS as readonly string[]).includes(v)

/** "tr" → "tr-TR": the locale of a language of the interface (Turkish for anything else). */
export function localeOf(lang: Lang | undefined): string {
  return LANGUAGES.find((l) => l.code === lang)?.locale ?? 'tr-TR'
}

/**
 * The language of the interface for a language of Windows or of a browser ("de-AT" → "de", "pt-PT" → "pt-BR",
 * "in" is Java's old name of Indonesian). English for any other.
 */
export function langOf(locale: string | undefined): Lang {
  const base = (locale ?? '').trim().toLowerCase().split(/[-_]/)[0]
  if (base === 'pt') return 'pt-BR'
  if (base === 'in') return 'id'
  return isLang(base) ? base : 'en'
}

/**
 * The subtitle languages that go with a language of the interface: a first start picks them in Settings › Subtitles,
 * the download window lists their tracks first, and YouTube's translated captions in them are offered. Its own
 * language, then English. Turkish and English keep what Yakala always had: Turkish, then English.
 *
 * Brazilian Portuguese has two codes, as yt-dlp matches a code whole ("pt" never finds "pt-BR"): sites mark
 * Brazilian subtitles "pt-BR", and YouTube calls its Portuguese "pt" (also the language its captions are translated
 * into; "pt-PT" is Portugal's). Written in lower case, as Settings › Subtitles writes a code typed into it; yt-dlp
 * and the window compare codes in any case.
 */
export function subtitleLangsOf(lang: Lang): string[] {
  if (lang === 'tr' || lang === 'en') return ['tr', 'en']
  if (lang === 'pt-BR') return ['pt-br', 'pt', 'en']
  return [lang, 'en']
}

/** The languages whose subtitle tracks come first, in this order, by their first part ("pt" is also "pt-BR"). */
export function subtitleOrderOf(lang: Lang): string[] {
  return [...new Set(subtitleLangsOf(lang).map((code) => code.split(/[-_]/)[0]))]
}

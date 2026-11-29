import type { ErrorCode, Lang } from '../../../shared/types'
import { en } from './en'
import { tr, type Dict } from './tr'

export type { Dict }

export const dicts: Record<Lang, Dict> = { tr, en }

export function getDict(lang: Lang | undefined): Dict {
  return (lang && dicts[lang]) || tr
}

export function errorText(dict: Dict, code: ErrorCode | undefined): { title: string; hint: string } {
  return dict.errors[code ?? 'unknown'] ?? dict.errors.unknown
}

const displayNames = new Map<Lang, Intl.DisplayNames | null>()

/** "tr" → "Türkçe" (in the UI language), falls back to the code. */
export function languageName(uiLang: Lang, code: string): string {
  let dn = displayNames.get(uiLang)
  if (dn === undefined) {
    try {
      // fallback 'none' → undefined for unknown codes instead of a synthetic "Zz (UNKNOWN)".
      dn = new Intl.DisplayNames([uiLang === 'tr' ? 'tr-TR' : 'en-US'], { type: 'language', fallback: 'none' })
    } catch {
      dn = null
    }
    displayNames.set(uiLang, dn)
  }
  const lookup = (c: string): string | undefined => {
    try {
      return dn?.of(c)
    } catch {
      return undefined // structurally invalid tag (e.g. "en_US")
    }
  }
  const name = lookup(code.replace(/_/g, '-')) ?? lookup(code.split(/[-_]/)[0])
  if (name && name.toLowerCase() !== code.toLowerCase()) {
    return name.charAt(0).toLocaleUpperCase(uiLang === 'tr' ? 'tr-TR' : 'en-US') + name.slice(1)
  }
  return code
}

/** Theme / language / media-query / clock hooks. */
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { useData } from '../state/data'

export type EffectiveTheme = 'dark' | 'light'

const BOOT_AT = typeof performance !== 'undefined' ? performance.now() : 0

function subscribeMedia(query: string, cb: () => void): () => void {
  const mq = window.matchMedia(query)
  mq.addEventListener('change', cb)
  return () => mq.removeEventListener('change', cb)
}

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (cb) => subscribeMedia(query, cb),
    () => window.matchMedia(query).matches,
    () => false
  )
}

/** Applies settings.theme ('system' follows the OS) to <html data-theme>. */
export function useThemeSync(): EffectiveTheme {
  const pref = useData((s) => s.settings.theme)
  const systemDark = useMediaQuery('(prefers-color-scheme: dark)')
  const effective: EffectiveTheme = pref === 'system' ? (systemDark ? 'dark' : 'light') : pref

  useLayoutEffect(() => {
    const root = document.documentElement
    if (root.dataset.theme === effective) return
    // Cross-fade only for changes the user makes, not when saved settings arrive at startup.
    const hadTheme = !!root.dataset.theme && performance.now() - BOOT_AT > 1500
    if (hadTheme) root.classList.add('theme-switching')
    root.dataset.theme = effective
    root.style.colorScheme = effective
    if (!hadTheme) return
    const t = setTimeout(() => root.classList.remove('theme-switching'), 320)
    return () => clearTimeout(t)
  }, [effective])

  return effective
}

export function useLangSync(): void {
  const lang = useData((s) => s.settings.language)
  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])
}

/* A shared, slow clock for "2 dk önce" texts: one interval for the whole app. */
let now = Date.now()
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | null = null

function subscribeNow(cb: () => void): () => void {
  listeners.add(cb)
  if (!timer) {
    now = Date.now()
    timer = setInterval(() => {
      now = Date.now()
      for (const l of listeners) l()
    }, 20_000)
  }
  return () => {
    listeners.delete(cb)
    if (!listeners.size && timer) {
      clearInterval(timer)
      timer = null
    }
  }
}

export function useNow(): number {
  return useSyncExternalStore(subscribeNow, () => now, () => now)
}

/** Window width bucket for the responsive layout (sidebar collapses below 1000 px). */
export function useCompactLayout(): boolean {
  return useMediaQuery('(max-width: 999px)')
}

export function usePrefersReducedMotion(): boolean {
  return useMediaQuery('(prefers-reduced-motion: reduce)')
}

/** Re-renders every `ms` while `active` (rotating microcopy etc.). */
export function useTicker(ms: number, active = true): number {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!active) return
    const t = setInterval(() => setTick((x) => x + 1), ms)
    return () => clearInterval(t)
  }, [ms, active])
  return tick
}

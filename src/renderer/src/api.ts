/**
 * The renderer talks to the app only through window.yakala (preload in Electron, mock in the
 * browser preview). Tests can inject an implementation with setApi().
 */
import type { YakalaAPI } from '../../shared/types'

let injected: YakalaAPI | null = null

export function setApi(api: YakalaAPI | null): void {
  injected = api
}

export function hasApi(): boolean {
  return !!(injected ?? (globalThis as { yakala?: YakalaAPI }).yakala)
}

export function api(): YakalaAPI {
  const a = injected ?? (globalThis as { yakala?: YakalaAPI }).yakala
  if (!a) throw new Error('window.yakala is not available')
  return a
}

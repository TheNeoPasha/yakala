/** Toast queue (bottom-right stack). */
import { create } from 'zustand'

export type ToastTone = 'info' | 'success' | 'warning' | 'error' | 'clipboard' | 'brand'

export interface ToastAction {
  label: string
  onClick: () => void
  primary?: boolean
}

export interface Toast {
  id: string
  tone: ToastTone
  title: string
  description?: string
  /** Optional thumbnail (download added / completed). */
  image?: string
  actions?: ToastAction[]
  /** ms; 0 = until dismissed */
  duration: number
  /** Toasts with the same key replace each other instead of stacking. */
  key?: string
  createdAt: number
}

interface ToastState {
  toasts: Toast[]
}

export const useToasts = create<ToastState>()(() => ({ toasts: [] }))

const MAX_TOASTS = 4
let seq = 0

export function toast(t: Omit<Toast, 'id' | 'createdAt' | 'duration'> & { duration?: number }): string {
  const id = `t${++seq}`
  const duration = t.duration ?? (t.tone === 'error' || t.tone === 'warning' ? 8000 : t.actions?.length ? 7000 : 4500)
  const entry: Toast = { ...t, id, duration, createdAt: Date.now() }
  useToasts.setState((s) => {
    const rest = t.key ? s.toasts.filter((x) => x.key !== t.key) : s.toasts
    return { toasts: [...rest, entry].slice(-MAX_TOASTS) }
  })
  return id
}

export function dismissToast(id: string): void {
  useToasts.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
}

export function dismissToastByKey(key: string): void {
  useToasts.setState((s) => ({ toasts: s.toasts.filter((t) => t.key !== key) }))
}

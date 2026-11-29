/**
 * App data mirrored from the main process (window.yakala). Items live in a Map keyed by id;
 * every batch creates a new Map so selectors can compare by reference, while rows select
 * their own item so a progress tick only re-renders that row.
 */
import { create } from 'zustand'
import { DEFAULT_SETTINGS } from '../../../shared/constants'
import type {
  AiLinks,
  AppInfo,
  DownloadItem,
  EngineStatus,
  ExtensionStatus,
  ManagerStats,
  Settings
} from '../../../shared/types'

export interface DataState {
  ready: boolean
  bootError: string | null
  items: ReadonlyMap<string, DownloadItem>
  stats: ManagerStats
  settings: Settings
  engine: EngineStatus | null
  extension: ExtensionStatus
  appInfo: AppInfo | null
  /** The AI connection as last read; null until Settings › Bağlantılar asked for it (there is no event for it). */
  aiLinks: AiLinks | null
  /** Ids that appeared after the initial load (for the enter animation). */
  freshIds: ReadonlySet<string>
}

export const EMPTY_STATS: ManagerStats = { active: 0, queued: 0, paused: 0, completed: 0, failed: 0, speed: 0 }

export const useData = create<DataState>()(() => ({
  ready: false,
  bootError: null,
  items: new Map(),
  stats: EMPTY_STATS,
  settings: DEFAULT_SETTINGS,
  engine: null,
  extension: { connected: false },
  appInfo: null,
  aiLinks: null,
  freshIds: new Set()
}))

const FRESH_MS = 1500
const freshTimers = new Map<string, ReturnType<typeof setTimeout>>()

function newer(a: DownloadItem | undefined, b: DownloadItem): boolean {
  return !a || b.updatedAt >= a.updatedAt
}

/** Upsert a batch. `markFresh` flags ids that were not known before (enter animation). */
export function upsertItems(batch: DownloadItem[], markFresh = true): void {
  if (!batch.length) return
  const state = useData.getState()
  const next = new Map(state.items)
  const fresh: string[] = []
  let changed = false
  for (const item of batch) {
    if (!item || typeof item.id !== 'string') continue
    const prev = next.get(item.id)
    if (!newer(prev, item)) continue
    if (!prev && markFresh && state.ready) fresh.push(item.id)
    next.set(item.id, item)
    changed = true
  }
  if (!changed) return
  if (fresh.length) {
    const freshIds = new Set(state.freshIds)
    for (const id of fresh) {
      freshIds.add(id)
      clearTimeout(freshTimers.get(id))
      freshTimers.set(
        id,
        setTimeout(() => {
          freshTimers.delete(id)
          const cur = useData.getState().freshIds
          if (!cur.has(id)) return
          const s = new Set(cur)
          s.delete(id)
          useData.setState({ freshIds: s })
        }, FRESH_MS)
      )
    }
    useData.setState({ items: next, freshIds })
  } else {
    useData.setState({ items: next })
  }
}

export function removeItems(ids: string[]): void {
  if (!ids.length) return
  const { items } = useData.getState()
  if (!ids.some((id) => items.has(id))) return
  const next = new Map(items)
  for (const id of ids) next.delete(id)
  useData.setState({ items: next })
}

/** Replace the whole list (initial load), keeping anything newer that already arrived via events. */
export function replaceItems(list: DownloadItem[], removedMeanwhile: ReadonlySet<string>): void {
  const { items } = useData.getState()
  const next = new Map<string, DownloadItem>()
  for (const item of list) {
    if (!item || typeof item.id !== 'string' || removedMeanwhile.has(item.id)) continue
    next.set(item.id, item)
  }
  for (const [id, item] of items) {
    if (newer(next.get(id), item)) next.set(id, item)
  }
  useData.setState({ items: next })
}

export const getItem = (id: string): DownloadItem | undefined => useData.getState().items.get(id)

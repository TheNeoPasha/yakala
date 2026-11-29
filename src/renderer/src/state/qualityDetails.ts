/**
 * Remembers the codec line ("AV1 · Opus") of the quality the user picked, per item id.
 * DownloadItem has no field for it (only qualityLabel + ext), so the renderer keeps this small,
 * display-only cache in localStorage. Missing entries simply hide the codec text.
 */
import { create } from 'zustand'

const KEY = 'yakala.qualityDetails.v1'
const MAX = 3000

function load(): Map<string, string> {
  try {
    const raw = globalThis.localStorage?.getItem(KEY)
    if (!raw) return new Map()
    const obj = JSON.parse(raw) as unknown
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return new Map()
    const m = new Map<string, string>()
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (typeof v === 'string' && v.length <= 120) m.set(k, v)
    }
    return m
  } catch {
    return new Map()
  }
}

function save(map: ReadonlyMap<string, string>): void {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(Object.fromEntries(map)))
  } catch {
    /* storage full or unavailable — display-only data */
  }
}

interface QualityDetailsState {
  map: ReadonlyMap<string, string>
}

export const useQualityDetails = create<QualityDetailsState>()(() => ({ map: load() }))

export function rememberQualityDetails(entries: Array<[id: string, detail: string | undefined]>): void {
  const valid = entries.filter((e): e is [string, string] => !!e[0] && !!e[1])
  if (!valid.length) return
  const next = new Map(useQualityDetails.getState().map)
  for (const [id, detail] of valid) next.set(id, detail)
  while (next.size > MAX) {
    const oldest = next.keys().next().value
    if (oldest === undefined) break
    next.delete(oldest)
  }
  useQualityDetails.setState({ map: next })
  save(next)
}

export function forgetQualityDetails(ids: string[]): void {
  const cur = useQualityDetails.getState().map
  if (!ids.some((id) => cur.has(id))) return
  const next = new Map(cur)
  for (const id of ids) next.delete(id)
  useQualityDetails.setState({ map: next })
  save(next)
}

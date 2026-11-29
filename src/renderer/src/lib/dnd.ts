/** Drag & drop / paste helpers (DOM). */
import { extractUrl, isHttpUrl } from './urls'

/** Pulls a URL out of a drag & drop / paste DataTransfer (uri-list first, then plain text). */
export function urlFromDataTransfer(dt: DataTransfer | null): string | null {
  if (!dt) return null
  const uriList = dt.getData('text/uri-list')
  if (uriList) {
    const first = uriList
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#'))
    if (first && isHttpUrl(first)) return first
  }
  return extractUrl(dt.getData('text/plain') || dt.getData('text') || '')
}

/** True if a drag carries something that could contain a link (not plain files). */
export function dragHasLink(dt: DataTransfer | null): boolean {
  if (!dt) return false
  const types = Array.from(dt.types ?? [])
  return types.includes('text/uri-list') || types.includes('text/plain')
}

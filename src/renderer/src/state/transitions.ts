/** Pure status-transition detection (used for completion / failure toasts). */
import type { DownloadItem } from '../../../shared/types'

export interface Transitions {
  completed: DownloadItem[]
  failed: DownloadItem[]
}

/** Items that just reached 'completed' / 'failed' in this batch (pure, for tests). */
export function detectTransitions(prev: ReadonlyMap<string, DownloadItem>, batch: DownloadItem[]): Transitions {
  const completed: DownloadItem[] = []
  const failed: DownloadItem[] = []
  for (const item of batch) {
    const before = prev.get(item.id)
    if (!before || before.status === item.status) continue
    if (item.status === 'completed' && !item.fileMissing) completed.push(item)
    else if (item.status === 'failed') failed.push(item)
  }
  return { completed, failed }
}

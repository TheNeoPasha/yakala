import type { DownloadItem } from '../../src/shared/types'

let n = 0

/** Minimal DownloadItem factory for renderer tests. */
export function makeItem(p: Omit<Partial<DownloadItem>, 'request'> & { request?: Partial<DownloadItem['request']> } = {}): DownloadItem {
  n++
  const { request, ...rest } = p
  return {
    id: `i${n}`,
    kind: 'media',
    status: 'queued',
    title: `Video ${n}`,
    outputDir: 'C:\\Downloads',
    progress: { downloadedBytes: 0 },
    createdAt: 1_000 + n,
    updatedAt: 1_000 + n,
    ...rest,
    request: { url: `https://www.youtube.com/watch?v=${n}`, source: 'app', ...request }
  }
}

export function mapOf(items: DownloadItem[]): Map<string, DownloadItem> {
  return new Map(items.map((i) => [i.id, i]))
}

/**
 * "Tekrar indir" for a finished download whose file is gone (actions.redownload): it is queued again and
 * the old row removed. A program's download (an AI connection's, source 'api') whose file is a media file is asked
 * again the way the program asked it, so that the program asking again, also while this one runs, finds
 * it; anything else is queued again as the person's own ('app'), as it is.
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { DownloadItem, DownloadRequest, YakalaAPI } from '../../src/shared/types'
import { setApi } from '../../src/renderer/src/api'
import { actions } from '../../src/renderer/src/state/actions'
import { useData } from '../../src/renderer/src/state/data'

const gone = (id: string, request: DownloadRequest, filePath = 'D:\\Kurgu\\Video.mp4'): DownloadItem => ({
  id,
  kind: request.kind ?? 'media',
  status: 'completed',
  request,
  title: 'Video',
  outputDir: 'D:\\Kurgu',
  filePath,
  fileMissing: true,
  progress: { downloadedBytes: 1 },
  createdAt: 1,
  updatedAt: 1
})

describe('Tekrar indir', () => {
  afterEach(() => {
    setApi(null)
    useData.setState({ items: new Map() })
  })

  it('asks a program\'s download again the way the program asked it; anything else is queued again as the person\'s own', async () => {
    const added: DownloadRequest[] = []
    const removed: string[][] = []
    setApi({
      add: async (reqs: DownloadRequest[]) => {
        added.push(...reqs)
        return reqs.map((r, i) => ({ ...gone(`new-${added.length}-${i}`, r), status: 'queued' }))
      },
      remove: async (ids: string[]) => void removed.push(ids)
    } as unknown as YakalaAPI)
    // An AI app asked for youtu.be/B into D:\\Kurgu; the probe filled in the site's address and the chosen row.
    const assistant: DownloadRequest = {
      url: 'https://www.youtube.com/watch?v=B',
      pageUrl: 'https://youtu.be/B',
      qualityId: 'compat-best',
      formatSelector: '18/b',
      kind: 'media',
      outputDir: 'D:\\Kurgu',
      noPlaylist: true,
      title: 'Video',
      source: 'api'
    }
    useData.setState({
      items: new Map([
        ['assistant', gone('assistant', assistant)],
        // A document a program saved with 1.0.3, before programs were limited to media files.
        ['old', gone('old', { url: 'https://cdn.example/Rapor.pdf', qualityId: 'file', kind: 'file', source: 'api' }, 'D:\\Kurgu\\Rapor.pdf')],
        ['ext', gone('ext', { url: 'https://www.youtube.com/watch?v=C', pageUrl: 'https://www.youtube.com/', qualityId: 'best', source: 'extension' })],
        ['own', gone('own', { url: 'https://vimeo.com/1', qualityId: 'best', source: 'app', startPaused: true })],
        // A newer download took its file name: the path is gone, the extension the row keeps says it is media.
        ['superseded', { ...gone('superseded', { url: 'https://youtu.be/D', qualityId: 'compat-best', source: 'api' }), filePath: undefined, ext: 'mp4' }],
        // Saved before the key (1.0.3): it may have come from any program, so it is not a program's any more.
        ['before-key', { ...gone('before-key', { url: 'https://youtu.be/E', qualityId: 'compat-best', source: 'api' }), preKey: true }]
      ])
    })
    for (const id of ['assistant', 'old', 'ext', 'own', 'superseded', 'before-key']) await actions.redownload(id)
    expect(added).toEqual([
      { url: 'https://youtu.be/B', qualityId: 'compat-best', outputDir: 'D:\\Kurgu', noPlaylist: true, source: 'api' },
      { url: 'https://cdn.example/Rapor.pdf', qualityId: 'file', kind: 'file', source: 'app', startPaused: false },
      { url: 'https://www.youtube.com/watch?v=C', pageUrl: 'https://www.youtube.com/', qualityId: 'best', source: 'app', startPaused: false },
      { url: 'https://vimeo.com/1', qualityId: 'best', source: 'app', startPaused: false },
      { url: 'https://youtu.be/D', qualityId: 'compat-best', source: 'api' },
      { url: 'https://youtu.be/E', qualityId: 'compat-best', source: 'app', startPaused: false }
    ])
    expect(removed).toEqual([['assistant'], ['old'], ['ext'], ['own'], ['superseded'], ['before-key']])
  })
})

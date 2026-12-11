import { describe, expect, it } from 'vitest'
import {
  browserPageFor,
  can,
  computeCounts,
  derivedCodec,
  displayTitle,
  isRetryable,
  itemExt,
  itemSize,
  itemType,
  lackedPieces,
  matchesFilter,
  primaryAction,
  selectVisibleIds,
  showsQualityBadge,
  upperToken
} from '../../src/renderer/src/lib/items'
import { cleanFileBaseName, foldForSearch, hasForbiddenFileChars, initialOf, shortenPath, splitFileName } from '../../src/renderer/src/lib/text'
import { makeItem, mapOf } from './helpers'

describe('browserPageFor: failures only the page in the browser gets past', () => {
  const url = 'https://files.example/get/film.mp4'
  const page = 'https://files.example/film'
  it('the page the link is from, else the link itself', () => {
    for (const code of ['browser-check', 'not-a-file'] as const) {
      expect(browserPageFor(code, url, page)).toBe(page)
      expect(browserPageFor(code, url, undefined)).toBe(url)
    }
  })
  it('an expired link: only its page, never the dead link', () => {
    expect(browserPageFor('link-expired', url, page)).toBe(page)
    expect(browserPageFor('link-expired', url, undefined)).toBeUndefined()
  })
  it('nothing for other failures; a retry stays possible for all three', () => {
    for (const code of ['network', 'login-required', 'drm', undefined] as const) expect(browserPageFor(code, url, page)).toBeUndefined()
    for (const code of ['link-expired', 'browser-check', 'not-a-file'] as const) expect(isRetryable(makeItem({ status: 'failed', error: { code, message: '' } }))).toBe(true)
  })
})

describe('item classification', () => {
  it('detects video / audio / file the way a user thinks about it', () => {
    expect(itemType(makeItem({ request: { qualityId: 'best' } }))).toBe('video')
    expect(itemType(makeItem({ request: { qualityId: 'audio-mp3' } }))).toBe('audio')
    expect(itemType(makeItem({ request: { qualityId: 'audio' } }))).toBe('audio')
    expect(itemType(makeItem({ kind: 'file', title: 'clip.MP4', request: { qualityId: 'file' } }))).toBe('video')
    expect(itemType(makeItem({ kind: 'file', title: 'song.flac' }))).toBe('audio')
    expect(itemType(makeItem({ kind: 'file', title: 'Arsiv.zip' }))).toBe('file')
    expect(itemType(makeItem({ kind: 'file', title: 'noext' }))).toBe('file')
  })

  it('reads the extension from ext, path, filename or title', () => {
    expect(itemExt(makeItem({ ext: '.MKV' }))).toBe('mkv')
    expect(itemExt(makeItem({ filePath: 'C:\\a\\b.webm' }))).toBe('webm')
    expect(itemExt(makeItem({ kind: 'file', title: 'x.tar.gz' }))).toBe('gz')
  })

  it('upper-cases tokens without Turkish dotted İ', () => {
    expect(upperToken('zip')).toBe('ZIP')
    expect(upperToken('avi')).toBe('AVI')
  })

  it('counts every filter', () => {
    const items = [
      makeItem({ status: 'downloading' }),
      makeItem({ status: 'paused' }),
      makeItem({ status: 'merging' }),
      makeItem({ status: 'completed', request: { qualityId: 'audio' } }),
      makeItem({ status: 'failed' }),
      makeItem({ status: 'canceled', kind: 'file', title: 'a.zip' })
    ]
    expect(computeCounts(items)).toEqual({ all: 6, active: 3, completed: 1, problems: 2, video: 4, audio: 1, file: 1 })
    expect(matchesFilter(items[0], 'active')).toBe(true)
    expect(matchesFilter(items[3], 'completed')).toBe(true)
    expect(matchesFilter(items[4], 'problems')).toBe(true)
  })

  it('prefers the real total over the estimate for size', () => {
    expect(itemSize(makeItem({ progress: { downloadedBytes: 5, totalBytes: 100 }, request: { expectedSize: 90 } }))).toBe(100)
    expect(itemSize(makeItem({ request: { expectedSize: 90 } }))).toBe(90)
    expect(itemSize(makeItem())).toBeUndefined()
  })
})

describe('visible ids (filter + search + sort)', () => {
  const a = makeItem({ title: 'Şarkı Sözleri Canlı', createdAt: 10, progress: { downloadedBytes: 0, totalBytes: 300 } })
  const b = makeItem({ title: 'İstanbul Boğazı Timelapse', site: 'Vimeo', createdAt: 30, progress: { downloadedBytes: 0, totalBytes: 100 } })
  const c = makeItem({ title: 'Ankara gece', createdAt: 20, status: 'completed', progress: { downloadedBytes: 0, totalBytes: 900 } })
  const items = mapOf([a, b, c])

  it('sorts newest first by default, by name (Turkish collation) or by size', () => {
    expect(selectVisibleIds(items, 'all', '', 'newest')).toEqual([b.id, c.id, a.id])
    expect(selectVisibleIds(items, 'all', '', 'name')).toEqual([c.id, b.id, a.id])
    expect(selectVisibleIds(items, 'all', '', 'size')).toEqual([c.id, a.id, b.id])
  })

  it('searches without caring about Turkish letters or case', () => {
    expect(selectVisibleIds(items, 'all', 'sarki', 'newest')).toEqual([a.id])
    expect(selectVisibleIds(items, 'all', 'ISTANBUL', 'newest')).toEqual([b.id])
    expect(selectVisibleIds(items, 'all', 'istanbul bogazi', 'newest')).toEqual([b.id])
    expect(selectVisibleIds(items, 'all', 'vimeo', 'newest')).toEqual([b.id])
    expect(selectVisibleIds(items, 'all', 'yok böyle', 'newest')).toEqual([])
  })

  it('combines filter and search', () => {
    expect(selectVisibleIds(items, 'completed', '', 'newest')).toEqual([c.id])
    expect(selectVisibleIds(items, 'completed', 'şarkı', 'newest')).toEqual([])
  })
})

describe('row actions', () => {
  it('picks the always-visible primary action', () => {
    expect(primaryAction(makeItem({ status: 'downloading' }))).toBe('pause')
    expect(primaryAction(makeItem({ status: 'queued' }))).toBe('pause')
    expect(primaryAction(makeItem({ status: 'paused' }))).toBe('resume')
    expect(primaryAction(makeItem({ status: 'merging' }))).toBe('busy')
    expect(primaryAction(makeItem({ status: 'completed' }))).toBe('open')
    expect(primaryAction(makeItem({ status: 'completed', fileMissing: true }))).toBe('redownload')
    expect(primaryAction(makeItem({ status: 'canceled' }))).toBe('retry')
    expect(primaryAction(makeItem({ status: 'failed', error: { code: 'network', message: '' } }))).toBe('retry')
    expect(primaryAction(makeItem({ status: 'failed', error: { code: 'drm', message: '' } }))).toBe('details')
  })

  it('never offers retry for DRM / unsupported links', () => {
    expect(isRetryable(makeItem({ status: 'failed', error: { code: 'drm', message: '' } }))).toBe(false)
    expect(isRetryable(makeItem({ status: 'failed', error: { code: 'unsupported', message: '' } }))).toBe(false)
    expect(isRetryable(makeItem({ status: 'failed', error: { code: 'login-required', message: '' } }))).toBe(true)
    expect(can.retry(makeItem({ status: 'completed' }))).toBe(false)
  })

  it('knows which actions apply', () => {
    const done = makeItem({ status: 'completed', filePath: 'C:\\x.mp4' })
    expect(can.open(done)).toBe(true)
    expect(can.deleteFile(done)).toBe(true)
    expect(can.cancel(done)).toBe(false)
    const missing = makeItem({ status: 'completed', fileMissing: true, filePath: 'C:\\x.mp4' })
    expect(can.open(missing)).toBe(false)
    expect(can.showInFolder(missing)).toBe(false)
    expect(can.cancel(makeItem({ status: 'paused' }))).toBe(true)
  })

  it('a finished video lacks what its site did not have, also once its file is gone', () => {
    const lacks = { status: 'completed', missingPieces: 2 } as const
    expect(lackedPieces(makeItem(lacks))).toBe(2)
    expect(lackedPieces(makeItem({ status: 'completed' }))).toBe(0)
    expect(lackedPieces(makeItem({ ...lacks, fileMissing: true }))).toBe(2)
    // From an earlier download of the same row: says nothing about the one that runs now.
    for (const status of ['queued', 'downloading', 'paused', 'failed', 'canceled'] as const) expect(lackedPieces(makeItem({ ...lacks, status }))).toBe(0)
    expect(primaryAction(makeItem(lacks))).toBe('open')
    // "Ayrıntılar": for one that lacks something, and for a failure.
    for (const item of [lacks, { status: 'failed' }] as const) expect(can.explain(makeItem(item))).toBe(true)
    for (const status of ['completed', 'downloading', 'canceled'] as const) expect(can.explain(makeItem({ status }))).toBe(false)
  })

  it('shows the lossless badge only where it means something', () => {
    expect(showsQualityBadge(makeItem({ status: 'downloading' }))).toBe(true)
    expect(showsQualityBadge(makeItem({ status: 'failed' }))).toBe(false)
    expect(showsQualityBadge(makeItem({ kind: 'file' }))).toBe(false)
    // "Kayıpsız" above "sitede 2 parçası yoktu" would contradict it. That the sound was converted is still true.
    const lacks = { status: 'completed', missingPieces: 2 } as const
    expect(showsQualityBadge(makeItem(lacks))).toBe(false)
    expect(showsQualityBadge(makeItem({ ...lacks, request: { url: 'https://a.example/v', source: 'app', qualityId: 'audio-mp3' } }))).toBe(true)
    expect(derivedCodec(makeItem({ request: { qualityId: 'compat-h1080' } }))).toBe('H.264 · AAC')
    expect(derivedCodec(makeItem({ request: { qualityId: 'best' } }))).toBeUndefined()
  })
})

describe('display title', () => {
  it('shows the link while the real title is still unknown', () => {
    const probing = makeItem({ status: 'probing', title: 'YouTube', site: 'YouTube', request: { url: 'https://www.youtube.com/watch?v=abc' } })
    expect(displayTitle(probing)).toBe('youtube.com/watch?v=abc')
    const named = makeItem({ status: 'probing', title: 'Gerçek başlık', request: { url: 'https://youtu.be/x' } })
    expect(displayTitle(named)).toBe('Gerçek başlık')
    const done = makeItem({ status: 'completed', title: 'YouTube', site: 'YouTube' })
    expect(displayTitle(done)).toBe('YouTube')
    expect(displayTitle(makeItem({ title: '', request: { url: 'https://x.test/a.zip' } }))).toBe('x.test/a.zip')
  })

  it('never shows the raw "https://www." link of a failed item without a title', () => {
    const url = 'https://www.instagram.com/reel/C5Q9ZXxP0aB/'
    const failed = makeItem({ status: 'failed', title: url, request: { url } })
    expect(displayTitle(failed)).toBe('instagram.com/reel/C5Q9ZXxP0aB/')
  })
})

describe('text helpers', () => {
  it('folds Turkish for search', () => {
    expect(foldForSearch('  ŞARKI   Çiçek İğne ')).toBe('sarki cicek igne')
    expect(foldForSearch('IŞIK')).toBe('isik')
  })
  it('initials and file names', () => {
    // An address is no Turkish word (Instagram is not written with İ); a title is one.
    expect(['www.instagram.com', 'instagram.com/reel/x', 'https://imgur.com', 'i.redd.it'].map(initialOf)).toEqual(['I', 'I', 'I', 'I'])
    expect(['istanbul gezisi', 'ışık', 'İzlesene', 'youtube.com', 'YouTube'].map(initialOf)).toEqual(['İ', 'I', 'İ', 'Y', 'Y'])
    expect(initialOf('')).toBe('?')
    expect(splitFileName('Şarkı.final.MP4')).toEqual(['Şarkı.final', 'MP4'])
    expect(splitFileName('.hidden')).toEqual(['.hidden', ''])
    expect(splitFileName('noext')).toEqual(['noext', ''])
    expect(hasForbiddenFileChars('a:b')).toBe(true)
    expect(hasForbiddenFileChars('Güzel video (2)')).toBe(false)
    expect(cleanFileBaseName('  a<b>c:  d.  ')).toBe('abc d')
  })
  it('shortens Windows paths in the middle', () => {
    const p = 'C:\\Users\\Kullanici\\AppData\\Local\\Programs\\Yakala\\resources\\extension'
    const s = shortenPath(p, 40)
    expect(s.startsWith('C:\\Users\\')).toBe(true)
    expect(s.endsWith('\\extension')).toBe(true)
    expect(s).toContain('…')
    expect(s.length).toBeLessThanOrEqual(42)
    expect(shortenPath('C:\\short', 40)).toBe('C:\\short')
  })
})

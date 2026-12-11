/**
 * The list and the answers of the public demo and of every published picture (src/renderer/src/mock/showcase.ts):
 * made up, in the window's language, and nothing in them reaches for the visitor's computer.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockApi } from '../../src/renderer/src/mock/api'
import { probeFixture } from '../../src/renderer/src/mock/fixtures'
import { demoActions, demoRelease, showcaseProbe, showcaseSeeds, type DemoNote } from '../../src/renderer/src/mock/showcase'
import { LANGS } from '../../src/shared/languages'
import type { Lang, YakalaAPI } from '../../src/shared/types'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 2, 12, 0, 0))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const showcase = (language: Lang): ReturnType<typeof createMockApi> =>
  createMockApi({ seeds: showcaseSeeds, probe: showcaseProbe(() => language), clipboardDemoMs: null, release: demoRelease('9.8.7'), settings: { language } })

/** Runs a call of the mock, which answers after a moment. */
async function now<T>(p: Promise<T>): Promise<T> {
  await vi.advanceTimersByTimeAsync(3_000)
  return p
}

describe('the rows', () => {
  it.each(LANGS)('%s: seven, newest first, none failed or incomplete', async (lang) => {
    const items = await now(showcase(lang).api.list())
    expect(items).toHaveLength(7)
    const states = items.map((i) => i.status)
    expect(states.filter((s) => s === 'completed')).toHaveLength(4)
    expect(states.filter((s) => s === 'paused')).toHaveLength(1)
    expect(states.filter((s) => ['downloading', 'merging', 'processing'].includes(s))).toHaveLength(2)
    expect(items.some((i) => i.fileMissing || i.missingPieces || i.error)).toBe(false)
  })

  it('have titles in every language', async () => {
    const en = await now(showcase('en').api.list())
    for (const lang of LANGS.filter((l) => l !== 'en')) {
      const other = await now(showcase(lang).api.list())
      expect(other.map((i) => i.id), lang).toEqual(en.map((i) => i.id))
      other.forEach((item, i) => expect(item.title, `${lang} ${item.id}`).not.toBe(en[i].title))
    }
    expect(en.map((i) => i.title).join(' ')).not.toMatch(/[çğıöşüÇĞİÖŞÜ]/)
  })

  it('show drawn scenes, sample links and nobody’s folders', async () => {
    // Scenes that look like another program's window stay out of public pictures.
    expect(readFileSync(join(__dirname, '../../src/renderer/src/mock/showcase.ts'), 'utf8')).not.toMatch(/sceneThumb\('(?:code|reel|trailer)'/)
    for (const i of await now(showcase('tr').api.list())) {
      if (i.kind === 'media') expect(i.thumbnail, i.id).toMatch(/^data:image\/svg\+xml/)
      expect(i.request.url, i.id).toMatch(/ornek|\.example\.com\//)
      if (i.filePath) expect(i.filePath).toMatch(/^C:\\Users\\Kullanici\\/)
    }
  })

  it('run to their end without a fault', async () => {
    const { api } = showcase('tr')
    await vi.advanceTimersByTimeAsync(120_000)
    const items = await now(api.list())
    expect(items.map((i) => i.status).sort()).toEqual(['completed', 'completed', 'completed', 'completed', 'completed', 'completed', 'paused'])
  })
})

describe('the version', () => {
  it('is the one the site was built for, in the About screen too', async () => {
    const { api } = showcase('tr')
    expect((await now(api.getAppInfo())).version).toBe('9.8.7')
    expect((await now(api.getAppUpdate())).installed.version).toBe('9.8.7')
  })

  it('comes with the notes of the repository, unless they are about another one', () => {
    const notes = { version: '9.8.7', date: '2026-12-15', windows: '10.0.10240', tr: ['Yeni.'], en: ['New.'] }
    expect(demoRelease('9.8.7', notes)).toEqual({ version: '9.8.7', date: '2026-12-15', notes: { tr: ['Yeni.'], en: ['New.'] } })
    // Without a date the window has no "Yenilikler" button (UpdateRows.tsx).
    expect(demoRelease('9.8.6', notes)).toEqual({ version: '9.8.6', date: '', notes: { tr: [], en: [] } })
  })

  it('is always the newest: the demo offers no update', async () => {
    const { api } = showcase('tr')
    for (const status of [await now(api.getAppUpdate()), await now(api.checkAppUpdate())]) {
      expect(status.phase).toBe('idle')
      expect([status.offer, status.problem, status.news]).toEqual([undefined, undefined, undefined])
    }
  })
})

describe('a link in the demo', () => {
  it('becomes a sample, in the language of the moment', () => {
    let lang: Lang = 'tr'
    const probe = showcaseProbe(() => lang)
    const video = probe('https://www.youtube.com/watch?v=x')
    expect(video.type === 'video' && [video.info.title, video.info.uploader]).toEqual(['Örnek video: Kayalıklarda Gün Batımı', 'Örnek kanal'])
    lang = 'en'
    const list = probe('https://www.youtube.com/watch?v=x&list=PL1')
    if (list.type !== 'playlist') throw new Error('expected a playlist')
    expect(list.playlist.title).toBe('Sample playlist')
    expect(list.playlist.entries.map((e) => e.title).slice(0, 2)).toEqual(['Sample video: Sunset over the Cliffs 1', 'Sample video: Sunset over the Cliffs 2'])
    expect(list.video?.title).toBe('Sample video: Sunset over the Cliffs')
  })

  it('is answered in one language, whatever it leads to', () => {
    const links = ['https://www.youtube.com/watch?v=x', 'https://www.youtube.com/watch?v=x&list=PL1', 'https://www.instagram.com/reel/x/', 'https://vimeo.com/1']
    for (const link of links) {
      // The languages of the subtitles are the one exception: the window writes their names itself.
      const text = JSON.stringify(showcaseProbe(() => 'en')(link), (key, value) => (key === 'subtitles' || key === 'thumbnail' ? undefined : value))
      expect(text, link).not.toMatch(/[çğıöşüÇĞİÖŞÜ]/)
      expect(text, link).not.toContain('undefined')
    }
    const video = showcaseProbe(() => 'tr')(links[0])
    expect(video.type === 'video' && video.info.chapters?.map((c) => c.title).slice(0, 2)).toEqual(['Giriş', 'Patikadan iniş'])
  })

  it('that Yakala would refuse is refused there too', () => {
    const probe = showcaseProbe(() => 'tr')
    expect(probe('https://www.netflix.com/watch/1')).toMatchObject({ type: 'error', error: { code: 'drm' } })
    expect(probe('https://www.youtube.com/live/x')).toMatchObject({ type: 'error', error: { code: 'live' } })
    expect(probe('https://www.instagram.com/stories/x/1/')).toMatchObject({ type: 'error', error: { code: 'login-required' } })
    expect(probe('https://x.test/belge.pdf').type).toBe('file')
  })

  it('brings no error because of a word that happens to be in it', () => {
    const george = 'https://www.tiktok.com/@george.checks/video/1'
    expect(probeFixture(george)).toMatchObject({ type: 'error', error: { code: 'geo-blocked' } })
    expect(showcaseProbe(() => 'en')(george)).toMatchObject({ type: 'video', info: { title: 'Sample video: Sunset over the Cliffs', site: 'TikTok' } })
    expect(showcaseProbe(() => 'en')('https://x.test/checklist.pdf')).toMatchObject({ type: 'file', file: { filename: 'checklist.pdf' } })
  })
})

describe("what would reach for the visitor's computer", () => {
  function stubbed(): { notes: DemoNote[]; opened: unknown[][]; api: YakalaAPI } {
    const notes: DemoNote[] = []
    const opened: unknown[][] = []
    vi.stubGlobal('dispatchEvent', (e: CustomEvent<DemoNote>) => notes.push(e.detail))
    vi.stubGlobal('open', (...a: unknown[]) => opened.push(a))
    const { api } = showcase('tr')
    Object.assign(api, demoActions(api))
    return { notes, opened, api }
  }

  it('only tells the page', async () => {
    const { notes, opened, api } = stubbed()
    await api.openFile('vitrin-3')
    await api.showInFolder('vitrin-3')
    await api.openPath('C:\\Users\\Kullanici')
    expect(notes.splice(0)).toEqual(['file', 'file', 'file'])
    await api.showExtensionFolder()
    await api.showFirefoxAddon()
    expect(await api.openExtensionsPage('chrome')).toMatchObject({ opened: true, copied: false })
    expect(notes.splice(0)).toEqual(['computer', 'computer', 'computer'])
    expect(await now(api.connectAi('claude-code'))).toMatchObject({ id: 'claude-code', state: 'connected' })
    expect((await now(api.startAppUpdate('now'))).phase).toBe('idle')
    await api.restartOutside()
    expect(notes).toEqual(['computer', 'computer', 'computer'])
    expect(opened).toEqual([])
  })

  it('opens web addresses in a tab of their own, and nothing else', async () => {
    const { opened, api } = stubbed()
    await api.openExternal('https://github.com/TheNeoPasha/yakala')
    await api.openExternal('file:///C:/Windows/win.ini')
    await api.openExternal('javascript:alert(1)')
    await api.openLicenses('text')
    expect(opened).toEqual([
      ['https://github.com/TheNeoPasha/yakala', '_blank', 'noopener,noreferrer'],
      ['https://github.com/TheNeoPasha/yakala/blob/main/LICENSE', '_blank', 'noopener,noreferrer']
    ])
  })

  it('a new call of that kind has to be decided on here', () => {
    const { api } = showcase('tr')
    const decided = Object.keys(demoActions(api))
    /** Calls with such a name that do nothing outside the page: name → why. */
    const harmless: Record<string, string> = {}
    const reaching = Object.keys(api).filter((k) => /^(?:open|show|connect|install|start|restart|quit|reveal|launch|run)[A-Z]/.test(k))
    expect(reaching.length).toBeGreaterThan(7)
    for (const call of reaching) expect(decided.includes(call) || call in harmless, `${call}: give it an answer in demoActions (showcase.ts)`).toBe(true)
  })
})

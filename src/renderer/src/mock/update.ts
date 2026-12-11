/**
 * Yakala's own updates in the browser preview (?update=…): 'none' (default: up to date), 'offer',
 * 'downloading', 'verifying', 'waiting', 'countdown', 'installing', 'news' (just updated), 'windows' and
 * 'by-hand' (blocked), 'off', or a problem's code ('start-failed', 'disk-full', 'untrusted' …).
 * "Güncelle" plays the whole way once, in a few seconds.
 */
import type { AppRelease, AppUpdateProblem, AppUpdateStatus } from '../../../shared/app-update'
import { SOURCE_URL } from '../../../shared/constants'
import type { YakalaAPI } from '../../../shared/types'

export type MockUpdate = 'none' | 'offer' | 'downloading' | 'verifying' | 'waiting' | 'countdown' | 'installing' | 'news' | 'windows' | 'by-hand' | 'off' | AppUpdateProblem

const OFFER: NonNullable<AppUpdateStatus['offer']> = {
  version: '1.0.7',
  date: '2026-12-15',
  size: 233_097_041,
  page: `${SOURCE_URL}/releases/tag/v1.0.7`,
  notes: {
    tr: [
      'Oynatma listelerinde yalnızca yeni eklenen videoları seçebiliyorsun.',
      'Instagram ve TikTok bağlantılarının çoğu artık daha çabuk okunuyor.',
      'Video motoru yenilendi: YouTube’daki son değişikliklerle uyumlu.',
      'Duraklatılan bir indirme artık doğru boyutla devam ediyor.'
    ],
    en: [
      'In playlists you can select only the videos that were added since.',
      'Most Instagram and TikTok links are read faster.',
      'New video engine: works with YouTube’s latest changes.',
      'A paused download now goes on with the right size.'
    ]
  }
}
const INSTALLED: AppRelease = {
  version: '1.0.6',
  date: '2026-12-01',
  notes: {
    tr: ['Yakala artık kendini güncelleyebiliyor: yeni bir sürüm çıkınca haber verir, sen isteyince kurar.'],
    en: ['Yakala can now update itself: it tells you when a new version is out, and installs it when you say so.']
  }
}

const PROBLEMS: readonly AppUpdateProblem[] = ['offline', 'unreachable', 'not-found', 'unreadable', 'untrusted', 'mismatch', 'disk-full', 'cannot-write', 'gone', 'start-failed', 'install-failed', 'inside-package']
/** Those come up before anything is on offer. */
const WITHOUT_OFFER: readonly AppUpdateProblem[] = ['offline', 'unreachable', 'not-found', 'unreadable', 'untrusted']
export const isMockUpdate = (v: string | null): v is MockUpdate =>
  !!v && (['none', 'offer', 'downloading', 'verifying', 'waiting', 'countdown', 'installing', 'news', 'windows', 'by-hand', 'off'].includes(v) || (PROBLEMS as readonly string[]).includes(v))

function first(mode: MockUpdate, installed: AppRelease): AppUpdateStatus {
  const base: AppUpdateStatus = { phase: 'idle', installed, lastCheck: Date.now() - 4 * 60_000 }
  const problem = PROBLEMS.find((p) => p === mode)
  if (problem) return { ...base, ...(WITHOUT_OFFER.includes(problem) ? {} : { offer: OFFER }), problem: { code: problem, during: WITHOUT_OFFER.includes(problem) ? 'check' : 'update', ...(problem === 'disk-full' ? { needs: 2_236_098_797 } : {}) } }
  switch (mode) {
    case 'offer':
      return { ...base, offer: OFFER }
    case 'windows':
      return { ...base, offer: { ...OFFER, blocked: 'windows', windows: '10.0.22000' } }
    case 'by-hand':
      return { ...base, offer: { ...OFFER, blocked: 'by-hand' } }
    case 'downloading':
      return { ...base, offer: OFFER, phase: 'downloading', progress: { received: 105_000_000, total: OFFER.size } }
    case 'verifying':
    case 'waiting':
    case 'installing':
      return { ...base, offer: OFFER, phase: mode }
    case 'countdown':
      return { ...base, offer: OFFER, phase: 'waiting', installAt: Date.now() + 9_900 }
    case 'news':
      return { ...base, news: { from: '1.0.5' } }
    case 'off':
      return { phase: 'off', off: 'development', installed }
    default:
      return base
  }
}

type UpdateApi = Pick<YakalaAPI, 'getAppUpdate' | 'checkAppUpdate' | 'startAppUpdate' | 'stopAppUpdate' | 'hideAppUpdate' | 'restartOutside' | 'onAppUpdate'>

export function mockUpdateApi(mode: MockUpdate = 'none', installed: AppRelease = INSTALLED): UpdateApi {
  let s = first(mode, installed)
  const listeners = new Set<(s: AppUpdateStatus) => void>()
  let run = 0
  const put = (next: AppUpdateStatus): AppUpdateStatus => {
    s = next
    for (const cb of listeners) cb(s)
    return s
  }
  const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  return {
    getAppUpdate: async () => s,
    async checkAppUpdate() {
      if (s.phase !== 'idle') return s
      put({ ...s, checking: true })
      await wait(900)
      const { checking: _checking, quiet: _quiet, problem: _problem, ...rest } = s
      return put({ ...rest, lastCheck: Date.now(), offer: mode === 'none' ? undefined : (s.offer ?? OFFER) })
    },
    async startAppUpdate(when) {
      if (s.phase === 'waiting' && when === 'now') return put({ ...s, phase: 'installing', installAt: undefined })
      if (s.phase !== 'idle' || !s.offer || s.offer.blocked) return s
      const mine = ++run
      const { problem: _problem, ...rest } = s
      for (let p = 0; p <= 10; p++) {
        if (mine !== run) return s
        put({ ...rest, phase: 'downloading', progress: { received: (OFFER.size * p) / 10, total: OFFER.size } })
        await wait(350)
      }
      if (mine !== run) return s
      put({ ...rest, phase: 'verifying' })
      await wait(1200)
      if (mine !== run) return s
      return put(when === 'now' ? { ...rest, phase: 'installing' } : { ...rest, phase: 'waiting', installAt: Date.now() + 10_000 })
    },
    async stopAppUpdate() {
      run++
      const { progress: _progress, installAt: _installAt, ...rest } = s
      return put({ ...rest, phase: 'idle' })
    },
    async hideAppUpdate(what) {
      if (what === 'offer') return put({ ...s, quiet: true })
      const { news: _news, problem: _problem, ...rest } = s
      return put(what === 'news' ? { ...rest, ...(s.problem ? { problem: s.problem } : {}) } : { ...rest, ...(s.news ? { news: s.news } : {}) })
    },
    async restartOutside() {
      console.info('[mock] restart outside the package')
    },
    onAppUpdate(cb) {
      listeners.add(cb)
      return () => void listeners.delete(cb)
    }
  }
}

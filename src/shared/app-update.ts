/** What the window knows about Yakala's own updates (src/main/update, docs/specs/app-update.md). Types only. */
import type { Lang } from './types'

/**
 *   'off'          this build never updates itself (see `off`)
 *   'idle'         nothing to do: `offer` is set when a newer version is out
 *   'downloading'  the installer is being fetched (`progress`)
 *   'verifying'    all bytes are there; the file is read once more and compared with the signed SHA-256
 *   'waiting'      ready to install; waits until no download runs, then until `installAt`
 *   'installing'   Yakala is closing: the window shows nothing else any more
 */
export type AppUpdatePhase = 'off' | 'idle' | 'downloading' | 'verifying' | 'waiting' | 'installing'

/** 'development': npm run dev. 'test': a YAKALA_USER_DATA profile. 'not-installed': an unpacked copy. 'no-key': a build without update keys. */
export type AppUpdateOff = 'development' | 'test' | 'not-installed' | 'no-key'

export type AppUpdateProblem =
  | 'offline' // no connection at all
  | 'unreachable' // no answer, or an error of the server
  | 'not-found' // the release has no update file, or its installer is gone
  | 'unreadable' // not our file (a hotel's sign-in page), or of a newer form
  | 'untrusted' // not signed by a key this Yakala trusts
  | 'mismatch' // the installer is not the signed one: deleted, never run
  | 'disk-full' // `needs` says how much room an update takes
  | 'cannot-write'
  | 'gone' // the installer vanished after it was checked (a virus scanner)
  | 'start-failed' // Windows did not start the installer
  | 'install-failed' // the installer ran, but this is still the old version
  | 'inside-package' // Yakala runs inside another app's package

/**
 * What is new, in the languages of the interface. Turkish and English are always there: Yakala 1.0.6 reads only
 * those two. The others came with 1.0.7 and are there when the release has them; without, the window shows English.
 */
export type AppUpdateNotes = { tr: string[]; en: string[] } & Partial<Record<Exclude<Lang, 'tr' | 'en'>, string[]>>

export interface AppRelease {
  version: string
  /** YYYY-MM-DD */
  date: string
  notes: AppUpdateNotes
}

export interface AppUpdateOffer extends AppRelease {
  /** Bytes of the installer. */
  size: number
  /** The release page on GitHub. */
  page: string
  /** Why Yakala cannot install it by itself: this Windows is too old (it needs `windows`), or a step by hand is needed. */
  blocked?: 'windows' | 'by-hand'
  windows?: string
}

export interface AppUpdateStatus {
  phase: AppUpdatePhase
  off?: AppUpdateOff
  /** The version that runs, with the notes it was shipped with. */
  installed: AppRelease
  offer?: AppUpdateOffer
  /** The banner stays away: put away ("Sonra"), or the checks are switched off and nobody asked. */
  quiet?: boolean
  checking?: boolean
  /** ms epoch of the last check that was answered by a signed file. */
  lastCheck?: number
  progress?: { received: number; total: number }
  /** ms epoch: 'waiting' ends then by itself. */
  installAt?: number
  /**
   * The last thing that went wrong. While looking ('check') it is said in Settings › Hakkında only; on the
   * way from "Güncelle" to the new version ('update') in the banner too. `needs`: bytes, with 'disk-full'.
   */
  problem?: { code: AppUpdateProblem; during: 'check' | 'update'; needs?: number }
  /** Set after an update until it was seen: the version before (none: one that kept no record, 1.0.5 or older). */
  news?: { from?: string }
}

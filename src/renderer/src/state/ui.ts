/** Pure UI state: current view, list filter/search/sort, selection and open dialogs. */
import { create } from 'zustand'
import type { AiAppId, BrowserInfo, DownloadRequest, ProbeRequest } from '../../../shared/types'
import type { AiBusy } from '../lib/ai'
import type { NavFilter, SortKey } from '../lib/items'

export type View = 'downloads' | 'settings' | 'extension'
export type SettingsSection = 'general' | 'connections' | 'downloads' | 'subtitles' | 'files' | 'app' | 'engine' | 'about'

export interface AddDialogRequest {
  /** Changes for every new request so the dialog restarts even for the same URL. */
  key: number
  request: ProbeRequest
  source: DownloadRequest['source']
  autoProbe: boolean
}

export type ConfirmState =
  | { kind: 'delete-files'; ids: string[] }
  | { kind: 'remove-active'; ids: string[] }

/** The browser the extension guide opened in step 1 (what it managed to do). */
export interface OpenedBrowser {
  id: BrowserInfo['id']
  name: string
  /** chrome://extensions, edge://extensions … */
  url: string
  /** The browser was started. */
  launched: boolean
  /** The address is already on the clipboard. */
  copied: boolean
}

export interface UiState {
  view: View
  settingsSection: SettingsSection | null
  filter: NavFilter
  search: string
  sort: SortKey
  selection: ReadonlySet<string>
  /** Anchor for Shift+click / Shift+arrow ranges. */
  anchorId: string | null
  /** Keyboard cursor in the list (aria-activedescendant). */
  cursorId: string | null
  add: AddDialogRequest | null
  confirm: ConfirmState | null
  detailsId: string | null
  onboardingOpen: boolean
  /** Bumped to ask the paste bar / search box to take focus. */
  focusPasteTick: number
  focusSearchTick: number
  /** Text pasted somewhere else that is not a link: shown in the paste bar with a hint. */
  pasteDraft: { text: string; tick: number } | null
  /**
   * The browser the extension guide opened last. Kept here, not in the guide, because the guide
   * unmounts on every view switch; only an app reload forgets it.
   */
  extensionOpened: OpenedBrowser | null
  /**
   * An AI app's connection is being changed right now. Kept here, not in the Settings row, for the
   * same reason: leaving Settings and coming back must not offer the button a second time.
   */
  aiBusy: AiBusy | null
  /** The app whose entry starts another install: removing it waits for the user's yes. */
  aiConfirm: AiAppId | null
}

export const useUi = create<UiState>()(() => ({
  view: 'downloads',
  settingsSection: null,
  filter: 'all',
  search: '',
  sort: 'newest',
  selection: new Set(),
  anchorId: null,
  cursorId: null,
  add: null,
  confirm: null,
  detailsId: null,
  onboardingOpen: false,
  focusPasteTick: 0,
  focusSearchTick: 0,
  pasteDraft: null,
  extensionOpened: null,
  aiBusy: null,
  aiConfirm: null
}))

let addKey = 0

export const ui = {
  setView(view: View, section: SettingsSection | null = null): void {
    useUi.setState({ view, settingsSection: section })
  },
  setFilter(filter: NavFilter): void {
    useUi.setState({ filter, view: 'downloads', selection: new Set(), anchorId: null, cursorId: null })
  },
  setSearch(search: string): void {
    useUi.setState({ search })
  },
  setSort(sort: SortKey): void {
    useUi.setState({ sort })
  },
  select(ids: Iterable<string>, opts: { anchor?: string | null; cursor?: string | null } = {}): void {
    const selection = new Set(ids)
    const patch: Partial<UiState> = { selection }
    if (opts.anchor !== undefined) patch.anchorId = opts.anchor
    if (opts.cursor !== undefined) patch.cursorId = opts.cursor
    useUi.setState(patch)
  },
  clearSelection(): void {
    useUi.setState({ selection: new Set(), anchorId: null })
  },
  /** Drop ids that no longer exist from the selection (after removals). */
  pruneSelection(exists: (id: string) => boolean): void {
    const { selection, anchorId, cursorId } = useUi.getState()
    let changed = false
    const next = new Set<string>()
    for (const id of selection) {
      if (exists(id)) next.add(id)
      else changed = true
    }
    const patch: Partial<UiState> = {}
    if (changed) patch.selection = next
    if (anchorId && !exists(anchorId)) patch.anchorId = null
    if (cursorId && !exists(cursorId)) patch.cursorId = null
    if (Object.keys(patch).length) useUi.setState(patch)
  },
  openAdd(request: ProbeRequest, opts: { source?: DownloadRequest['source']; autoProbe?: boolean } = {}): void {
    useUi.setState({
      add: { key: ++addKey, request, source: opts.source ?? 'app', autoProbe: opts.autoProbe ?? true }
    })
  },
  closeAdd(): void {
    useUi.setState({ add: null })
  },
  confirm(state: ConfirmState | null): void {
    useUi.setState({ confirm: state })
  },
  showDetails(id: string | null): void {
    useUi.setState({ detailsId: id })
  },
  setOnboarding(open: boolean): void {
    useUi.setState({ onboardingOpen: open })
  },
  focusPaste(): void {
    useUi.setState((s) => ({ view: 'downloads', focusPasteTick: s.focusPasteTick + 1 }))
  },
  focusSearch(): void {
    useUi.setState((s) => ({ view: 'downloads', focusSearchTick: s.focusSearchTick + 1 }))
  },
  setPasteDraft(text: string): void {
    useUi.setState((s) => ({ view: 'downloads', pasteDraft: { text, tick: (s.pasteDraft?.tick ?? 0) + 1 } }))
  },
  setExtensionOpened(opened: OpenedBrowser | null): void {
    useUi.setState({ extensionOpened: opened })
  },
  setAiBusy(busy: AiBusy | null): void {
    useUi.setState({ aiBusy: busy })
  },
  setAiConfirm(app: AiAppId | null): void {
    useUi.setState({ aiConfirm: app })
  }
}

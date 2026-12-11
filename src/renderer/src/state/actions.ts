/**
 * User-level actions: call window.yakala, give feedback through toasts, never throw into
 * React event handlers.
 */
import { isMediaFileName } from '../../../shared/media'
import type { AiAppId, DownloadItem, DownloadRequest, Settings } from '../../../shared/types'
import { api } from '../api'
import { getT } from '../i18n/useT'
import { aiOutcome, withAiApp, type AiAction } from '../lib/ai'
import { can, isInProgress } from '../lib/items'
import { getItem, useData } from './data'
import { rememberQualityDetails } from './qualityDetails'
import { toast } from './toasts'
import { ui, useUi } from './ui'

function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
  return String(e)
}

/**
 * A program's download as the program asked for it: the link it asked (which the manager keeps in pageUrl
 * when the site reported another address), its quality, folder, subtitles and file name. Not what the
 * probe filled in (the site's address, the chosen row's selector): the manager tells a download in
 * progress by what was asked, and reads the page again (its cache answers when it was read lately).
 */
function askedAgain(r: DownloadRequest): DownloadRequest {
  const req: DownloadRequest = { url: r.pageUrl ?? r.url, source: 'api' }
  if (r.qualityId) req.qualityId = r.qualityId
  if (r.outputDir) req.outputDir = r.outputDir
  if (r.noPlaylist !== undefined) req.noPlaylist = r.noPlaylist
  if (r.subtitles) req.subtitles = r.subtitles
  if (r.filename) req.filename = r.filename
  if (r.clip) req.clip = r.clip
  return req
}

async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn()
  } catch (e) {
    toast({ tone: 'error', title: getT().toast.actionFailed, description: errorMessage(e) })
    return undefined
  }
}

function itemsOf(ids: Iterable<string>): DownloadItem[] {
  const out: DownloadItem[] = []
  for (const id of ids) {
    const it = getItem(id)
    if (it) out.push(it)
  }
  return out
}

/* Minimal structural types so this module also type-checks without the DOM lib (unit tests). */
interface TextAreaLike {
  value: string
  style: { position: string; opacity: string }
  setAttribute(name: string, value: string): void
  select(): void
  remove(): void
}
interface DocumentLike {
  body: { appendChild(node: TextAreaLike): unknown }
  createElement(tag: 'textarea'): TextAreaLike
  execCommand(command: 'copy'): boolean
}

export async function copyText(text: string): Promise<boolean> {
  const g = globalThis as { navigator?: { clipboard?: { writeText(t: string): Promise<void> } }; document?: DocumentLike }
  try {
    if (!g.navigator?.clipboard) throw new Error('no async clipboard')
    await g.navigator.clipboard.writeText(text)
    return true
  } catch {
    // Fallback for contexts where the async clipboard is not permitted.
    try {
      const doc = g.document
      if (!doc) return false
      const ta = doc.createElement('textarea')
      ta.value = text
      ta.setAttribute('readonly', '')
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      doc.body.appendChild(ta)
      ta.select()
      const ok = doc.execCommand('copy')
      ta.remove()
      return ok
    } catch {
      return false
    }
  }
}

let settingsSeq = 0
/** Numbers the reads of the AI connection: only the latest one may update the rows. */
let aiSeq = 0

export const actions = {
  pause: (ids: string[]) => run(() => api().pause(ids)),
  resume: (ids: string[]) => run(() => api().resume(ids)),
  cancel: (ids: string[]) => run(() => api().cancel(ids)),
  retry: (ids: string[]) => run(() => api().retry(ids)),
  pauseAll: () => run(() => api().pauseAll()),
  resumeAll: () => run(() => api().resumeAll()),

  /** Space / bulk button: pause what runs, otherwise resume what is paused. */
  async togglePause(ids: Iterable<string>): Promise<void> {
    const items = itemsOf(ids)
    const pausable = items.filter(can.pause).map((i) => i.id)
    if (pausable.length) {
      await actions.pause(pausable)
      return
    }
    const resumable = items.filter(can.resume).map((i) => i.id)
    if (resumable.length) await actions.resume(resumable)
  },

  async clearFinished(): Promise<void> {
    const ok = await run(async () => {
      await api().clearFinished()
      return true
    })
    if (ok) toast({ tone: 'success', title: getT().toast.cleared, key: 'cleared' })
  },

  /** Delete key / "Listeden kaldır": asks first when something is still running. */
  requestRemove(ids: string[]): void {
    const items = itemsOf(ids)
    if (!items.length) return
    if (items.some((i) => isInProgress(i.status))) {
      ui.confirm({ kind: 'remove-active', ids: items.map((i) => i.id) })
      return
    }
    void actions.remove(items.map((i) => i.id))
  },

  requestDeleteFiles(ids: string[]): void {
    const items = itemsOf(ids).filter(can.deleteFile)
    if (items.length) ui.confirm({ kind: 'delete-files', ids: items.map((i) => i.id) })
  },

  async remove(ids: string[], opts: { deleteFiles?: boolean } = {}): Promise<void> {
    if (!ids.length) return
    const t = getT()
    // Captured before the call: the items leave the store while it runs.
    const anyActive = itemsOf(ids).some((i) => isInProgress(i.status))
    const res = await run(async () => {
      await api().remove(ids, opts)
      return true
    })
    if (!res) return
    if (opts.deleteFiles) toast({ tone: 'success', title: t.toast.deleted(ids.length), key: 'removed' })
    else if (!anyActive) toast({ tone: 'info', title: t.toast.removed(ids.length), description: t.toast.removedHint, key: 'removed' })
  },

  async openFile(id: string): Promise<void> {
    const ok = await run(() => api().openFile(id))
    if (ok === false) {
      const t = getT()
      toast({ tone: 'error', title: t.toast.fileMissing, description: t.toast.fileMissingHint, key: `missing-${id}` })
    }
  },

  showInFolder: (id: string) => run(() => api().showInFolder(id)),
  openPath: (path: string) => run(() => api().openPath(path)),
  openExternal: (url: string) => run(() => api().openExternal(url)),

  /** Settings › Hakkında: Yakala's licence text, or the folder with every licence. */
  async openLicenses(what: 'text' | 'folder'): Promise<void> {
    const ok = await run(() => api().openLicenses(what))
    if (ok === false) toast({ tone: 'error', title: getT().settings.about.licensesMissing, key: 'licenses' })
  },

  /**
   * Sign-in / age-gated videos: the browser extension downloads them with the browser's own
   * session. Connected → open the page in the browser (its Download button does the rest);
   * otherwise → the extension setup guide.
   */
  downloadWithExtension(pageUrl: string): void {
    ui.closeAdd()
    ui.showDetails(null)
    if (useData.getState().extension.connected) void actions.openExternal(pageUrl)
    else ui.setView('extension')
  },

  async copyLink(id: string): Promise<void> {
    const item = getItem(id)
    if (!item) return
    const ok = await copyText(item.request.url)
    if (ok) toast({ tone: 'success', title: getT().toast.linkCopied, key: 'copied' })
  },

  /**
   * A completed item whose file disappeared: queue it again, drop the old row. A download a program asked
   * for (an AI connection's, source 'api') is asked again the way the program asked it (askedAgain), so that the
   * program asking again, also while this one runs, finds it instead of downloading a second copy. Only
   * while its file is a media file, as a program's downloads are now: a program's limits must not refuse
   * what the person asks for in the window (a document a program saved with 1.0.3). Anything else is
   * queued again as the person's own, as it was.
   */
  async redownload(id: string): Promise<void> {
    const item = getItem(id)
    if (!item) return
    // The file name, or, when a newer download took the file (its path is gone), the extension the row keeps.
    const name = item.filePath ?? (item.ext ? `file.${item.ext}` : '')
    const program = item.request.source === 'api' && !item.preKey && isMediaFileName(name)
    const req: DownloadRequest = program ? askedAgain(item.request) : { ...item.request, source: 'app', startPaused: false }
    const created = await run(() => api().add([req]))
    if (created?.length) {
      await run(() => api().remove([id]))
      toast({ tone: 'brand', title: getT().toast.started, description: item.title, image: item.thumbnail, key: 'started' })
    }
  },

  /** Adds requests from the Add dialog. `details` holds the codec line per request index. */
  async submit(reqs: DownloadRequest[], details: Array<string | undefined> = []): Promise<boolean> {
    if (!reqs.length) return false
    const t = getT()
    const created = await run(() => api().add(reqs))
    if (!created) return false
    rememberQualityDetails(created.map((item, i) => [item.id, details[i] ?? details[0]]))
    const first = reqs[0]
    toast({
      tone: 'brand',
      title: reqs.length === 1 ? t.toast.started : t.toast.startedMany(reqs.length),
      description: reqs.length === 1 ? first.title : t.toast.startedHint,
      image: reqs.length === 1 ? first.thumbnail : undefined,
      key: 'started'
    })
    return true
  },

  /** Instant, optimistic settings change; the main process validates and echoes back. */
  async updateSettings(patch: Partial<Settings>): Promise<boolean> {
    const prev = useData.getState().settings
    const mine = ++settingsSeq
    useData.setState({ settings: { ...prev, ...patch } })
    try {
      const next = await api().updateSettings(patch)
      if (mine === settingsSeq && next) useData.setState({ settings: next })
      return true
    } catch (e) {
      if (mine === settingsSeq) useData.setState({ settings: prev })
      toast({ tone: 'error', title: getT().toast.actionFailed, description: errorMessage(e) })
      return false
    }
  },

  chooseDirectory: (defaultPath?: string) => run(() => api().chooseDirectory(defaultPath)),

  async updateEngine(): Promise<void> {
    const t = getT()
    const status = await run(() => api().updateEngine())
    if (!status) return
    useData.setState({ engine: status })
    if (status.error) toast({ tone: 'error', title: t.toast.engineUpdateFailed, description: status.error.message })
    else toast({ tone: 'success', title: t.toast.engineUpdated, key: 'engine' })
  },

  async refreshExtensionStatus(): Promise<void> {
    try {
      const status = await api().getExtensionStatus()
      if (status) useData.setState({ extension: status })
    } catch {
      /* transient */
    }
  },

  /**
   * Settings › Bağlantılar reads the AI connection when it opens and whenever the window gets the
   * focus back (an app may have been installed, or the copied settings pasted into one). The main
   * process only looks at folders and files, so this is cheap.
   */
  async refreshAiLinks(): Promise<void> {
    // A change that is running answers with the newer status itself.
    if (useUi.getState().aiBusy) return
    const mine = ++aiSeq
    try {
      const links = await api().getAiLinks()
      if (mine === aiSeq && links) useData.setState({ aiLinks: links })
    } catch {
      /* transient: the rows keep what they showed */
    }
  },

  /**
   * Connects an AI app or removes its connection. One change at a time for all apps, however often
   * a button is pressed. Removing an entry that starts another install waits for the user's yes
   * (`confirmed`): the main process answers 'foreign-entry' and the row asks.
   */
  async changeAiLink(app: AiAppId, action: AiAction, opts: { confirmed?: boolean } = {}): Promise<void> {
    if (useUi.getState().aiBusy) return
    ui.setAiBusy({ app, action })
    ui.setAiConfirm(null)
    // A read still on its way started before this change: its answer is older than the change's.
    aiSeq++
    const c = getT().settings.connections
    let unknown = false
    try {
      const status = await (action === 'connect' ? api().connectAi(app) : api().disconnectAi(app, opts.confirmed ? { confirmed: true } : undefined))
      const links = useData.getState().aiLinks
      if (links) useData.setState({ aiLinks: withAiApp(links, status) })
      if (status.errorCode === 'foreign-entry') ui.setAiConfirm(app)
      else toast({ ...aiOutcome(c, action, status), key: 'ai' })
    } catch (e) {
      unknown = true
      const name = c.aiApps[app]
      toast({ tone: 'error', title: action === 'connect' ? c.aiConnectFailed(name) : c.aiDisconnectFailed(name), description: errorMessage(e), key: 'ai' })
    } finally {
      ui.setAiBusy(null)
    }
    // No answer: what the apps know now is read again instead of guessed.
    if (unknown) await actions.refreshAiLinks()
  }
}

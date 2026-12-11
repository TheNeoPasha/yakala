/**
 * Keeps the stores in sync with window.yakala. Subscriptions are registered before the
 * initial fetch so nothing that happens in between is lost.
 */
import type { ClipboardHit, ExternalIntent, YakalaAPI } from '../../../shared/types'
import { getT } from '../i18n/useT'
import { errorText } from '../i18n'
import { updates } from '../features/update/store'
import { browserPageFor, can, displayTitle, isRetryable, lackedPieces, needsBrowserSession } from '../lib/items'
import { displayUrl, isHttpUrl } from '../lib/urls'
import { actions } from './actions'
import { getItem, removeItems, replaceItems, upsertItems, useData } from './data'
import { forgetQualityDetails } from './qualityDetails'
import { detectTransitions, type Transitions } from './transitions'
import { dismissToastByKey, toast, type ToastAction } from './toasts'
import { ui, useUi } from './ui'

function announce({ completed, failed }: Transitions): void {
  const t = getT()
  // Not once its row was removed (no dialog would open, and the window's keys would wait for it to close) or runs again.
  const detailsOf = (id: string): ToastAction => ({
    label: t.common.details,
    onClick: () => {
      const it = getItem(id)
      if (it && can.explain(it)) ui.showDetails(id)
    }
  })
  if (completed.length === 1) {
    const it = completed[0]
    const lacks = lackedPieces(it)
    toast({
      tone: lacks ? 'warning' : 'success',
      title: lacks ? t.toast.completedMissing(lacks) : t.toast.completed,
      description: displayTitle(it),
      // Without the picture the triangle is there instead.
      image: lacks ? undefined : it.thumbnail,
      key: `done-${it.id}`,
      actions: [
        { label: t.common.open, onClick: () => void actions.openFile(it.id), primary: true },
        { label: t.row.showInFolder, onClick: () => void actions.showInFolder(it.id) },
        ...(lacks ? [detailsOf(it.id)] : [])
      ]
    })
  } else if (completed.length > 1) {
    const lacking = completed.filter(lackedPieces).length
    toast({
      tone: lacking ? 'warning' : 'success',
      title: lacking ? t.toast.completedSomeMissing(lacking) : t.toast.completed,
      description: t.row.many(completed.length),
      key: 'done-many'
    })
  }
  for (const it of failed.slice(0, 2)) {
    const msg = errorText(t, it.error?.code)
    const details = detailsOf(it.id)
    // Sign-in / age-gated: the browser extension (with the browser's session) is the way forward.
    const viaExtension = needsBrowserSession(it.error?.code)
      ? {
          label: useData.getState().extension.connected ? t.add.error.openInBrowser : t.add.error.installExtension,
          onClick: () => actions.downloadWithExtension(it.request.pageUrl || it.request.url),
          primary: true
        }
      : null
    const page = browserPageFor(it.error?.code, it.request.url, it.request.pageUrl)
    toast({
      tone: 'error',
      title: msg.title,
      description: displayTitle(it),
      key: `failed-${it.id}`,
      actions: viaExtension
        ? [viaExtension, details]
        : page
          ? [{ label: t.add.error.openInBrowser, onClick: () => void actions.openExternal(page), primary: true }, details]
        : isRetryable(it)
          ? [{ label: t.common.retry, onClick: () => void actions.retry([it.id]), primary: true }, details]
          : [details]
    })
  }
}

const recentClipboard = new Map<string, number>()

function onClipboard(hit: ClipboardHit): void {
  if (!hit || !isHttpUrl(hit.url)) return
  if (!useData.getState().settings.clipboardWatch) return
  const open = useUi.getState().add
  if (open && open.request.url === hit.url) return
  const now = Date.now()
  const last = recentClipboard.get(hit.url)
  if (last && now - last < 60_000) return
  recentClipboard.set(hit.url, now)
  const t = getT()
  toast({
    tone: 'clipboard',
    title: t.toast.clipboard,
    description: displayUrl(hit.url, 46),
    key: 'clipboard',
    duration: 12_000,
    actions: [
      {
        label: t.toast.download,
        primary: true,
        onClick: () => {
          dismissToastByKey('clipboard')
          ui.openAdd({ url: hit.url }, { source: 'clipboard', autoProbe: true })
        }
      }
    ]
  })
}

export function handleIntent(intent: ExternalIntent): void {
  if (!intent || typeof intent !== 'object') return
  if (intent.type === 'add') {
    if (!intent.request || !isHttpUrl(intent.request.url)) return
    dismissToastByKey('clipboard')
    ui.openAdd(intent.request, { source: intent.source ?? 'app', autoProbe: intent.autoProbe !== false })
  } else if (intent.type === 'show') {
    ui.setView(intent.view ?? 'downloads')
    if (intent.notes) updates.open('installed')
  }
}

let started = false

export async function startSync(api: YakalaAPI): Promise<void> {
  if (started) return
  started = true
  const removedDuringBoot = new Set<string>()
  // Fields refreshed by an event while the initial replies were in flight: the event is newer.
  const freshDuringBoot = new Set<'stats' | 'settings' | 'engine' | 'extension'>()
  let booted = false

  api.onItems((batch) => {
    if (!Array.isArray(batch) || !batch.length) return
    const prev = useData.getState().items
    upsertItems(batch)
    if (booted) announce(detectTransitions(prev, batch))
  })
  api.onItemsRemoved((ids) => {
    if (!Array.isArray(ids) || !ids.length) return
    if (!booted) for (const id of ids) removedDuringBoot.add(id)
    removeItems(ids)
    forgetQualityDetails(ids)
    const items = useData.getState().items
    ui.pruneSelection((id) => items.has(id))
  })
  api.onStats((stats) => {
    if (!stats) return
    if (!booted) freshDuringBoot.add('stats')
    useData.setState({ stats })
  })
  api.onSettings((settings) => {
    if (!settings) return
    if (!booted) freshDuringBoot.add('settings')
    const prev = useData.getState().settings
    useData.setState({ settings })
    // Onboarding was reset from elsewhere (tray / dev helper): show it again.
    if (booted && prev.onboarded !== false && settings.onboarded === false) ui.setOnboarding(true)
  })
  api.onEngineStatus((engine) => {
    if (!engine) return
    if (!booted) freshDuringBoot.add('engine')
    useData.setState({ engine })
  })
  api.onExtensionStatus((extension) => {
    if (!extension) return
    if (!booted) freshDuringBoot.add('extension')
    const was = useData.getState().extension.connected
    useData.setState({ extension })
    if (booted && !was && extension.connected && useUi.getState().view !== 'extension') {
      toast({ tone: 'success', title: getT().toast.extensionConnected, key: 'ext' })
    }
  })
  api.onClipboard(onClipboard)
  api.onIntent(handleIntent)

  const [list, stats, settings, engine, extension, appInfo] = await Promise.allSettled([
    api.list(),
    api.stats(),
    api.getSettings(),
    api.getEngineStatus(),
    api.getExtensionStatus(),
    api.getAppInfo()
  ])

  if (list.status === 'fulfilled' && Array.isArray(list.value)) replaceItems(list.value, removedDuringBoot)
  const patch: Partial<ReturnType<typeof useData.getState>> = { ready: true }
  if (stats.status === 'fulfilled' && stats.value && !freshDuringBoot.has('stats')) patch.stats = stats.value
  if (settings.status === 'fulfilled' && settings.value && !freshDuringBoot.has('settings')) patch.settings = settings.value
  if (engine.status === 'fulfilled' && engine.value && !freshDuringBoot.has('engine')) patch.engine = engine.value
  if (extension.status === 'fulfilled' && extension.value && !freshDuringBoot.has('extension')) patch.extension = extension.value
  if (appInfo.status === 'fulfilled' && appInfo.value) patch.appInfo = appInfo.value
  if (list.status === 'rejected') patch.bootError = String(list.reason)
  useData.setState(patch)
  booted = true

  if (useData.getState().settings.onboarded === false && (settings.status === 'fulfilled' || freshDuringBoot.has('settings'))) ui.setOnboarding(true)
}

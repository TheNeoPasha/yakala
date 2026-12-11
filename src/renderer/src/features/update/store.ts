/**
 * Yakala's own updates as the window knows them: the status of the main process, and which of the two
 * lists ("Yenilikler" of the new version, or of the one that runs) is open. One subscription for the
 * whole window, made by the banner, which is always there.
 */
import { create } from 'zustand'
import type { AppUpdateStatus } from '../../../../shared/app-update'
import { api, hasApi } from '../../api'
import { getT } from '../../i18n/useT'
import { useData } from '../../state/data'
import { toast } from '../../state/toasts'

interface UpdateUi {
  status: AppUpdateStatus | null
  open: 'offer' | 'installed' | null
}

export const useUpdateUi = create<UpdateUi>()(() => ({ status: null, open: null }))

const take = (status: AppUpdateStatus | null | undefined): void => {
  if (!status) return
  useUpdateUi.setState({ status })
  if (status.news) tellNews(status.installed.version)
}

/** After an update, once: a toast that leads to the list. */
let told = false
function tellNews(version: string): void {
  if (told) return
  told = true
  const t = getT().update
  toast({
    tone: 'success',
    title: t.news.title(version),
    description: t.news.hint,
    key: 'updated',
    duration: 12_000,
    actions: [{ label: t.whatsNew, primary: true, onClick: () => updates.open('installed') }]
  })
  void run(() => api().hideAppUpdate('news'))
}

let started = false
export function watchAppUpdate(): void {
  if (started || !hasApi()) return
  started = true
  // Subscribed before the first question: nothing that happens in between is lost.
  let heard = false
  api().onAppUpdate((s) => {
    heard = true
    take(s)
  })
  api()
    .getAppUpdate()
    .then((s) => {
      if (!heard) take(s)
    })
    .catch(() => undefined)
}

export const useAppUpdate = (): AppUpdateStatus | null => useUpdateUi((s) => s.status)

async function run(fn: () => Promise<AppUpdateStatus>): Promise<void> {
  try {
    take(await fn())
  } catch {
    /* the window is closing, or the answer comes as an event */
  }
}

export const updates = {
  open: (open: UpdateUi['open']): void => useUpdateUi.setState({ open }),
  /**
   * "Güncelle" outside the window with the notes: at once, or that window when running downloads leave a
   * choice, or when it has to say why Yakala cannot do it and what to do instead.
   */
  go(): void {
    const { active, queued } = useData.getState().stats
    if (active + queued > 0 || useUpdateUi.getState().status?.offer?.blocked) updates.open('offer')
    else updates.start('idle')
  },
  check: () => run(() => api().checkAppUpdate()),
  start(when: 'idle' | 'now'): void {
    useUpdateUi.setState({ open: null })
    void run(() => api().startAppUpdate(when))
  },
  stop: () => run(() => api().stopAppUpdate()),
  hide(what: 'offer' | 'problem'): void {
    useUpdateUi.setState({ open: null })
    void run(() => api().hideAppUpdate(what))
  },
  restart: () => void api().restartOutside().catch(() => undefined)
}

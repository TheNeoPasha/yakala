/**
 * The three windows of an update: what is new (with "Güncelle", or of the version that runs), the few
 * seconds before Yakala closes, and the screen it closes with. Mounted once, over any view.
 */
import { ExternalLink, LoaderCircle } from 'lucide-react'
import { useEffect, useState, type ReactElement, type ReactNode } from 'react'
import type { AppRelease } from '../../../../shared/app-update'
import { Button } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { useTicker } from '../../hooks/useEnvironment'
import { useFmt, useLang, useT } from '../../i18n/useT'
import { actions } from '../../state/actions'
import { useData } from '../../state/data'
import { longDate, windowsName } from './names'
import { updates, useAppUpdate, useUpdateUi } from './store'

function Notes({ release }: { release: AppRelease }): ReactElement {
  const t = useT().update
  // A release may have no notes in the newer languages of the interface: then the English ones.
  const lang = useLang()
  const notes = release.notes[lang] ?? release.notes.en
  return (
    <div>
      <p className="text-13 font-semibold text-fg">{t.dialog.list}</p>
      <ul className="mt-2 space-y-1.5" data-release-notes>
        {notes.map((n) => (
          <li key={n} className="flex gap-2.5 text-13 leading-[19px] text-muted">
            <span aria-hidden className="mt-[7px] size-1.5 shrink-0 rounded-full bg-brand" />
            <span className="selectable min-w-0">{n}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

const Note = ({ children }: { children: ReactNode }): ReactElement => <p className="rounded-10 border border-line bg-sunken px-3 py-2 text-12 leading-[17px] text-muted">{children}</p>

/** "Yenilikler": of the version on offer, with the way to it, or of the one that runs. */
function NotesDialog(): ReactElement {
  const t = useT()
  const u = t.update
  const fmt = useFmt()
  const lang = useLang()
  const s = useAppUpdate()
  const open = useUpdateUi((x) => x.open)
  const running = useData((x) => x.stats.active + x.stats.queued)
  const links = useData((x) => x.aiLinks)
  const offer = open === 'offer' ? s?.offer : undefined
  const release = offer ?? (open === 'installed' ? s?.installed : undefined)
  const canStart = !!offer && !offer.blocked && s?.phase === 'idle'
  // Whether an AI app uses the bridge: the installer may close it (files are looked at here, nothing is started).
  useEffect(() => {
    if (open === 'offer') void actions.refreshAiLinks()
  }, [open])
  const ai = links?.apps.some((a) => a.state === 'connected' || a.state === 'restart')
  const blocked = offer?.blocked === 'windows' ? u.blocked.windows(offer.version, windowsName(offer.windows)) : offer?.blocked === 'by-hand' ? u.blocked.byHand(offer.version) : undefined
  const meta = release ? [longDate(release.date, lang), offer ? fmt.bytes(offer.size) : ''].filter(Boolean).join(' · ') : ''
  return (
    <Dialog
      open={!!release}
      onOpenChange={(o) => !o && updates.open(null)}
      size="md"
      closeLabel={t.common.close}
      title={release ? u.dialog.title(release.version) : ''}
      description={meta || undefined}
      footer={
        <>
          {offer ? (
            <Button variant="ghost" icon={<ExternalLink className="size-4" />} onClick={() => void actions.openExternal(offer.page)}>
              {u.releasePage}
            </Button>
          ) : null}
          <div className="ml-auto flex items-center gap-2">
            {canStart && running > 0 ? (
              <>
                <Button variant="ghost" onClick={() => updates.start('now')}>
                  {u.updateNow}
                </Button>
                <Button variant="primary" autoFocus onClick={() => updates.start('idle')}>
                  {u.updateWhenDone}
                </Button>
              </>
            ) : canStart ? (
              <>
                <Button variant="ghost" onClick={() => updates.hide('offer')}>
                  {u.later}
                </Button>
                <Button variant="primary" autoFocus onClick={() => updates.start('idle')}>
                  {u.update}
                </Button>
              </>
            ) : (
              <Button variant="secondary" autoFocus onClick={() => updates.open(null)}>
                {u.ok}
              </Button>
            )}
          </div>
        </>
      }
    >
      {release ? (
        <div className="space-y-4">
          <Notes release={release} />
          {blocked ? (
            <Note>
              <strong className="block font-semibold text-fg">{blocked.title}</strong>
              {blocked.hint}
            </Note>
          ) : canStart ? (
            <div className="space-y-2">
              <Note>{u.dialog.what}</Note>
              {running > 0 ? <Note>{u.dialog.running(running)}</Note> : null}
              {ai ? <Note>{u.dialog.ai}</Note> : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </Dialog>
  )
}

/** Yakala is about to close: the last chance to say no, over whatever is open. */
function Countdown(): ReactElement {
  const u = useT().update
  const s = useAppUpdate()
  const at = s?.phase === 'waiting' ? s.installAt : undefined
  useTicker(250, at !== undefined)
  const left = at === undefined ? 0 : Math.max(0, Math.ceil((at - Date.now()) / 1000))
  return (
    <Dialog
      open={at !== undefined}
      onOpenChange={(o) => !o && void updates.stop()}
      size="sm"
      modalLock
      hideClose
      title={<span className="tabular">{u.countdown.title(left)}</span>}
      description={u.countdown.hint}
      bodyClassName="hidden"
      footer={
        <div className="ml-auto flex items-center gap-2">
          {/* Esc and Enter both keep Yakala open. */}
          <Button variant="ghost" autoFocus onClick={() => void updates.stop()}>
            {u.later}
          </Button>
          <Button variant="primary" onClick={() => updates.start('now')}>
            {u.updateNow}
          </Button>
        </div>
      }
    >
      {null}
    </Dialog>
  )
}

/** The screen Yakala closes with: nothing works any more behind it. */
function Installing(): ReactElement | null {
  const u = useT().update
  const s = useAppUpdate()
  const on = s?.phase === 'installing'
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!on) return setSlow(false)
    const timer = setTimeout(() => setSlow(true), 12_000)
    return () => clearTimeout(timer)
  }, [on])
  if (!on) return null
  return (
    <div role="alert" data-update-installing className="app-drag fixed inset-0 z-[60] grid place-items-center bg-app p-8 text-center">
      <div className="max-w-sm">
        <LoaderCircle className="mx-auto size-9 animate-spin text-brand-fg" />
        <h2 className="mt-5 text-20 font-semibold tracking-[-0.01em] text-fg">{u.installing.title}</h2>
        <p className="mt-2 text-13 text-muted">{slow ? u.installing.slow : u.installing.hint}</p>
      </div>
    </div>
  )
}

export function UpdateDialogs(): ReactElement {
  return (
    <>
      <NotesDialog />
      <Countdown />
      <Installing />
    </>
  )
}

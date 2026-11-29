import { useRef, type KeyboardEvent, type ReactElement } from 'react'
import { Dialog } from '../../components/ui/Dialog'
import { useT } from '../../i18n/useT'
import { ui, useUi, type AddDialogRequest } from '../../state/ui'
import { ErrorView } from './ErrorView'
import { FileView } from './FileView'
import { IdleView } from './IdleView'
import { PlaylistView } from './PlaylistView'
import { ProbingView } from './ProbingView'
import type { AddContext } from './requests'
import { useProbeFlow } from './useProbeFlow'
import { VideoView } from './VideoView'

export interface ViewProps {
  ctx: AddContext
  /** Views register their submit so Enter works from anywhere in the dialog. */
  submitRef: { current: (() => void) | null }
  onDone: () => void
}

function wantsEnter(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return true
  if (target.closest('[data-enter-submits]')) return true
  return !target.closest('button, a, input, textarea, select, [role="checkbox"], [role="switch"], [role="menuitem"], [role="option"]')
}

export function AddDialog(): ReactElement {
  const t = useT()
  const req = useUi((s) => s.add)
  // Keep the last request while the dialog plays its exit animation.
  const lastReq = useRef<AddDialogRequest | null>(null)
  if (req) lastReq.current = req
  const shown = req ?? lastReq.current
  const flow = useProbeFlow(shown)
  const submitRef = useRef<(() => void) | null>(null)

  const close = (): void => ui.closeAdd()
  const result = flow.phase === 'done' ? flow.result : undefined
  const title =
    flow.phase === 'idle'
      ? t.add.titleIdle
      : flow.phase === 'probing' || !result
        ? t.add.titleProbing
        : result.type === 'video'
          ? t.add.titleVideo
          : result.type === 'playlist'
            ? t.add.titlePlaylist
            : result.type === 'file'
              ? t.add.titleFile
              : t.add.titleError

  const ctx: AddContext | null = shown ? { request: { ...shown.request, url: flow.url || shown.request.url }, source: shown.source } : null

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return
    if (!submitRef.current || !wantsEnter(e.target)) return
    e.preventDefault()
    submitRef.current()
  }

  let body: ReactElement | null = null
  if (shown && ctx) {
    const viewProps: ViewProps = { ctx, submitRef, onDone: close }
    const viewKey = `${shown.key}:${flow.url}`
    if (flow.phase === 'idle') body = <IdleView key={viewKey} url={flow.url} onProbe={flow.probe} onCancel={close} />
    else if (flow.phase === 'probing' || !result) body = <ProbingView key={viewKey} url={flow.url} onCancel={close} />
    else if (result.type === 'video') body = <VideoView key={viewKey} info={result.info} {...viewProps} />
    else if (result.type === 'playlist') body = <PlaylistView key={viewKey} playlist={result.playlist} video={result.video} {...viewProps} />
    else if (result.type === 'file') body = <FileView key={viewKey} file={result.file} {...viewProps} />
    else
      body = (
        <ErrorView key={viewKey} error={result.error} url={flow.url} pageUrl={ctx.request.pageUrl} onRetry={() => flow.probe()} onCancel={close} />
      )
  }
  if (!body || flow.phase !== 'done') submitRef.current = null

  return (
    <Dialog
      open={!!req}
      onOpenChange={(o) => !o && close()}
      title={title}
      closeLabel={t.common.close}
      size="lg"
      bare
      onKeyDown={onKeyDown}
      onOpenAutoFocus={(e) => {
        // Focus the dialog itself (not the × button) so Enter / Esc work from the first moment.
        e.preventDefault()
        ;(e.currentTarget as HTMLElement | null)?.focus({ preventScroll: true })
      }}
    >
      {body}
    </Dialog>
  )
}

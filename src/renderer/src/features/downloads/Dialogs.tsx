/** Confirmation + details dialogs for the list. */
import { Check, Copy, ExternalLink, Puzzle, Trash, X } from 'lucide-react'
import { useState, type ReactElement } from 'react'
import type { DownloadItem } from '../../../../shared/types'
import { ErrorArt } from '../../components/Art'
import { Thumbnail } from '../../components/Thumbnail'
import { Button } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { errorText } from '../../i18n'
import { useFmt, useT } from '../../i18n/useT'
import { displayTitle, browserPageFor, isRetryable, itemExt, itemSite, itemType, lackedPieces, needsBrowserSession } from '../../lib/items'
import { actions, copyText } from '../../state/actions'
import { useData } from '../../state/data'
import { ui, useUi } from '../../state/ui'

export function ConfirmDialog(): ReactElement {
  const t = useT()
  const confirm = useUi((s) => s.confirm)
  const items = useData((s) => s.items)
  const [busy, setBusy] = useState(false)
  const open = !!confirm
  const ids = confirm?.ids ?? []
  const first = ids.length ? items.get(ids[0]) : undefined
  const isDelete = confirm?.kind === 'delete-files'

  const run = async (): Promise<void> => {
    if (!confirm) return
    setBusy(true)
    await actions.remove(confirm.ids, { deleteFiles: isDelete })
    setBusy(false)
    ui.confirm(null)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && !busy && ui.confirm(null)}
      size="sm"
      closeLabel={t.common.close}
      title={isDelete ? t.confirm.deleteTitle(ids.length) : t.confirm.removeActiveTitle(ids.length)}
      description={
        isDelete
          ? ids.length === 1 && first
            ? t.confirm.deleteText(first.title)
            : t.confirm.deleteTextMany(ids.length)
          : t.confirm.removeActiveText
      }
      footer={
        <div className="ml-auto flex items-center gap-2">
          <Button variant="ghost" onClick={() => ui.confirm(null)} disabled={busy}>
            {t.common.keep}
          </Button>
          <Button variant="danger" icon={isDelete ? <Trash className="size-4" /> : <X className="size-4" />} loading={busy} onClick={() => void run()} autoFocus>
            {isDelete ? t.confirm.deleteConfirm : t.confirm.removeActiveConfirm}
          </Button>
        </div>
      }
    >
      <AffectedItems items={ids.map((id) => items.get(id)).filter((x): x is DownloadItem => !!x)} />
    </Dialog>
  )
}

/** The downloads a confirmation is about (first few, then "+N"). */
function AffectedItems({ items }: { items: DownloadItem[] }): ReactElement | null {
  const t = useT()
  const fmt = useFmt()
  if (!items.length) return null
  const shown = items.slice(0, 3)
  return (
    <ul className="space-y-1.5 rounded-14 border border-line bg-sunken p-2">
      {shown.map((it) => (
        <li key={it.id} className="flex items-center gap-3 rounded-10 px-1 py-0.5">
          <Thumbnail src={it.thumbnail} seed={itemSite(it) || it.title} type={itemType(it)} ext={itemExt(it)} hideDuration className="w-14" rounded="rounded-6" />
          <span className="min-w-0 flex-1 truncate text-13 text-fg">{displayTitle(it)}</span>
          {it.progress.percent !== undefined && it.status !== 'completed' ? (
            <span className="shrink-0 text-12 text-muted tabular">{fmt.percent(it.progress.percent)}</span>
          ) : null}
        </li>
      ))}
      {items.length > shown.length ? <li className="px-1 pt-0.5 text-12 text-subtle">{t.row.more_n(items.length - shown.length)}</li> : null}
    </ul>
  )
}

/** What a finished video lacks: the tooltip of its row, for those who cannot point at it. */
export function MissingPiecesDialog(): ReactElement {
  const t = useT()
  const id = useUi((s) => s.detailsId)
  const item = useData((s) => (id ? s.items.get(id) : undefined))
  const lacks = item ? lackedPieces(item) : 0
  const close = (): void => ui.showDetails(null)
  return (
    <Dialog
      open={lacks > 0}
      onOpenChange={(o) => !o && close()}
      size="sm"
      closeLabel={t.common.close}
      title={t.row.missingPieces(lacks)}
      description={t.row.missingPiecesTip(lacks, !!item?.request.clip)}
      footer={
        <Button className="ml-auto" onClick={close} autoFocus>
          {t.common.close}
        </Button>
      }
    >
      <AffectedItems items={item ? [item] : []} />
    </Dialog>
  )
}

export function ErrorDetailsDialog(): ReactElement {
  const t = useT()
  const id = useUi((s) => s.detailsId)
  const item = useData((s) => (id ? s.items.get(id) : undefined))
  const [copied, setCopied] = useState(false)
  const err = item?.error
  const text = errorText(t, err?.code)
  const connected = useData((s) => s.extension.connected)
  // Sign-in / age-gated → the extension is the fix (primary). Rate limits → offer it next to a retry.
  const sessionFix = needsBrowserSession(err?.code)
  const offerExtension = sessionFix || (err?.code === 'rate-limited' && !connected)
  const retry = !!item && isRetryable(item)
  const page = item ? browserPageFor(err?.code, item.request.url, item.request.pageUrl) : undefined

  const all = [
    `${t.details.code}: ${err?.code ?? 'unknown'}`,
    `${t.details.message}: ${err?.message ?? ''}`,
    item ? `URL: ${item.request.url}` : '',
    err?.detail ? `\n${err.detail}` : ''
  ]
    .filter(Boolean)
    .join('\n')

  return (
    <Dialog
      open={!!item && !lackedPieces(item)}
      onOpenChange={(o) => {
        if (!o) {
          ui.showDetails(null)
          setCopied(false)
        }
      }}
      size="md"
      title={t.details.title}
      closeLabel={t.common.close}
      footer={
        <div className="ml-auto flex items-center gap-2">
          <Button
            variant="ghost"
            icon={copied ? <Check className="size-4 text-success-fg" /> : <Copy className="size-4" />}
            onClick={async () => setCopied(await copyText(all))}
          >
            {copied ? t.common.copied : t.details.copyAll}
          </Button>
          {item && retry ? (
            <Button
              variant={sessionFix || page ? 'secondary' : 'primary'}
              onClick={() => {
                void actions.retry([item.id])
                ui.showDetails(null)
              }}
            >
              {t.common.retry}
            </Button>
          ) : null}
          {page ? (
            <Button variant="primary" icon={<ExternalLink className="size-4" />} onClick={() => void actions.openExternal(page)}>
              {t.add.error.openInBrowser}
            </Button>
          ) : null}
          {item && offerExtension ? (
            <Button
              variant={sessionFix ? 'primary' : 'secondary'}
              icon={connected ? <ExternalLink className="size-4" /> : <Puzzle className="size-4" />}
              onClick={() => actions.downloadWithExtension(item.request.pageUrl || item.request.url)}
            >
              {connected ? t.add.error.openInBrowser : t.add.error.installExtension}
            </Button>
          ) : null}
        </div>
      }
    >
      {item ? (
        <div className="space-y-4">
          <div className="flex items-start gap-4">
            <ErrorArt code={err?.code} className="size-16 shrink-0 [&_svg]:size-6" />
            <div className="min-w-0 pt-1">
              <p className="text-14 font-semibold text-fg">{text.title}</p>
              {text.hint ? <p className="mt-1 text-13 text-muted">{text.hint}</p> : null}
              <p className="mt-2 truncate text-12 text-subtle">{item.title}</p>
            </div>
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-10 border border-line bg-sunken p-3 text-12">
            <dt className="text-subtle">{t.details.code}</dt>
            <dd className="selectable font-mono text-fg">{err?.code ?? 'unknown'}</dd>
            <dt className="text-subtle">{t.details.message}</dt>
            <dd className="selectable break-words font-mono text-fg">{err?.message || '—'}</dd>
          </dl>
          <div>
            <p className="mb-1.5 text-12 font-semibold text-muted">{t.details.log}</p>
            <pre className="selectable max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-10 border border-line bg-sunken p-3 font-mono text-11 leading-[17px] text-muted">
              {err?.detail || t.details.noDetail}
            </pre>
          </div>
        </div>
      ) : null}
    </Dialog>
  )
}

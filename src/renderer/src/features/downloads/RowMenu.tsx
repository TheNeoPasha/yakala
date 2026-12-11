import { Copy, ExternalLink, FolderOpen, Info, ListX, Pause, Play, RotateCw, Trash, X } from 'lucide-react'
import type { ReactElement } from 'react'
import { MenuItem, MenuSeparator } from '../../components/ui/Menu'
import { useFmt, useT } from '../../i18n/useT'
import { can } from '../../lib/items'
import type { DownloadItem } from '../../../../shared/types'
import { actions } from '../../state/actions'
import { getItem } from '../../state/data'
import { ui, useUi } from '../../state/ui'

/** The row itself, or the whole selection when the row is part of a multi-selection. */
export function menuTargetIds(id: string): string[] {
  const sel = useUi.getState().selection
  return sel.has(id) && sel.size > 1 ? [...sel] : [id]
}

/**
 * Menu entries for one row, or for the whole selection when the row is part of a
 * multi-selection. Shared by the ⋯ button and the right-click context menu.
 */
export function RowMenuItems({ item }: { item: DownloadItem }): ReactElement {
  const t = useT()
  const fmt = useFmt()
  const ids = menuTargetIds(item.id)
  const targets = ids.length > 1 ? ids.map((id) => getItem(id)).filter((x): x is DownloadItem => !!x) : [item]
  const multi = targets.length > 1
  const n = (label: string, count: number): string => (multi && count > 0 ? `${label} (${fmt.number(count)})` : label)

  const pausable = targets.filter(can.pause).map((i) => i.id)
  const resumable = targets.filter(can.resume).map((i) => i.id)
  const retryable = targets.filter(can.retry).map((i) => i.id)
  const cancelable = targets.filter(can.cancel).map((i) => i.id)
  const deletable = targets.filter(can.deleteFile).map((i) => i.id)
  const all = targets.map((i) => i.id)
  const explained = !multi && can.explain(item)

  return (
    <>
      {!multi ? (
        <>
          {can.open(item) ? (
            <MenuItem icon={<ExternalLink />} shortcut="Enter" onSelect={() => void actions.openFile(item.id)}>
              {t.row.openFile}
            </MenuItem>
          ) : null}
          {can.showInFolder(item) ? (
            <MenuItem icon={<FolderOpen />} onSelect={() => void actions.showInFolder(item.id)}>
              {t.row.showInFolder}
            </MenuItem>
          ) : null}
          <MenuItem icon={<Copy />} onSelect={() => void actions.copyLink(item.id)}>
            {t.row.copyLink}
          </MenuItem>
          <MenuSeparator />
        </>
      ) : null}
      {pausable.length ? (
        <MenuItem icon={<Pause />} shortcut={multi ? undefined : 'Space'} onSelect={() => void actions.pause(pausable)}>
          {n(t.row.pause, pausable.length)}
        </MenuItem>
      ) : null}
      {resumable.length ? (
        <MenuItem icon={<Play />} shortcut={multi ? undefined : 'Space'} onSelect={() => void actions.resume(resumable)}>
          {n(t.row.resume, resumable.length)}
        </MenuItem>
      ) : null}
      {retryable.length ? (
        <MenuItem icon={<RotateCw />} onSelect={() => void actions.retry(retryable)}>
          {n(t.row.retry, retryable.length)}
        </MenuItem>
      ) : null}
      {!multi && item.status === 'completed' && item.fileMissing ? (
        <MenuItem icon={<RotateCw />} onSelect={() => void actions.redownload(item.id)}>
          {t.row.redownload}
        </MenuItem>
      ) : null}
      {explained ? (
        <MenuItem icon={<Info />} onSelect={() => ui.showDetails(item.id)}>
          {t.row.details}
        </MenuItem>
      ) : null}
      {cancelable.length ? (
        <MenuItem icon={<X />} onSelect={() => void actions.cancel(cancelable)}>
          {n(t.row.cancel, cancelable.length)}
        </MenuItem>
      ) : null}
      {pausable.length || resumable.length || retryable.length || cancelable.length || (!multi && item.fileMissing) || explained ? (
        <MenuSeparator />
      ) : null}
      <MenuItem icon={<ListX />} shortcut={multi ? undefined : 'Del'} onSelect={() => actions.requestRemove(all)}>
        {n(t.row.removeFromList, all.length)}
      </MenuItem>
      {deletable.length ? (
        <MenuItem icon={<Trash />} danger shortcut={multi ? undefined : 'Shift+Del'} onSelect={() => actions.requestDeleteFiles(deletable)}>
          {n(t.row.deleteWithFile, deletable.length)}
        </MenuItem>
      ) : null}
    </>
  )
}

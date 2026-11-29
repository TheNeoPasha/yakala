import { ArrowDownToLine, CircleExclamationPoint, RotateCcw, Zap } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type { FileInfo } from '../../../../shared/types'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { DialogBody, DialogFooter } from '../../components/ui/Dialog'
import { Tooltip } from '../../components/ui/Tooltip'
import { Thumbnail } from '../../components/Thumbnail'
import { useFmt, useT } from '../../i18n/useT'
import { cn } from '../../lib/cn'
import { cleanFileBaseName, hasForbiddenFileChars, splitFileName } from '../../lib/text'
import { actions } from '../../state/actions'
import { useData } from '../../state/data'
import type { ViewProps } from './AddDialog'
import { DestinationRow } from './parts'
import { buildFileRequest, fileSite } from './requests'

export function FileView({ file, ctx, submitRef, onDone }: ViewProps & { file: FileInfo }): ReactElement {
  const t = useT()
  const fmt = useFmt()
  const connections = useData((s) => s.settings.connections)
  const [origBase, ext] = useMemo(() => splitFileName(file.filename || 'download'), [file.filename])
  const [name, setName] = useState(origBase)
  const [outputDir, setOutputDir] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const forbidden = hasForbiddenFileChars(name)
  const empty = !cleanFileBaseName(name)
  const invalid = forbidden || empty

  const submit = async (): Promise<void> => {
    if (invalid || busyRef.current) return
    busyRef.current = true
    setBusy(true)
    const built = buildFileRequest(file, cleanFileBaseName(name), ext, origBase, { ...ctx, outputDir })
    const ok = await actions.submit([built.request])
    busyRef.current = false
    setBusy(false)
    if (ok) onDone()
  }

  useLayoutEffect(() => {
    submitRef.current = () => void submit()
  })

  return (
    <>
      <DialogBody>
        <div className="flex gap-4">
          <Thumbnail seed={file.filename} type="file" ext={ext} className="w-[176px]" rounded="rounded-14" />
          <div className="min-w-0 flex-1 py-0.5">
            <label className="text-11 font-medium text-subtle" htmlFor="yk-file-name">
              {t.add.file.name}
            </label>
            <div
              className={cn(
                'mt-1 flex h-10 items-center rounded-10 border bg-sunken transition-[border-color,box-shadow] focus-within:shadow-[0_0_0_3px_rgb(117_71_255/0.16)] light:bg-card',
                invalid ? 'border-danger/60' : 'border-line focus-within:border-brand/60 light:border-line-strong'
              )}
            >
              <input
                id="yk-file-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                spellCheck={false}
                autoComplete="off"
                data-enter-submits
                aria-invalid={invalid || undefined}
                className="h-full min-w-0 flex-1 bg-transparent px-3 text-14 text-fg outline-none"
              />
              {ext ? (
                <span className="mr-1 shrink-0 rounded-8 bg-raised px-2 py-1 text-12 font-semibold text-muted">.{ext}</span>
              ) : null}
            </div>
            {invalid ? (
              <p className="mt-1.5 flex items-center gap-1.5 text-12 text-danger-fg">
                <CircleExclamationPoint className="size-3.5 shrink-0" />
                {forbidden ? t.add.file.invalidChars : t.add.file.emptyName}
              </p>
            ) : null}
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <Badge tone="strong" size="sm" className="tabular">
                {file.size ? fmt.bytes(file.size) : t.add.sizeUnknown}
              </Badge>
              {file.resumable ? (
                <>
                  <Badge tone="brand" size="sm">
                    <Zap />
                    {t.add.file.accelerated(connections)}
                  </Badge>
                  <Badge tone="success" size="sm">
                    <RotateCcw />
                    {t.add.file.resumable}
                  </Badge>
                </>
              ) : (
                <Tooltip content={t.add.file.notResumableTip}>
                  <span className="inline-flex">
                    <Badge tone="warning" size="sm">
                      <CircleExclamationPoint />
                      {t.add.file.notResumable}
                    </Badge>
                  </span>
                </Tooltip>
              )}
              <span className="ml-1 truncate text-12 text-subtle">{fileSite(file)}</span>
            </div>
          </div>
        </div>
        <DestinationRow value={outputDir} onChange={setOutputDir} />
      </DialogBody>
      <DialogFooter>
        <div className="flex-1" />
        <Button variant="ghost" onClick={onDone}>
          {t.common.cancel}
        </Button>
        <Button variant="primary" icon={<ArrowDownToLine className="size-4" />} loading={busy} disabled={invalid} onClick={() => void submit()} autoFocus>
          {t.add.download}
        </Button>
      </DialogFooter>
    </>
  )
}

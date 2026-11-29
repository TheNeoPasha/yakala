/** Building blocks shared by the Add dialog views. */
import { FolderOpen, Radio } from 'lucide-react'
import { useState, type ReactElement, type ReactNode } from 'react'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Thumbnail } from '../../components/Thumbnail'
import { useFmt, useT } from '../../i18n/useT'
import { cn } from '../../lib/cn'
import type { ItemType } from '../../lib/items'
import { shortenPath } from '../../lib/text'
import { actions } from '../../state/actions'
import { useData } from '../../state/data'

export function MediaHeader({
  thumbnail,
  title,
  site,
  uploader,
  duration,
  isLive,
  type = 'video',
  ext,
  extra
}: {
  thumbnail?: string
  title: string
  site?: string
  uploader?: string
  duration?: number
  isLive?: boolean
  type?: ItemType
  ext?: string
  extra?: ReactNode
}): ReactElement {
  const t = useT()
  const fmt = useFmt()
  const meta = [site, uploader, duration ? fmt.duration(duration) : undefined].filter(Boolean)
  return (
    <div className="flex gap-4">
      <Thumbnail src={thumbnail} seed={site || title} duration={duration} type={type} ext={ext} className="w-[176px]" rounded="rounded-14" />
      <div className="min-w-0 flex-1 py-0.5">
        <h3 className="selectable line-clamp-2 text-16 font-semibold leading-[22px] tracking-[-0.01em] text-fg" title={title}>
          {title}
        </h3>
        {meta.length ? (
          <p className="mt-1.5 flex min-w-0 items-center gap-1.5 text-13 text-muted">
            {meta.map((m, i) => (
              <span key={i} className={cn('flex min-w-0 items-center gap-1.5', i === 0 ? 'shrink-0' : 'truncate')}>
                {i > 0 ? (
                  <span aria-hidden className="text-subtle">
                    ·
                  </span>
                ) : null}
                <span className="truncate">{m}</span>
              </span>
            ))}
          </p>
        ) : null}
        {isLive ? (
          <Badge tone="danger" size="sm" className="mt-2">
            <Radio />
            {t.add.live}
          </Badge>
        ) : null}
        {extra}
      </div>
    </div>
  )
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }): ReactElement {
  return (
    <div className="mb-2.5 mt-6 flex items-center justify-between gap-3">
      <h4 className="text-12 font-semibold tracking-[0.02em] text-muted">{children}</h4>
      {right}
    </div>
  )
}

/** "Kaydedilecek yer" row; `value` undefined → settings.downloadDir. */
export function DestinationRow({ value, onChange, hint }: { value?: string; onChange: (dir: string) => void; hint?: string }): ReactElement {
  const t = useT()
  const fallback = useData((s) => s.settings.downloadDir)
  const [busy, setBusy] = useState(false)
  const dir = value || fallback
  const choose = async (): Promise<void> => {
    setBusy(true)
    const picked = await actions.chooseDirectory(dir || undefined)
    setBusy(false)
    if (picked) onChange(picked)
  }
  return (
    <div className="mt-6 flex items-center gap-3 rounded-14 border border-line bg-sunken px-3.5 py-2.5">
      <span className="grid size-8 shrink-0 place-items-center rounded-10 bg-raised text-muted">
        <FolderOpen className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-11 font-medium text-subtle">{t.add.destination}</p>
        <p className="selectable truncate text-13 text-fg" title={dir}>
          {dir ? shortenPath(dir, 64) : '—'}
        </p>
        {hint ? <p className="truncate text-11 text-subtle">{hint}</p> : null}
      </div>
      <Button size="sm" variant="secondary" loading={busy} onClick={() => void choose()}>
        {t.common.change}
      </Button>
    </div>
  )
}

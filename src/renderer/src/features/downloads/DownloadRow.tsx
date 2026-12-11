import {
  ArrowDownToLine,
  Ban,
  Check,
  Clock,
  Ellipsis,
  ExternalLink,
  FolderOpen,
  Gem,
  Info,
  LoaderCircle,
  Pause,
  Play,
  Puzzle,
  RotateCw,
  Scissors,
  TriangleExclamationPoint,
  X
} from 'lucide-react'
import { memo, useState, type MouseEvent, type ReactElement, type ReactNode } from 'react'
import { clipLabel } from '../../../../shared/clip'
import type { DownloadItem } from '../../../../shared/types'
import { Badge } from '../../components/ui/Badge'
import { IconButton } from '../../components/ui/Button'
import { Menu, MenuContent, MenuTrigger } from '../../components/ui/Menu'
import { ProgressBar } from '../../components/ui/ProgressBar'
import { Tooltip } from '../../components/ui/Tooltip'
import { PlayOverlay, Thumbnail } from '../../components/Thumbnail'
import { useNow } from '../../hooks/useEnvironment'
import { errorText } from '../../i18n'
import { useFmt, useT } from '../../i18n/useT'
import { cn } from '../../lib/cn'
import type { Formatter } from '../../lib/format'
import {
  can,
  derivedCodec,
  displayTitle,
  isLossless,
  isRetryable,
  itemExt,
  itemSite,
  itemSize,
  itemType,
  browserPageFor,
  lackedPieces,
  needsBrowserSession,
  primaryAction,
  showsQualityBadge,
  upperToken
} from '../../lib/items'
import type { Dict } from '../../i18n'
import { actions } from '../../state/actions'
import { useData } from '../../state/data'
import { useQualityDetails } from '../../state/qualityDetails'
import { ui } from '../../state/ui'
import { RowMenuItems } from './RowMenu'

export const ROW_HEIGHT = 84
export const ROW_GAP = 6
export const ROW_STRIDE = ROW_HEIGHT + ROW_GAP

function Sep(): ReactElement {
  // Decorative: screen readers should not announce "nokta" between every detail.
  return (
    <span aria-hidden className="shrink-0 text-subtle/70">
      ·
    </span>
  )
}

/** "4K" chips get the brand colour, HD a stronger neutral, the rest stay quiet. */
export function QualityChip({ label, className }: { label: string; className?: string }): ReactElement {
  const top = /^(8K|4K|2160|4320)/i.test(label)
  const hd = /^(1440|1080)/.test(label)
  return (
    <span
      className={cn(
        'inline-flex h-[18px] shrink-0 items-center rounded-[5px] px-1.5 text-11 font-bold tracking-[0.01em] tabular',
        top ? 'bg-brand text-white' : hd ? 'bg-[color-mix(in_oklab,var(--yk-fg)_11%,transparent)] text-fg' : 'bg-[color-mix(in_oklab,var(--yk-fg)_7%,transparent)] text-muted',
        className
      )}
    >
      {label}
    </span>
  )
}

function sizeText(item: DownloadItem, fmt: Formatter): string {
  const p = item.progress
  const total = p.totalBytes ?? item.request.expectedSize
  const approx = p.totalBytes ? !!p.totalApprox : true
  if (p.downloadedBytes > 0 && total) return `${fmt.bytes(p.downloadedBytes)} / ${fmt.bytes(total, { approx })}`
  if (p.downloadedBytes > 0) return fmt.bytes(p.downloadedBytes)
  return total ? fmt.bytes(total, { approx }) : ''
}

interface StatusModel {
  bar?: { value?: number; tone: 'brand' | 'paused'; active: boolean }
  icon?: ReactNode
  tone: 'muted' | 'success' | 'danger' | 'warning' | 'brand'
  /** Emphasised first part (e.g. "%45"). */
  lead?: string
  parts: string[]
  /** What the first part means: its tooltip, and read with the row (the menu has it too, for the keyboard). */
  tip?: string
  right?: string
  error?: boolean
}

function statusModel(item: DownloadItem, t: Dict, fmt: Formatter, now: number): StatusModel {
  const p = item.progress
  const pct = p.percent !== undefined ? fmt.percent(p.percent) : undefined
  switch (item.status) {
    case 'probing':
      return { bar: { tone: 'brand', active: true }, tone: 'brand', parts: [t.row.probing] }
    case 'queued':
      return { icon: <Clock />, tone: 'muted', parts: [t.row.queued, sizeText(item, fmt)].filter(Boolean) }
    case 'downloading': {
      const parts: string[] = []
      let lead = pct
      if (p.partCount && p.partCount > 1 && p.partIndex) {
        parts.push(p.stage === 'audio' ? t.row.audio(p.partIndex, p.partCount) : t.row.video(p.partIndex, p.partCount))
      } else if (!p.downloadedBytes && !p.percent) {
        lead = undefined
        parts.push(t.row.starting)
      } else if (p.restarted) parts.push(t.row.restarted)
      if (p.speed) parts.push(fmt.speed(p.speed))
      if (p.eta !== undefined && p.eta > 0) parts.push(t.row.remaining(fmt.eta(p.eta)))
      if (item.kind === 'file' && p.connections && p.connections > 1) parts.push(t.row.connections(p.connections))
      return { bar: { value: p.percent, tone: 'brand', active: true }, tone: 'brand', lead, parts, right: sizeText(item, fmt) }
    }
    case 'merging':
      return { bar: { tone: 'brand', active: true }, tone: 'brand', parts: [t.row.merging], right: sizeText(item, fmt) }
    case 'processing':
      return { bar: { tone: 'brand', active: true }, tone: 'brand', parts: [t.row.processing], right: sizeText(item, fmt) }
    case 'paused':
      return {
        bar: { value: p.percent ?? 0, tone: 'paused', active: false },
        tone: 'muted',
        icon: <Pause />,
        parts: [t.row.paused(pct ?? '')],
        right: sizeText(item, fmt)
      }
    case 'completed': {
      if (item.fileMissing) return { icon: <TriangleExclamationPoint />, tone: 'warning', parts: [t.row.fileMissing] }
      const details = [fmt.bytes(itemSize(item)), fmt.relative(item.completedAt ?? item.updatedAt, now)].filter((x) => x && x !== '—')
      const lacks = lackedPieces(item)
      if (lacks) {
        return { icon: <TriangleExclamationPoint />, tone: 'warning', parts: [t.row.missingPieces(lacks), ...details], tip: t.row.missingPiecesTip(lacks, !!item.request.clip) }
      }
      return {
        // A tiny pop when it just finished.
        icon: <Check strokeWidth={3} className={now - (item.completedAt ?? 0) < 4000 ? 'animate-pop-in' : undefined} />,
        tone: 'success',
        parts: [t.row.completed, ...details]
      }
    }
    case 'failed':
      return { icon: <TriangleExclamationPoint />, tone: 'danger', parts: [errorText(t, item.error?.code).title], error: true }
    case 'canceled':
      return { icon: <Ban />, tone: 'muted', parts: [t.row.canceled] }
  }
}

const toneText: Record<StatusModel['tone'], string> = {
  muted: 'text-muted',
  brand: 'text-muted',
  success: 'text-success-fg',
  danger: 'text-danger-fg',
  warning: 'text-warning-fg'
}

function StatusLine({ item }: { item: DownloadItem }): ReactElement {
  const t = useT()
  const fmt = useFmt()
  const now = useNow()
  const connected = useData((s) => s.extension.connected)
  const m = statusModel(item, t, fmt, now)
  // Sign-in / age-gated: offer the extension (browser session) instead of a retry that fails again.
  const sessionFix = m.error && needsBrowserSession(item.error?.code)
  // An expired link or an "are you human" check: the page in the browser is the way on.
  const page = m.error ? browserPageFor(item.error?.code, item.request.url, item.request.pageUrl) : undefined
  return (
    <>
      {m.bar ? <ProgressBar value={m.bar.value} tone={m.bar.tone} active={m.bar.active} size="sm" className="mt-2" label={m.parts[0]} /> : null}
      <div
        className={cn(
          'flex min-w-0 items-center gap-1.5 text-12 tabular',
          m.bar ? 'mt-1.5' : 'mt-1',
          // Too narrow for all of it: size and time go (to a second line, which is not seen), not what it says.
          m.tip && 'h-[1lh] flex-wrap overflow-hidden',
          toneText[m.tone]
        )}
      >
        {m.icon ? <span className="flex shrink-0 [&_svg]:size-3.5">{m.icon}</span> : null}
        {m.lead ? <span className="shrink-0 font-semibold text-fg">{m.lead}</span> : null}
        {m.parts.map((part, i) => (
          <span key={i} className={cn('flex min-w-0 items-center gap-1.5', i === 0 ? 'truncate' : 'shrink-0', i === 0 && m.tip && 'max-w-[calc(100%-20px)]')}>
            {i > 0 || m.lead ? <Sep /> : null}
            <Tooltip content={i === 0 && m.tip}>
              <span className={cn(i === 0 && 'truncate', i === 0 && m.error && 'font-medium')}>{part}</span>
            </Tooltip>
            {i === 0 && m.tip ? <span className="sr-only">. {m.tip}</span> : null}
          </span>
        ))}
        {m.error ? (
          <span className="flex shrink-0 items-center gap-1 pl-1">
            {sessionFix ? (
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.stopPropagation()
                  actions.downloadWithExtension(item.request.pageUrl || item.request.url)
                }}
                className="inline-flex items-center gap-1 rounded-6 px-1.5 py-0.5 font-semibold text-brand-fg transition-colors hover:bg-raised"
              >
                {connected ? <ExternalLink className="size-3" /> : <Puzzle className="size-3" />}
                {connected ? t.add.error.openInBrowser : t.add.error.installExtension}
              </button>
            ) : page ? (
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.stopPropagation()
                  void actions.openExternal(page)
                }}
                className="inline-flex items-center gap-1 rounded-6 px-1.5 py-0.5 font-semibold text-brand-fg transition-colors hover:bg-raised"
              >
                <ExternalLink className="size-3" />
                {t.add.error.openInBrowser}
              </button>
            ) : isRetryable(item) ? (
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.stopPropagation()
                  void actions.retry([item.id])
                }}
                className="rounded-6 px-1.5 py-0.5 font-semibold text-fg transition-colors hover:bg-raised"
              >
                {t.common.retry}
              </button>
            ) : null}
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.stopPropagation()
                ui.showDetails(item.id)
              }}
              className="rounded-6 px-1.5 py-0.5 font-medium text-muted transition-colors hover:bg-raised hover:text-fg"
            >
              {t.common.details}
            </button>
          </span>
        ) : null}
        {m.right ? <span className="ml-auto shrink-0 pl-2 text-muted">{m.right}</span> : null}
      </div>
    </>
  )
}

function MetaLine({ item }: { item: DownloadItem }): ReactElement {
  const t = useT()
  const cachedDetail = useQualityDetails((s) => s.map.get(item.id))
  // The main process now carries the codec line on the item; the local cache covers older items.
  const detail = item.qualityDetail ?? item.request.qualityDetail ?? cachedDetail
  const ext = upperToken(itemExt(item))
  const site = itemSite(item)
  const label = item.qualityLabel ?? ''
  const same = (a: string | undefined, b: string | undefined): boolean => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase()
  // Avoid "MP3 · MP3 · MP3": hide codec / container when they repeat the chip.
  const rawCodec = detail ?? derivedCodec(item)
  const codec = rawCodec && !same(rawCodec, label) && !same(rawCodec, ext) ? rawCodec : undefined
  const showExt = !!ext && !same(ext, label)
  return (
    <div className="flex min-w-0 items-center gap-1.5 text-12 text-muted">
      {site ? <span className="min-w-0 truncate">{site}</span> : null}
      {item.qualityLabel ? (
        <>
          {site ? <Sep /> : null}
          <QualityChip label={item.qualityLabel} />
        </>
      ) : null}
      {item.request.clip ? (
        <Tooltip content={item.request.clip.chapter ?? t.row.clipTip} className="[overflow-wrap:anywhere]">
          <span className="inline-flex h-[18px] shrink-0 items-center gap-1 rounded-[5px] bg-brand/14 px-1.5 text-11 font-semibold text-brand-fg tabular">
            <Scissors className="size-3" />
            {clipLabel(item.request.clip, item.request.duration)}
          </span>
        </Tooltip>
      ) : null}
      {codec ? (
        <>
          <Sep />
          <span className="shrink-0 whitespace-nowrap">{codec}</span>
        </>
      ) : null}
      {showExt ? (
        <>
          <Sep />
          <span className="shrink-0 tracking-[0.02em]">{ext}</span>
        </>
      ) : null}
      {!showsQualityBadge(item) ? null : isLossless(item) ? (
        <Tooltip content={t.row.losslessTip}>
          <span className="ml-1 flex shrink-0">
            <Badge tone="success">
              <Gem />
              {t.row.lossless}
            </Badge>
          </span>
        </Tooltip>
      ) : (
        <Tooltip content={t.row.convertedTip}>
          <span className="ml-1 flex shrink-0">
            <Badge tone="warning">{item.status === 'completed' ? t.row.convertedDone : t.row.converted}</Badge>
          </span>
        </Tooltip>
      )}
    </div>
  )
}

function PrimaryButton({ item }: { item: DownloadItem }): ReactElement | null {
  const t = useT()
  const action = primaryAction(item)
  const stop = (e: MouseEvent): void => e.stopPropagation()
  const common = { size: 'md' as const, variant: 'secondary' as const, tabIndex: -1, onMouseDown: stop, className: 'rounded-full' }
  switch (action) {
    case 'pause':
      return <IconButton {...common} label={t.row.pause} shortcut="Space" icon={<Pause />} onClick={() => void actions.pause([item.id])} />
    case 'resume':
      return (
        <IconButton {...common} label={t.row.resume} shortcut="Space" icon={<Play className="ml-0.5" />} onClick={() => void actions.resume([item.id])} />
      )
    case 'retry':
      return <IconButton {...common} label={t.row.retry} icon={<RotateCw />} onClick={() => void actions.retry([item.id])} />
    case 'open':
      return (
        <IconButton {...common} label={t.row.openFile} shortcut="Enter" icon={<ExternalLink />} onClick={() => void actions.openFile(item.id)} />
      )
    case 'redownload':
      return <IconButton {...common} label={t.row.redownload} icon={<ArrowDownToLine />} onClick={() => void actions.redownload(item.id)} />
    case 'details':
      return <IconButton {...common} label={t.row.details} icon={<Info />} onClick={() => ui.showDetails(item.id)} />
    case 'busy':
      // Merging / post-processing: nothing to press, but keep the slot so rows stay aligned.
      return (
        <span className="grid size-8 place-items-center rounded-full border border-line text-brand-fg" aria-hidden>
          <LoaderCircle className="size-4 animate-spin" />
        </span>
      )
  }
}

export interface DownloadRowProps {
  item: DownloadItem
  top: number
  index: number
  selected: boolean
  cursor: boolean
  fresh?: boolean
  ghost?: boolean
  instant?: boolean
  onSelect?: (e: MouseEvent, id: string) => void
  onContextMenu?: (e: MouseEvent, id: string) => void
}

export const DownloadRow = memo(function DownloadRow({
  item,
  top,
  index,
  selected,
  cursor,
  fresh,
  ghost,
  instant,
  onSelect,
  onContextMenu
}: DownloadRowProps): ReactElement {
  const t = useT()
  const [menuOpen, setMenuOpen] = useState(false)
  const type = itemType(item)
  const openable = can.open(item)
  const stop = (e: MouseEvent): void => e.stopPropagation()
  const showActions = selected || cursor || menuOpen

  return (
    <div
      id={`row-${item.id}`}
      role="row"
      aria-selected={selected}
      aria-rowindex={index + 1}
      data-status={item.status}
      onMouseDown={ghost ? undefined : (e) => onSelect?.(e, item.id)}
      onDoubleClick={ghost ? undefined : () => openable && void actions.openFile(item.id)}
      onContextMenu={ghost ? undefined : (e) => onContextMenu?.(e, item.id)}
      style={{ transform: `translateY(${top}px)`, height: ROW_HEIGHT }}
      className={cn(
        'group/row absolute inset-x-0 top-0 flex items-center gap-3.5 rounded-14 border pl-2 pr-3',
        instant ? 'transition-none' : 'transition-[transform,background-color,border-color,box-shadow] duration-200 ease-out-soft',
        selected
          ? 'border-brand/35 bg-[color-mix(in_oklab,var(--yk-card),var(--yk-brand)_9%)] [--row-bg:color-mix(in_oklab,var(--yk-card),var(--yk-brand)_9%)]'
          : 'border-line bg-card [--row-bg:var(--yk-card)] hover:bg-raised hover:[--row-bg:var(--yk-raised)] light:shadow-card light:hover:bg-[#fafafc] light:hover:[--row-bg:#fafafc]',
        cursor && 'group-focus-visible/grid:shadow-[0_0_0_2px_var(--yk-focus)]',
        fresh && 'animate-row-in',
        ghost && 'pointer-events-none z-0 animate-ghost-out'
      )}
    >
      <div role="gridcell" className="flex min-w-0 flex-1 items-center gap-3.5">
        {/* One picture for every state: a second one for the finished row would load it anew and flash when a download ends. */}
        <div className="group/thumb relative shrink-0 rounded-10">
          <Thumbnail
            src={item.thumbnail}
            seed={itemSite(item) || item.title}
            duration={item.duration}
            type={type}
            ext={itemExt(item)}
            className={cn('w-[120px]', (item.status === 'failed' || item.status === 'canceled' || item.fileMissing) && 'opacity-60 saturate-50')}
            overlay={openable ? <PlayOverlay /> : undefined}
          />
          {openable ? (
            <Tooltip content={t.row.openFile} delay={500}>
              <button
                type="button"
                tabIndex={-1}
                onMouseDown={stop}
                onClick={() => void actions.openFile(item.id)}
                aria-label={t.row.openFile}
                className="absolute inset-0 rounded-10"
              />
            </Tooltip>
          ) : null}
        </div>

        <div className="min-w-0 flex-1">
          <Tooltip content={displayTitle(item)} delay={800} align="start">
            <p className={cn('truncate text-14 font-medium', item.status === 'canceled' || item.status === 'probing' ? 'text-muted' : 'text-fg')}>
              {displayTitle(item)}
            </p>
          </Tooltip>
          <div className="mt-0.5">
            <MetaLine item={item} />
          </div>
          <StatusLine item={item} />
        </div>
      </div>

      <div role="gridcell" className="relative flex shrink-0 items-center gap-1">
        <div
          className={cn(
            'absolute right-full top-1/2 flex -translate-y-1/2 items-center gap-1 pl-6 pr-1',
            'bg-[linear-gradient(90deg,transparent,var(--row-bg)_22px)] transition-opacity duration-150',
            showActions ? 'opacity-100' : 'pointer-events-none opacity-0 group-hover/row:pointer-events-auto group-hover/row:opacity-100'
          )}
        >
          {can.cancel(item) ? (
            <IconButton label={t.row.cancel} size="md" tabIndex={-1} icon={<X />} onMouseDown={stop} onClick={() => void actions.cancel([item.id])} />
          ) : can.showInFolder(item) && item.status === 'completed' ? (
            <IconButton label={t.row.showInFolder} size="md" tabIndex={-1} icon={<FolderOpen />} onMouseDown={stop} onClick={() => void actions.showInFolder(item.id)} />
          ) : null}
          <Menu open={menuOpen} onOpenChange={setMenuOpen}>
            <Tooltip content={t.row.more} disabled={menuOpen}>
              <MenuTrigger asChild>
                <IconButton label={t.row.more} noTooltip size="md" tabIndex={-1} icon={<Ellipsis />} onMouseDown={stop} />
              </MenuTrigger>
            </Tooltip>
            <MenuContent>
              <RowMenuItems item={item} />
            </MenuContent>
          </Menu>
        </div>
        <PrimaryButton item={item} />
      </div>
    </div>
  )
})

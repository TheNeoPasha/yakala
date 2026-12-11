import {
  ArrowDownToLine,
  AudioLines,
  CircleCheck,
  CircleExclamationPoint,
  Clapperboard,
  File,
  Inbox,
  Puzzle,
  Settings
} from 'lucide-react'
import { useId, type ReactElement, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Logo, Wordmark } from '../../components/Logo'
import { ProgressBar } from '../../components/ui/ProgressBar'
import { Tooltip } from '../../components/ui/Tooltip'
import { Kbd } from '../../components/ui/Kbd'
import { useFmt, useT } from '../../i18n/useT'
import { useNow } from '../../hooks/useEnvironment'
import { cn } from '../../lib/cn'
import { computeCounts, type NavFilter } from '../../lib/items'
import { useData } from '../../state/data'
import { ui, useUi } from '../../state/ui'

const ICONS: Record<NavFilter, ReactElement> = {
  all: <Inbox />,
  active: <ArrowDownToLine />,
  completed: <CircleCheck />,
  problems: <CircleExclamationPoint />,
  video: <Clapperboard />,
  audio: <AudioLines />,
  file: <File />
}

function useCounts(): ReturnType<typeof computeCounts> {
  return useData(useShallow((s) => computeCounts(s.items.values())))
}

interface NavItemProps {
  icon: ReactNode
  label: string
  count?: number
  active: boolean
  compact: boolean
  tone?: 'brand' | 'danger'
  shortcut?: string
  onClick: () => void
}

function NavItem({ icon, label, count, active, compact, tone, shortcut, onClick }: NavItemProps): ReactElement {
  const fmt = useFmt()
  const showCount = count !== undefined && count > 0
  // "2.000" in Turkish, "2,000" in English (a list of a few thousand downloads is normal).
  const shownCount = showCount ? fmt.number(count) : ''
  const btn = (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      // "Tümü, 30" instead of the concatenated "Tümü30"; the visual shortcut hint is not part of the name.
      aria-label={showCount ? `${label}, ${shownCount}` : label}
      aria-keyshortcuts={shortcut === 'Ctrl+,' ? 'Control+Comma' : undefined}
      className={cn(
        'group relative flex h-8 w-full items-center gap-2.5 rounded-8 text-13 font-medium transition-colors duration-150',
        compact ? 'justify-center px-0' : 'px-2.5',
        active ? 'bg-raised text-fg light:bg-[color-mix(in_oklab,var(--yk-brand)_9%,white)]' : 'text-muted hover:bg-raised/70 hover:text-fg',
        '[&_svg]:size-4 [&_svg]:shrink-0'
      )}
    >
      {active && !compact ? <span className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-brand" /> : null}
      <span className={cn('transition-colors', active ? 'text-brand-fg' : 'text-subtle group-hover:text-muted')}>{icon}</span>
      {compact ? null : <span className="min-w-0 flex-1 truncate text-left">{label}</span>}
      {showCount && !compact ? (
        <span
          className={cn(
            'min-w-5 rounded-full px-1.5 text-center text-11 font-semibold leading-[18px] tabular',
            tone === 'brand' && 'bg-brand/16 text-brand-fg',
            tone === 'danger' && 'bg-danger/14 text-danger-fg',
            !tone && 'text-subtle'
          )}
        >
          {shownCount}
        </span>
      ) : null}
      {showCount && compact && tone ? (
        <span
          className={cn(
            'absolute right-1.5 top-1 min-w-4 rounded-full px-1 text-center text-[10px] font-bold leading-4 text-white tabular',
            tone === 'brand' ? 'bg-brand' : 'bg-danger'
          )}
        >
          {count > 99 ? '99+' : count}
        </span>
      ) : null}
      {shortcut && !compact ? (
        <Kbd className="opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
          {shortcut}
        </Kbd>
      ) : null}
    </button>
  )
  return compact ? (
    <Tooltip content={showCount ? `${label} · ${shownCount}` : label} side="right" shortcut={shortcut}>
      {btn}
    </Tooltip>
  ) : (
    btn
  )
}

function SectionLabel({ children, compact }: { children: ReactNode; compact: boolean }): ReactElement {
  if (compact) return <div className="mx-auto my-2 h-px w-6 bg-line" />
  return <div className="px-2.5 pb-1 pt-4 text-11 font-semibold tracking-[0.04em] text-subtle">{children}</div>
}

function ActiveSummary({ compact }: { compact: boolean }): ReactElement | null {
  const t = useT()
  const fmt = useFmt()
  const stats = useData((s) => s.stats)
  const running = stats.active
  if (!running && !stats.queued) return null
  const text = running
    ? stats.speed > 0
      ? t.sidebar.activeSummary(running, fmt.speed(stats.speed))
      : t.sidebar.activeCount(running)
    : t.sidebar.queuedSummary(stats.queued)
  const open = (): void => ui.setFilter('active')
  if (compact) {
    return (
      <Tooltip content={text} side="right">
        <button type="button" onClick={open} aria-label={text} className="mx-auto mb-2 grid size-9 place-items-center rounded-10 bg-brand/14 text-brand-fg">
          <ArrowDownToLine className="size-4 animate-pulse" />
        </button>
      </Tooltip>
    )
  }
  return (
    <button
      type="button"
      onClick={open}
      className="mb-2 w-full rounded-10 border border-line bg-card px-3 py-2.5 text-left shadow-card transition-colors hover:border-line-strong"
    >
      <div className="flex items-center gap-2 text-12 font-semibold text-fg">
        <span className="relative flex size-2">
          {running ? <span className="absolute inset-0 animate-ping rounded-full bg-brand/60" /> : null}
          <span className={cn('relative size-2 rounded-full', running ? 'bg-brand' : 'bg-subtle')} />
        </span>
        <span className="truncate tabular">{text}</span>
      </div>
      {running ? <ProgressBar value={stats.percent} size="xs" active className="mt-2" label={text} /> : null}
    </button>
  )
}

function ExtensionCard({ compact }: { compact: boolean }): ReactElement {
  const t = useT()
  const ext = useData((s) => s.extension)
  const view = useUi((s) => s.view)
  const hintId = useId()
  const open = (): void => ui.setView('extension')
  if (compact) {
    return (
      <Tooltip content={ext.connected ? t.sidebar.extConnected : t.sidebar.extInstall} side="right">
        <button
          type="button"
          onClick={open}
          aria-label={ext.connected ? t.sidebar.extConnected : t.sidebar.extInstall}
          className={cn(
            'relative mx-auto mb-1 grid size-9 place-items-center rounded-10 transition-colors hover:bg-raised',
            view === 'extension' ? 'bg-raised text-fg' : 'text-muted'
          )}
        >
          <Puzzle className="size-4" />
          <span className={cn('absolute right-1.5 top-1.5 size-2 rounded-full ring-2 ring-sidebar', ext.connected ? 'bg-success' : 'bg-subtle')} />
        </button>
      </Tooltip>
    )
  }
  if (ext.connected) {
    return (
      <button
        type="button"
        onClick={open}
        // "Eklenti bağlı, Chrome" rather than the run-together "Eklenti bağlıChrome".
        aria-label={ext.browser ? `${t.sidebar.extConnected}, ${ext.browser}` : t.sidebar.extConnected}
        className={cn(
          'mb-1 flex h-9 w-full items-center gap-2.5 rounded-10 px-2.5 text-left text-13 font-medium transition-colors hover:bg-raised',
          view === 'extension' ? 'bg-raised text-fg' : 'text-muted'
        )}
      >
        <span className="size-2 shrink-0 rounded-full bg-success animate-pulse-dot" />
        <span className="min-w-0 flex-1 truncate">{t.sidebar.extConnected}</span>
        {ext.browser ? <span className="truncate text-11 text-subtle">{ext.browser}</span> : null}
      </button>
    )
  }
  return (
    <button
      type="button"
      onClick={open}
      // Name "Eklentiyi kur", the hint as its description (the content alone read as one run-on word).
      aria-label={t.sidebar.extInstall}
      aria-describedby={hintId}
      className={cn(
        'group mb-2 flex w-full items-center gap-3 rounded-10 border border-dashed px-3 py-2.5 text-left transition-colors',
        view === 'extension' ? 'border-brand/50 bg-brand/8' : 'border-line-strong hover:border-brand/50 hover:bg-brand/5'
      )}
    >
      <span className="grid size-8 shrink-0 place-items-center rounded-8 bg-brand text-white shadow-brand">
        <Puzzle className="size-4" />
      </span>
      <span className="min-w-0">
        {/* Wraps rather than cuts off: in some languages ("Erweiterung installieren") it is longer than the card. */}
        <span className="block text-balance text-13 font-semibold text-fg">{t.sidebar.extInstall}</span>
        <span id={hintId} className="line-clamp-2 block text-11 leading-[14px] text-subtle">
          {t.sidebar.extInstallHint}
        </span>
      </span>
    </button>
  )
}

function EngineLine({ compact }: { compact: boolean }): ReactElement | null {
  const t = useT()
  const engine = useData((s) => s.engine)
  const now = useNow()
  if (!engine) return null
  const ytdlp = engine.components.find((c) => c.name === 'yt-dlp')
  const fresh = engine.lastUpdateCheck !== undefined && now - engine.lastUpdateCheck < 3 * 86400_000
  const state =
    engine.state === 'ready' ? (fresh ? t.sidebar.engine.upToDate : t.sidebar.engine.ready) : t.sidebar.engine[engine.state]
  const dot =
    engine.state === 'ready' ? 'bg-success' : engine.state === 'error' ? 'bg-danger' : 'bg-warning animate-pulse'
  const text = `yt-dlp ${ytdlp?.version ?? '—'} · ${state}`
  const open = (): void => ui.setView('settings', 'engine')
  if (compact) {
    return (
      <Tooltip content={text} side="right">
        <button type="button" onClick={open} aria-label={text} className="mx-auto grid size-6 place-items-center">
          <span className={cn('size-1.5 rounded-full', dot)} />
        </button>
      </Tooltip>
    )
  }
  return (
    <button
      type="button"
      onClick={open}
      className="flex w-full items-center gap-2 rounded-6 px-2.5 py-1 text-left text-11 text-subtle transition-colors hover:text-muted"
    >
      <span className={cn('size-1.5 shrink-0 rounded-full', dot)} />
      <span className="truncate tabular">{text}</span>
    </button>
  )
}

export function Sidebar({ compact }: { compact: boolean }): ReactElement {
  const t = useT()
  const counts = useCounts()
  const view = useUi((s) => s.view)
  const filter = useUi((s) => s.filter)
  const on = (f: NavFilter): boolean => view === 'downloads' && filter === f

  const item = (f: NavFilter, label: string, tone?: 'brand' | 'danger'): ReactElement => (
    <NavItem
      key={f}
      icon={ICONS[f]}
      label={label}
      count={counts[f]}
      tone={tone}
      active={on(f)}
      compact={compact}
      onClick={() => ui.setFilter(f)}
    />
  )

  return (
    <aside
      className={cn(
        'relative z-10 flex h-full shrink-0 flex-col border-r border-line bg-sidebar transition-[width] duration-200 ease-out-soft',
        compact ? 'w-[64px]' : 'w-[224px]'
      )}
    >
      <div className={cn('app-drag flex h-10 shrink-0 items-center gap-2', compact ? 'justify-center' : 'px-4')}>
        <Logo size={compact ? 24 : 22} />
        {compact ? null : <Wordmark />}
      </div>

      <nav className={cn('flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-none', compact ? 'px-3' : 'px-3')} aria-label={t.nav.section}>
        <SectionLabel compact={compact}>{t.nav.section}</SectionLabel>
        <div className="flex flex-col gap-0.5">
          {item('all', t.nav.all)}
          {item('active', t.nav.active, 'brand')}
          {item('completed', t.nav.completed)}
          {item('problems', t.nav.problems, 'danger')}
        </div>
        <SectionLabel compact={compact}>{t.nav.types}</SectionLabel>
        <div className="flex flex-col gap-0.5">
          {item('video', t.nav.video)}
          {item('audio', t.nav.audio)}
          {item('file', t.nav.file)}
        </div>
        <div className="min-h-4 flex-1" />
      </nav>

      <div className={cn('shrink-0 pb-3 pt-2', compact ? 'px-3' : 'px-3')}>
        <ActiveSummary compact={compact} />
        <ExtensionCard compact={compact} />
        <NavItem
          icon={<Settings />}
          label={t.nav.settings}
          active={view === 'settings'}
          compact={compact}
          shortcut="Ctrl+,"
          onClick={() => ui.setView('settings')}
        />
        <div className="mt-1">
          <EngineLine compact={compact} />
        </div>
      </div>
    </aside>
  )
}

import { AnimatePresence, MotionConfig, motion } from 'motion/react'
import { Component, useEffect, type ErrorInfo, type ReactElement, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Logo } from './components/Logo'
import { Button } from './components/ui/Button'
import { Toaster } from './components/ui/Toaster'
import { TooltipProvider } from './components/ui/Tooltip'
import { AddDialog } from './features/add/AddDialog'
import { ConfirmDialog, ErrorDetailsDialog, MissingPiecesDialog } from './features/downloads/Dialogs'
import { DownloadsView, useFilterTitle } from './features/downloads/DownloadsView'
import { ExtensionView } from './features/extension/ExtensionView'
import { PairDialog } from './features/extension/PairDialog'
import { Onboarding } from './features/onboarding/Onboarding'
import { SettingsView } from './features/settings/SettingsView'
import { DropOverlay } from './features/shell/DropOverlay'
import { EngineBanner } from './features/shell/EngineBanner'
import { Sidebar } from './features/shell/Sidebar'
import { TopBar } from './features/shell/TopBar'
import { useDropZone, useGlobalShortcuts } from './features/shell/useGlobalInput'
import { UpdateBanner } from './features/update/UpdateBanner'
import { UpdateDialogs } from './features/update/UpdateDialog'
import { useCompactLayout, useLangSync, useThemeSync } from './hooks/useEnvironment'
import { getT, useFmt, useT } from './i18n/useT'
import { useData } from './state/data'
import { useUi } from './state/ui'

/** Window title doubles as the taskbar label: "Yakala: 2 indirme · %45". */
function useDocumentTitle(): void {
  const t = useT()
  const fmt = useFmt()
  const { active, percent } = useData(useShallow((s) => ({ active: s.stats.active, percent: s.stats.percent })))
  useEffect(() => {
    document.title =
      active > 0
        ? `Yakala: ${percent !== undefined ? t.sidebar.activeSummary(active, fmt.percent(percent)) : t.sidebar.activeCount(active)}`
        : 'Yakala'
  }, [active, percent, t, fmt])
}

function Shell(): ReactElement {
  const t = useT()
  const theme = useThemeSync()
  useLangSync()
  useGlobalShortcuts()
  useDocumentTitle()
  const dragging = useDropZone()
  const compact = useCompactLayout()
  const view = useUi((s) => s.view)
  const filter = useUi((s) => s.filter)
  const filterTitle = useFilterTitle(filter)
  const isMock = '__yakalaMock' in window
  const title = view === 'settings' ? t.settings.title : view === 'extension' ? t.extension.title : filterTitle

  return (
    <div className="flex h-full">
      <Sidebar compact={compact} />
      <main className="@container/main relative flex min-w-0 flex-1 flex-col">
        <TopBar title={title} theme={theme} showCaptionMock={isMock} />
        <EngineBanner />
        <UpdateBanner />
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={view}
            className="flex min-h-0 flex-1 flex-col"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.14, ease: 'easeOut' }}
          >
            {view === 'downloads' ? <DownloadsView /> : view === 'settings' ? <SettingsView /> : <ExtensionView />}
          </motion.div>
        </AnimatePresence>
      </main>
      <AddDialog />
      <ConfirmDialog />
      <ErrorDetailsDialog />
      <MissingPiecesDialog />
      <PairDialog />
      <UpdateDialogs />
      <Onboarding />
      <Toaster />
      <DropOverlay active={dragging} />
    </div>
  )
}

export function App(): ReactElement {
  return (
    <MotionConfig reducedMotion="user">
      {/* Tooltips are plain labels: close as soon as the pointer leaves the trigger. With hoverable
          content Radix kept the previous tooltip open while moving to a neighbouring icon button
          (e.g. theme → shortcuts in the title bar) and showed the wrong label. */}
      <TooltipProvider delayDuration={450} skipDelayDuration={250} disableHoverableContent>
        <Shell />
      </TooltipProvider>
    </MotionConfig>
  )
}

interface BoundaryState {
  error: Error | null
}

/** Last line of defence: a friendly screen instead of a white window. */
export class ErrorBoundary extends Component<{ children: ReactNode }, BoundaryState> {
  override state: BoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[yakala:ui] render crash', error, info.componentStack)
  }

  override render(): ReactNode {
    if (!this.state.error) return this.props.children
    const t = getT()
    return (
      <div className="app-drag grid h-full place-items-center bg-app p-8 text-center">
        <div className="max-w-sm">
          <Logo size={48} className="mx-auto opacity-90" />
          <h1 className="mt-4 text-20 font-semibold text-fg">{t.crash.title}</h1>
          <p className="mt-2 text-13 text-muted">{t.crash.text}</p>
          <pre className="selectable mt-4 max-h-28 overflow-auto rounded-10 border border-line bg-sunken p-3 text-left font-mono text-11 text-subtle">
            {this.state.error.message}
          </pre>
          <Button variant="primary" className="mt-5" onClick={() => window.location.reload()}>
            {t.crash.reload}
          </Button>
        </div>
      </div>
    )
  }
}

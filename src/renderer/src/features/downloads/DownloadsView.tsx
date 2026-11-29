import { useEffect, useMemo, type ReactElement } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useT } from '../../i18n/useT'
import { selectVisibleIds, type NavFilter } from '../../lib/items'
import { useData } from '../../state/data'
import { ui, useUi } from '../../state/ui'
import { DownloadList } from './DownloadList'
import { EmptyDownloads, NoResults } from './EmptyDownloads'
import { PasteBar } from './PasteBar'
import { Toolbar } from './Toolbar'

export function useFilterTitle(filter: NavFilter): string {
  const t = useT()
  const titles: Record<NavFilter, string> = {
    all: t.nav.downloads,
    active: t.nav.active,
    completed: t.nav.completed,
    problems: t.nav.problems,
    video: t.nav.video,
    audio: t.nav.audio,
    file: t.nav.file
  }
  return titles[filter]
}

export function DownloadsView(): ReactElement {
  const filter = useUi((s) => s.filter)
  const search = useUi((s) => s.search)
  const sort = useUi((s) => s.sort)
  const total = useData((s) => s.items.size)
  const ready = useData((s) => s.ready)
  // useShallow: a progress tick creates a new array with the same ids → no re-render.
  const ids = useData(useShallow((s) => selectVisibleIds(s.items, filter, search, sort)))
  const title = useFilterTitle(filter)
  const queryKey = `${filter}|${search}|${sort}`

  // Keep the selection to what is visible (you can't act on what you can't see).
  const visibleSet = useMemo(() => new Set(ids), [ids])
  useEffect(() => {
    ui.pruneSelection((id) => visibleSet.has(id))
  }, [visibleSet])

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 -top-10 h-56 opacity-[var(--yk-hero-glow)]"
        style={{
          background:
            'radial-gradient(50% 80% at 30% 0%, #7547ff 0%, transparent 70%), radial-gradient(40% 70% at 75% 0%, #ff4f9a 0%, transparent 70%)'
        }}
      />
      <div className="relative shrink-0 px-6 pb-2 pt-1">
        <PasteBar />
      </div>
      {!ready ? null : total === 0 ? (
        <EmptyDownloads />
      ) : (
        <>
          <Toolbar title={title} count={ids.length} />
          {ids.length ? <DownloadList ids={ids} queryKey={queryKey} /> : <NoResults filter={filter} search={search} />}
        </>
      )}
    </div>
  )
}

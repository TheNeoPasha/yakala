import { ArrowDownUp, Broom, ListX, Pause, Play, RotateCw, Search, X } from 'lucide-react'
import { useEffect, useRef, type ReactElement } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Button, IconButton } from '../../components/ui/Button'
import { Kbd } from '../../components/ui/Kbd'
import { Menu, MenuContent, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuTrigger } from '../../components/ui/Menu'
import { Tooltip } from '../../components/ui/Tooltip'
import { useFmt, useT } from '../../i18n/useT'
import { can, isFinished, type SortKey } from '../../lib/items'
import { actions } from '../../state/actions'
import { useData } from '../../state/data'
import { ui, useUi } from '../../state/ui'

function useListFacts(): { running: boolean; paused: boolean; finished: boolean } {
  return useData(
    useShallow((s) => {
      let running = false
      let paused = false
      let finished = false
      for (const it of s.items.values()) {
        if (can.pause(it)) running = true
        else if (it.status === 'paused') paused = true
        else if (isFinished(it.status)) finished = true
        if (running && paused && finished) break
      }
      return { running, paused, finished }
    })
  )
}

function SelectionBar({ ids }: { ids: string[] }): ReactElement {
  const t = useT()
  const facts = useData(
    useShallow((s) => {
      let pause = 0
      let resume = 0
      let retry = 0
      for (const id of ids) {
        const it = s.items.get(id)
        if (!it) continue
        if (can.pause(it)) pause++
        if (can.resume(it)) resume++
        if (can.retry(it)) retry++
      }
      return { pause, resume, retry }
    })
  )
  // Text labels only when the toolbar has room; otherwise icons with tooltips.
  const bulk = (label: string, icon: ReactElement, onClick: () => void): ReactElement => (
    <Tooltip content={label}>
      <Button size="sm" variant="ghost" icon={icon} onClick={onClick} aria-label={label} className="px-2 @min-[1000px]/main:px-2.5">
        <span className="hidden @min-[1000px]/main:inline">{label}</span>
      </Button>
    </Tooltip>
  )
  return (
    <div className="flex min-w-0 items-center gap-1">
      <span className="mr-1 shrink-0 rounded-full bg-brand/14 px-2.5 py-0.5 text-12 font-semibold text-brand-fg tabular">{t.toolbar.selected(ids.length)}</span>
      {facts.pause ? bulk(t.toolbar.pause, <Pause className="size-3.5" />, () => void actions.togglePause(ids)) : null}
      {facts.resume ? bulk(t.toolbar.resume, <Play className="size-3.5" />, () => void actions.resume(ids)) : null}
      {facts.retry ? bulk(t.toolbar.retry, <RotateCw className="size-3.5" />, () => void actions.retry(ids)) : null}
      {bulk(t.toolbar.remove, <ListX className="size-3.5" />, () => actions.requestRemove(ids))}
      <IconButton size="sm" label={t.toolbar.clearSelection} shortcut="Esc" icon={<X />} onClick={() => ui.clearSelection()} className="ml-0.5" />
    </div>
  )
}

export function Toolbar({ title, count }: { title: string; count: number }): ReactElement {
  const t = useT()
  const fmt = useFmt()
  const search = useUi((s) => s.search)
  const sort = useUi((s) => s.sort)
  const selection = useUi((s) => s.selection)
  const focusTick = useUi((s) => s.focusSearchTick)
  const facts = useListFacts()
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (focusTick) {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }, [focusTick])

  const sortLabels: Record<SortKey, string> = { newest: t.toolbar.sortNewest, name: t.toolbar.sortName, size: t.toolbar.sortSize }
  const multi = selection.size > 1

  return (
    <div className="flex h-11 shrink-0 items-center gap-2 px-6">
      {multi ? (
        <SelectionBar ids={[...selection]} />
      ) : (
        <h2 className="flex min-w-0 items-baseline gap-2">
          <span className="truncate text-16 font-semibold tracking-[-0.01em] text-fg">{title}</span>
          <span className="shrink-0 text-13 font-medium text-subtle tabular">{fmt.number(count)}</span>
        </h2>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <div className="group relative flex h-8 w-[clamp(140px,22cqw,220px)] items-center rounded-10 border border-line bg-sunken transition-[border-color,box-shadow] focus-within:border-brand/60 focus-within:shadow-[0_0_0_3px_rgb(117_71_255/0.16)] light:border-line-strong light:bg-card">
          <Search className="pointer-events-none ml-2.5 size-3.5 shrink-0 text-subtle" />
          <input
            ref={inputRef}
            value={search}
            onChange={(e) => ui.setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                if (search) ui.setSearch('')
                else e.currentTarget.blur()
              }
            }}
            placeholder={t.toolbar.search}
            aria-label={t.toolbar.searchAria}
            spellCheck={false}
            className="h-full min-w-0 flex-1 bg-transparent px-2 text-13 text-fg outline-none placeholder:text-subtle"
          />
          {search ? (
            <button
              type="button"
              aria-label={t.common.close}
              onClick={() => {
                ui.setSearch('')
                inputRef.current?.focus()
              }}
              className="mr-1 grid size-6 place-items-center rounded-6 text-subtle hover:bg-raised hover:text-fg"
            >
              <X className="size-3.5" />
            </button>
          ) : (
            <Kbd className="mr-1.5 hidden opacity-70 @min-[760px]/main:inline-flex">Ctrl+F</Kbd>
          )}
        </div>

        <Menu>
          <Tooltip content={t.toolbar.sort}>
            <MenuTrigger asChild>
              {/* Named "Sırala: Yeni → eski": says what it does, and keeps a name when the label is hidden. */}
              <Button
                size="sm"
                variant="ghost"
                icon={<ArrowDownUp className="size-3.5" />}
                className="h-8 text-muted"
                aria-label={`${t.toolbar.sort}: ${sortLabels[sort]}`}
              >
                <span className="hidden @min-[700px]/main:inline">{sortLabels[sort]}</span>
              </Button>
            </MenuTrigger>
          </Tooltip>
          <MenuContent className="min-w-44">
            <MenuLabel>{t.toolbar.sort}</MenuLabel>
            <MenuRadioGroup value={sort} onValueChange={(v) => ui.setSort(v as SortKey)}>
              <MenuRadioItem value="newest">{t.toolbar.sortNewest}</MenuRadioItem>
              <MenuRadioItem value="name">{t.toolbar.sortName}</MenuRadioItem>
              <MenuRadioItem value="size">{t.toolbar.sortSize}</MenuRadioItem>
            </MenuRadioGroup>
          </MenuContent>
        </Menu>

        <div className="mx-1 h-5 w-px bg-line" />
        {facts.running || !facts.paused ? (
          <IconButton label={t.toolbar.pauseAll} icon={<Pause />} size="sm" disabled={!facts.running} onClick={() => void actions.pauseAll()} />
        ) : (
          <IconButton label={t.toolbar.resumeAll} icon={<Play />} size="sm" onClick={() => void actions.resumeAll()} />
        )}
        <IconButton
          label={t.toolbar.clearFinished}
          icon={<Broom />}
          size="sm"
          disabled={!facts.finished}
          onClick={() => void actions.clearFinished()}
        />
      </div>
    </div>
  )
}

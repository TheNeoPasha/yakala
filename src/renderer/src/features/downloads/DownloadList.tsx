/**
 * Virtualised download list. Rows have a fixed stride and are positioned with transforms, so
 * insertions/removals slide smoothly via CSS transitions (no layout measuring), rows scrolled
 * into view never animate, and a removed row fades out as a "ghost" at its old place.
 * Keyboard: the scroller is a role="grid" with aria-activedescendant (rows can unmount).
 */
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement
} from 'react'
import type { DownloadItem } from '../../../../shared/types'
import { Menu, MenuContent, MenuTrigger } from '../../components/ui/Menu'
import { ScrollArea } from '../../components/ui/ScrollArea'
import { useT } from '../../i18n/useT'
import { can } from '../../lib/items'
import { actions } from '../../state/actions'
import { getItem, useData } from '../../state/data'
import { ui, useUi } from '../../state/ui'
import { DownloadRow, ROW_HEIGHT, ROW_STRIDE } from './DownloadRow'
import { RowMenuItems } from './RowMenu'

const OVERSCAN = 4
const PAD_TOP = 4
const PAD_BOTTOM = 24
const GHOST_MS = 230

interface Ghost {
  key: string
  item: DownloadItem
  top: number
}

const RowSlot = memo(function RowSlot({
  id,
  index,
  instant,
  onSelect,
  onContextMenu
}: {
  id: string
  index: number
  instant: boolean
  onSelect: (e: MouseEvent, id: string) => void
  onContextMenu: (e: MouseEvent, id: string) => void
}): ReactElement | null {
  const item = useData((s) => s.items.get(id))
  const fresh = useData((s) => s.freshIds.has(id))
  const selected = useUi((s) => s.selection.has(id))
  const cursor = useUi((s) => s.cursorId === id)
  if (!item) return null
  return (
    <DownloadRow
      item={item}
      top={PAD_TOP + index * ROW_STRIDE}
      index={index}
      selected={selected}
      cursor={cursor}
      fresh={fresh}
      instant={instant}
      onSelect={onSelect}
      onContextMenu={onContextMenu}
    />
  )
})

export function DownloadList({ ids, queryKey }: { ids: string[]; queryKey: string }): ReactElement {
  const t = useT()
  const viewportRef = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [height, setHeight] = useState(600)
  const [ghosts, setGhosts] = useState<Ghost[]>([])
  const [ctx, setCtx] = useState<{ id: string; x: number; y: number } | null>(null)

  // Disable transitions for one frame when the query (filter/search/sort) changes.
  const lastQuery = useRef(queryKey)
  const [instant, setInstant] = useState(false)
  if (lastQuery.current !== queryKey) {
    lastQuery.current = queryKey
    if (!instant) setInstant(true)
  }
  useEffect(() => {
    if (!instant) return
    const raf = requestAnimationFrame(() => requestAnimationFrame(() => setInstant(false)))
    return () => cancelAnimationFrame(raf)
  }, [instant])

  // A new filter / search / sort starts at the top of its results.
  const firstQuery = useRef(true)
  useEffect(() => {
    if (firstQuery.current) {
      firstQuery.current = false
      return
    }
    const el = viewportRef.current
    if (el) el.scrollTop = 0
  }, [queryKey])

  useLayoutEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setHeight(el.clientHeight))
    ro.observe(el)
    setHeight(el.clientHeight)
    return () => ro.disconnect()
  }, [])

  const start = Math.max(0, Math.floor((scrollTop - PAD_TOP) / ROW_STRIDE) - OVERSCAN)
  const end = Math.min(ids.length, Math.ceil((scrollTop + height) / ROW_STRIDE) + OVERSCAN)
  const visible = ids.slice(start, end)

  /* ---- ghosts: rows that left the list while the query stayed the same ---- */
  const prev = useRef<{ ids: string[]; query: string; items: Map<string, { item: DownloadItem; top: number }> }>({
    ids: [],
    query: queryKey,
    items: new Map()
  })
  useEffect(() => {
    const before = prev.current
    const now = new Set(ids)
    const items = useData.getState().items
    if (before.query === queryKey && before.ids.length) {
      const gone: Ghost[] = []
      for (const [id, snap] of before.items) {
        if (!now.has(id)) gone.push({ key: `${id}:${Date.now()}`, item: items.get(id) ?? snap.item, top: snap.top })
      }
      if (gone.length && gone.length <= 12) {
        setGhosts((g) => [...g, ...gone])
        const keys = new Set(gone.map((g) => g.key))
        setTimeout(() => setGhosts((g) => g.filter((x) => !keys.has(x.key))), GHOST_MS)
      }
    }
    const snaps = new Map<string, { item: DownloadItem; top: number }>()
    visible.forEach((id, i) => {
      const it = items.get(id)
      if (it) snaps.set(id, { item: it, top: PAD_TOP + (start + i) * ROW_STRIDE })
    })
    prev.current = { ids, query: queryKey, items: snaps }
  })

  /* ---- selection ---- */
  const onSelect = useCallback(
    (e: MouseEvent, id: string) => {
      if (e.button !== 0) return
      const target = e.target as HTMLElement
      if (target.closest('button, a, input, [role="menuitem"]')) return
      viewportRef.current?.focus({ preventScroll: true })
      const s = useUi.getState()
      if (e.shiftKey && s.anchorId && ids.includes(s.anchorId)) {
        e.preventDefault()
        const a = ids.indexOf(s.anchorId)
        const b = ids.indexOf(id)
        const range = ids.slice(Math.min(a, b), Math.max(a, b) + 1)
        ui.select(e.ctrlKey ? new Set([...s.selection, ...range]) : range, { cursor: id })
      } else if (e.ctrlKey || e.metaKey) {
        const next = new Set(s.selection)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        ui.select(next, { anchor: id, cursor: id })
      } else {
        ui.select([id], { anchor: id, cursor: id })
      }
    },
    [ids]
  )

  const onContextMenu = useCallback((e: MouseEvent, id: string) => {
    e.preventDefault()
    const s = useUi.getState()
    if (!s.selection.has(id)) ui.select([id], { anchor: id, cursor: id })
    else useUi.setState({ cursorId: id })
    setCtx({ id, x: e.clientX, y: e.clientY })
  }, [])

  /* ---- keyboard ---- */
  const scrollIntoView = (index: number): void => {
    const el = viewportRef.current
    if (!el) return
    const top = PAD_TOP + index * ROW_STRIDE
    const bottom = top + ROW_HEIGHT
    if (top < el.scrollTop + 4) el.scrollTop = Math.max(0, top - 8)
    else if (bottom > el.scrollTop + el.clientHeight - 4) el.scrollTop = bottom - el.clientHeight + 12
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.target !== e.currentTarget) return
    const s = useUi.getState()
    const cur = s.cursorId ? ids.indexOf(s.cursorId) : -1
    const page = Math.max(1, Math.floor(height / ROW_STRIDE) - 1)
    let next = -1
    switch (e.key) {
      case 'ArrowDown':
        next = cur < 0 ? 0 : Math.min(ids.length - 1, cur + 1)
        break
      case 'ArrowUp':
        next = cur < 0 ? 0 : Math.max(0, cur - 1)
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = ids.length - 1
        break
      case 'PageDown':
        next = Math.min(ids.length - 1, Math.max(0, cur) + page)
        break
      case 'PageUp':
        next = Math.max(0, Math.max(0, cur) - page)
        break
      case ' ':
      case 'Spacebar': {
        e.preventDefault()
        const target = s.selection.size ? [...s.selection] : s.cursorId ? [s.cursorId] : []
        if (target.length) void actions.togglePause(target)
        return
      }
      case 'Enter': {
        const it = s.cursorId ? getItem(s.cursorId) : undefined
        if (it && can.open(it)) {
          e.preventDefault()
          void actions.openFile(it.id)
        }
        return
      }
      case 'Delete': {
        const target = s.selection.size ? [...s.selection] : s.cursorId ? [s.cursorId] : []
        if (!target.length) return
        e.preventDefault()
        if (e.shiftKey) actions.requestDeleteFiles(target)
        else actions.requestRemove(target)
        return
      }
      case 'Escape':
        if (s.selection.size) {
          e.preventDefault()
          ui.clearSelection()
        }
        return
      case 'a':
      case 'A':
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault()
          ui.select(ids, { anchor: ids[0] ?? null })
        }
        return
      case 'ContextMenu':
      case 'F10': {
        if (e.key === 'F10' && !e.shiftKey) return
        e.preventDefault()
        const id = s.cursorId ?? [...s.selection][0]
        const idx = id ? ids.indexOf(id) : -1
        const el = viewportRef.current
        if (!id || idx < 0 || !el) return
        const rect = el.getBoundingClientRect()
        scrollIntoView(idx)
        setCtx({ id, x: rect.left + 160, y: rect.top + PAD_TOP + idx * ROW_STRIDE - el.scrollTop + ROW_HEIGHT / 2 })
        return
      }
      default:
        return
    }
    if (next < 0 || !ids.length) return
    e.preventDefault()
    const id = ids[next]
    if (e.shiftKey && s.anchorId && ids.includes(s.anchorId)) {
      const a = ids.indexOf(s.anchorId)
      ui.select(ids.slice(Math.min(a, next), Math.max(a, next) + 1), { cursor: id })
    } else {
      ui.select([id], { anchor: id, cursor: id })
    }
    scrollIntoView(next)
  }

  const cursorId = useUi((s) => s.cursorId)
  const ctxItem = ctx ? getItem(ctx.id) : undefined
  const totalHeight = PAD_TOP + ids.length * ROW_STRIDE + PAD_BOTTOM

  return (
    <>
      <ScrollArea
        className="min-h-0 flex-1"
        viewportRef={viewportRef}
        viewportClassName="group/grid outline-none"
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        viewportProps={{
          role: 'grid',
          tabIndex: 0,
          'aria-label': t.row.listAria,
          'aria-multiselectable': true,
          'aria-rowcount': ids.length,
          // Only reference rows that are actually rendered (the list is virtualised).
          'aria-activedescendant': cursorId && visible.includes(cursorId) ? `row-${cursorId}` : undefined,
          onKeyDown,
          onFocus: (e) => {
            if (e.target === e.currentTarget && !useUi.getState().cursorId && ids[0]) useUi.setState({ cursorId: ids[0] })
          }
        }}
      >
        <div
          className="relative mx-6"
          style={{ height: totalHeight }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && e.button === 0) {
              viewportRef.current?.focus({ preventScroll: true })
              ui.clearSelection()
            }
          }}
        >
          {ghosts.map((g) => (
            <DownloadRow key={g.key} item={g.item} top={g.top} index={-1} selected={false} cursor={false} ghost />
          ))}
          {visible.map((id, i) => (
            <RowSlot key={id} id={id} index={start + i} instant={instant} onSelect={onSelect} onContextMenu={onContextMenu} />
          ))}
        </div>
      </ScrollArea>

      <Menu modal={false} open={!!ctx && !!ctxItem} onOpenChange={(open) => !open && setCtx(null)}>
        <MenuTrigger asChild>
          <span aria-hidden style={{ position: 'fixed', left: ctx?.x ?? 0, top: ctx?.y ?? 0, width: 0, height: 0 }} />
        </MenuTrigger>
        {ctxItem ? (
          <MenuContent align="start" side="bottom" sideOffset={2} onCloseAutoFocus={(e) => {
            e.preventDefault()
            // Not when its entry opened a dialog: that has the keys by now.
            if (document.activeElement === document.body) viewportRef.current?.focus({ preventScroll: true })
          }}>
            <RowMenuItems item={ctxItem} />
          </MenuContent>
        ) : null}
      </Menu>
    </>
  )
}

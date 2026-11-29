import { beforeEach, describe, expect, it, vi } from 'vitest'
import { removeItems, replaceItems, upsertItems, useData } from '../../src/renderer/src/state/data'
import { detectTransitions } from '../../src/renderer/src/state/transitions'
import { ui, useUi } from '../../src/renderer/src/state/ui'
import { makeItem, mapOf } from './helpers'

beforeEach(() => {
  useData.setState({ items: new Map(), freshIds: new Set(), ready: false })
  useUi.setState({ selection: new Set(), anchorId: null, cursorId: null, add: null, view: 'downloads', filter: 'all' })
})

describe('data store', () => {
  it('upserts batches and keeps the newest copy of an item', () => {
    const a1 = makeItem({ id: 'a', updatedAt: 10, title: 'old' })
    const a2 = { ...a1, updatedAt: 20, title: 'new' }
    upsertItems([a1])
    upsertItems([a2])
    upsertItems([{ ...a1, updatedAt: 15, title: 'stale' }])
    expect(useData.getState().items.get('a')?.title).toBe('new')
  })

  it('creates a new Map per batch (cheap reference checks for selectors)', () => {
    upsertItems([makeItem({ id: 'x' })])
    const before = useData.getState().items
    upsertItems([makeItem({ id: 'y' })])
    expect(useData.getState().items).not.toBe(before)
    const same = useData.getState().items
    upsertItems([])
    expect(useData.getState().items).toBe(same)
  })

  it('marks only items that appear after the initial load as fresh, and expires them', () => {
    vi.useFakeTimers()
    try {
      upsertItems([makeItem({ id: 'boot' })])
      expect(useData.getState().freshIds.has('boot')).toBe(false)
      useData.setState({ ready: true })
      upsertItems([makeItem({ id: 'later' })])
      expect(useData.getState().freshIds.has('later')).toBe(true)
      vi.advanceTimersByTime(2000)
      expect(useData.getState().freshIds.has('later')).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('merges the initial list with events that raced ahead of it', () => {
    const viaEvent = makeItem({ id: 'e', updatedAt: 50, status: 'downloading' })
    upsertItems([viaEvent])
    replaceItems([makeItem({ id: 'e', updatedAt: 40, status: 'queued' }), makeItem({ id: 'gone' }), makeItem({ id: 'kept' })], new Set(['gone']))
    const items = useData.getState().items
    expect(items.get('e')?.status).toBe('downloading')
    expect(items.has('gone')).toBe(false)
    expect(items.has('kept')).toBe(true)
  })

  it('removes items', () => {
    upsertItems([makeItem({ id: 'r1' }), makeItem({ id: 'r2' })])
    removeItems(['r1', 'nope'])
    expect([...useData.getState().items.keys()]).toEqual(['r2'])
  })
})

describe('ui store', () => {
  it('drops vanished ids from the selection, anchor and cursor', () => {
    ui.select(['a', 'b', 'c'], { anchor: 'a', cursor: 'c' })
    ui.pruneSelection((id) => id === 'b')
    const s = useUi.getState()
    expect([...s.selection]).toEqual(['b'])
    expect(s.anchorId).toBeNull()
    expect(s.cursorId).toBeNull()
  })

  it('restarts the add dialog for every request, even for the same URL', () => {
    ui.openAdd({ url: 'https://youtu.be/x' })
    const k1 = useUi.getState().add?.key
    ui.openAdd({ url: 'https://youtu.be/x' }, { source: 'clipboard', autoProbe: false })
    const add = useUi.getState().add
    expect(add?.key).not.toBe(k1)
    expect(add?.source).toBe('clipboard')
    expect(add?.autoProbe).toBe(false)
    ui.closeAdd()
    expect(useUi.getState().add).toBeNull()
  })

  it('switching filters clears the selection and shows the list', () => {
    ui.setView('settings')
    ui.select(['a'])
    ui.setFilter('completed')
    const s = useUi.getState()
    expect(s.view).toBe('downloads')
    expect(s.filter).toBe('completed')
    expect(s.selection.size).toBe(0)
  })
})

describe('transitions (toasts)', () => {
  it('reports items that just completed or failed — once', () => {
    const a = makeItem({ id: 'a', status: 'downloading' })
    const b = makeItem({ id: 'b', status: 'processing' })
    const c = makeItem({ id: 'c', status: 'completed' })
    const prev = mapOf([a, b, c])
    const t = detectTransitions(prev, [
      { ...a, status: 'failed' },
      { ...b, status: 'completed' },
      { ...c, status: 'completed' },
      makeItem({ id: 'new', status: 'completed' })
    ])
    expect(t.completed.map((i) => i.id)).toEqual(['b'])
    expect(t.failed.map((i) => i.id)).toEqual(['a'])
  })

  it('ignores completions whose file is already missing', () => {
    const a = makeItem({ id: 'a', status: 'merging' })
    expect(detectTransitions(mapOf([a]), [{ ...a, status: 'completed', fileMissing: true }]).completed).toEqual([])
  })
})

/**
 * Window-level input: Ctrl+V anywhere (outside text fields), drag & drop of links, and the
 * global shortcuts (Ctrl+, Ctrl+F Ctrl+L).
 */
import { useEffect, useState } from 'react'
import { dragHasLink, urlFromDataTransfer } from '../../lib/dnd'
import { extractUrl } from '../../lib/urls'
import { ui, useUi } from '../../state/ui'

export function isEditableTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false
  if (el.isContentEditable) return true
  if (el.tagName === 'TEXTAREA') return true
  if (el.tagName === 'INPUT') {
    const type = (el as HTMLInputElement).type
    return !['checkbox', 'radio', 'button', 'submit', 'range', 'color', 'file', 'reset'].includes(type)
  }
  return false
}

/** True while a dialog other than the Add dialog blocks the app. */
function blockingDialogOpen(): boolean {
  const s = useUi.getState()
  return s.onboardingOpen || !!s.confirm || !!s.detailsId
}

function openFromText(text: string): boolean {
  const url = extractUrl(text)
  if (url) {
    ui.openAdd({ url }, { source: 'app', autoProbe: true })
    return true
  }
  const trimmed = text.trim()
  if (trimmed) ui.setPasteDraft(trimmed.slice(0, 500))
  return false
}

export function useGlobalShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.isComposing) return
      const ctrl = e.ctrlKey || e.metaKey
      if (!ctrl || e.altKey) return
      const key = e.key.toLocaleLowerCase('en-US')
      const addOpen = !!useUi.getState().add
      if (key === ',' && !e.shiftKey) {
        e.preventDefault()
        if (!blockingDialogOpen()) {
          ui.closeAdd()
          ui.setView('settings')
        }
      } else if (key === 'f' && !e.shiftKey) {
        if (addOpen || blockingDialogOpen()) return
        e.preventDefault()
        ui.focusSearch()
      } else if (key === 'l' && !e.shiftKey) {
        if (addOpen || blockingDialogOpen()) return
        e.preventDefault()
        ui.focusPaste()
      }
    }

    const onPaste = (e: ClipboardEvent): void => {
      if (e.defaultPrevented || isEditableTarget(e.target) || blockingDialogOpen()) return
      const text = e.clipboardData?.getData('text/plain') ?? ''
      if (!text.trim()) return
      e.preventDefault()
      openFromText(text)
    }

    window.addEventListener('keydown', onKey)
    window.addEventListener('paste', onPaste)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('paste', onPaste)
    }
  }, [])
}

/** Returns true while a link/text is dragged over the window. Dropping opens the Add dialog. */
export function useDropZone(): boolean {
  const [active, setActive] = useState(false)
  useEffect(() => {
    let depth = 0
    const reset = (): void => {
      depth = 0
      setActive(false)
    }
    const onEnter = (e: DragEvent): void => {
      e.preventDefault()
      if (!dragHasLink(e.dataTransfer) || blockingDialogOpen()) return
      depth++
      setActive(true)
    }
    const onOver = (e: DragEvent): void => {
      // Always prevent the default, or Chromium navigates to the dropped link / opens the file.
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = dragHasLink(e.dataTransfer) && !blockingDialogOpen() ? 'copy' : 'none'
    }
    const onLeave = (e: DragEvent): void => {
      if (e.relatedTarget === null) {
        reset()
        return
      }
      depth = Math.max(0, depth - 1)
      if (depth === 0) setActive(false)
    }
    const onDrop = (e: DragEvent): void => {
      e.preventDefault()
      reset()
      if (blockingDialogOpen()) return
      const url = urlFromDataTransfer(e.dataTransfer)
      if (url) ui.openAdd({ url }, { source: 'app', autoProbe: true })
      else {
        const text = e.dataTransfer?.getData('text/plain') ?? ''
        if (text.trim()) openFromText(text)
      }
    }
    window.addEventListener('dragenter', onEnter)
    window.addEventListener('dragover', onOver)
    window.addEventListener('dragleave', onLeave)
    window.addEventListener('drop', onDrop)
    window.addEventListener('dragend', reset)
    window.addEventListener('blur', reset)
    return () => {
      window.removeEventListener('dragenter', onEnter)
      window.removeEventListener('dragover', onOver)
      window.removeEventListener('dragleave', onLeave)
      window.removeEventListener('drop', onDrop)
      window.removeEventListener('dragend', reset)
      window.removeEventListener('blur', reset)
    }
  }, [])
  return active
}

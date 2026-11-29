import { ArrowDownToLine, CircleExclamationPoint, Link2, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactElement } from 'react'
import { api } from '../../api'
import { Button } from '../../components/ui/Button'
import { Kbd } from '../../components/ui/Kbd'
import { Tooltip } from '../../components/ui/Tooltip'
import { useT } from '../../i18n/useT'
import { cn } from '../../lib/cn'
import { extractUrl, isHttpUrl } from '../../lib/urls'
import { ui, useUi } from '../../state/ui'

/** The hero input: paste or type a link, press Enter or "Yakala". */
export function PasteBar(): ReactElement {
  const t = useT()
  const [value, setValue] = useState('')
  const [focused, setFocused] = useState(false)
  const [hint, setHint] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const focusTick = useUi((s) => s.focusPasteTick)
  const draft = useUi((s) => s.pasteDraft)
  const invalidText = t.paste.invalid
  const handledDraft = useRef(0)

  useEffect(() => {
    if (focusTick) inputRef.current?.focus()
  }, [focusTick])

  useEffect(() => {
    if (!draft || draft.tick === handledDraft.current) return
    handledDraft.current = draft.tick
    setValue(draft.text)
    setHint(invalidText)
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [draft, invalidText])

  useEffect(() => {
    if (!hint) return
    const timer = setTimeout(() => setHint(null), 6000)
    return () => clearTimeout(timer)
  }, [hint])

  const go = (url: string): void => {
    // Keep focus here: the dialog takes it and gives it back on close, so the next link can be
    // pasted right away (blurring first left focus on <body> after Esc / İndir).
    ui.openAdd({ url }, { source: 'app', autoProbe: true })
    setValue('')
    setHint(null)
  }

  const submit = async (): Promise<void> => {
    const text = value.trim()
    if (!text) {
      // Empty field: take the link from the clipboard (read by the main process).
      setReading(true)
      let url: string | null = null
      try {
        url = await api().readClipboardUrl()
      } catch {
        url = null
      }
      setReading(false)
      if (url) go(url)
      else {
        setHint(t.paste.clipboardEmpty)
        inputRef.current?.focus()
      }
      return
    }
    const url = isHttpUrl(text) ? text : extractUrl(text)
    if (url) go(url)
    else setHint(t.paste.invalid)
  }

  const onPaste = (e: ClipboardEvent<HTMLInputElement>): void => {
    const text = e.clipboardData.getData('text/plain')
    const url = extractUrl(text)
    const el = e.currentTarget
    const replacingAll = el.selectionStart === 0 && el.selectionEnd === el.value.length
    if (url && (!value.trim() || replacingAll)) {
      e.preventDefault()
      go(url)
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter') {
      e.preventDefault()
      void submit()
    } else if (e.key === 'Escape' && value) {
      e.preventDefault()
      e.stopPropagation()
      setValue('')
      setHint(null)
    }
  }

  return (
    <div className="relative">
      <div
        className={cn(
          'relative flex h-[58px] items-center gap-3 rounded-[18px] pl-4 pr-2 transition-[box-shadow,border-color,background-color] duration-200',
          focused
            ? 'ring-brand-gradient shadow-glow'
            : 'border-[1.5px] border-line bg-card shadow-card hover:border-line-strong light:border-line-strong'
        )}
        onClick={() => inputRef.current?.focus()}
      >
        <Link2 className={cn('size-5 shrink-0 transition-colors', focused ? 'text-brand-fg' : 'text-subtle')} />
        <input
          ref={inputRef}
          value={value}
          onChange={(e) => {
            setValue(e.target.value)
            if (hint) setHint(null)
          }}
          onPaste={onPaste}
          onKeyDown={onKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder={t.paste.placeholder}
          aria-label={t.paste.aria}
          aria-describedby={hint ? 'paste-hint' : undefined}
          aria-invalid={hint === t.paste.invalid || undefined}
          spellCheck={false}
          autoComplete="off"
          className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-fg outline-none placeholder:text-subtle"
        />
        {value ? (
          <button
            type="button"
            aria-label={t.common.close}
            onClick={(e) => {
              e.stopPropagation()
              setValue('')
              setHint(null)
              inputRef.current?.focus()
            }}
            className="grid size-7 shrink-0 place-items-center rounded-8 text-subtle transition-colors hover:bg-raised hover:text-fg"
          >
            <X className="size-4" />
          </button>
        ) : (
          <span className="hidden shrink-0 items-center gap-1.5 text-12 text-subtle @min-[560px]/main:flex">
            <Kbd>Ctrl+V</Kbd>
            <span>{t.paste.pasteHint}</span>
          </span>
        )}
        <Tooltip content={t.paste.buttonTip}>
          <Button
            variant="primary"
            size="lg"
            loading={reading}
            icon={<ArrowDownToLine className="size-[18px]" />}
            onClick={(e) => {
              e.stopPropagation()
              void submit()
            }}
            className="h-[42px] rounded-[12px] px-5"
          >
            {t.paste.button}
          </Button>
        </Tooltip>
      </div>
      <div className="relative mt-2 h-4 px-1">
        <AnimatePresence mode="wait" initial={false}>
          {hint ? (
            <motion.p
              key="hint"
              id="paste-hint"
              role="status"
              initial={{ opacity: 0, y: -3 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -3 }}
              transition={{ duration: 0.16 }}
              className="flex items-center gap-1.5 text-12 font-medium text-warning-fg"
            >
              <CircleExclamationPoint className="size-3.5 shrink-0" />
              <span className="truncate">{hint}</span>
            </motion.p>
          ) : (
            <motion.p
              key="helper"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="truncate text-12 text-subtle"
            >
              {t.paste.helper}
            </motion.p>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
}

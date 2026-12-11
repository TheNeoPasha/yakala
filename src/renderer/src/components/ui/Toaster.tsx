import { CircleCheck, CircleExclamationPoint, ClipboardPaste, Info, Sparkles, TriangleExclamationPoint, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState, type ReactElement } from 'react'
import { useT } from '../../i18n/useT'
import { cn } from '../../lib/cn'
import { dismissToast, useToasts, type Toast, type ToastTone } from '../../state/toasts'

const icons: Record<ToastTone, ReactElement> = {
  info: <Info />,
  success: <CircleCheck />,
  warning: <TriangleExclamationPoint />,
  error: <CircleExclamationPoint />,
  clipboard: <ClipboardPaste />,
  brand: <Sparkles />
}

const iconTone: Record<ToastTone, string> = {
  info: 'bg-info/12 text-info-fg',
  success: 'bg-success/13 text-success-fg',
  warning: 'bg-warning/15 text-warning-fg',
  error: 'bg-danger/13 text-danger-fg',
  clipboard: 'bg-brand/14 text-brand-fg',
  brand: 'bg-brand text-white'
}

function ToastCard({ toast }: { toast: Toast }): ReactElement {
  const t = useT()
  const [hover, setHover] = useState(false)
  const remaining = useRef(toast.duration)
  const startedAt = useRef(Date.now())
  const [imgOk, setImgOk] = useState(true)

  useEffect(() => {
    if (!toast.duration || hover) return
    startedAt.current = Date.now()
    const timer = setTimeout(() => dismissToast(toast.id), remaining.current)
    return () => {
      clearTimeout(timer)
      remaining.current = Math.max(800, remaining.current - (Date.now() - startedAt.current))
    }
  }, [hover, toast.duration, toast.id])

  return (
    <motion.li
      layout="position"
      initial={{ opacity: 0, x: 24, scale: 0.97 }}
      animate={{ opacity: 1, x: 0, scale: 1 }}
      exit={{ opacity: 0, x: 24, scale: 0.97, transition: { duration: 0.15 } }}
      transition={{ type: 'spring', bounce: 0.18, duration: 0.42 }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      role={toast.tone === 'error' ? 'alert' : 'status'}
      className="pointer-events-auto relative flex w-full gap-3 overflow-hidden rounded-14 border border-line bg-popover p-3 pr-9 shadow-pop"
    >
      {toast.image && imgOk ? (
        <img
          src={toast.image}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setImgOk(false)}
          className="h-10 w-[71px] shrink-0 rounded-8 object-cover"
        />
      ) : (
        <div className={cn('grid size-8 shrink-0 place-items-center rounded-10 [&_svg]:size-4', iconTone[toast.tone])}>{icons[toast.tone]}</div>
      )}
      <div className="min-w-0 flex-1 py-0.5">
        <p className="text-13 font-semibold text-fg">{toast.title}</p>
        {toast.description ? <p className="mt-0.5 line-clamp-2 break-words text-12 text-muted">{toast.description}</p> : null}
        {toast.actions?.length ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {toast.actions.map((a) => (
              <button
                key={a.label}
                type="button"
                onClick={() => {
                  a.onClick()
                  dismissToast(toast.id)
                }}
                className={cn(
                  'inline-flex h-7 items-center rounded-8 px-2.5 text-12 font-semibold transition-[filter,background-color]',
                  a.primary ? 'bg-brand text-white shadow-brand hover:brightness-110' : 'bg-raised text-fg hover:bg-[color-mix(in_oklab,var(--yk-raised),var(--yk-fg)_6%)]'
                )}
              >
                {a.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <button
        type="button"
        aria-label={t.toast.dismiss}
        onClick={() => dismissToast(toast.id)}
        className="absolute right-2 top-2 grid size-6 place-items-center rounded-6 text-subtle transition-colors hover:bg-raised hover:text-fg"
      >
        <X className="size-3.5" />
      </button>
    </motion.li>
  )
}

export function Toaster(): ReactElement {
  const toasts = useToasts((s) => s.toasts)
  return (
    <ol
      aria-live="polite"
      className="pointer-events-none fixed bottom-4 right-4 z-40 flex w-[min(380px,calc(100vw-32px))] flex-col items-stretch gap-2"
    >
      <AnimatePresence initial={false}>
        {toasts.map((t) => (
          <ToastCard key={t.id} toast={t} />
        ))}
      </AnimatePresence>
    </ol>
  )
}

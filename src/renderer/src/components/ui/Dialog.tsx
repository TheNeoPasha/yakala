import * as RD from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useLayoutEffect, useRef, type KeyboardEvent, type ReactElement, type ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { IconButton } from './Button'

export interface DialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  /** Visually hidden title (still announced). */
  hideTitle?: boolean
  description?: ReactNode
  children: ReactNode
  footer?: ReactNode
  /** Rendered between the title row and the body (e.g. a media header). */
  header?: ReactNode
  size?: 'sm' | 'md' | 'lg' | 'xl'
  closeLabel?: string
  hideClose?: boolean
  /** Block closing by outside click (onboarding, confirmations). */
  modalLock?: boolean
  className?: string
  bodyClassName?: string
  /** Children render their own <DialogBody>/<DialogFooter> (when the footer needs the body's state). */
  bare?: boolean
  onKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void
  onOpenAutoFocus?: (e: Event) => void
}

const widths = { sm: 'max-w-[440px]', md: 'max-w-[560px]', lg: 'max-w-[760px]', xl: 'max-w-[880px]' } as const

/**
 * Windows draws its caption buttons over the top 40 px of the window (titleBarOverlay), so a
 * dialog must start below that strip: 48 px on top, 24 px below (16 px on tiny windows).
 */
export const DIALOG_OVERLAY_PADDING = 'px-4 pb-4 pt-12 sm:px-6 sm:pb-6'
export const DIALOG_MAX_HEIGHT = 'max-h-[min(780px,calc(100vh-64px))] sm:max-h-[min(780px,calc(100vh-72px))]'

export function DialogBody({ children, className }: { children: ReactNode; className?: string }): ReactElement {
  return <div className={cn('min-h-0 flex-1 overflow-y-auto px-6 pb-5 pt-3', className)}>{children}</div>
}

export function DialogFooter({ children, className }: { children: ReactNode; className?: string }): ReactElement {
  return (
    <div
      className={cn(
        'flex shrink-0 items-center gap-3 border-t border-line bg-[color-mix(in_oklab,var(--yk-card),var(--yk-app)_35%)] px-6 py-3.5',
        className
      )}
    >
      {children}
    </div>
  )
}

export function Dialog({
  open,
  onOpenChange,
  title,
  hideTitle,
  description,
  children,
  footer,
  header,
  size = 'md',
  closeLabel = 'Kapat',
  hideClose,
  modalLock,
  className,
  bodyClassName,
  bare,
  onKeyDown,
  onOpenAutoFocus
}: DialogProps): ReactElement {
  // Our dialogs open programmatically (paste, Delete key, intents), never from a Radix <Trigger>,
  // so Radix has nothing to give focus back to and drops it on <body>. Remember what had focus
  // (paste bar, list…) before the dialog takes it, and return it there on close.
  const returnFocus = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (open) {
      const from = document.activeElement
      // The entry of a row's menu is gone by then: back to the list.
      const el = from?.closest('[role="menu"]') ? document.querySelector('[role="grid"]') : from
      returnFocus.current = el instanceof HTMLElement && el !== document.body ? el : null
    }
  }, [open])
  const onCloseAutoFocus = (e: Event): void => {
    const el = returnFocus.current
    returnFocus.current = null
    // Something else (e.g. "Yakalamaya başla" → paste bar) already took focus: leave it there.
    if (document.activeElement && document.activeElement !== document.body) {
      e.preventDefault()
      return
    }
    if (el?.isConnected) {
      e.preventDefault()
      el.focus({ preventScroll: true })
    }
  }
  return (
    <RD.Root open={open} onOpenChange={onOpenChange}>
      <AnimatePresence>
        {open ? (
          <RD.Portal forceMount>
            <RD.Overlay forceMount asChild>
              <motion.div
                data-yk-overlay
                className={cn('fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-[var(--yk-backdrop)] backdrop-blur-[3px]', DIALOG_OVERLAY_PADDING)}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16, ease: 'easeOut' }}
              >
                {/* Keep the window draggable by its title strip while a dialog is open (Electron). */}
                <div aria-hidden className="app-drag fixed inset-x-0 top-0 h-10" />
                <RD.Content
                  forceMount
                  asChild
                  {...(description ? {} : { 'aria-describedby': undefined })}
                  onPointerDownOutside={modalLock ? (e) => e.preventDefault() : undefined}
                  onInteractOutside={modalLock ? (e) => e.preventDefault() : undefined}
                  onOpenAutoFocus={onOpenAutoFocus}
                  onCloseAutoFocus={onCloseAutoFocus}
                  onKeyDown={onKeyDown}
                >
                  <motion.div
                    className={cn(
                      'relative flex w-full flex-col overflow-hidden rounded-20 border border-line bg-card shadow-dialog outline-none',
                      DIALOG_MAX_HEIGHT,
                      widths[size],
                      className
                    )}
                    initial={{ opacity: 0, scale: 0.965, y: 10 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.98, y: 6, transition: { duration: 0.14, ease: 'easeIn' } }}
                    transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
                  >
                    <div className={cn('flex shrink-0 items-start gap-3 px-6 pt-5', hideTitle ? 'absolute right-0 top-0 z-10 pt-4 pr-4' : 'pb-1')}>
                      <div className={cn('min-w-0 flex-1', hideTitle && 'sr-only')}>
                        <RD.Title className="text-16 font-semibold tracking-[-0.01em] text-fg">{title}</RD.Title>
                        {description ? <RD.Description className="mt-1 text-13 text-muted">{description}</RD.Description> : null}
                      </div>
                      {hideClose ? null : (
                        <RD.Close asChild>
                          <IconButton label={closeLabel} icon={<X />} size="sm" className="-mr-2 -mt-0.5" noTooltip />
                        </RD.Close>
                      )}
                    </div>
                    {header}
                    {bare ? (
                      children
                    ) : (
                      <>
                        <DialogBody className={bodyClassName}>{children}</DialogBody>
                        {footer ? <DialogFooter>{footer}</DialogFooter> : null}
                      </>
                    )}
                  </motion.div>
                </RD.Content>
              </motion.div>
            </RD.Overlay>
          </RD.Portal>
        ) : null}
      </AnimatePresence>
    </RD.Root>
  )
}

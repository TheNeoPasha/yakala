import * as RScroll from '@radix-ui/react-scroll-area'
import type { ComponentProps, ReactElement, ReactNode, Ref, UIEventHandler } from 'react'
import { cn } from '../../lib/cn'

interface ScrollAreaProps {
  children: ReactNode
  className?: string
  viewportClassName?: string
  viewportRef?: Ref<HTMLDivElement>
  onScroll?: UIEventHandler<HTMLDivElement>
  /** Extra attributes for the scrolling element (role, aria-*, tabIndex, key handlers …). */
  viewportProps?: Omit<ComponentProps<'div'>, 'children' | 'className' | 'ref' | 'onScroll' | 'dir'>
}

/** Overlay scrollbars that appear on hover/scroll, like native Windows 11 apps. */
export function ScrollArea({ children, className, viewportClassName, viewportRef, onScroll, viewportProps }: ScrollAreaProps): ReactElement {
  return (
    <RScroll.Root type="hover" scrollHideDelay={700} className={cn('relative overflow-hidden', className)}>
      <RScroll.Viewport ref={viewportRef} onScroll={onScroll} className={cn('size-full', viewportClassName)} {...viewportProps}>
        {children}
      </RScroll.Viewport>
      <RScroll.Scrollbar
        orientation="vertical"
        className="z-20 flex w-2.5 touch-none select-none p-[2px] transition-opacity duration-200 data-[state=hidden]:opacity-0"
      >
        <RScroll.Thumb className="relative flex-1 rounded-full bg-[var(--yk-scroll)] hover:bg-[var(--yk-scroll-hover)]" />
      </RScroll.Scrollbar>
    </RScroll.Root>
  )
}

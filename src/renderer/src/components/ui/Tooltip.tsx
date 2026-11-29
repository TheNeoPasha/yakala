import * as RT from '@radix-ui/react-tooltip'
import type { ReactElement, ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { Kbd } from './Kbd'
import { FLOATING_COLLISION_PADDING } from './safeArea'

export const TooltipProvider = RT.Provider

interface TooltipProps {
  content: ReactNode
  children: ReactElement
  side?: 'top' | 'right' | 'bottom' | 'left'
  align?: 'start' | 'center' | 'end'
  shortcut?: string
  delay?: number
  className?: string
  /** Render nothing extra (e.g. while a menu from the same trigger is open). */
  disabled?: boolean
}

export function Tooltip({ content, children, side = 'top', align = 'center', shortcut, delay, className, disabled }: TooltipProps): ReactElement {
  if (!content || disabled) return children
  return (
    <RT.Root delayDuration={delay}>
      <RT.Trigger asChild>{children}</RT.Trigger>
      <RT.Portal>
        <RT.Content
          side={side}
          align={align}
          sideOffset={6}
          collisionPadding={FLOATING_COLLISION_PADDING}
          className={cn(
            'z-[90] flex max-w-72 items-center gap-2 rounded-8 border border-white/10 bg-[#1f1f28] px-2.5 py-1.5 text-12 font-medium text-[#f4f4f6] shadow-pop',
            'origin-[var(--radix-tooltip-content-transform-origin)] animate-pop-in',
            className
          )}
        >
          <span className="min-w-0">{content}</span>
          {shortcut ? <Kbd tone="dark">{shortcut}</Kbd> : null}
        </RT.Content>
      </RT.Portal>
    </RT.Root>
  )
}

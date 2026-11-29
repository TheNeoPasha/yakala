import * as RP from '@radix-ui/react-popover'
import type { ReactElement, ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { FLOATING_COLLISION_PADDING } from './safeArea'

export const Popover = RP.Root
export const PopoverTrigger = RP.Trigger
export const PopoverClose = RP.Close

export function PopoverContent({
  children,
  className,
  align = 'end',
  side = 'bottom'
}: {
  children: ReactNode
  className?: string
  align?: 'start' | 'center' | 'end'
  side?: 'top' | 'right' | 'bottom' | 'left'
}): ReactElement {
  return (
    <RP.Portal>
      <RP.Content
        align={align}
        side={side}
        sideOffset={8}
        collisionPadding={FLOATING_COLLISION_PADDING}
        className={cn(
          'z-[70] w-80 rounded-14 bg-popover p-4 shadow-pop outline-none',
          'origin-[var(--radix-popover-content-transform-origin)] animate-pop-in',
          className
        )}
      >
        {children}
      </RP.Content>
    </RP.Portal>
  )
}

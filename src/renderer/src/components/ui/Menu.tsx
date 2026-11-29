import * as RDM from '@radix-ui/react-dropdown-menu'
import { Check } from 'lucide-react'
import type { ReactElement, ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { Kbd } from './Kbd'
import { FLOATING_COLLISION_PADDING } from './safeArea'

export const Menu = RDM.Root
export const MenuTrigger = RDM.Trigger
export const MenuRadioGroup = RDM.RadioGroup

interface MenuContentProps {
  children: ReactNode
  align?: 'start' | 'center' | 'end'
  side?: 'top' | 'right' | 'bottom' | 'left'
  sideOffset?: number
  className?: string
  /** Keep focus where it was when the menu closes (context menus). */
  onCloseAutoFocus?: (e: Event) => void
}

export function MenuContent({ children, align = 'end', side = 'bottom', sideOffset = 6, className, onCloseAutoFocus }: MenuContentProps): ReactElement {
  return (
    <RDM.Portal>
      <RDM.Content
        align={align}
        side={side}
        sideOffset={sideOffset}
        collisionPadding={FLOATING_COLLISION_PADDING}
        loop
        onCloseAutoFocus={onCloseAutoFocus}
        className={cn(
          'z-[70] min-w-52 overflow-hidden rounded-14 bg-popover p-1 shadow-pop',
          'origin-[var(--radix-dropdown-menu-content-transform-origin)] animate-pop-in',
          className
        )}
      >
        {children}
      </RDM.Content>
    </RDM.Portal>
  )
}

const itemBase =
  'group relative flex h-8 cursor-default select-none items-center gap-2.5 rounded-8 px-2.5 text-13 text-fg outline-none ' +
  'data-[highlighted]:bg-raised data-[disabled]:pointer-events-none data-[disabled]:opacity-40 [&_svg]:size-4 [&_svg]:shrink-0'

interface MenuItemProps {
  icon?: ReactNode
  children: ReactNode
  shortcut?: string
  danger?: boolean
  disabled?: boolean
  onSelect?: (e: Event) => void
}

export function MenuItem({ icon, children, shortcut, danger, disabled, onSelect }: MenuItemProps): ReactElement {
  return (
    <RDM.Item
      disabled={disabled}
      onSelect={onSelect}
      className={cn(itemBase, danger ? 'text-danger-fg data-[highlighted]:bg-danger/12 [&_svg]:text-danger-fg' : '[&_svg]:text-muted')}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {shortcut ? <Kbd className="ml-4">{shortcut}</Kbd> : null}
    </RDM.Item>
  )
}

export function MenuRadioItem({ value, children, icon }: { value: string; children: ReactNode; icon?: ReactNode }): ReactElement {
  return (
    <RDM.RadioItem value={value} className={cn(itemBase, '[&_svg]:text-muted')}>
      {icon}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      <RDM.ItemIndicator>
        <Check className="!text-brand-fg" />
      </RDM.ItemIndicator>
    </RDM.RadioItem>
  )
}

export function MenuSeparator(): ReactElement {
  return <RDM.Separator className="mx-1 my-1 h-px bg-line" />
}

export function MenuLabel({ children }: { children: ReactNode }): ReactElement {
  return <RDM.Label className="px-2.5 pb-1 pt-1.5 text-11 font-semibold uppercase tracking-wider text-subtle">{children}</RDM.Label>
}

import type { ReactElement, ReactNode } from 'react'
import { cn } from '../../lib/cn'

/** Keyboard hint. "Ctrl+V" is split into separate keys. */
export function Kbd({ children, className, tone = 'default' }: { children: ReactNode; className?: string; tone?: 'default' | 'dark' }): ReactElement {
  const keys = typeof children === 'string' ? children.split('+') : [children]
  return (
    <span className={cn('inline-flex items-center gap-0.5', className)}>
      {keys.map((k, i) => (
        <kbd
          key={i}
          className={cn(
            'inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[5px] px-1 font-sans text-11 font-medium leading-none',
            tone === 'dark'
              ? 'border border-white/12 bg-white/8 text-white/70'
              : 'border border-line-strong bg-raised text-muted shadow-[inset_0_-1px_0_var(--yk-line-strong)]'
          )}
        >
          {k}
        </kbd>
      ))}
    </span>
  )
}

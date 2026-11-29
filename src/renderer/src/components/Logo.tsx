import type { ReactElement } from 'react'
import logoUrl from '../assets/logo.svg'
import { cn } from '../lib/cn'

export function Logo({ className, size = 22 }: { className?: string; size?: number }): ReactElement {
  return <img src={logoUrl} alt="" width={size} height={size} draggable={false} className={cn('shrink-0 select-none', className)} />
}

export function Wordmark({ className }: { className?: string }): ReactElement {
  return <span className={cn('text-[15px] font-semibold tracking-[-0.02em] text-fg', className)}>Yakala</span>
}

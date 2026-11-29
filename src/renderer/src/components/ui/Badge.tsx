import type { ComponentProps, ReactElement } from 'react'
import { cn } from '../../lib/cn'

export type BadgeTone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info' | 'outline' | 'hdr' | 'strong'

const tones: Record<BadgeTone, string> = {
  neutral: 'bg-[color-mix(in_oklab,var(--yk-fg)_7%,transparent)] text-muted',
  strong: 'bg-[color-mix(in_oklab,var(--yk-fg)_9%,transparent)] text-fg',
  brand: 'bg-brand/14 text-brand-fg',
  success: 'bg-success/13 text-success-fg',
  warning: 'bg-warning/15 text-warning-fg',
  danger: 'bg-danger/13 text-danger-fg',
  info: 'bg-info/13 text-info-fg',
  outline: 'border border-line-strong text-muted',
  hdr: 'text-white bg-[linear-gradient(110deg,#f59e0b,#ff4f9a)]'
}

export interface BadgeProps extends ComponentProps<'span'> {
  tone?: BadgeTone
  size?: 'xs' | 'sm'
}

export function Badge({ tone = 'neutral', size = 'xs', className, ...rest }: BadgeProps): ReactElement {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 whitespace-nowrap font-semibold [&_svg]:shrink-0',
        size === 'xs' ? 'h-[18px] rounded-[5px] px-1.5 text-11 [&_svg]:size-3' : 'h-6 rounded-8 px-2 text-12 [&_svg]:size-3.5',
        tones[tone],
        className
      )}
      {...rest}
    />
  )
}

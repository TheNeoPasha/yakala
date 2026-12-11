import type { ReactElement } from 'react'
import { cn } from '../../lib/cn'
import { progressOffset } from './progress'

export type ProgressTone = 'brand' | 'paused' | 'success' | 'danger'

interface ProgressBarProps {
  /** 0..100, or undefined for an indeterminate bar. */
  value?: number
  tone?: ProgressTone
  /** A calm pulse while data is flowing. */
  active?: boolean
  size?: 'xs' | 'sm' | 'md'
  className?: string
  label?: string
}

const fills: Record<ProgressTone, string> = {
  brand: 'bg-brand',
  paused: 'bg-[#8b8b94] light:bg-[#b4b4bc]',
  success: 'bg-success',
  danger: 'bg-danger'
}

const heights = { xs: 'h-1', sm: 'h-1.5', md: 'h-2' } as const

export function ProgressBar({ value, tone = 'brand', active, size = 'sm', className, label }: ProgressBarProps): ReactElement {
  const indeterminate = value === undefined || !Number.isFinite(value)
  const pct = indeterminate ? 0 : Math.min(100, Math.max(0, value))
  const offset = progressOffset(value)
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={indeterminate ? undefined : Math.round(pct)}
      className={cn('relative w-full overflow-hidden rounded-full bg-[var(--yk-track)]', heights[size], className)}
    >
      {indeterminate ? (
        <div className={cn('absolute inset-y-0 left-0 w-2/5 rounded-full animate-indeterminate', fills[tone])} />
      ) : (
        // Only transforms move: a full-width rounded "window" slides in from the left while the
        // fill inside slides back by the same amount, so the colours stay anchored to the
        // track. Both run on the compositor; a width transition re-laid out and re-painted the
        // whole window every frame while anything was downloading.
        <div
          data-progress-fill
          className="absolute inset-0 overflow-hidden rounded-full transition-transform duration-500 ease-out"
          style={{ transform: `translateX(${offset}%)` }}
        >
          <div
            className={cn('absolute inset-0 transition-transform duration-500 ease-out', fills[tone], active && 'animate-breathe')}
            style={{ transform: `translateX(${-offset}%)` }}
          />
        </div>
      )}
    </div>
  )
}

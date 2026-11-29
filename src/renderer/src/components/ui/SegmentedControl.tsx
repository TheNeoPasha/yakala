import { motion } from 'motion/react'
import { useId, useRef, type KeyboardEvent, type ReactElement, type ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { Tooltip } from './Tooltip'

export interface SegmentOption<V extends string> {
  value: V
  label: ReactNode
  icon?: ReactNode
  tooltip?: string
  disabled?: boolean
}

interface SegmentedControlProps<V extends string> {
  value: V
  onChange: (v: V) => void
  options: ReadonlyArray<SegmentOption<V>>
  label: string
  size?: 'sm' | 'md'
  className?: string
  fullWidth?: boolean
}

/** Radio group with a sliding pill (role="radiogroup", arrow keys move the selection). */
export function SegmentedControl<V extends string>({
  value,
  onChange,
  options,
  label,
  size = 'md',
  className,
  fullWidth
}: SegmentedControlProps<V>): ReactElement {
  const layoutId = useId()
  const refs = useRef<Array<HTMLButtonElement | null>>([])

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']
    if (!keys.includes(e.key)) return
    e.preventDefault()
    const enabled = options.map((o, i) => (o.disabled ? -1 : i)).filter((i) => i >= 0)
    const cur = Math.max(0, enabled.indexOf(options.findIndex((o) => o.value === value)))
    let next = cur
    if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = enabled.length - 1
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (cur - 1 + enabled.length) % enabled.length
    else next = (cur + 1) % enabled.length
    const idx = enabled[next]
    onChange(options[idx].value)
    refs.current[idx]?.focus()
  }

  return (
    <div
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn(
        'relative inline-flex items-center gap-0.5 rounded-10 border border-line bg-sunken p-[3px]',
        fullWidth && 'flex w-full',
        className
      )}
    >
      {options.map((o, i) => {
        const selected = o.value === value
        const btn = (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            disabled={o.disabled}
            onClick={() => onChange(o.value)}
            className={cn(
              'relative inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-8 font-medium transition-colors duration-150 disabled:opacity-40',
              size === 'sm' ? 'h-6 px-2.5 text-12' : 'h-7 px-3 text-13',
              fullWidth && 'flex-1',
              selected ? 'text-fg' : 'text-muted hover:text-fg',
              '[&_svg]:size-3.5'
            )}
          >
            {selected ? (
              <motion.span
                layoutId={layoutId}
                className="absolute inset-0 rounded-8 border border-line bg-card shadow-[0_1px_2px_rgb(0_0_0/0.18)] dark:bg-raised"
                transition={{ type: 'spring', bounce: 0.18, duration: 0.38 }}
              />
            ) : null}
            <span className="relative z-10 inline-flex items-center gap-1.5">
              {o.icon}
              {o.label}
            </span>
          </button>
        )
        return o.tooltip ? (
          <Tooltip key={o.value} content={o.tooltip}>
            {btn}
          </Tooltip>
        ) : (
          btn
        )
      })}
    </div>
  )
}

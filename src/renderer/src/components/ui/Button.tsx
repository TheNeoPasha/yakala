import { LoaderCircle } from 'lucide-react'
import type { ComponentProps, ReactElement, ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { Tooltip } from './Tooltip'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle'
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg'

const base =
  'relative inline-flex shrink-0 items-center justify-center whitespace-nowrap font-medium select-none ' +
  'transition-[background-color,color,box-shadow,filter,transform,opacity] duration-150 ease-out ' +
  'active:scale-[0.98] disabled:pointer-events-none disabled:opacity-45 aria-disabled:pointer-events-none aria-disabled:opacity-45'

const variants: Record<ButtonVariant, string> = {
  primary: 'text-white bg-brand-gradient shadow-brand hover:brightness-110 active:brightness-95',
  secondary:
    'bg-raised text-fg border border-line hover:bg-[color-mix(in_oklab,var(--yk-raised),var(--yk-fg)_5%)] light:bg-card light:border-line-strong light:shadow-card light:hover:bg-raised',
  ghost: 'text-muted hover:text-fg hover:bg-raised',
  subtle: 'text-fg bg-[color-mix(in_oklab,var(--yk-fg)_6%,transparent)] hover:bg-[color-mix(in_oklab,var(--yk-fg)_10%,transparent)]',
  danger: 'text-white bg-danger hover:brightness-110 shadow-[0_6px_18px_-8px_rgb(239_68_68/0.7)]'
}

const sizes: Record<ButtonSize, string> = {
  xs: 'h-6 gap-1 rounded-6 px-2 text-12',
  sm: 'h-7 gap-1.5 rounded-8 px-2.5 text-12',
  md: 'h-9 gap-2 rounded-10 px-3.5 text-13',
  lg: 'h-11 gap-2 rounded-14 px-5 text-14 font-semibold'
}

export interface ButtonProps extends ComponentProps<'button'> {
  variant?: ButtonVariant
  size?: ButtonSize
  icon?: ReactNode
  iconRight?: ReactNode
  loading?: boolean
}

export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  iconRight,
  loading,
  className,
  children,
  disabled,
  type = 'button',
  ...rest
}: ButtonProps): ReactElement {
  return (
    <button
      type={type}
      className={cn(base, variants[variant], sizes[size], className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : icon}
      {children}
      {iconRight}
    </button>
  )
}

const iconSizes = {
  sm: 'size-7 rounded-8 [&_svg]:size-[15px]',
  md: 'size-8 rounded-10 [&_svg]:size-4',
  lg: 'size-9 rounded-10 [&_svg]:size-[18px]'
} as const

export interface IconButtonProps extends Omit<ComponentProps<'button'>, 'children'> {
  label: string
  icon: ReactNode
  variant?: ButtonVariant
  size?: keyof typeof iconSizes
  shortcut?: string
  tooltipSide?: 'top' | 'right' | 'bottom' | 'left'
  /** Hide the tooltip (e.g. the label is already visible next to it). */
  noTooltip?: boolean
}

export function IconButton({
  label,
  icon,
  variant = 'ghost',
  size = 'md',
  shortcut,
  tooltipSide = 'top',
  noTooltip,
  className,
  type = 'button',
  ...rest
}: IconButtonProps): ReactElement {
  const btn = (
    <button
      type={type}
      aria-label={label}
      className={cn(base, variants[variant], iconSizes[size], 'px-0', className)}
      {...rest}
    >
      {icon}
    </button>
  )
  if (noTooltip) return btn
  return (
    <Tooltip content={label} shortcut={shortcut} side={tooltipSide}>
      {btn}
    </Tooltip>
  )
}

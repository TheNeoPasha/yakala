/** Form controls on Radix primitives: Switch, Checkbox, Slider, Select. */
import * as RCheckbox from '@radix-ui/react-checkbox'
import * as RSelect from '@radix-ui/react-select'
import * as RSlider from '@radix-ui/react-slider'
import * as RSwitch from '@radix-ui/react-switch'
import { Check, ChevronDown, Minus } from 'lucide-react'
import type { ReactElement, ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { FLOATING_COLLISION_PADDING } from './safeArea'

/* ------------------------------------------------------------------------------ Switch */

interface SwitchProps {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  label?: string
  id?: string
  disabled?: boolean
  size?: 'sm' | 'md'
}

export function Switch({ checked, onCheckedChange, label, id, disabled, size = 'md' }: SwitchProps): ReactElement {
  return (
    <RSwitch.Root
      id={id}
      checked={checked}
      onCheckedChange={onCheckedChange}
      disabled={disabled}
      aria-label={label}
      className={cn(
        'group relative inline-flex shrink-0 items-center rounded-full border border-line-strong bg-[var(--yk-track)] transition-[background-color,border-color] duration-200',
        'data-[state=checked]:border-transparent data-[state=checked]:bg-brand disabled:opacity-45',
        size === 'md' ? 'h-[22px] w-[38px]' : 'h-[18px] w-[30px]'
      )}
    >
      <RSwitch.Thumb
        className={cn(
          'block rounded-full bg-white shadow-[0_1px_3px_rgb(0_0_0/0.35)] transition-transform duration-200 ease-out-soft',
          size === 'md'
            ? 'size-4 translate-x-[2px] data-[state=checked]:translate-x-[18px]'
            : 'size-3 translate-x-[2px] data-[state=checked]:translate-x-[14px]'
        )}
      />
    </RSwitch.Root>
  )
}

/* ---------------------------------------------------------------------------- Checkbox */

interface CheckboxProps {
  checked: boolean | 'indeterminate'
  onCheckedChange: (checked: boolean) => void
  label?: string
  disabled?: boolean
  className?: string
}

export function Checkbox({ checked, onCheckedChange, label, disabled, className }: CheckboxProps): ReactElement {
  return (
    <RCheckbox.Root
      checked={checked}
      onCheckedChange={(v) => onCheckedChange(v === true)}
      disabled={disabled}
      aria-label={label}
      className={cn(
        'grid size-[18px] shrink-0 place-items-center rounded-[6px] border border-line-strong bg-card transition-colors',
        'data-[state=checked]:border-transparent data-[state=checked]:bg-brand',
        'data-[state=indeterminate]:border-transparent data-[state=indeterminate]:bg-brand disabled:opacity-40',
        className
      )}
    >
      <RCheckbox.Indicator className="text-white">
        {checked === 'indeterminate' ? <Minus className="size-3" strokeWidth={3} /> : <Check className="size-3" strokeWidth={3} />}
      </RCheckbox.Indicator>
    </RCheckbox.Root>
  )
}

/* ------------------------------------------------------------------------------ Slider */

interface SliderProps {
  value: number
  min: number
  max: number
  step?: number
  onValueChange: (v: number) => void
  onValueCommit?: (v: number) => void
  label: string
  className?: string
}

export function Slider({ value, min, max, step = 1, onValueChange, onValueCommit, label, className }: SliderProps): ReactElement {
  return (
    <RSlider.Root
      value={[value]}
      min={min}
      max={max}
      step={step}
      onValueChange={(v) => onValueChange(v[0])}
      onValueCommit={onValueCommit ? (v) => onValueCommit(v[0]) : undefined}
      className={cn('relative flex h-5 w-full touch-none select-none items-center', className)}
    >
      <RSlider.Track className="relative h-1.5 grow overflow-hidden rounded-full bg-[var(--yk-track)]">
        <RSlider.Range className="absolute h-full rounded-full bg-brand" />
      </RSlider.Track>
      <RSlider.Thumb
        aria-label={label}
        className="block size-[18px] rounded-full border-2 border-white bg-brand shadow-[0_2px_8px_rgb(117_71_255/0.55)] transition-transform hover:scale-110 focus-visible:scale-110"
      />
    </RSlider.Root>
  )
}

/* ------------------------------------------------------------------------------ Select */

export interface SelectOption<V extends string> {
  value: V
  label: ReactNode
  hint?: ReactNode
  /** The label in full, for one that may be too long for the list. */
  title?: string
}

interface SelectProps<V extends string> {
  value: V
  onValueChange: (v: V) => void
  options: ReadonlyArray<SelectOption<V>>
  label: string
  className?: string
  /** Shown while `value` is '' (nothing chosen). */
  placeholder?: ReactNode
}

export function Select<V extends string>({ value, onValueChange, options, label, className, placeholder }: SelectProps<V>): ReactElement {
  return (
    <RSelect.Root value={value} onValueChange={(v) => onValueChange(v as V)}>
      <RSelect.Trigger
        aria-label={label}
        className={cn(
          'inline-flex h-9 min-w-44 items-center justify-between gap-2 rounded-10 border border-line bg-raised px-3 text-13 text-fg transition-colors',
          'hover:bg-[color-mix(in_oklab,var(--yk-raised),var(--yk-fg)_5%)] light:border-line-strong light:bg-card light:shadow-card',
          className
        )}
      >
        <span className="min-w-0 truncate">
          <RSelect.Value placeholder={placeholder} />
        </span>
        <RSelect.Icon>
          <ChevronDown className="size-4 shrink-0 text-muted" />
        </RSelect.Icon>
      </RSelect.Trigger>
      <RSelect.Portal>
        <RSelect.Content
          position="popper"
          sideOffset={6}
          collisionPadding={FLOATING_COLLISION_PADDING}
          className="z-[75] max-h-[min(360px,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] max-w-[min(420px,calc(100vw-32px))] overflow-hidden rounded-14 bg-popover p-1 shadow-pop animate-pop-in"
        >
          <RSelect.Viewport>
            {options.map((o) => (
              <RSelect.Item
                key={o.value}
                value={o.value}
                title={o.title}
                className="relative flex h-8 cursor-default select-none items-center gap-2 rounded-8 pl-2.5 pr-8 text-13 text-fg outline-none data-[highlighted]:bg-raised"
              >
                <span className="min-w-0 truncate">
                  <RSelect.ItemText>{o.label}</RSelect.ItemText>
                </span>
                {o.hint ? <span className="ml-auto shrink-0 text-12 text-subtle">{o.hint}</span> : null}
                <RSelect.ItemIndicator className="absolute right-2.5">
                  <Check className="size-4 text-brand-fg" />
                </RSelect.ItemIndicator>
              </RSelect.Item>
            ))}
          </RSelect.Viewport>
        </RSelect.Content>
      </RSelect.Portal>
    </RSelect.Root>
  )
}

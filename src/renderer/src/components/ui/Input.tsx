import type { ComponentProps, ReactElement, ReactNode } from 'react'
import { cn } from '../../lib/cn'

export interface InputProps extends ComponentProps<'input'> {
  icon?: ReactNode
  right?: ReactNode
  invalid?: boolean
  wrapperClassName?: string
  inputSize?: 'sm' | 'md'
}

export function Input({ icon, right, invalid, className, wrapperClassName, inputSize = 'md', ...rest }: InputProps): ReactElement {
  return (
    <div
      className={cn(
        'group relative flex items-center rounded-10 border bg-sunken transition-[border-color,box-shadow] duration-150',
        'focus-within:border-brand/60 focus-within:shadow-[0_0_0_3px_rgb(117_71_255/0.16)]',
        'light:bg-card light:shadow-card',
        invalid ? 'border-danger/60' : 'border-line light:border-line-strong',
        inputSize === 'sm' ? 'h-8' : 'h-9',
        wrapperClassName
      )}
    >
      {icon ? <span className="pointer-events-none flex pl-2.5 text-subtle [&_svg]:size-4">{icon}</span> : null}
      <input
        spellCheck={false}
        autoComplete="off"
        className={cn(
          'h-full min-w-0 flex-1 bg-transparent px-2.5 text-13 text-fg outline-none placeholder:text-subtle',
          icon && 'pl-2',
          className
        )}
        aria-invalid={invalid || undefined}
        {...rest}
      />
      {right ? <span className="flex items-center pr-1.5">{right}</span> : null}
    </div>
  )
}

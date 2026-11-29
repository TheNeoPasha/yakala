/** Skeleton, Spinner and EmptyState. */
import { LoaderCircle } from 'lucide-react'
import type { ReactElement, ReactNode } from 'react'
import { cn } from '../../lib/cn'

export function Skeleton({ className }: { className?: string }): ReactElement {
  return <div aria-hidden className={cn('skeleton rounded-8', className)} />
}

export function Spinner({ className }: { className?: string }): ReactElement {
  return <LoaderCircle aria-hidden className={cn('size-4 animate-spin text-muted', className)} />
}

interface EmptyStateProps {
  icon?: ReactNode
  title: ReactNode
  description?: ReactNode
  children?: ReactNode
  className?: string
}

export function EmptyState({ icon, title, description, children, className }: EmptyStateProps): ReactElement {
  return (
    <div className={cn('flex flex-col items-center justify-center px-6 py-10 text-center', className)}>
      {icon ? (
        <div className="mb-4 grid size-12 place-items-center rounded-14 border border-line bg-raised text-muted [&_svg]:size-5">{icon}</div>
      ) : null}
      <h3 className="text-14 font-semibold text-fg">{title}</h3>
      {description ? <p className="mt-1 max-w-sm text-13 text-muted">{description}</p> : null}
      {children ? <div className="mt-4 flex items-center gap-2">{children}</div> : null}
    </div>
  )
}

import { useEffect, useId, useState, type ReactElement, type ReactNode } from 'react'
import { Slider, Switch } from '../../components/ui/Controls'
import { cn } from '../../lib/cn'

export function Section({ id, title, icon, children }: { id: string; title: string; icon: ReactNode; children: ReactNode }): ReactElement {
  return (
    <section id={`settings-${id}`} data-section={id} className="scroll-mt-6 pt-8 first:pt-2">
      <h2 className="mb-3 flex items-center gap-2 text-14 font-semibold text-fg [&_svg]:size-4 [&_svg]:text-brand-fg">
        {icon}
        {title}
      </h2>
      <div className="divide-y divide-line overflow-hidden rounded-14 border border-line bg-card shadow-card">{children}</div>
    </section>
  )
}

interface RowProps {
  title: ReactNode
  hint?: ReactNode
  children?: ReactNode
  /** Control goes under the text (wide controls). */
  stacked?: boolean
  htmlFor?: string
  className?: string
}

export function Row({ title, hint, children, stacked, htmlFor, className }: RowProps): ReactElement {
  return (
    <div className={cn('px-5 py-4', stacked ? 'space-y-3' : 'flex items-center justify-between gap-6', className)}>
      <div className="min-w-0">
        <label htmlFor={htmlFor} className="block text-14 font-medium text-fg">
          {title}
        </label>
        {hint ? <p className="mt-0.5 text-12 leading-[17px] text-muted">{hint}</p> : null}
      </div>
      {children ? <div className={cn(stacked ? '' : 'shrink-0')}>{children}</div> : null}
    </div>
  )
}

export function SwitchRow({ title, hint, checked, onChange }: { title: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }): ReactElement {
  const id = useId()
  return (
    <Row title={title} hint={hint} htmlFor={id}>
      <Switch id={id} checked={checked} onCheckedChange={onChange} label={title} />
    </Row>
  )
}

/** Slider that shows the live value while dragging and saves on release. */
export function SliderRow({
  title,
  hint,
  value,
  min,
  max,
  onCommit,
  format = (v) => String(v)
}: {
  title: string
  hint?: string
  value: number
  min: number
  max: number
  onCommit: (v: number) => void
  format?: (v: number) => string
}): ReactElement {
  const [local, setLocal] = useState(value)
  useEffect(() => setLocal(value), [value])
  return (
    <Row title={title} hint={hint}>
      <div className="flex w-[240px] items-center gap-3">
        <Slider value={local} min={min} max={max} onValueChange={setLocal} onValueCommit={onCommit} label={title} />
        <span className="w-8 shrink-0 text-right text-14 font-semibold text-fg tabular">{format(local)}</span>
      </div>
    </Row>
  )
}

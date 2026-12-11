/** "Bir kısmını indir": two time fields, a range on the video's length and its chapters. Closed by default. */
import * as RSlider from '@radix-ui/react-slider'
import { Info, Scissors, X } from 'lucide-react'
import { useId, useState, type KeyboardEvent, type ReactElement } from 'react'
import { CLIP_MIN_SECONDS, formatClipTime, parseClipTime } from '../../../../shared/clip'
import type { Chapter } from '../../../../shared/types'
import { Button } from '../../components/ui/Button'
import { Select } from '../../components/ui/Controls'
import { Input } from '../../components/ui/Input'
import { Tooltip } from '../../components/ui/Tooltip'
import { useFmt, useT } from '../../i18n/useT'
import { cn } from '../../lib/cn'
import type { ClipReading, ClipState } from './clip'

/** Pressed while a part is chosen. It keeps its name: one that said what closing does read like a second download button. */
export function ClipToggle({ open, onToggle }: { open: boolean; onToggle: () => void }): ReactElement {
  const t = useT()
  return (
    <Tooltip content={open ? t.add.clip.closeTip : t.add.clip.openTip}>
      <Button
        size="sm"
        className={cn('mt-3', open && 'border-brand/45 bg-brand/14 hover:bg-brand/20 light:border-brand/45 light:bg-brand/14 light:hover:bg-brand/20')}
        icon={<Scissors className={cn('size-3.5', open && 'text-brand-fg')} />}
        iconRight={open ? <X className="-mr-0.5 size-3.5 text-muted" /> : undefined}
        aria-pressed={open}
        onClick={onToggle}
      >
        {t.add.clip.open}
      </Button>
    </Tooltip>
  )
}

interface TimeFieldProps {
  label: string
  autoFocus?: boolean
  value: string
  invalid: boolean
  describedBy?: string
  onChange: (text: string) => void
  /** The field was left with this text in it. */
  onLeave: (text: string) => void
  onStep: (by: number) => void
}

function TimeField({ label, value, invalid, describedBy, autoFocus, onChange, onLeave, onStep }: TimeFieldProps): ReactElement {
  const id = useId()
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    e.preventDefault()
    onStep((e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1))
  }
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-11 font-medium text-subtle">
        {label}
      </label>
      <Input
        id={id}
        value={value}
        invalid={invalid}
        aria-describedby={describedBy}
        onChange={(e) => onChange(e.target.value)}
        onBlur={(e) => {
          // Not before the focus has arrived in the next field. If something in the dialog vanishes while it is on its way
          // (the cover's placeholder, with any change React makes now), Radix takes the focus for lost and gives it to the
          // dialog, and what is typed next goes nowhere.
          const text = e.target.value
          setTimeout(() => onLeave(text))
        }}
        onFocus={(e) => e.target.select()}
        onKeyDown={onKeyDown}
        autoFocus={autoFocus}
        data-enter-submits
        wrapperClassName={cn('w-[92px]', invalid && 'focus-within:border-danger/60 focus-within:shadow-[0_0_0_3px_rgb(239_68_68/0.16)]')}
        className="text-center font-semibold tabular"
      />
    </div>
  )
}

export function ClipPanel({
  state,
  reading,
  duration,
  chapters,
  audio,
  wholeSize,
  onChange
}: {
  state: ClipState
  reading: ClipReading
  duration: number
  chapters: readonly Chapter[]
  /** A sound-only quality is chosen: it starts exactly where asked. */
  audio: boolean
  /** Set when the site gives this quality only as a whole: its size as text ('' unknown). */
  wholeSize?: string
  onChange: (change: (s: ClipState) => ClipState) => void
}): ReactElement {
  const t = useT()
  const fmt = useFmt()
  const c = t.add.clip
  const noteId = useId()
  // The slider stays where it was while a field holds something unreadable.
  const [last, setLast] = useState<[number, number]>([0, duration])
  const start = parseClipTime(state.start)
  const end = parseClipTime(state.end)
  const ok = start !== undefined && end !== undefined && start <= end && end <= Math.ceil(duration)
  const pos: [number, number] = ok ? [start, Math.min(end, duration)] : last
  if (ok && (last[0] !== pos[0] || last[1] !== pos[1])) setLast(pos)

  const set = (a: number, b: number): void => onChange((s) => ({ ...s, start: formatClipTime(a), end: formatClipTime(b) }))
  const step = (which: 'start' | 'end', by: number): void => {
    const a = start ?? pos[0]
    const b = end ?? pos[1]
    if (which === 'start') set(Math.max(0, Math.min(a + by, b - CLIP_MIN_SECONDS)), b)
    else set(a, Math.min(Math.floor(duration), Math.max(b + by, a + CLIP_MIN_SECONDS)))
  }
  const field = (name: 'start' | 'end'): Omit<TimeFieldProps, 'label'> => ({
    value: state[name],
    invalid: reading.field === name,
    describedBy: noteId,
    onChange: (text) => onChange((s) => ({ ...s, [name]: text })),
    // 1.20 becomes 1:20, unless something else stands there by now.
    onLeave: (text) => {
      const v = parseClipTime(text)
      if (v !== undefined) onChange((s) => (s[name] === text ? { ...s, [name]: formatClipTime(v) } : s))
    },
    onStep: (by) => step(name, by)
  })
  const picked = chapters.findIndex((x) => x.title === reading.range?.chapter && Math.abs(x.start - (start ?? -1)) < 0.5)
  const message = reading.error === 'time' ? c.badTime : reading.error === 'order' ? c.badOrder : reading.error === 'late' ? c.tooLate(fmt.duration(duration)) : undefined
  const max = Math.max(1, Math.floor(duration))

  return (
    <section aria-label={c.open} className="mt-4 rounded-14 border border-line bg-sunken px-3.5 pb-3 pt-2.5">
      <div className="flex items-end gap-2.5">
        <TimeField autoFocus label={c.start} {...field('start')} />
        <span aria-hidden className="pb-2 text-13 text-subtle">
          –
        </span>
        <TimeField label={c.end} {...field('end')} />
        <span className="min-w-0 flex-1 truncate pb-2 text-12 text-muted tabular">{!reading.error ? c.length(fmt.length(pos[1] - pos[0])) : ''}</span>
        {chapters.length > 1 ? (
          <Select
            label={c.chapter}
            placeholder={c.chapter}
            value={picked >= 0 ? String(picked) : ''}
            onValueChange={(v) => {
              const x = chapters[Number(v)]
              if (x) set(x.start, Math.min(x.end, Math.floor(duration)))
            }}
            options={chapters.map((x, i) => ({ value: String(i), label: x.title, title: x.title, hint: <span className="tabular">{formatClipTime(x.start)}</span> }))}
            className="min-w-0 max-w-[260px]"
          />
        ) : null}
      </div>
      <RSlider.Root
        value={pos}
        min={0}
        max={max}
        step={1}
        minStepsBetweenThumbs={CLIP_MIN_SECONDS}
        onValueChange={([a, b]) => set(a, b)}
        className="relative mt-3 flex h-5 w-full touch-none select-none items-center"
      >
        <RSlider.Track className="relative h-1.5 grow overflow-hidden rounded-full bg-[var(--yk-track)]">
          <RSlider.Range className="absolute h-full rounded-full bg-brand" />
        </RSlider.Track>
        {[c.start, c.end].map((label, i) => (
          <RSlider.Thumb
            key={label}
            aria-label={label}
            aria-valuetext={formatClipTime(pos[i])}
            className="block size-[18px] rounded-full border-2 border-white bg-brand shadow-[0_2px_8px_rgb(117_71_255/0.55)] transition-transform hover:scale-110 focus-visible:scale-110"
          />
        ))}
      </RSlider.Root>
      <div aria-hidden className="mt-0.5 flex justify-between text-11 text-subtle tabular">
        <span>0:00</span>
        <span>{fmt.duration(duration)}</span>
      </div>
      <p id={noteId} role={message ? 'alert' : undefined} className={message ? 'mt-1.5 flex items-start gap-1.5 text-12 leading-4 text-danger-fg' : 'mt-1.5 flex items-start gap-1.5 text-12 leading-4 text-muted'}>
        <Info className="mt-px size-3.5 shrink-0" />
        <span>{message ?? [wholeSize === undefined ? '' : c.noteWhole(wholeSize), audio ? c.noteAudio : c.noteVideo].filter(Boolean).join(' ')}</span>
      </p>
    </section>
  )
}

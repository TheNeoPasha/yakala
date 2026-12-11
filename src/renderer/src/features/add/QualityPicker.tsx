/** Quality cards, the "all formats" table and subtitle chips. */
import { Check, Captions, CircleCheck, MonitorSmartphone } from 'lucide-react'
import { useRef, type KeyboardEvent, type ReactElement } from 'react'
import type { QualityOption, RawFormat, SubtitleTrack } from '../../../../shared/types'
import { Badge } from '../../components/ui/Badge'
import { Switch } from '../../components/ui/Controls'
import { Tooltip } from '../../components/ui/Tooltip'
import { languageName } from '../../i18n'
import { useFmt, useLang, useT } from '../../i18n/useT'
import { cn } from '../../lib/cn'
import { formatHeadline, shortCodec, subtitleKey, type DefaultPick, type DefaultReason } from './requests'

/** Arrow-key handling for a set of radio-like buttons (roving focus). */
function useRovingRadios(count: number, current: number, onPick: (i: number) => void) {
  const refs = useRef<Array<HTMLButtonElement | null>>([])
  const onKeyDown = (e: KeyboardEvent): void => {
    const forward = e.key === 'ArrowRight' || e.key === 'ArrowDown'
    const back = e.key === 'ArrowLeft' || e.key === 'ArrowUp'
    if (!forward && !back) return
    e.preventDefault()
    const from = current < 0 ? 0 : current
    const next = (from + (forward ? 1 : -1) + count) % count
    onPick(next)
    refs.current[next]?.focus()
  }
  return { refs, onKeyDown }
}

function QualityCard({
  option,
  selected,
  tabbable,
  onSelect,
  buttonRef,
  badge,
  size
}: {
  option: QualityOption
  selected: boolean
  tabbable: boolean
  onSelect: () => void
  buttonRef: (el: HTMLButtonElement | null) => void
  /** Why this card is the pre-selected one ("Önerilen" / "Varsayılan"), if it is. */
  badge?: DefaultReason
  size?: { bytes?: number; approx?: boolean }
}): ReactElement {
  const t = useT()
  const fmt = useFmt()
  const top = /^(8K|4K)/.test(option.label)
  const editFriendly = option.kind !== 'audio' && !!option.compatible
  const tip = option.lossless === false ? t.add.convertedTip : editFriendly ? t.add.compatibleTip : undefined
  const card = (
    <button
      ref={buttonRef}
      type="button"
      role="radio"
      aria-checked={selected}
      tabIndex={tabbable ? 0 : -1}
      data-enter-submits
      onClick={onSelect}
      className={cn(
        'group relative flex min-h-[92px] flex-col items-start rounded-14 p-3 text-left transition-[background-color,border-color,box-shadow,transform] duration-150',
        'active:scale-[0.985]',
        selected
          ? 'brand-frame shadow-[0_8px_24px_-12px_rgb(117_71_255/0.6)] [--yk-ring-bg:color-mix(in_oklab,var(--yk-card),var(--yk-brand)_7%)]'
          : 'border-[1.5px] border-line bg-sunken hover:border-line-strong hover:bg-raised light:bg-card'
      )}
    >
      <span
        className={cn(
          'absolute right-2.5 top-2.5 grid size-[18px] place-items-center rounded-full border transition-colors',
          selected ? 'border-transparent bg-brand text-white' : 'border-line-strong text-transparent'
        )}
        aria-hidden
      >
        <Check className="size-3" strokeWidth={3.5} />
      </span>
      <span className={cn('pr-6 text-[19px] font-bold leading-6 tracking-[-0.02em] tabular', top ? 'text-brand-fg' : 'text-fg')}>
        {option.label}
      </span>
      {option.detail ? <span className="mt-0.5 line-clamp-1 pr-1 text-12 text-muted">{option.detail}</span> : null}
      <span className="mt-auto flex w-full flex-wrap items-center gap-1 pt-2">
        <span className="mr-auto text-13 font-semibold text-fg tabular">
          {size?.bytes ? fmt.bytes(size.bytes, { approx: size.approx }) : <span className="font-normal text-subtle">{t.add.sizeUnknown}</span>}
        </span>
        {option.hdr ? <Badge tone="hdr">{t.add.hdr}</Badge> : null}
        {option.lossless === false ? <Badge tone="warning">{t.add.converted}</Badge> : null}
        <Badge tone="outline">{option.ext.toUpperCase()}</Badge>
      </span>
      {badge || option.compatible ? (
        <span className="mt-1.5 flex min-w-0 max-w-full flex-wrap gap-1">
          {badge ? <Badge tone="brand">{badge === 'default' ? t.add.defaultBadge : t.add.recommended}</Badge> : null}
          {option.compatible ? (
            <Badge tone="success" className="min-w-0 max-w-full shrink">
              {editFriendly ? <MonitorSmartphone /> : <CircleCheck />}
              <span className="truncate">{editFriendly ? t.add.compatible : t.add.compatibleAudio}</span>
            </Badge>
          ) : null}
        </span>
      ) : null}
    </button>
  )
  return tip ? (
    <Tooltip content={tip} delay={editFriendly ? 600 : 300}>
      {card}
    </Tooltip>
  ) : (
    card
  )
}

export function QualityGrid({
  options,
  selectedId,
  onSelect,
  label,
  defaultPick,
  sizeOf = (o) => ({ bytes: o.filesize, approx: o.filesizeApprox })
}: {
  options: QualityOption[]
  selectedId: string | null
  onSelect: (o: QualityOption) => void
  label: string
  /** The pre-selected option and why; that card (only that one) carries the badge. */
  defaultPick?: DefaultPick
  /** The size a card shows: the part's while only a part is downloaded. */
  sizeOf?: (o: QualityOption) => { bytes?: number; approx?: boolean }
}): ReactElement {
  const current = options.findIndex((o) => o.id === selectedId)
  const { refs, onKeyDown } = useRovingRadios(options.length, current, (i) => onSelect(options[i]))
  return (
    <div role="radiogroup" aria-label={label} onKeyDown={onKeyDown} className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-2.5">
      {options.map((o, i) => (
        <QualityCard
          key={o.id}
          option={o}
          selected={o.id === selectedId}
          tabbable={current < 0 ? i === 0 : i === current}
          onSelect={() => onSelect(o)}
          size={sizeOf(o)}
          badge={defaultPick?.option.id === o.id ? defaultPick.reason : undefined}
          buttonRef={(el) => {
            refs.current[i] = el
          }}
        />
      ))}
    </div>
  )
}

const FORMAT_COLS = 'grid grid-cols-[60px_minmax(92px,1fr)_46px_minmax(80px,1fr)_74px_82px_minmax(96px,1.2fr)] items-center'

export function FormatsTable({
  formats,
  selectedId,
  onSelect
}: {
  formats: RawFormat[]
  selectedId: string | null
  onSelect: (f: RawFormat) => void
}): ReactElement {
  const t = useT()
  const fmt = useFmt()
  // Best first is easier to scan; yt-dlp lists worst → best.
  const rows = [...formats].reverse()
  const current = rows.findIndex((f) => f.id === selectedId)
  const { refs, onKeyDown } = useRovingRadios(rows.length, current, (i) => onSelect(rows[i]))
  const cell = 'truncate px-2.5 py-1.5'
  return (
    <div className="overflow-hidden rounded-14 border border-line">
      <div className="max-h-[260px] overflow-auto">
        <div className={cn(FORMAT_COLS, 'sticky top-0 z-10 border-b border-line bg-sunken text-11 font-semibold text-subtle')} aria-hidden>
          <span className={cn(cell, 'pl-7')}>{t.add.formats.id}</span>
          <span className={cell}>{t.add.formats.resolution}</span>
          <span className={cell}>{t.add.formats.fps}</span>
          <span className={cell}>{t.add.formats.codecs}</span>
          <span className={cn(cell, 'text-right')}>{t.add.formats.size}</span>
          <span className={cell}>{t.add.formats.protocol}</span>
          <span className={cell}>{t.add.formats.note}</span>
        </div>
        <div role="radiogroup" aria-label={t.add.allFormats} onKeyDown={onKeyDown}>
          {rows.map((f, i) => {
            const sel = f.id === selectedId
            const res = f.hasVideo ? (f.width && f.height ? `${f.width}×${f.height}` : formatHeadline(f)) : t.add.formats.audioOnly
            const codecs = [f.hasVideo ? shortCodec(f.vcodec) : '', f.hasAudio ? shortCodec(f.acodec) : ''].filter(Boolean).join(' + ')
            // yt-dlp's note often just repeats the height ("1080p60"); keep it only when it says more.
            const usefulNote = f.note && !/^\d{3,4}p\d{0,3}( HDR)?$/i.test(f.note) ? f.note : ''
            const note = [usefulNote, f.hasVideo && !f.hasAudio ? t.add.formats.videoOnly : '', f.hdr ? 'HDR' : ''].filter(Boolean).join(' · ')
            return (
              <button
                key={f.id}
                ref={(el) => {
                  refs.current[i] = el
                }}
                type="button"
                role="radio"
                aria-checked={sel}
                aria-label={`${f.id} · ${res}${codecs ? ` · ${codecs}` : ''}`}
                tabIndex={(current < 0 ? i === 0 : i === current) ? 0 : -1}
                data-enter-submits
                onClick={() => onSelect(f)}
                className={cn(
                  FORMAT_COLS,
                  'w-full border-t border-line text-left text-12 outline-none first:border-t-0 focus-visible:bg-brand/12',
                  sel ? 'bg-brand/10' : 'hover:bg-raised'
                )}
              >
                <span className="flex items-center gap-1.5 px-2.5 py-1.5 font-mono text-11 text-fg">
                  {sel ? <Check className="size-3 shrink-0 text-brand-fg" strokeWidth={3} /> : <span className="size-3 shrink-0" />}
                  <span className="truncate">{f.id}</span>
                </span>
                <span className={cn(cell, 'text-fg tabular')}>{res}</span>
                <span className={cn(cell, 'text-muted tabular')}>{f.fps ? Math.round(f.fps) : '—'}</span>
                <span className={cn(cell, 'text-muted')}>{codecs || '—'}</span>
                <span className={cn(cell, 'text-right text-fg tabular')}>{f.filesize ? fmt.bytes(f.filesize, { approx: f.filesizeApprox }) : '—'}</span>
                <span className={cn(cell, 'text-subtle')}>{f.protocol ? f.protocol.toUpperCase() : '—'}</span>
                <span className={cn(cell, 'text-subtle')}>{note || f.ext.toUpperCase()}</span>
              </button>
            )
          })}
        </div>
      </div>
      <p className="border-t border-line bg-sunken px-3 py-2 text-11 text-subtle">{t.add.formats.hint}</p>
    </div>
  )
}

export function SubtitlePicker({
  tracks,
  selected,
  onToggle,
  embed,
  onEmbedChange
}: {
  tracks: SubtitleTrack[]
  selected: ReadonlySet<string>
  onToggle: (key: string) => void
  embed: boolean
  onEmbedChange: (v: boolean) => void
}): ReactElement {
  const t = useT()
  const lang = useLang()
  return (
    <div className="rounded-14 border border-line bg-sunken p-3">
      <div className="flex flex-wrap gap-1.5">
        {tracks.map((tr) => {
          const key = subtitleKey(tr)
          const on = selected.has(key)
          // Localised language names keep the chips consistent; the track's own name is a fallback.
          const localised = languageName(lang, tr.lang)
          const name = localised === tr.lang && tr.name ? tr.name : localised
          return (
            <button
              key={key}
              type="button"
              aria-pressed={on}
              onClick={() => onToggle(key)}
              className={cn(
                'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-12 font-medium transition-colors',
                on ? 'border-brand/45 bg-brand/14 text-fg' : 'border-line bg-card text-muted hover:border-line-strong hover:text-fg'
              )}
            >
              {on ? <Check className="size-3 text-brand-fg" strokeWidth={3} /> : <Captions className="size-3.5 text-subtle" />}
              <span>{name}</span>
              {tr.auto ? <span className="text-11 font-normal text-subtle">· {t.add.autoCaption}</span> : null}
            </button>
          )
        })}
      </div>
      <label className="mt-3 flex items-center justify-between gap-3 border-t border-line pt-3 text-13 text-fg">
        <span>{t.add.embed}</span>
        <Switch checked={embed} onCheckedChange={onEmbedChange} label={t.add.embed} size="sm" />
      </label>
    </div>
  )
}

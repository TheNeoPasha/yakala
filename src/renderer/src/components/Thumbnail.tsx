import { AudioLines, File, Play } from 'lucide-react'
import { memo, useState, type ReactElement, type ReactNode } from 'react'
import { useFmt } from '../i18n/useT'
import { cn } from '../lib/cn'
import type { ItemType } from '../lib/items'
import { hashString, initialOf } from '../lib/text'

const PALETTES: ReadonlyArray<readonly [string, string]> = [
  ['#7547ff', '#ff4f9a'],
  ['#2563eb', '#7c3aed'],
  ['#0891b2', '#22c55e'],
  ['#f59e0b', '#ef4444'],
  ['#db2777', '#8b5cf6'],
  ['#0d9488', '#3b82f6'],
  ['#ea580c', '#db2777'],
  ['#4f46e5', '#06b6d4']
]

export function paletteFor(seed: string): readonly [string, string] {
  return PALETTES[hashString(seed || '?') % PALETTES.length]
}

interface ThumbnailProps {
  src?: string
  /** Used for the fallback colour + letter (site name or title). */
  seed: string
  letter?: string
  duration?: number
  type?: ItemType
  ext?: string
  className?: string
  /** Hide the duration badge (small sizes). */
  hideDuration?: boolean
  overlay?: ReactNode
  rounded?: string
}

function Fallback({ seed, letter, type, ext }: Pick<ThumbnailProps, 'seed' | 'letter' | 'type' | 'ext'>): ReactElement {
  const [a, b] = paletteFor(seed)
  return (
    <div
      className="absolute inset-0 grid place-items-center overflow-hidden"
      style={{ background: `radial-gradient(120% 90% at 15% 10%, ${a} 0%, transparent 60%), linear-gradient(135deg, ${a}, ${b})` }}
    >
      <div className="absolute -right-4 -top-6 size-16 rounded-full bg-white/15 blur-md" />
      <div className="absolute -bottom-8 -left-6 size-20 rounded-full bg-black/15 blur-lg" />
      {type === 'file' ? (
        <div className="relative flex flex-col items-center gap-0.5 text-white/90">
          <File className="size-5" strokeWidth={1.75} />
          {ext ? <span className="text-[9px] font-bold tracking-wider">{ext.slice(0, 4).toUpperCase()}</span> : null}
        </div>
      ) : type === 'audio' ? (
        <AudioLines className="relative size-6 text-white/90" strokeWidth={1.75} />
      ) : (
        <span className="relative text-[22px] font-semibold leading-none text-white/90 drop-shadow-sm">{letter ?? initialOf(seed)}</span>
      )}
    </div>
  )
}

export const Thumbnail = memo(function Thumbnail({
  src,
  seed,
  letter,
  duration,
  type = 'video',
  ext,
  className,
  hideDuration,
  overlay,
  rounded = 'rounded-10'
}: ThumbnailProps): ReactElement {
  const fmt = useFmt()
  // Reset during render when src changes (an effect could clobber an onLoad that already fired).
  const [img, setImg] = useState({ src, failed: false, loaded: false, revealed: false })
  if (img.src !== src) setImg({ src, failed: false, loaded: false, revealed: false })
  const { failed, loaded, revealed } = img.src === src ? img : { failed: false, loaded: false, revealed: false }
  const setLoaded = (): void => setImg((s) => (s.src === src ? { ...s, loaded: true } : s))
  const setFailed = (): void => setImg((s) => (s.src === src ? { ...s, failed: true } : s))
  // The fallback stays underneath until the image has faded in (no grey flash).
  const setRevealed = (): void => setImg((s) => (s.src === src && s.loaded ? { ...s, revealed: true } : s))

  const showImg = !!src && !failed
  return (
    <div className={cn('relative aspect-video shrink-0 overflow-hidden bg-raised', rounded, className)}>
      {!showImg || !revealed ? <Fallback seed={seed} letter={letter} type={type} ext={ext} /> : null}
      {showImg ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          referrerPolicy="no-referrer"
          onLoad={setLoaded}
          onError={setFailed}
          onTransitionEnd={setRevealed}
          className={cn('absolute inset-0 size-full object-cover transition-opacity duration-300', loaded ? 'opacity-100' : 'opacity-0')}
        />
      ) : null}
      <div className="pointer-events-none absolute inset-0 rounded-[inherit] ring-1 ring-inset ring-black/10 dark:ring-white/6" />
      {!hideDuration && duration && duration > 0 ? (
        // No backdrop blur: on every visible row it cost a composited layer and kept the list repainting.
        <span className="absolute bottom-1 right-1 rounded-[5px] bg-black/75 px-1 py-px text-11 font-semibold leading-[14px] text-white tabular">
          {fmt.duration(duration)}
        </span>
      ) : null}
      {overlay}
    </div>
  )
})

/** Hover overlay with a play glyph (completed rows). */
export function PlayOverlay(): ReactElement {
  return (
    <div className="absolute inset-0 grid place-items-center bg-black/35 opacity-0 transition-opacity duration-150 group-hover/thumb:opacity-100">
      <span className="grid size-7 place-items-center rounded-full bg-white/90 text-black shadow">
        <Play className="ml-0.5 size-3.5 fill-current" />
      </span>
    </div>
  )
}

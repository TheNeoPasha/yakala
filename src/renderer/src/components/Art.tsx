/**
 * Inline SVG illustrations in brand colours. Neutral shapes use the theme variables so the
 * same art works in dark and light. Gradient ids are made unique per instance.
 */
import {
  CircleExclamationPoint,
  CloudOff,
  FolderX,
  Globe,
  Hourglass,
  Link2Off,
  Lock,
  Radio,
  SearchX,
  ShieldX,
  Wrench
} from 'lucide-react'
import { useId, type ReactElement } from 'react'
import type { ErrorCode } from '../../../shared/types'
import { cn } from '../lib/cn'

function useSvgId(prefix: string): (name: string) => string {
  const raw = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  return (name) => `${prefix}-${raw}-${name}`
}

function Sparkle({ x, y, s = 1, fill }: { x: number; y: number; s?: number; fill: string }): ReactElement {
  return (
    <path
      transform={`translate(${x} ${y}) scale(${s})`}
      d="M0 -7 C1 -2 2 -1 7 0 C2 1 1 2 0 7 C-1 2 -2 1 -7 0 C-2 -1 -1 -2 0 -7 Z"
      fill={fill}
    />
  )
}

/** Empty list: a floating video card with a download badge. */
export function EmptyArt({ className }: { className?: string }): ReactElement {
  const id = useSvgId('empty')
  return (
    <svg viewBox="0 0 280 180" className={cn('h-auto w-[240px]', className)} aria-hidden>
      <defs>
        <linearGradient id={id('g')} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#7547ff" />
          <stop offset="1" stopColor="#ff4f9a" />
        </linearGradient>
        <linearGradient id={id('screen')} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#8f72ff" />
          <stop offset="0.55" stopColor="#7547ff" />
          <stop offset="1" stopColor="#ff4f9a" />
        </linearGradient>
        <radialGradient id={id('glow')} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#7547ff" stopOpacity="0.35" />
          <stop offset="1" stopColor="#7547ff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="140" cy="96" rx="130" ry="80" fill={`url(#${id('glow')})`} />
      <g transform="rotate(-7 120 92)" opacity="0.7">
        <rect x="58" y="40" width="150" height="108" rx="16" fill="var(--yk-raised)" stroke="var(--yk-line-strong)" />
      </g>
      <g className="animate-float">
        <rect x="70" y="30" width="150" height="112" rx="16" fill="var(--yk-card)" stroke="var(--yk-line-strong)" />
        <rect x="80" y="40" width="130" height="66" rx="10" fill={`url(#${id('screen')})`} />
        <circle cx="200" cy="48" r="22" fill="#fff" opacity="0.12" />
        <path d="M137 63 L137 83 L154 73 Z" fill="#fff" stroke="#fff" strokeWidth="5" strokeLinejoin="round" />
        <rect x="80" y="116" width="92" height="7" rx="3.5" fill="var(--yk-track)" />
        <rect x="80" y="129" width="58" height="7" rx="3.5" fill="var(--yk-track)" />
      </g>
      <g transform="translate(212 128)">
        <circle r="24" fill={`url(#${id('g')})`} />
        <circle r="24" fill="none" stroke="#fff" strokeOpacity="0.25" />
        <path d="M0 -10 V7 M-7 1 L0 8 L7 1" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        <path d="M-8 13 H8" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" />
      </g>
      <Sparkle x={52} y={44} s={1.1} fill="#ff4f9a" />
      <Sparkle x={238} y={42} s={0.8} fill="#8f72ff" />
      <Sparkle x={46} y={138} s={0.6} fill="#8f72ff" />
    </svg>
  )
}

/** Browser window with a hovered video and the in-page Download pill. */
export function ExtensionArt({ className, label = 'İndir' }: { className?: string; label?: string }): ReactElement {
  const id = useSvgId('ext')
  return (
    <svg viewBox="0 0 320 200" className={cn('h-auto w-[300px]', className)} aria-hidden>
      <defs>
        <linearGradient id={id('g')} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#7547ff" />
          <stop offset="1" stopColor="#ff4f9a" />
        </linearGradient>
        <linearGradient id={id('sky')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffb36b" />
          <stop offset="0.55" stopColor="#ff6f91" />
          <stop offset="1" stopColor="#7547ff" />
        </linearGradient>
        <filter id={id('shadow')} x="-20%" y="-20%" width="140%" height="160%">
          <feDropShadow dx="0" dy="6" stdDeviation="6" floodColor="#000" floodOpacity="0.25" />
        </filter>
      </defs>
      <rect x="8" y="8" width="304" height="184" rx="16" fill="var(--yk-card)" stroke="var(--yk-line-strong)" />
      <circle cx="28" cy="27" r="4" fill="#ff5f57" />
      <circle cx="42" cy="27" r="4" fill="#febc2e" />
      <circle cx="56" cy="27" r="4" fill="#28c840" />
      <rect x="74" y="19" width="200" height="16" rx="8" fill="var(--yk-raised)" />
      <rect x="84" y="25" width="90" height="4" rx="2" fill="var(--yk-track)" />
      <rect x="24" y="68" width="272" height="108" rx="10" fill={`url(#${id('sky')})`} />
      <circle cx="210" cy="106" r="18" fill="#ffe2a8" opacity="0.9" />
      <path d="M24 150 L84 112 L126 138 L176 104 L236 142 L296 118 L296 166 Q296 176 286 176 L34 176 Q24 176 24 166 Z" fill="#3b1f7a" opacity="0.75" />
      <path d="M24 162 L94 132 L150 158 L214 128 L296 154 L296 166 Q296 176 286 176 L34 176 Q24 176 24 166 Z" fill="#26134f" />
      {/* The pill sits outside the video, above its top-right corner, with the grip it is dragged by. */}
      <g filter={`url(#${id('shadow')})`}>
        <rect x="210" y="39" width="86" height="24" rx="12" fill={`url(#${id('g')})`} />
      </g>
      <g fill="#fff" opacity="0.8">
        <circle cx="220" cy="46.5" r="1.1" />
        <circle cx="224" cy="46.5" r="1.1" />
        <circle cx="220" cy="51" r="1.1" />
        <circle cx="224" cy="51" r="1.1" />
        <circle cx="220" cy="55.5" r="1.1" />
        <circle cx="224" cy="55.5" r="1.1" />
      </g>
      <path d="M235 46 V55 M231 51.5 L235 55.5 L239 51.5" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <text x="246" y="55.5" fill="#fff" fontSize="11.5" fontWeight="700" fontFamily="Inter Variable, Segoe UI, sans-serif">
        {label}
      </text>
      <path d="M276 56 L276 74 L281 69.5 L285 77 L288 75.5 L284 68 L290.5 67.5 Z" fill="#fff" stroke="#111" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  )
}

/** Mini "Extensions" page header with the Developer mode toggle switched on. */
export function DevModeArt({ label, className }: { label: string; className?: string }): ReactElement {
  return (
    <div className={cn('flex items-center justify-between rounded-10 border border-line bg-sunken px-3 py-2.5', className)} aria-hidden>
      <div className="flex items-center gap-2">
        <div className="size-4 rounded-[4px] bg-[var(--yk-track)]" />
        <div className="h-2 w-16 rounded-full bg-[var(--yk-track)]" />
      </div>
      <div className="flex items-center gap-2">
        <span className="text-12 font-medium text-fg">{label}</span>
        <span className="relative inline-flex h-[18px] w-[32px] items-center rounded-full bg-[#7547ff] shadow-[0_0_0_3px_rgb(117_71_255/0.25)]">
          <span className="ml-[15px] size-[14px] rounded-full bg-white" />
        </span>
      </div>
    </div>
  )
}

/** Mini toolbar with the "Load unpacked" button highlighted. */
export function LoadUnpackedArt({ label, className }: { label: string; className?: string }): ReactElement {
  return (
    <div className={cn('flex items-center gap-2 rounded-10 border border-line bg-sunken px-3 py-2.5', className)} aria-hidden>
      <span className="ring-brand-gradient inline-flex h-7 items-center rounded-8 px-2.5 text-12 font-semibold text-brand-fg [--yk-ring-bg:var(--yk-sunken)]">
        {label}
      </span>
      <span className="h-7 w-16 rounded-8 border border-line bg-[var(--yk-track)]" />
      <span className="h-7 w-12 rounded-8 border border-line bg-[var(--yk-track)]" />
    </div>
  )
}

/** Big gradient check with confetti. */
export function SuccessArt({ className }: { className?: string }): ReactElement {
  const id = useSvgId('ok')
  return (
    <svg viewBox="0 0 160 120" className={cn('h-auto w-[150px]', className)} aria-hidden>
      <defs>
        <linearGradient id={id('g')} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#22c55e" />
          <stop offset="1" stopColor="#14b8a6" />
        </linearGradient>
      </defs>
      <circle cx="80" cy="60" r="44" fill="#22c55e" opacity="0.12" />
      <circle cx="80" cy="60" r="32" fill={`url(#${id('g')})`} />
      <path d="M66 61 L76 71 L95 50" stroke="#fff" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <Sparkle x={24} y={30} s={0.9} fill="#ff4f9a" />
      <Sparkle x={136} y={26} s={0.7} fill="#8f72ff" />
      <Sparkle x={140} y={92} s={0.9} fill="#f59e0b" />
      <Sparkle x={20} y={94} s={0.6} fill="#38bdf8" />
      <circle cx="40" cy="58" r="3" fill="#f59e0b" />
      <circle cx="124" cy="60" r="2.5" fill="#ff4f9a" />
      <circle cx="58" cy="16" r="2.5" fill="#38bdf8" />
      <circle cx="104" cy="106" r="3" fill="#8f72ff" />
    </svg>
  )
}

const ERROR_ICONS: Partial<Record<ErrorCode, typeof Lock>> = {
  drm: ShieldX,
  'login-required': Lock,
  'age-restricted': Lock,
  private: Lock,
  network: CloudOff,
  'rate-limited': Hourglass,
  'geo-blocked': Globe,
  unsupported: SearchX,
  'blocked-type': ShieldX,
  'not-found': SearchX,
  'invalid-url': Link2Off,
  'disk-full': FolderX,
  permission: FolderX,
  'engine-missing': Wrench,
  live: Radio
}

/** Soft halo badge with an icon matching the error code. */
export function ErrorArt({ code, className }: { code?: ErrorCode; className?: string }): ReactElement {
  const Icon = (code && ERROR_ICONS[code]) || CircleExclamationPoint
  const warm = code === 'drm' || code === 'disk-full' || code === 'permission'
  return (
    <div className={cn('relative grid size-24 place-items-center', className)} aria-hidden>
      <div className={cn('absolute inset-0 rounded-full blur-xl', warm ? 'bg-danger/20' : 'bg-brand/20')} />
      <div className="absolute inset-2 rounded-full border border-line-strong bg-raised" />
      <div className="absolute inset-[18px] rounded-full bg-card shadow-card" />
      <Icon className={cn('relative size-8', warm ? 'text-danger-fg' : 'text-brand-fg')} strokeWidth={1.75} />
    </div>
  )
}

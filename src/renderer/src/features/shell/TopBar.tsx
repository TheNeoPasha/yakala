import { Keyboard, Moon, Sun } from 'lucide-react'
import type { ReactElement, ReactNode } from 'react'
import { IconButton } from '../../components/ui/Button'
import { Kbd } from '../../components/ui/Kbd'
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/Popover'
import { Tooltip } from '../../components/ui/Tooltip'
import type { EffectiveTheme } from '../../hooks/useEnvironment'
import { useT } from '../../i18n/useT'
import { actions } from '../../state/actions'

/** Width Windows needs for the native caption buttons drawn over the window (titleBarOverlay). */
export const CAPTION_RESERVE = 140

/**
 * Right padding of the drag strip: at least the reserve, or exactly what the Window Controls
 * Overlay reports (env(titlebar-area-*) — available in Electron with titleBarOverlay).
 */
const CAPTION_PADDING = `max(${CAPTION_RESERVE + 8}px, calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw) + 8px))`

export function shortcutList(t: ReturnType<typeof useT>): Array<[string, string]> {
  return [
    ['Ctrl+V', t.shortcuts.paste],
    ['Ctrl+F', t.shortcuts.search],
    ['Ctrl+,', t.shortcuts.settings],
    ['Ctrl+A', t.shortcuts.selectAll],
    ['Space', t.shortcuts.pauseResume],
    ['Enter', t.shortcuts.open],
    ['Delete', t.shortcuts.remove],
    ['Shift+F10', t.shortcuts.menu],
    ['Esc', t.shortcuts.escape]
  ]
}

export function ShortcutTable({ rows }: { rows: Array<[string, string]> }): ReactElement {
  return (
    <ul className="space-y-1.5">
      {rows.map(([k, label]) => (
        <li key={k} className="flex items-center justify-between gap-4 text-13">
          <span className="text-muted">{label}</span>
          <Kbd>{k}</Kbd>
        </li>
      ))}
    </ul>
  )
}

/** Fake Windows caption buttons, only in the browser preview (Electron draws real ones). */
function CaptionMock(): ReactElement {
  return (
    <div className="absolute right-0 top-0 flex h-10 select-none" aria-hidden data-caption-mock>
      {['M4 8h8', 'M4.5 4.5h7v7h-7z', 'M4.5 4.5l7 7m0-7l-7 7'].map((d, i) => (
        <span key={i} className={`grid h-10 w-[46px] place-items-center text-muted ${i === 2 ? 'hover:bg-[#c42b1c] hover:text-white' : 'hover:bg-raised'}`}>
          <svg viewBox="0 0 16 16" className="size-[14px]" fill="none" stroke="currentColor" strokeWidth="1">
            <path d={d} />
          </svg>
        </span>
      ))}
    </div>
  )
}

interface TopBarProps {
  title: ReactNode
  theme: EffectiveTheme
  showCaptionMock: boolean
}

export function TopBar({ title, theme, showCaptionMock }: TopBarProps): ReactElement {
  const t = useT()
  return (
    <header className="app-drag relative flex h-10 shrink-0 items-center gap-2 pl-6" style={{ paddingRight: CAPTION_PADDING }}>
      <h1 className="sr-only">{title}</h1>
      <div className="min-w-0 flex-1" />
      <Tooltip content={t.titlebar.toggleTheme}>
        <IconButton
          label={t.titlebar.toggleTheme}
          noTooltip
          size="sm"
          icon={theme === 'dark' ? <Sun /> : <Moon />}
          onClick={() => void actions.updateSettings({ theme: theme === 'dark' ? 'light' : 'dark' })}
        />
      </Tooltip>
      <Popover>
        <Tooltip content={t.titlebar.shortcuts}>
          <PopoverTrigger asChild>
            <IconButton label={t.titlebar.shortcuts} noTooltip size="sm" icon={<Keyboard />} />
          </PopoverTrigger>
        </Tooltip>
        <PopoverContent className="w-72">
          <p className="mb-3 text-13 font-semibold text-fg">{t.titlebar.shortcuts}</p>
          <ShortcutTable rows={shortcutList(t)} />
        </PopoverContent>
      </Popover>
      {showCaptionMock ? <CaptionMock /> : null}
    </header>
  )
}

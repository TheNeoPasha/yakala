/** Settings › Hakkında: how Yakala stands with its own updates, "Güncellemeleri denetle" and the daily look's switch. */
import { RefreshCw } from 'lucide-react'
import type { ReactElement } from 'react'
import { Button } from '../../components/ui/Button'
import { useNow } from '../../hooks/useEnvironment'
import { useFmt, useLang, useT } from '../../i18n/useT'
import { cn } from '../../lib/cn'
import { actions } from '../../state/actions'
import { useData } from '../../state/data'
import { SwitchRow } from '../settings/parts'
import { updates, useAppUpdate } from './store'

export function UpdateRows(): ReactElement | null {
  const t = useT().update
  const a = t.about
  const fmt = useFmt()
  const now = useNow()
  const lang = useLang()
  const s = useAppUpdate()
  const automatic = useData((x) => x.settings.checkAppUpdates)
  if (!s) return null
  const off = s.phase === 'off' ? a.off[s.off ?? 'development'] : undefined
  const busy = s.phase !== 'idle' && s.phase !== 'off'
  const last = s.lastCheck === undefined ? a.never : a.lastCheck(fmt.relative(s.lastCheck, now))
  // A look that failed is said here only. With an offer the banner says what went wrong with the update.
  const failed = s.problem && !s.checking && (!s.offer || s.problem.during === 'check') ? t.problems[s.problem.code] : undefined
  const state = off
    ? a.title
    : s.checking
      ? a.checking
      : s.offer
        ? t.banner.offer(s.offer.version)
        : failed
          ? failed.title
          : s.lastCheck === undefined
            ? a.title
            : a.upToDate
  return (
    <>
      <div className="flex items-center justify-between gap-6 px-5 py-4" data-about="updates">
        <div className="min-w-0" role="status">
          <p className="text-14 font-medium text-fg">{state}</p>
          <p className={cn('mt-0.5 text-12 leading-[17px]', failed ? 'text-warning-fg' : 'text-muted')}>{off ?? (failed ? `${s.offer ? `${failed.title}. ` : ''}${failed.hint} ${last}.` : last)}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {(s.installed.notes[lang] ?? s.installed.notes.en).length && s.installed.date ? (
            <Button variant="ghost" size="sm" onClick={() => updates.open('installed')}>
              {t.whatsNew}
            </Button>
          ) : null}
          {off ? null : (
            <Button size="sm" icon={<RefreshCw className={cn('size-3.5', s.checking && 'animate-spin')} />} disabled={busy || s.checking} onClick={() => void updates.check()}>
              {a.check}
            </Button>
          )}
          {/* With the daily look switched off, the one above is the only way to a version after this one. */}
          {!off && s.offer && !busy ? (
            <Button variant="primary" size="sm" onClick={updates.go}>
              {t.update}
            </Button>
          ) : null}
        </div>
      </div>
      {off ? null : <SwitchRow title={a.auto} hint={a.autoHint} checked={automatic} onChange={(checkAppUpdates) => void actions.updateSettings({ checkAppUpdates })} />}
    </>
  )
}

/**
 * The slim banner under the title bar: a new version is out, how far its installer is, or what went
 * wrong on the way to it. What went wrong while looking is said in Settings › Hakkında only.
 */
import { ArrowUpCircle, CircleExclamationPoint, LoaderCircle, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, type ReactElement, type ReactNode } from 'react'
import { Button, IconButton } from '../../components/ui/Button'
import { ProgressBar } from '../../components/ui/ProgressBar'
import { useFmt, useT } from '../../i18n/useT'
import { cn } from '../../lib/cn'
import { actions } from '../../state/actions'
import { windowsName } from './names'
import { updates, useAppUpdate, watchAppUpdate } from './store'

interface View {
  key: string
  tone: 'brand' | 'danger'
  icon: ReactElement
  title: ReactNode
  hint: string
  percent?: number
  buttons: ReactNode
  /** What × puts away. */
  close?: 'offer' | 'problem'
}

/** Which banner there is to show, if any. */
function useView(): View | null {
  const t = useT().update
  const fmt = useFmt()
  const s = useAppUpdate()
  if (!s || s.phase === 'off' || s.phase === 'installing') return null
  const offer = s.offer
  const spin = <LoaderCircle className="size-[18px] shrink-0 animate-spin text-brand-fg" />
  if (s.phase === 'downloading' && offer) {
    const done = s.progress?.received ?? 0
    const percent = (done / offer.size) * 100
    return {
      key: 'busy',
      tone: 'brand',
      icon: spin,
      title: (
        <>
          {t.banner.downloading(offer.version)} <span className="ml-1.5 font-medium text-muted tabular">{fmt.percent(percent)}</span>
        </>
      ),
      hint: t.banner.downloadingHint(fmt.bytes(done), fmt.bytes(offer.size)),
      percent,
      buttons: (
        <Button size="sm" variant="secondary" onClick={() => void updates.stop()}>
          {t.stop}
        </Button>
      )
    }
  }
  if (s.phase === 'verifying') return { key: 'busy', tone: 'brand', icon: spin, title: t.banner.verifying, hint: t.banner.verifyingHint, percent: 100, buttons: null }
  if (s.phase === 'waiting' && offer) {
    return {
      key: 'waiting',
      tone: 'brand',
      icon: <ArrowUpCircle className="size-[18px] shrink-0 text-brand-fg" />,
      title: t.banner.waiting(offer.version),
      hint: t.banner.waitingHint,
      buttons: (
        <>
          <Button size="sm" variant="ghost" onClick={() => void updates.stop()}>
            {t.later}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => updates.start('now')}>
            {t.updateNow}
          </Button>
        </>
      )
    }
  }
  if (s.problem?.during === 'update') {
    const { code, needs } = s.problem
    const text = t.problems[code]
    const byHand = offer && ['cannot-write', 'gone', 'start-failed', 'install-failed'].includes(code)
    return {
      key: `problem-${code}`,
      tone: 'danger',
      icon: <CircleExclamationPoint className="size-[18px] shrink-0 text-danger-fg" />,
      title: text.title,
      hint: code === 'disk-full' && needs ? t.diskNeeds(fmt.bytes(needs)) : text.hint,
      buttons: (
        <>
          {byHand ? (
            <Button size="sm" variant="ghost" onClick={() => void actions.openExternal(offer.page)}>
              {t.releasePage}
            </Button>
          ) : null}
          {code === 'inside-package' ? (
            <Button size="sm" variant="secondary" onClick={updates.restart}>
              {t.restart}
            </Button>
          ) : offer ? (
            <Button size="sm" variant="secondary" onClick={updates.go}>
              {t.update}
            </Button>
          ) : null}
        </>
      ),
      close: 'problem'
    }
  }
  if (!offer || s.quiet) return null
  const blocked = offer.blocked === 'windows' ? t.blocked.windows(offer.version, windowsName(offer.windows)) : offer.blocked === 'by-hand' ? t.blocked.byHand(offer.version) : undefined
  return {
    key: 'offer',
    tone: 'brand',
    icon: <ArrowUpCircle className="size-[18px] shrink-0 text-brand-fg" />,
    title: blocked?.title ?? t.banner.offer(offer.version),
    hint: blocked?.hint ?? t.banner.offerHint,
    buttons: (
      <>
        <Button size="sm" variant={blocked ? 'secondary' : 'ghost'} onClick={() => updates.open('offer')}>
          {t.whatsNew}
        </Button>
        {blocked ? null : (
          <Button size="sm" variant="primary" onClick={updates.go}>
            {t.update}
          </Button>
        )}
      </>
    ),
    close: 'offer'
  }
}

export function UpdateBanner(): ReactElement {
  useEffect(watchAppUpdate, [])
  const t = useT()
  const v = useView()
  return (
    <AnimatePresence initial={false}>
      {v ? (
        <motion.div
          key={v.key}
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
          className="shrink-0 overflow-hidden px-6"
        >
          <div
            data-update-banner={v.key}
            role={v.tone === 'danger' ? 'alert' : 'status'}
            className={cn('mb-3 flex items-center gap-3 rounded-14 border px-4 py-2.5', v.tone === 'danger' ? 'border-danger/30 bg-danger/8' : 'border-brand/25 bg-brand-soft')}
          >
            {v.icon}
            <div className="min-w-0 flex-1">
              <p className="truncate text-13 font-semibold text-fg">{v.title}</p>
              <p className={cn('text-12 text-muted', v.tone === 'danger' ? 'line-clamp-3' : 'line-clamp-2')}>{v.hint}</p>
              {v.percent !== undefined ? <ProgressBar value={v.percent} size="xs" active className="mt-2 max-w-md" /> : null}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {v.buttons}
              {v.close ? <IconButton label={v.close === 'offer' ? t.update.later : t.common.close} icon={<X />} size="sm" onClick={() => updates.hide(v.close ?? 'offer')} /> : null}
            </div>
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  )
}

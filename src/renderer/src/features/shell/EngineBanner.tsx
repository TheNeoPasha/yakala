import { CircleExclamationPoint, LoaderCircle, RotateCw } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useState, type ReactElement } from 'react'
import { Button } from '../../components/ui/Button'
import { ProgressBar } from '../../components/ui/ProgressBar'
import { useFmt, useT } from '../../i18n/useT'
import { cn } from '../../lib/cn'
import { actions } from '../../state/actions'
import { useData } from '../../state/data'

/** Slim banner while the engine installs/updates, or when it failed. */
export function EngineBanner(): ReactElement {
  const t = useT()
  const fmt = useFmt()
  const engine = useData((s) => s.engine)
  const [busy, setBusy] = useState(false)
  const show = !!engine && (engine.state === 'installing' || engine.state === 'updating' || engine.state === 'error')
  const component = engine?.progress?.component ?? 'yt-dlp'
  const percent = engine?.progress?.percent

  const retry = async (): Promise<void> => {
    setBusy(true)
    await actions.updateEngine()
    setBusy(false)
  }

  return (
    <AnimatePresence initial={false}>
      {show && engine ? (
        <motion.div
          key="engine-banner"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
          className="shrink-0 overflow-hidden px-6"
        >
          <div
            role={engine.state === 'error' ? 'alert' : 'status'}
            className={cn(
              'mb-3 flex items-center gap-3 rounded-14 border px-4 py-2.5',
              engine.state === 'error' ? 'border-danger/30 bg-danger/8' : 'border-brand/25 bg-brand-soft'
            )}
          >
            {engine.state === 'error' ? (
              <CircleExclamationPoint className="size-[18px] shrink-0 text-danger-fg" />
            ) : (
              <LoaderCircle className="size-[18px] shrink-0 animate-spin text-brand-fg" />
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-13 font-semibold text-fg">
                {engine.state === 'error'
                  ? t.engineBanner.error
                  : engine.state === 'installing'
                    ? t.engineBanner.installing(component)
                    : t.engineBanner.updating(component)}
                {engine.state !== 'error' && percent !== undefined ? (
                  <span className="ml-2 font-medium text-muted tabular">{fmt.percent(percent)}</span>
                ) : null}
              </p>
              <p className="truncate text-12 text-muted">
                {engine.state === 'error' ? engine.error?.message ?? '' : engine.progress?.message ?? t.engineBanner.hint}
              </p>
              {engine.state !== 'error' ? <ProgressBar value={percent} size="xs" active className="mt-2 max-w-md" /> : null}
            </div>
            {engine.state === 'error' ? (
              <Button size="sm" variant="secondary" icon={<RotateCw className="size-3.5" />} loading={busy} onClick={() => void retry()}>
                {t.engineBanner.retry}
              </Button>
            ) : null}
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  )
}

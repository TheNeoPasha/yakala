import { LoaderCircle } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import type { ReactElement } from 'react'
import { Button } from '../../components/ui/Button'
import { DialogBody, DialogFooter } from '../../components/ui/Dialog'
import { Skeleton } from '../../components/ui/Feedback'
import { useTicker } from '../../hooks/useEnvironment'
import { useT } from '../../i18n/useT'
import { initialOf } from '../../lib/text'
import { displayUrl, hostOf } from '../../lib/urls'
import { paletteFor } from '../../components/Thumbnail'

export function UrlPill({ url }: { url: string }): ReactElement {
  const host = hostOf(url)
  const [a, b] = paletteFor(host)
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-full border border-line bg-sunken py-1 pl-1 pr-3">
      <span
        className="grid size-5 shrink-0 place-items-center rounded-full text-[10px] font-bold text-white"
        style={{ background: `linear-gradient(135deg, ${a}, ${b})` }}
      >
        {initialOf(host)}
      </span>
      <span className="selectable truncate text-12 text-muted">{displayUrl(url, 80)}</span>
    </div>
  )
}

export function ProbingView({ url, onCancel }: { url: string; onCancel: () => void }): ReactElement {
  const t = useT()
  const tick = useTicker(1500)
  const lines = t.add.microcopy
  const line = lines[Math.min(tick, lines.length - 1)]
  return (
    <>
      <DialogBody>
        <div className="mb-4 flex items-center gap-3">
          <UrlPill url={url} />
        </div>
        <div className="flex gap-4" aria-hidden>
          <Skeleton className="aspect-video w-[176px] shrink-0 rounded-14" />
          <div className="flex-1 space-y-2.5 pt-1">
            <Skeleton className="h-4 w-11/12" />
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="mt-4 h-3 w-1/3" />
          </div>
        </div>
        <Skeleton className="mb-2.5 mt-6 h-3 w-16" />
        <div className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-2.5" aria-hidden>
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="space-y-2 rounded-14 border border-line p-3.5" style={{ opacity: 1 - i * 0.15 }}>
              <Skeleton className="h-5 w-14" />
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-3 w-12" />
            </div>
          ))}
        </div>
      </DialogBody>
      <DialogFooter>
        <div className="flex min-w-0 flex-1 items-center gap-2 text-13 text-muted" role="status" aria-live="polite">
          <LoaderCircle className="size-4 shrink-0 animate-spin text-brand-fg" />
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={line}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.18 }}
              className="truncate"
            >
              {line}
            </motion.span>
          </AnimatePresence>
        </div>
        <Button variant="ghost" onClick={onCancel}>
          {t.common.cancel}
        </Button>
        <Button variant="primary" disabled>
          {t.add.download}
        </Button>
      </DialogFooter>
    </>
  )
}

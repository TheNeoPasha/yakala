import { ClipboardPaste, Copy, Puzzle, SearchX, Sparkles, SquareMousePointer } from 'lucide-react'
import { motion } from 'motion/react'
import type { ReactElement } from 'react'
import { EmptyArt } from '../../components/Art'
import { Button } from '../../components/ui/Button'
import { EmptyState } from '../../components/ui/Feedback'
import { useT } from '../../i18n/useT'
import type { NavFilter } from '../../lib/items'
import { useData } from '../../state/data'
import { ui } from '../../state/ui'

const STEP_ICONS = [<Copy key="1" />, <ClipboardPaste key="2" />, <SquareMousePointer key="3" />]

/** First-run empty list: illustration + three steps + extension CTA. */
export function EmptyDownloads(): ReactElement {
  const t = useT()
  const connected = useData((s) => s.extension.connected)
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-6 pb-10 pt-2 text-center">
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease: [0.2, 0.8, 0.2, 1] }}>
        <EmptyArt className="mx-auto w-[220px]" />
        <h2 className="mt-3 text-20 font-semibold tracking-[-0.01em] text-fg">{t.empty.title}</h2>
        <p className="mt-1 text-13 text-muted">{t.empty.subtitle}</p>
      </motion.div>
      <ol className="mt-6 grid w-full max-w-[640px] grid-cols-3 gap-3">
        {t.empty.steps.map((step, i) => (
          <motion.li
            key={step.title}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, delay: 0.08 + i * 0.07, ease: [0.2, 0.8, 0.2, 1] }}
            className="relative rounded-14 border border-line bg-card p-3.5 text-left shadow-card"
          >
            <div className="flex items-center gap-2">
              <span className="grid size-6 place-items-center rounded-full bg-brand-gradient text-11 font-bold text-white">{i + 1}</span>
              <span className="text-subtle [&_svg]:size-4">{STEP_ICONS[i]}</span>
            </div>
            <p className="mt-2.5 text-13 font-semibold text-fg">{step.title}</p>
            <p className="mt-0.5 text-12 text-muted">{step.text}</p>
          </motion.li>
        ))}
      </ol>
      {connected ? null : (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.35, duration: 0.3 }}
          className="mt-6 flex flex-col items-center gap-2"
        >
          <Button variant="secondary" icon={<Puzzle className="size-4 text-brand-fg" />} onClick={() => ui.setView('extension')}>
            {t.empty.cta}
          </Button>
          <p className="flex items-center gap-1.5 text-12 text-subtle">
            <Sparkles className="size-3.5" />
            {t.empty.ctaHint}
          </p>
        </motion.div>
      )}
    </div>
  )
}

/** Filter or search gave nothing. */
export function NoResults({ filter, search }: { filter: NavFilter; search: string }): ReactElement {
  const t = useT()
  if (search.trim()) {
    return (
      <EmptyState icon={<SearchX />} title={t.empty.search(search.trim())} description={t.empty.searchHint} className="flex-1">
        <Button size="sm" variant="secondary" onClick={() => ui.setSearch('')}>
          {t.common.close}
        </Button>
      </EmptyState>
    )
  }
  const text = filter === 'all' ? t.empty.title : t.empty.filtered[filter]
  return (
    <EmptyState icon={<Sparkles />} title={text} className="flex-1">
      {filter !== 'all' ? (
        <Button size="sm" variant="secondary" onClick={() => ui.setFilter('all')}>
          {t.empty.showAll}
        </Button>
      ) : null}
    </EmptyState>
  )
}

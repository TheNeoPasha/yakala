import { ArrowDownToLine } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import type { ReactElement } from 'react'
import { useT } from '../../i18n/useT'

export function DropOverlay({ active }: { active: boolean }): ReactElement {
  const t = useT()
  return (
    <AnimatePresence>
      {active ? (
        <motion.div
          key="drop"
          data-yk-overlay
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          className="pointer-events-none fixed inset-0 z-[95] grid place-items-center bg-[var(--yk-backdrop)] p-6 backdrop-blur-[6px]"
        >
          <motion.div
            initial={{ scale: 0.96, y: 8 }}
            animate={{ scale: 1, y: 0 }}
            exit={{ scale: 0.98 }}
            transition={{ type: 'spring', bounce: 0.25, duration: 0.4 }}
            className="relative flex h-full max-h-[420px] w-full max-w-[640px] flex-col items-center justify-center gap-4 rounded-[28px] bg-card/70 text-center"
          >
            <svg className="absolute inset-0 size-full" aria-hidden>
              <defs>
                <linearGradient id="yk-drop-grad" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0" stopColor="#7547ff" />
                  <stop offset="1" stopColor="#ff4f9a" />
                </linearGradient>
              </defs>
              <rect
                x="1.5"
                y="1.5"
                style={{ width: 'calc(100% - 3px)', height: 'calc(100% - 3px)' }}
                rx="27"
                fill="none"
                stroke="url(#yk-drop-grad)"
                strokeWidth="2.5"
                strokeDasharray="10 9"
              />
            </svg>
            <span className="grid size-16 place-items-center rounded-20 bg-brand-gradient text-white shadow-brand animate-float">
              <ArrowDownToLine className="size-7" />
            </span>
            <div>
              <p className="text-20 font-semibold text-fg">{t.drop.title}</p>
              <p className="mt-1 text-13 text-muted">{t.drop.subtitle}</p>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  )
}

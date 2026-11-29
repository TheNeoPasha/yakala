import { ArrowRight, Gem, MonitorSmartphone, MousePointerClick, Puzzle, Sparkles } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useState, type ReactElement } from 'react'
import { ExtensionArt, SuccessArt } from '../../components/Art'
import { Logo } from '../../components/Logo'
import { Button } from '../../components/ui/Button'
import { Dialog, DialogBody, DialogFooter } from '../../components/ui/Dialog'
import { Kbd } from '../../components/ui/Kbd'
import { SegmentedControl } from '../../components/ui/SegmentedControl'
import { useT } from '../../i18n/useT'
import { cn } from '../../lib/cn'
import { actions } from '../../state/actions'
import { useData } from '../../state/data'
import { ui, useUi } from '../../state/ui'
import { DestinationRow } from '../add/parts'

const FEATURE_ICONS = [<Gem key="g" />, <MousePointerClick key="m" />, <Sparkles key="s" />]
const STEPS = 3

export function Onboarding(): ReactElement {
  const t = useT()
  const open = useUi((s) => s.onboardingOpen)
  const [step, setStep] = useState(0)
  const [dir, setDir] = useState<string | undefined>(undefined)
  // Highest quality vs. opens everywhere decides the pre-selected quality: "Her yerde açılsın" gets
  // the most compatible H.264 · AAC (MP4) version, which phones, TVs, messaging apps and editing
  // programs open directly, from the very first download. The segment values are never saved.
  const use = useData((s) => (s.settings.defaultQuality === 'compat-best' ? 'edit' : 'watch'))
  const o = t.onboarding
  // Shown again later (onboarding reset from the tray / settings): start from the welcome step,
  // not from where the last run ended. Adjusted during render so the old step never flashes.
  const [shownOpen, setShownOpen] = useState(open)
  if (open !== shownOpen) {
    setShownOpen(open)
    if (open) setStep(0)
  }

  const finish = (then?: () => void): void => {
    void actions.updateSettings({ onboarded: true })
    ui.setOnboarding(false)
    then?.()
  }

  const next = (): void => setStep((s) => Math.min(STEPS - 1, s + 1))

  const body = [
    <div key="welcome" className="flex flex-col items-center text-center">
      <motion.div initial={{ scale: 0.7, rotate: -8, opacity: 0 }} animate={{ scale: 1, rotate: 0, opacity: 1 }} transition={{ type: 'spring', bounce: 0.45, duration: 0.8 }}>
        <Logo size={64} className="drop-shadow-[0_14px_30px_rgb(117_71_255/0.5)]" />
      </motion.div>
      <p aria-hidden className="mt-4 text-[24px] font-semibold leading-8 tracking-[-0.02em] text-fg">
        {o.welcomeTitle}
      </p>
      <p className="mt-1 text-14 text-muted">{o.welcomeText}</p>
      {/* Short windows (900×600): the tiles repeat the subtitle, the two choices below matter more. */}
      <ul className="mt-5 grid w-full grid-cols-3 gap-2.5 [@media(max-height:700px)]:hidden">
        {o.features.map((f, i) => (
          <li key={f.title} className="rounded-14 border border-line bg-sunken p-3 text-left">
            <span className="grid size-7 place-items-center rounded-8 bg-brand/14 text-brand-fg [&_svg]:size-4">{FEATURE_ICONS[i]}</span>
            <p className="mt-2 text-13 font-semibold text-fg">{f.title}</p>
            <p className="mt-0.5 text-12 leading-4 text-muted">{f.text}</p>
          </li>
        ))}
      </ul>
      <div className="mt-5 w-full text-left">
        <p className="text-13 font-semibold text-fg">{o.folderTitle}</p>
        <p className="text-12 text-muted">{o.folderText}</p>
        <div className="-mt-3">
          <DestinationRow
            value={dir}
            onChange={(d) => {
              setDir(d)
              void actions.updateSettings({ downloadDir: d })
            }}
          />
        </div>
      </div>
      <div className="mt-5 w-full text-left">
        <p className="text-13 font-semibold text-fg">{o.useTitle}</p>
        <SegmentedControl
          className="mt-2"
          fullWidth
          label={o.useTitle}
          value={use}
          onChange={(v) => void actions.updateSettings({ defaultQuality: v === 'edit' ? 'compat-best' : 'best' })}
          options={[
            { value: 'watch', label: o.useWatch, icon: <Gem /> },
            { value: 'edit', label: o.useEdit, icon: <MonitorSmartphone /> }
          ]}
        />
        {/* Two lines reserved: switching never makes the dialog jump. */}
        <p className="mt-1.5 min-h-8 text-12 leading-4 text-muted">{use === 'edit' ? o.useEditHint : o.useWatchHint}</p>
      </div>
    </div>,
    <div key="ext" className="flex flex-col items-center text-center">
      <ExtensionArt className="w-[280px]" label={t.add.download} />
      <h2 className="mt-5 text-20 font-semibold tracking-[-0.01em] text-fg">{o.extTitle}</h2>
      <p className="mt-1.5 max-w-sm text-13 text-muted">{o.extText}</p>
    </div>,
    <div key="done" className="flex flex-col items-center text-center">
      <SuccessArt />
      <h2 className="mt-3 text-20 font-semibold tracking-[-0.01em] text-fg">{o.doneTitle}</h2>
      <p className="mt-1.5 max-w-sm text-13 text-muted">{o.doneText}</p>
      <div className="mt-4 flex items-center gap-2 rounded-full border border-line bg-sunken px-3 py-1.5 text-12 text-muted">
        <Kbd>Ctrl+V</Kbd>
        <ArrowRight className="size-3.5" />
        <span className="font-semibold text-fg">{t.paste.button}</span>
      </div>
    </div>
  ]

  return (
    <Dialog open={open} onOpenChange={(v) => !v && finish()} title={o.welcomeTitle} hideTitle size="md" modalLock bare closeLabel={t.common.close}>
      <DialogBody className="px-8 pb-6 pt-8">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={step}
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16 }}
            transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
          >
            {body[step]}
          </motion.div>
        </AnimatePresence>
      </DialogBody>
      <DialogFooter>
        <div className="flex flex-1 items-center gap-1.5" aria-label={o.stepOf(step + 1, STEPS)} role="img">
          {Array.from({ length: STEPS }, (_, i) => (
            <span key={i} className={cn('h-1.5 rounded-full transition-all duration-300', i === step ? 'w-5 bg-brand-gradient' : 'w-1.5 bg-[var(--yk-track)]')} />
          ))}
          <span className="ml-2 text-12 text-subtle">{o.stepOf(step + 1, STEPS)}</span>
        </div>
        {step === 0 ? (
          <Button variant="primary" iconRight={<ArrowRight className="size-4" />} onClick={next} autoFocus>
            {o.start}
          </Button>
        ) : step === 1 ? (
          <>
            <Button variant="ghost" onClick={next}>
              {o.later}
            </Button>
            <Button variant="primary" icon={<Puzzle className="size-4" />} onClick={() => finish(() => ui.setView('extension'))} autoFocus>
              {o.install}
            </Button>
          </>
        ) : (
          <Button variant="primary" onClick={() => finish(() => ui.focusPaste())} autoFocus>
            {o.finish}
          </Button>
        )}
      </DialogFooter>
    </Dialog>
  )
}

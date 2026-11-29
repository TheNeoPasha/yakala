import { AlertTriangle, ArrowLeft, Check, FileDown, FolderOpen, Globe, Plus, ShieldCheck } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { EXTENSIONS_PAGE } from '../../../../shared/constants'
import type { BrowserInfo, OpenExtensionsResult } from '../../../../shared/types'
import { api } from '../../api'
import { DevModeArt, ExtensionArt, LoadUnpackedArt, SuccessArt } from '../../components/Art'
import { Button } from '../../components/ui/Button'
import { CopyButton } from '../../components/ui/CopyButton'
import { ScrollArea } from '../../components/ui/ScrollArea'
import { useNow } from '../../hooks/useEnvironment'
import { useFmt, useT } from '../../i18n/useT'
import { cn } from '../../lib/cn'
import { shortenPath } from '../../lib/text'
import { actions } from '../../state/actions'
import { useData } from '../../state/data'
import { dismissToastByKey, toast } from '../../state/toasts'
import { ui, useUi, type OpenedBrowser } from '../../state/ui'
import { anotherBrowserConnected, geckoCopy, guideBrowser, guideBrowsers, guideCopy, isGecko, orderBrowsers, setupStart, type SetupStart } from './guide'

const BROWSER_COLORS: Record<BrowserInfo['id'], string> = {
  chrome: 'linear-gradient(135deg,#4285f4,#34a853 55%,#fbbc05)',
  edge: 'linear-gradient(135deg,#0c59a4,#1fb6e8 60%,#52d17c)',
  brave: 'linear-gradient(135deg,#fb542b,#ff7a3d)',
  opera: 'linear-gradient(135deg,#ff1b2d,#a70014)',
  'opera-gx': 'linear-gradient(135deg,#fa1e4e,#2b0a14)',
  'opera-air': 'linear-gradient(135deg,#8fd3fe,#b48cf2)',
  vivaldi: 'linear-gradient(135deg,#ef3939,#b71c1c)',
  yandex: 'linear-gradient(135deg,#ffcc00,#fc3f1d)',
  chromium: 'linear-gradient(135deg,#5a8dee,#2f6bd8)',
  thorium: 'linear-gradient(135deg,#4f8cff,#1b3f8f)',
  comet: 'linear-gradient(135deg,#20b8cd,#0b3b40)',
  whale: 'linear-gradient(135deg,#3ecbe8,#2e6bf0)',
  coccoc: 'linear-gradient(135deg,#8bc34a,#2e9d4f)',
  firefox: 'linear-gradient(135deg,#ff9500,#e31587 60%,#592acb)',
  librewolf: 'linear-gradient(135deg,#00acff,#0060a8)',
  waterfox: 'linear-gradient(135deg,#00a6e0,#1e3a8a)',
  zen: 'linear-gradient(135deg,#f7845e,#6a3cc8)',
  floorp: 'linear-gradient(135deg,#2d6cdf,#7b4ff2)'
}

function Step({ n, title, text, children, done }: { n: number; title: ReactNode; text: ReactNode; children?: ReactNode; done?: boolean }): ReactElement {
  const t = useT()
  return (
    <motion.li
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, delay: 0.06 * n, ease: [0.2, 0.8, 0.2, 1] }}
      className="relative flex gap-4 rounded-20 border border-line bg-card p-5 shadow-card"
    >
      <span
        className={cn(
          'grid size-8 shrink-0 place-items-center rounded-full text-13 font-bold',
          done ? 'bg-success text-white' : 'bg-brand-gradient text-white shadow-brand'
        )}
        aria-label={t.extension.stepLabel(n)}
      >
        {done ? <Check className="size-4" strokeWidth={3} /> : n}
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="text-14 font-semibold text-fg">{title}</h3>
        <p className="mt-0.5 text-13 text-muted">{text}</p>
        {children ? <div className="mt-3.5">{children}</div> : null}
      </div>
    </motion.li>
  )
}

function emphasize(text: string): ReactNode {
  // Quoted UI labels („…“ / “…”) are shown bold so the user can find them on the page.
  const parts = text.split(/(“[^”]+”)/g)
  return parts.map((p, i) => (p.startsWith('“') ? <strong key={i} className="font-semibold text-brand-fg">{p.slice(1, -1)}</strong> : p))
}

function Connected({ onAnotherBrowser }: { onAnotherBrowser: () => void }): ReactElement {
  const t = useT()
  const fmt = useFmt()
  const now = useNow()
  const ext = useData((s) => s.extension)
  const detail = [ext.browser, ext.version ? `v${ext.version}` : '', ext.lastSeen ? t.extension.lastSeen(fmt.relative(ext.lastSeen, now)) : '']
    .filter(Boolean)
    .join(' · ')
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.15 } }}
      transition={{ type: 'spring', bounce: 0.3, duration: 0.6 }}
      className="mx-auto flex max-w-md flex-col items-center py-14 text-center"
    >
      <motion.div initial={{ rotate: -12, scale: 0.6 }} animate={{ rotate: 0, scale: 1 }} transition={{ type: 'spring', bounce: 0.5, duration: 0.8 }}>
        <SuccessArt />
      </motion.div>
      <h2 className="mt-4 text-20 font-semibold tracking-[-0.01em] text-fg">{t.extension.successTitle}</h2>
      <p className="mt-1.5 text-13 text-muted">{t.extension.successText}</p>
      {detail ? (
        <p className="mt-4 inline-flex items-center gap-2 rounded-full border border-success/30 bg-success/10 px-3 py-1 text-12 font-medium text-success-fg">
          <span className="size-1.5 rounded-full bg-success animate-pulse-dot" />
          {detail}
        </p>
      ) : null}
      <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
        <Button variant="primary" icon={<ArrowLeft className="size-4" />} onClick={() => ui.setView('downloads')}>
          {t.extension.backToDownloads}
        </Button>
        <Button variant="secondary" icon={<Plus className="size-4" />} onClick={onAnotherBrowser}>
          {t.extension.anotherBrowser}
        </Button>
      </div>
    </motion.div>
  )
}

/** What to do in the browser window Yakala just opened: paste the extensions page address. */
function PasteHint({ opened }: { opened: OpenedBrowser }): ReactElement {
  const t = useT()
  const x = t.extension
  const title = opened.launched ? x.pasteTitle(opened.name) : x.typeTitle(opened.name)
  const steps = !opened.launched ? x.typeStepsManual : opened.copied ? x.pasteSteps : x.typeStepsOpen
  return (
    <motion.div
      key={opened.id}
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: [0.2, 0.8, 0.2, 1] }}
      className="mt-3 rounded-14 border border-brand/30 bg-brand/8 p-4"
    >
      {/* Only the short text is announced: role=status is atomic, so the address, the copy button
          ("Kopyalandı") and the explanation would be read out again on every change. */}
      <div role="status">
        <p className="text-13 font-semibold text-fg">{title}</p>
        <p className="mt-1 text-13 text-muted">{emphasize(steps)}</p>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <code className="selectable rounded-8 border border-line bg-sunken px-2.5 py-1.5 font-mono text-12 text-fg">{opened.url}</code>
        <CopyButton text={opened.url} label={x.copyAddress} />
      </div>
      <p className="mt-2.5 text-12 text-subtle">{x.pasteWhy}</p>
    </motion.div>
  )
}

/** Firefox (or a fork) was started with the add-on file: it asks to add it; else the file can be dragged in. */
function InstallHint({ opened }: { opened: OpenedBrowser }): ReactElement {
  const f = useT().extension.firefox
  return (
    <motion.div
      key={opened.id}
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: [0.2, 0.8, 0.2, 1] }}
      className="mt-3 rounded-14 border border-brand/30 bg-brand/8 p-4"
    >
      <div role="status">
        <p className="text-13 font-semibold text-fg">{opened.launched ? f.openingTitle(opened.name) : f.failedText(opened.name)}</p>
        {opened.launched ? <p className="mt-1 text-13 text-muted">{emphasize(f.openingText(opened.name))}</p> : null}
      </div>
      <div className="mt-3">
        <Button variant="secondary" size="sm" icon={<FileDown className="size-4" />} onClick={() => void api().showFirefoxAddon().catch(() => undefined)}>
          {f.showFile}
        </Button>
      </div>
    </motion.div>
  )
}

/** Hero badge: waiting for the extension, or (setting up another browser) already connected. */
function StatusBadge(): ReactElement {
  const x = useT().extension
  const connected = useData((s) => s.extension.connected)
  const browser = useData((s) => s.extension.browser)
  if (connected) {
    return (
      <span className="inline-flex items-center gap-2 rounded-full border border-success/30 bg-success/10 px-2.5 py-1 text-12 font-medium text-success-fg">
        <span className="size-2 rounded-full bg-success" />
        {[x.connected, browser].filter(Boolean).join(' · ')}
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-line bg-sunken px-2.5 py-1 text-12 font-medium text-muted">
      <span className="relative flex size-2">
        <span className="absolute inset-0 animate-ping rounded-full bg-warning/60" />
        <span className="relative size-2 rounded-full bg-warning" />
      </span>
      {x.waiting}
    </span>
  )
}

/** Numbers the "open the extensions page" requests: only the latest one's reply updates the guide, also after the view was left and opened again. */
let openRequest = 0

/** Reads a reply of openExtensionsPage; an older main answered with a plain boolean. */
function readOpenReply(reply: unknown): Partial<OpenExtensionsResult> | undefined {
  if (typeof reply === 'boolean') return { opened: reply, copied: false, url: '' }
  return reply && typeof reply === 'object' ? (reply as Partial<OpenExtensionsResult>) : undefined
}

function Guide(): ReactElement {
  const t = useT()
  const x = t.extension
  const app = useData((s) => s.appInfo)
  const opened = useUi((s) => s.extensionOpened)
  // The browser whose window is being opened: every browser button waits for its reply.
  const [pending, setPending] = useState<BrowserInfo['id'] | null>(null)
  const busy = useRef(false)
  const defaultBrowser = app?.defaultBrowser
  // Firefox and its forks are offered only with the signed add-on in the build.
  const { offered: browsers, coming } = guideBrowsers(orderBrowsers(app?.browsers ?? [], defaultBrowser), !!app?.firefoxAddonPath)
  const path = app?.extensionPath ?? ''
  // Steps 2–3 name the buttons of the browser the user opened (Edge calls them differently).
  const installed = browsers.map((b) => b.id)
  const target = guideBrowser(installed, opened?.id, defaultBrowser)
  const gecko = target && isGecko(target.id) ? browsers.find((b) => b.id === target.id) : undefined
  const copy = guideCopy(t, gecko ? undefined : target, installed)
  const fx = gecko ? geckoCopy(t, gecko.name) : undefined
  // A browser that did not start gets no success marks, only the address to type.
  const launched = opened?.launched === true

  const open = async (b: BrowserInfo): Promise<void> => {
    if (busy.current) return
    busy.current = true
    const request = ++openRequest
    setPending(b.id)
    let r: Partial<OpenExtensionsResult> | undefined
    try {
      r = readOpenReply(await api().openExtensionsPage(b.id))
    } catch {
      r = undefined
    } finally {
      busy.current = false
      setPending(null)
    }
    if (request !== openRequest) return
    const ok = r?.opened === true
    if (isGecko(b.id)) {
      // Firefox asks to add the file itself; when it did not start, the hint offers the file to drag in.
      ui.setExtensionOpened({ id: b.id, name: b.name, url: '', launched: ok, copied: false })
      dismissToastByKey('ext-open')
      return
    }
    ui.setExtensionOpened({ id: b.id, name: b.name, url: r?.url || EXTENSIONS_PAGE[b.id], launched: ok, copied: r?.copied === true })
    if (ok) dismissToastByKey('ext-open')
    else toast({ tone: 'error', title: x.openFailed, key: 'ext-open' })
  }

  const openedGecko = opened && isGecko(opened.id)

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.15 } }}>
      <div className="relative overflow-hidden rounded-20 border border-line bg-card p-6 shadow-card">
        <div aria-hidden className="pointer-events-none absolute -right-20 -top-24 size-72 rounded-full bg-brand/20 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute -bottom-28 right-24 size-56 rounded-full bg-brand-2/15 blur-3xl" />
        <div className="relative flex items-center gap-6 @max-[720px]/main:flex-col @max-[720px]/main:items-start">
          <div className="min-w-0 flex-1">
            <StatusBadge />
            <h2 className="mt-3 text-20 font-semibold tracking-[-0.01em] text-fg">{x.heroTitle}</h2>
            <p className="mt-1.5 max-w-md text-13 leading-[19px] text-muted">{x.heroText}</p>
          </div>
          <ExtensionArt className="w-[260px] shrink-0" label={t.add.download} />
        </div>
      </div>

      <ol className="mt-4 space-y-3">
        <Step n={1} title={fx ? fx.step1 : x.step1} text={fx ? fx.step1Text : x.step1Text} done={launched}>
          {browsers.length ? (
            <div className="flex flex-wrap gap-2">
              {browsers.map((b) => {
                const done = launched && opened?.id === b.id
                return (
                  <Button
                    key={b.id}
                    variant="secondary"
                    icon={<span className="size-4 rounded-full" style={{ background: BROWSER_COLORS[b.id] }} aria-hidden />}
                    loading={pending === b.id}
                    disabled={pending !== null}
                    onClick={() => void open(b)}
                    className={cn(done && 'border-success/40')}
                  >
                    {b.name}
                    {b.id === defaultBrowser ? (
                      <span className="rounded-full bg-brand/14 px-1.5 py-px text-11 font-medium text-brand-fg">{x.defaultBrowser}</span>
                    ) : null}
                    {done ? <Check className="size-3.5 text-success-fg" strokeWidth={3} /> : null}
                  </Button>
                )
              })}
            </div>
          ) : coming.length ? null : (
            <p className="flex items-center gap-2 text-12 text-muted">
              <Globe className="size-4 shrink-0" />
              {x.noBrowsers}
            </p>
          )}
          {coming.length ? (
            // Firefox is installed but the build has no signed add-on yet: say so, offer nothing that would fail.
            <div className={cn('rounded-14 border border-line bg-sunken px-4 py-3', browsers.length && 'mt-3')}>
              <p className="text-13 font-semibold text-fg">{x.firefox.comingTitle}</p>
              <p className="mt-0.5 text-12 text-muted">{x.firefox.comingText(coming.map((b) => b.name).join(', '))}</p>
            </div>
          ) : null}
          <AnimatePresence initial={false}>
            {opened ? openedGecko ? <InstallHint key={`fx-${opened.id}`} opened={opened} /> : <PasteHint key={opened.id} opened={opened} /> : null}
          </AnimatePresence>
        </Step>
        {fx ? (
          <>
            <Step n={2} title={emphasize(fx.step2)} text={fx.step2Text} />
            <Step n={3} title={fx.step3} text={emphasize(fx.step3Text)} />
          </>
        ) : (
          <>
            <Step n={2} title={emphasize(x.step2)} text={copy.step2Text}>
              <DevModeArt label={x.developerMode} className="max-w-sm" />
            </Step>
            <Step n={3} title={emphasize(copy.step3)} text={emphasize(copy.step3Text)}>
              {copy.warning ? (
                <p className="mb-3 flex items-start gap-2 rounded-10 border border-warning/40 bg-warning/10 px-3 py-2 text-12 text-fg">
                  <AlertTriangle className="mt-px size-4 shrink-0 text-warning" />
                  {copy.warning}
                </p>
              ) : null}
              <LoadUnpackedArt label={copy.loadUnpacked} className="mb-3 max-w-sm" />
              <div className="flex h-9 min-w-0 max-w-full items-center gap-2 rounded-10 border border-line bg-sunken px-3">
                <FolderOpen className="size-4 shrink-0 text-subtle" />
                <span className="selectable truncate font-mono text-12 text-fg" title={path}>
                  {path ? shortenPath(path, 64) : '—'}
                </span>
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <CopyButton text={path} label={x.copyPath} variant="primary" />
                <Button variant="secondary" icon={<FolderOpen className="size-4" />} onClick={() => void api().showExtensionFolder().catch(() => undefined)}>
                  {x.showFolder}
                </Button>
              </div>
              <p className="mt-2.5 text-12 text-subtle">{emphasize(x.step3Drag)}</p>
            </Step>
          </>
        )}
      </ol>
      <p className="mt-5 flex items-start gap-2 px-1 text-12 text-subtle">
        <ShieldCheck className="mt-px size-4 shrink-0" />
        {x.privacy}
      </p>
    </motion.div>
  )
}

export function ExtensionView(): ReactElement {
  const extension = useData((s) => s.extension)
  const connected = extension.connected
  const view = useUi((s) => s.view)
  // "Set up another browser" on the Connected screen shows the guide again, until an install the
  // extension was not in before connects (the new browser). Leaving the view ends it too: coming
  // back shows the Connected screen, also when that happens during the view's exit animation (the
  // still mounted view is then reused, not mounted again).
  const [another, setAnother] = useState<SetupStart | null>(null)
  const secondConnected = another !== null && anotherBrowserConnected(extension, another)
  useEffect(() => {
    if (secondConnected || view !== 'extension') setAnother(null)
  }, [secondConnected, view])
  const showGuide = !connected || (another !== null && !secondConnected)

  // Status also arrives via events; polling is a cheap safety net while the guide is open.
  useEffect(() => {
    void actions.refreshExtensionStatus()
    const timer = setInterval(() => void actions.refreshExtensionStatus(), 3000)
    return () => clearInterval(timer)
  }, [])

  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className="mx-auto max-w-[760px] px-6 pb-16 pt-2">
        <AnimatePresence mode="wait" initial={false}>
          {showGuide ? (
            <Guide key="guide" />
          ) : (
            <Connected
              key="connected"
              onAnotherBrowser={() => {
                // A new setup: forget the browser opened for the first one (its tick, reminder and
                // wording would tell an Edge user to look for Chrome's button), drop a reply
                // still on its way, and start from step 1.
                openRequest++
                ui.setExtensionOpened(null)
                dismissToastByKey('ext-open')
                setAnother(setupStart(useData.getState().extension))
              }}
            />
          )}
        </AnimatePresence>
      </div>
    </ScrollArea>
  )
}

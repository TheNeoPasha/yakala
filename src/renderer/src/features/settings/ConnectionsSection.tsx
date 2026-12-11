import { Cable, ChevronDown, Plug, Puzzle, Unplug, Wrench } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactElement } from 'react'
import type { AiAppLink, AiLinks } from '../../../../shared/types'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { CopyButton } from '../../components/ui/CopyButton'
import { useNow } from '../../hooks/useEnvironment'
import { useT } from '../../i18n/useT'
import { aiButtonLabel, aiButtons, aiHint, aiManual, aiStateText, manualOpenByDefault, type AiButton } from '../../lib/ai'
import { cn } from '../../lib/cn'
import { actions } from '../../state/actions'
import { useData } from '../../state/data'
import { ui, useUi } from '../../state/ui'
import { Row, Section } from './parts'
import { connectedBrowsers, outdatedBrowser } from '../extension/guide'
import { PairedBrowsers } from '../extension/PairedBrowsers'

/**
 * The browser extension. Labelled the same either way: once connected it sets up another browser.
 * Below it, the browsers connected through a pairing (Firefox), each of which can be removed.
 */
function ExtensionRow(): ReactElement {
  const t = useT()
  const c = t.settings.connections
  const ext = useData((s) => s.extension)
  const old = outdatedBrowser(ext, useData((s) => s.appInfo?.extensionVersion), useNow())
  return (
    <div>
      <Row title={c.extension} hint={ext.connected ? c.extensionConnected(connectedBrowsers(ext)) : c.extensionHint}>
        <Button variant={ext.connected ? 'secondary' : 'primary'} icon={<Puzzle className="size-4" />} onClick={() => ui.setView('extension')}>
          {c.extensionInstall}
        </Button>
      </Row>
      {old ? <p className="-mt-2 px-5 pb-4 text-12 leading-[17px] text-warning-fg">{t.update.extensionOld(old.browser, old.version)}</p> : null}
      <PairedBrowsers />
    </div>
  )
}

/**
 * One AI app found on this computer: its state, what to know about it, and its one button.
 * `incomplete` (AiAppLink): an 'other-install' entry that starts this install's Yakala.exe and
 * script without ELECTRON_RUN_AS_NODE=1. It is no other install's, so the row says it is incomplete;
 * its button, as for any 'other-install' entry, is "Yeniden bağla".
 */
function AiAppRow({ app, onManual }: { app: AiAppLink & { incomplete?: true }; onManual: () => void }): ReactElement {
  const c = useT().settings.connections
  const busy = useUi((s) => s.aiBusy)
  const confirming = useUi((s) => s.aiConfirm === app.id)
  const name = c.aiApps[app.id]
  const state = app.state === 'other-install' && app.incomplete ? c.aiIncomplete : aiStateText(c, app)
  const hint = aiHint(c, app)
  const [main, ...others] = aiButtons(app)

  const button = (b: AiButton, isMain: boolean): ReactElement => {
    const label = aiButtonLabel(c, b, app, busy)
    // Next to "Bağla" Claude Code's command is the small alternative; alone it is the row's button.
    if (b === 'copy') return <CopyButton key={b} text={app.command ?? ''} label={label} size={isMain ? 'sm' : 'xs'} />
    if (b === 'manual')
      return (
        <Button key={b} size="sm" icon={<Wrench className="size-4" />} onClick={onManual}>
          {label}
        </Button>
      )
    return (
      <Button
        key={b}
        size="sm"
        // Moving the connection to this install is as much the point of the row as connecting it.
        variant={b === 'connect' ? 'primary' : 'secondary'}
        icon={b === 'connect' ? <Plug className="size-4" /> : <Unplug className="size-4" />}
        loading={busy?.app === app.id && busy.action === b}
        // Any change that runs blocks every change: the apps are changed one at a time.
        disabled={busy !== null}
        onClick={() => void actions.changeAiLink(app.id, b)}
      >
        {label}
      </Button>
    )
  }

  return (
    <li data-ai-app={app.id} aria-label={name} className="flex items-center justify-between gap-4 px-4 py-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-13 font-medium text-fg">{name}</span>
          <Badge tone={app.state === 'connected' ? 'success' : app.state === 'not-connected' ? 'neutral' : 'warning'}>{state}</Badge>
        </div>
        {hint ? <p className="mt-1 text-12 leading-[17px] text-muted">{hint}</p> : null}
        {confirming ? (
          // Its entry starts another install: removing it is the user's call.
          <div role="group" aria-label={c.aiForeign} className="mt-2 flex flex-wrap items-center gap-2">
            <p className="text-12 leading-[17px] text-warning-fg">{c.aiForeign}</p>
            <Button size="xs" variant="danger" disabled={busy !== null} onClick={() => void actions.changeAiLink(app.id, 'disconnect', { confirmed: true })}>
              {c.aiForeignConfirm}
            </Button>
            <Button size="xs" variant="ghost" onClick={() => ui.setAiConfirm(null)}>
              {c.aiForeignCancel}
            </Button>
          </div>
        ) : null}
      </div>
      {main ? (
        // The main button stands rightmost, where the other rows have theirs.
        <div className="flex shrink-0 items-center gap-2">
          {others.map((b) => button(b, false))}
          {button(main, true)}
        </div>
      ) : null}
    </li>
  )
}

/** One text to paste, with its copy button. */
function SetupText({ id, title, text }: { id: string; title: string; text: string }): ReactElement {
  const c = useT().settings.connections
  return (
    <div data-setup={id} className="space-y-1.5">
      <div className="flex items-center justify-between gap-3">
        <p className="text-12 font-medium text-fg">{title}</p>
        <CopyButton text={text} label={c.manual.copy} size="xs" />
      </div>
      <pre className="selectable overflow-x-auto whitespace-pre rounded-8 bg-sunken px-3 py-2 font-mono text-11 leading-[16px] text-fg">{text}</pre>
    </div>
  )
}

/** One field of a form ("Komut", "Argüman" …), with its copy button. */
function SetupField({ id, label, value }: { id: string; label: string; value: string }): ReactElement {
  const c = useT().settings.connections
  return (
    <div data-setup={id} className="flex items-center gap-3">
      <span className="w-32 shrink-0 text-12 text-muted">{label}</span>
      <span className="selectable min-w-0 flex-1 font-mono text-11 leading-[16px] break-all text-fg">{value}</span>
      <CopyButton text={value} label={c.manual.copy} size="xs" />
    </div>
  )
}

/** The setup for any MCP client that is not in the list: open by default when no app could be listed. */
function ManualSetup({ links, open, onToggle }: { links: AiLinks; open: boolean; onToggle: () => void }): ReactElement | null {
  const c = useT().settings.connections
  const id = useId()
  const setup = aiManual(links)
  if (!setup) return null
  return (
    <div data-ai-manual className="rounded-10 border border-line">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-3 rounded-10 px-4 py-2.5 text-left text-13 font-medium text-fg hover:bg-raised"
      >
        {c.manual.title}
        <ChevronDown className={cn('size-4 shrink-0 text-muted transition-transform duration-150', open && 'rotate-180')} aria-hidden />
      </button>
      {open ? (
        <div id={id} className="space-y-4 border-t border-line px-4 py-3">
          <p className="text-12 leading-[17px] text-muted">{c.manual.intro}</p>
          <SetupText id="json" title={c.manual.json} text={setup.json} />
          <SetupText id="toml" title={c.manual.toml} text={setup.toml} />
          <div className="space-y-1.5">
            <p className="text-12 font-medium text-fg">{c.manual.fields}</p>
            <SetupField id="command" label={c.manual.command} value={setup.command} />
            <SetupField id="argument" label={c.manual.argument} value={setup.argument} />
            <SetupField id="env" label={c.manual.env} value={setup.env} />
          </div>
          <div className="space-y-1.5">
            <p className="text-12 font-medium text-fg">{c.manual.others}</p>
            <ul className="list-disc space-y-1 pl-4 text-12 leading-[17px] text-muted">
              {c.manual.apps.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
          <p className="text-12 leading-[17px] text-muted">{c.manual.web}</p>
        </div>
      ) : null}
    </div>
  )
}

/** The AI apps on this computer (the MCP bridge), and the manual setup for every other one. */
function AiConnection(): ReactElement {
  const c = useT().settings.connections
  const links = useData((s) => s.aiLinks)
  // null: as the list says (open when no app was found) until the user opens or closes it.
  const [manual, setManual] = useState<boolean | null>(null)
  const manualRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void actions.refreshAiLinks()
    // Back from an AI app, a terminal or an installer: look again.
    const onFocus = (): void => void actions.refreshAiLinks()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  if (!links) return <Row title={c.ai} hint={c.aiChecking} />
  // A development run ships no bridge: there is nothing to point an app at.
  if (!links.available) return <Row title={c.ai} hint={c.aiUnavailable} />
  const open = manual ?? manualOpenByDefault(links)
  const showManual = (): void => {
    setManual(true)
    requestAnimationFrame(() => manualRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
  }

  return (
    <Row stacked title={c.ai} hint={links.apps.length ? c.aiHint : c.aiNone}>
      <div className="space-y-3">
        {links.apps.length ? (
          <ul aria-label={c.ai} className="divide-y divide-line overflow-hidden rounded-10 border border-line">
            {links.apps.map((app) => (
              <AiAppRow key={app.id} app={app} onManual={showManual} />
            ))}
          </ul>
        ) : null}
        <div ref={manualRef}>
          <ManualSetup links={links} open={open} onToggle={() => setManual(!open)} />
        </div>
      </div>
    </Row>
  )
}

export function ConnectionsSection(): ReactElement {
  const t = useT()
  const c = t.settings.connections
  const port = useData((s) => s.appInfo?.apiPort ?? s.settings.apiPort)
  return (
    <Section id="connections" title={t.settings.sections.connections} icon={<Cable />}>
      <ExtensionRow />
      <AiConnection />
      <Row title={c.apiPort} hint={c.apiPortHint}>
        <span className="selectable rounded-8 bg-sunken px-2.5 py-1 font-mono text-12 text-muted">127.0.0.1:{port}</span>
      </Row>
    </Section>
  )
}

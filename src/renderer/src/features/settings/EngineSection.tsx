import { CircleCheck, CircleExclamationPoint, Cpu, LoaderCircle, RefreshCw } from 'lucide-react'
import { useState, type ReactElement } from 'react'
import type { EngineComponent } from '../../../../shared/types'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { ProgressBar } from '../../components/ui/ProgressBar'
import { SegmentedControl } from '../../components/ui/SegmentedControl'
import { useNow } from '../../hooks/useEnvironment'
import { useFmt, useT } from '../../i18n/useT'
import { cn } from '../../lib/cn'
import { friendlyVersion } from '../../lib/format'
import { actions } from '../../state/actions'
import { useData } from '../../state/data'
import { Row, Section, SwitchRow } from './parts'

const ORDER: EngineComponent['name'][] = ['yt-dlp', 'ffmpeg', 'ffprobe', 'deno']

export function EngineSection(): ReactElement {
  const t = useT()
  const fmt = useFmt()
  const now = useNow()
  const engine = useData((s) => s.engine)
  const settings = useData((s) => s.settings)
  const [busy, setBusy] = useState(false)
  const e = t.settings.engine
  const state = engine?.state ?? 'checking'
  const working = busy || state === 'updating' || state === 'installing' || state === 'checking'
  const components = ORDER.map((name) => engine?.components.find((c) => c.name === name) ?? { name, ok: false })

  const update = async (): Promise<void> => {
    setBusy(true)
    await actions.updateEngine()
    setBusy(false)
  }

  return (
    <Section id="engine" title={t.settings.sections.engine} icon={<Cpu />}>
      <div className="flex items-center gap-3 px-5 py-4">
        <span
          className={cn(
            'grid size-9 shrink-0 place-items-center rounded-10',
            state === 'ready' ? 'bg-success/13 text-success-fg' : state === 'error' ? 'bg-danger/13 text-danger-fg' : 'bg-brand/14 text-brand-fg'
          )}
        >
          {state === 'ready' ? <CircleCheck className="size-[18px]" /> : state === 'error' ? <CircleExclamationPoint className="size-[18px]" /> : <LoaderCircle className="size-[18px] animate-spin" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-14 font-semibold text-fg">
            {e.title} · {e.states[state]}
          </p>
          <p className={cn('truncate text-12', engine?.error ? 'text-warning-fg' : 'text-muted')} title={engine?.error?.message}>
            {state === 'error' && engine?.error
              ? engine.error.message
              : // A failed check (offline, GitHub blocked) is said as such: the time shown is the last one that worked.
                engine?.error
                ? e.lastCheckFailed(engine.lastUpdateCheck ? e.lastCheck(fmt.relative(engine.lastUpdateCheck, now)) : e.neverChecked)
                : engine?.lastUpdateCheck
                  ? e.lastCheck(fmt.relative(engine.lastUpdateCheck, now))
                  : e.neverChecked}
          </p>
          {state === 'updating' || state === 'installing' ? (
            <ProgressBar value={engine?.progress?.percent} active size="xs" className="mt-2 max-w-xs" />
          ) : null}
        </div>
        <Button variant="secondary" icon={<RefreshCw className={cn('size-4', working && 'animate-spin')} />} disabled={working} onClick={() => void update()}>
          {working ? e.updating : e.updateNow}
        </Button>
      </div>
      <div className="px-5 py-3">
        <ul className="divide-y divide-line">
          {components.map((c) => (
            <li key={c.name} className="flex items-center gap-3 py-2.5">
              <span
                className={cn(
                  'size-2 shrink-0 rounded-full',
                  c.ok || (c.name === 'deno' && engine?.jsRuntime?.kind === 'node') ? 'bg-success' : 'bg-danger'
                )}
              />
              <div className="min-w-0 flex-1">
                <p className="text-13 font-semibold text-fg">{c.name}</p>
                <p className="truncate text-12 text-muted" title={c.path}>
                  {e.components[c.name]}
                </p>
              </div>
              {c.ok ? (
                <>
                  {c.source ? <Badge tone="neutral">{e.sources[c.source]}</Badge> : null}
                  <span className="selectable w-[104px] shrink-0 truncate text-right font-mono text-12 text-fg" title={c.version}>
                    {friendlyVersion(c.version)}
                  </span>
                </>
              ) : c.name === 'deno' && engine?.jsRuntime?.kind === 'node' ? (
                // deno missing, but yt-dlp solves YouTube's challenges with Node instead — that's fine.
                <>
                  <Badge tone="neutral">{e.nodeFallback(engine.jsRuntime.source ?? 'system')}</Badge>
                  <span className="selectable w-[104px] shrink-0 truncate text-right font-mono text-12 text-fg" title={engine.jsRuntime.version}>
                    {engine.jsRuntime.version ?? '—'}
                  </span>
                </>
              ) : (
                <Badge tone="danger">{e.missing}</Badge>
              )}
            </li>
          ))}
        </ul>
      </div>
      <SwitchRow title={e.autoUpdate} hint={e.autoUpdateHint} checked={settings.autoUpdateEngine} onChange={(autoUpdateEngine) => void actions.updateSettings({ autoUpdateEngine })} />
      <Row title={e.channel} hint={e.channelHint}>
        <SegmentedControl
          value={settings.engineChannel}
          onChange={(engineChannel) => void actions.updateSettings({ engineChannel })}
          label={e.channel}
          options={[
            { value: 'stable', label: e.stable },
            { value: 'nightly', label: e.nightly }
          ]}
        />
      </Row>
    </Section>
  )
}

import {
  ArrowDownToLine,
  Cable,
  Captions,
  Check,
  Cpu,
  ExternalLink,
  FileText,
  FileVideoCamera,
  FolderOpen,
  Info,
  Monitor,
  Moon,
  Settings2,
  Sun
} from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState, type ReactElement } from 'react'
import type { DefaultQuality, Settings } from '../../../../shared/types'
import { COPYRIGHT, SOURCE_PUBLISHED, SOURCE_URL } from '../../../../shared/constants'
import { LANGUAGES } from '../../../../shared/languages'
import { Logo } from '../../components/Logo'
import { Button } from '../../components/ui/Button'
import { Select } from '../../components/ui/Controls'
import { Input } from '../../components/ui/Input'
import { ScrollArea } from '../../components/ui/ScrollArea'
import { SegmentedControl } from '../../components/ui/SegmentedControl'
import { useT } from '../../i18n/useT'
import { cn } from '../../lib/cn'
import { shortenPath } from '../../lib/text'
import { actions } from '../../state/actions'
import { useData } from '../../state/data'
import { useUi, type SettingsSection } from '../../state/ui'
import { shortcutList, ShortcutTable } from '../shell/TopBar'
import { UpdateRows } from '../update/UpdateRows'
import { ConnectionsSection } from './ConnectionsSection'
import { EngineSection } from './EngineSection'
import { Row, Section, SliderRow, SwitchRow } from './parts'
import { SubtitleLangPicker } from './SubtitleLangPicker'

const SECTIONS: SettingsSection[] = ['general', 'connections', 'downloads', 'subtitles', 'files', 'app', 'engine', 'about']
const SPEED_PRESETS = [0, 1024, 5 * 1024, 10 * 1024] as const
/**
 * What the proxy field accepts, as the main process does (settings.ts normalizeProxy): http, https,
 * socks4 or socks5, a host of letters, digits, '.', '-' and '_' or an IPv6 address in brackets, and
 * a port. Chromium's proxy rules, which the engine's updates go through, read '=', ';' and ',' in a
 * host as separators. (tests/engine/proxy-rules.test.ts reads it from here.)
 */
const PROXY_RE = /^(https?|socks[45]):\/\/([^\s@/]+@)?(\[[0-9a-f:.]+\]|[a-z0-9._-]+)(:\d{1,5})?\/?$/i

function useSettings(): Settings {
  return useData((s) => s.settings)
}

const save = (patch: Partial<Settings>): void => void actions.updateSettings(patch)

function SavedPill(): ReactElement {
  const t = useT()
  const settings = useSettings()
  const [show, setShow] = useState(false)
  const prev = useRef(settings)
  useEffect(() => {
    // Compare objects instead of "skip the first run": StrictMode runs effects twice.
    if (prev.current === settings) return
    prev.current = settings
    setShow(true)
    const timer = setTimeout(() => setShow(false), 1600)
    return () => clearTimeout(timer)
  }, [settings])
  return (
    <AnimatePresence>
      {show ? (
        <motion.span
          role="status"
          initial={{ opacity: 0, y: -4, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18 }}
          className="inline-flex items-center gap-1.5 rounded-full bg-success/13 px-2.5 py-1 text-12 font-semibold text-success-fg"
        >
          <Check className="size-3.5" strokeWidth={3} />
          {t.settings.saved}
        </motion.span>
      ) : null}
    </AnimatePresence>
  )
}

function GeneralSection(): ReactElement {
  const t = useT()
  const s = useSettings()
  const g = t.settings.general
  const qualities: DefaultQuality[] = ['ask', 'best', 'compat-best', 'h2160', 'h1440', 'h1080', 'h720', 'h480', 'audio', 'audio-mp3']
  const choose = async (): Promise<void> => {
    const dir = await actions.chooseDirectory(s.downloadDir || undefined)
    if (dir) save({ downloadDir: dir })
  }
  return (
    <Section id="general" title={t.settings.sections.general} icon={<Settings2 />}>
      <Row title={g.language} hint={g.languageHint}>
        {/* Each language by its own name, so that one that cannot be read is still found. */}
        <Select value={s.language} onValueChange={(language) => save({ language })} label={g.language} options={LANGUAGES.map((l) => ({ value: l.code, label: l.name }))} />
      </Row>
      <Row title={g.theme} hint={g.themeHint}>
        <SegmentedControl
          value={s.theme}
          onChange={(theme) => save({ theme })}
          label={g.theme}
          options={[
            { value: 'system', label: g.themeSystem, icon: <Monitor /> },
            { value: 'dark', label: g.themeDark, icon: <Moon /> },
            { value: 'light', label: g.themeLight, icon: <Sun /> }
          ]}
        />
      </Row>
      <Row title={g.folder} hint={g.folderHint} stacked>
        <div className="flex items-center gap-2">
          <div className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-10 border border-line bg-sunken px-3 light:border-line-strong">
            <FolderOpen className="size-4 shrink-0 text-subtle" />
            <span className="selectable truncate text-13 text-fg" title={s.downloadDir}>
              {s.downloadDir ? shortenPath(s.downloadDir, 70) : g.folderNotSet}
            </span>
          </div>
          <Button variant="secondary" onClick={() => void choose()}>
            {t.common.change}
          </Button>
          <Button variant="ghost" disabled={!s.downloadDir} onClick={() => void actions.openPath(s.downloadDir)}>
            {g.openFolder}
          </Button>
        </div>
      </Row>
      <Row title={g.defaultQuality} hint={g.defaultQualityHint}>
        <Select
          value={s.defaultQuality}
          onValueChange={(defaultQuality) => save({ defaultQuality })}
          label={g.defaultQuality}
          options={qualities.map((q) => ({ value: q, label: g.qualities[q] }))}
        />
      </Row>
      <Row title={g.container} hint={g.containerHints[s.container]} stacked>
        <SegmentedControl
          value={s.container}
          onChange={(container) => save({ container })}
          label={g.container}
          options={[
            { value: 'auto', label: g.containerAuto },
            { value: 'mp4', label: 'MP4' },
            { value: 'mkv', label: 'MKV' }
          ]}
        />
      </Row>
    </Section>
  )
}

function SpeedLimitRow(): ReactElement {
  const t = useT()
  const s = useSettings()
  const d = t.settings.downloads
  const isPreset = (SPEED_PRESETS as readonly number[]).includes(s.speedLimitKBps)
  const [custom, setCustom] = useState(!isPreset)
  const [text, setText] = useState(() => (isPreset ? '2' : String(Math.round((s.speedLimitKBps / 1024) * 10) / 10)))
  const mode = custom ? 'custom' : String(s.speedLimitKBps)
  const commitCustom = (): void => {
    const mb = Number(text.replace(',', '.'))
    if (Number.isFinite(mb) && mb > 0) save({ speedLimitKBps: Math.min(10_000_000, Math.round(mb * 1024)) })
  }
  return (
    <Row title={d.speedLimit} hint={d.speedLimitHint} stacked>
      <div className="flex flex-wrap items-center gap-3">
        <SegmentedControl
          value={mode}
          onChange={(v) => {
            if (v === 'custom') {
              setCustom(true)
              commitCustom()
            } else {
              setCustom(false)
              save({ speedLimitKBps: Number(v) })
            }
          }}
          label={d.speedLimit}
          options={[
            { value: '0', label: d.unlimited },
            { value: '1024', label: `1 ${d.customUnit}` },
            { value: '5120', label: `5 ${d.customUnit}` },
            { value: '10240', label: `10 ${d.customUnit}` },
            { value: 'custom', label: d.custom }
          ]}
        />
        {custom ? (
          <Input
            inputSize="sm"
            inputMode="decimal"
            value={text}
            onChange={(e) => setText(e.target.value.replace(/[^\d.,]/g, '').slice(0, 7))}
            onBlur={commitCustom}
            onKeyDown={(e) => e.key === 'Enter' && commitCustom()}
            aria-label={d.customAria}
            wrapperClassName="w-[120px]"
            right={<span className="pr-1.5 text-12 text-subtle">{d.customUnit}</span>}
          />
        ) : null}
      </div>
    </Row>
  )
}

function ProxyRow(): ReactElement {
  const t = useT()
  const s = useSettings()
  const d = t.settings.downloads
  const [value, setValue] = useState(s.proxy)
  useEffect(() => setValue(s.proxy), [s.proxy])
  const trimmed = value.trim()
  const valid = trimmed === '' || PROXY_RE.test(trimmed)
  const commit = (): void => {
    if (valid && trimmed !== s.proxy) save({ proxy: trimmed })
  }
  return (
    <Row title={d.proxy} hint={valid ? d.proxyHint : <span className="text-danger-fg">{d.proxyInvalid}</span>} stacked>
      <Input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
        placeholder={d.proxyPlaceholder}
        invalid={!valid}
        aria-label={d.proxy}
        className="font-mono text-12"
      />
    </Row>
  )
}

function DownloadsSection(): ReactElement {
  const t = useT()
  const s = useSettings()
  const d = t.settings.downloads
  return (
    <Section id="downloads" title={t.settings.sections.downloads} icon={<ArrowDownToLine />}>
      <SliderRow title={d.concurrent} hint={d.concurrentHint} value={s.maxConcurrent} min={1} max={10} onCommit={(maxConcurrent) => save({ maxConcurrent })} />
      <SliderRow title={d.connections} hint={d.connectionsHint} value={s.connections} min={1} max={32} onCommit={(connections) => save({ connections })} />
      <SpeedLimitRow />
      <ProxyRow />
    </Section>
  )
}

function SubtitlesSection(): ReactElement {
  const t = useT()
  const s = useSettings()
  const st = t.settings.subtitles
  const set = (patch: Partial<Settings['subtitles']>): void => save({ subtitles: { ...s.subtitles, ...patch } })
  return (
    <Section id="subtitles" title={t.settings.sections.subtitles} icon={<Captions />}>
      <SwitchRow title={st.enabled} hint={st.enabledHint} checked={s.subtitles.enabled} onChange={(enabled) => set({ enabled })} />
      <Row title={st.langs} hint={st.langsHint} stacked className={cn(!s.subtitles.enabled && 'opacity-55')}>
        <SubtitleLangPicker value={s.subtitles.langs} onChange={(langs) => set({ langs })} />
      </Row>
      <SwitchRow title={st.embed} hint={st.embedHint} checked={s.subtitles.embed} onChange={(embed) => set({ embed })} />
      <SwitchRow title={st.auto} hint={st.autoHint} checked={s.subtitles.auto} onChange={(auto) => set({ auto })} />
    </Section>
  )
}

function FilesSection(): ReactElement {
  const t = useT()
  const s = useSettings()
  const f = t.settings.files
  return (
    <Section id="files" title={t.settings.sections.files} icon={<FileVideoCamera />}>
      <SwitchRow title={f.embedThumbnail} hint={f.embedThumbnailHint} checked={s.embedThumbnail} onChange={(embedThumbnail) => save({ embedThumbnail })} />
      <SwitchRow title={f.embedMetadata} hint={f.embedMetadataHint} checked={s.embedMetadata} onChange={(embedMetadata) => save({ embedMetadata })} />
      <SwitchRow title={f.embedChapters} hint={f.embedChaptersHint} checked={s.embedChapters} onChange={(embedChapters) => save({ embedChapters })} />
      <SwitchRow
        title={f.playlistSubfolder}
        hint={f.playlistSubfolderHint}
        checked={s.playlistSubfolder}
        onChange={(playlistSubfolder) => save({ playlistSubfolder })}
      />
    </Section>
  )
}

function AppSection(): ReactElement {
  const t = useT()
  const s = useSettings()
  const a = t.settings.app
  return (
    <Section id="app" title={t.settings.sections.app} icon={<Monitor />}>
      <SwitchRow title={a.clipboardWatch} hint={a.clipboardWatchHint} checked={s.clipboardWatch} onChange={(clipboardWatch) => save({ clipboardWatch })} />
      <SwitchRow title={a.notify} hint={a.notifyHint} checked={s.notifyOnComplete} onChange={(notifyOnComplete) => save({ notifyOnComplete })} />
      <SwitchRow title={a.closeToTray} hint={a.closeToTrayHint} checked={s.closeToTray} onChange={(closeToTray) => save({ closeToTray })} />
      <SwitchRow title={a.launchAtStartup} hint={a.launchAtStartupHint} checked={s.launchAtStartup} onChange={(launchAtStartup) => save({ launchAtStartup })} />
    </Section>
  )
}

const CREDITS = [
  { name: 'yt-dlp', key: 'ytdlp', url: 'https://github.com/yt-dlp/yt-dlp' },
  { name: 'FFmpeg', key: 'ffmpeg', url: 'https://ffmpeg.org' },
  { name: 'Deno', key: 'deno', url: 'https://deno.com' },
  { name: 'Electron', key: 'electron', url: 'https://www.electronjs.org' }
] as const

function AboutSection(): ReactElement {
  const t = useT()
  const app = useData((s) => s.appInfo)
  const ab = t.settings.about
  return (
    <Section id="about" title={t.settings.sections.about} icon={<Info />}>
      <div className="flex items-center gap-4 px-5 py-5">
        <Logo size={52} className="drop-shadow-[0_8px_20px_rgb(117_71_255/0.45)]" />
        <div className="min-w-0">
          <p className="text-20 font-semibold tracking-[-0.02em] text-fg">Yakala</p>
          <p className="text-13 text-muted">
            {ab.version(app?.version ?? '1.0.0')} · {ab.tagline}
          </p>
          <p className="mt-0.5 text-12 text-subtle">{COPYRIGHT}</p>
        </div>
      </div>
      <UpdateRows />
      <div className="px-5 py-4" data-about="license">
        <p className="text-13 font-medium text-fg">{ab.license}</p>
        <p className="mt-0.5 text-12 leading-[17px] text-muted">{ab.licenseText}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" icon={<FileText className="size-3.5" />} onClick={() => void actions.openLicenses('text')}>
            {ab.licenseFile}
          </Button>
          <Button size="sm" icon={<FolderOpen className="size-3.5" />} onClick={() => void actions.openLicenses('folder')}>
            {ab.thirdPartyLicenses}
          </Button>
          {/* Not offered while the address is still a placeholder (src/shared/constants.ts). */}
          {SOURCE_PUBLISHED ? (
            <Button size="sm" icon={<ExternalLink className="size-3.5" />} onClick={() => void actions.openExternal(SOURCE_URL)}>
              {ab.sourceCode}
            </Button>
          ) : null}
        </div>
      </div>
      <div className="px-5 py-4">
        <p className="text-13 font-medium text-fg">{ab.credits}</p>
        <p className="mt-0.5 text-12 text-muted">{ab.creditsText}</p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          {CREDITS.map((c) => (
            <button
              key={c.name}
              type="button"
              onClick={() => void actions.openExternal(c.url)}
              className="group flex items-center justify-between gap-2 rounded-10 border border-line bg-sunken px-3 py-2 text-left transition-colors hover:border-line-strong"
            >
              <span className="min-w-0">
                <span className="block text-13 font-semibold text-fg">{c.name}</span>
                <span className="block truncate text-11 text-muted">{ab.creditItems[c.key]}</span>
              </span>
              <ExternalLink className="size-3.5 shrink-0 text-subtle transition-colors group-hover:text-fg" />
            </button>
          ))}
        </div>
      </div>
      <div className="px-5 py-4">
        <p className="text-13 font-medium text-fg">{ab.privacy}</p>
        <p className="mt-0.5 text-12 leading-[17px] text-muted">{ab.privacyText}</p>
      </div>
      <div className="px-5 py-4">
        <p className="mb-3 text-13 font-medium text-fg">{ab.shortcuts}</p>
        <ShortcutTable rows={shortcutList(t)} />
      </div>
    </Section>
  )
}

export function SettingsView(): ReactElement {
  const t = useT()
  const target = useUi((s) => s.settingsSection)
  const viewportRef = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState<SettingsSection>('general')
  const icons: Record<SettingsSection, ReactElement> = {
    general: <Settings2 />,
    connections: <Cable />,
    downloads: <ArrowDownToLine />,
    subtitles: <Captions />,
    files: <FileVideoCamera />,
    app: <Monitor />,
    engine: <Cpu />,
    about: <Info />
  }

  /** Offset of a section inside the scroller's content, independent of offsetParent. */
  const sectionTop = (root: HTMLElement, el: HTMLElement): number =>
    el.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop

  const scrollTo = (id: SettingsSection, smooth = true): void => {
    const root = viewportRef.current
    const el = root?.querySelector<HTMLElement>(`[data-section="${id}"]`)
    if (!root || !el) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    root.scrollTo({ top: Math.max(0, sectionTop(root, el) - 8), behavior: smooth && !reduce ? 'smooth' : 'auto' })
    setActive(id)
  }

  useEffect(() => {
    if (target) requestAnimationFrame(() => scrollTo(target, false))
  }, [target])

  // Scroll spy: the last section whose top passed the upper third of the viewport.
  const onScroll = (): void => {
    const root = viewportRef.current
    if (!root) return
    const marker = root.scrollTop + root.clientHeight / 3
    let current: SettingsSection = 'general'
    for (const id of SECTIONS) {
      const el = root.querySelector<HTMLElement>(`[data-section="${id}"]`)
      if (el && sectionTop(root, el) <= marker) current = id
    }
    if (root.scrollTop + root.clientHeight >= root.scrollHeight - 4) current = 'about'
    setActive(current)
  }

  return (
    <div className="flex min-h-0 flex-1">
      <nav className="flex w-[184px] shrink-0 flex-col gap-0.5 px-4 pt-2 @max-[760px]/main:w-[64px] @max-[760px]/main:px-3" aria-label={t.settings.title}>
        <div className="mb-3 flex h-8 items-center gap-2 px-2.5 @max-[760px]/main:hidden">
          <p aria-hidden className="text-20 font-semibold tracking-[-0.02em] text-fg">
            {t.settings.title}
          </p>
        </div>
        {SECTIONS.map((id) => (
          <button
            key={id}
            type="button"
            onClick={() => scrollTo(id)}
            aria-current={active === id ? 'true' : undefined}
            aria-label={t.settings.sections[id]}
            className={cn(
              'flex h-8 items-center gap-2.5 rounded-8 px-2.5 text-13 font-medium transition-colors [&_svg]:size-4 [&_svg]:shrink-0',
              '@max-[760px]/main:justify-center @max-[760px]/main:px-0',
              active === id ? 'bg-raised text-fg' : 'text-muted hover:bg-raised/60 hover:text-fg'
            )}
          >
            <span className={active === id ? 'text-brand-fg' : 'text-subtle'}>{icons[id]}</span>
            <span className="truncate @max-[760px]/main:hidden">{t.settings.sections[id]}</span>
          </button>
        ))}
        <div className="mt-4 h-7 px-2.5">
          <SavedPill />
        </div>
      </nav>
      <ScrollArea className="min-h-0 flex-1" viewportRef={viewportRef} onScroll={onScroll}>
        <div className="mx-auto max-w-[720px] pb-20 pl-2 pr-6">
          <GeneralSection />
          <ConnectionsSection />
          <DownloadsSection />
          <SubtitlesSection />
          <FilesSection />
          <AppSection />
          <EngineSection />
          <AboutSection />
        </div>
      </ScrollArea>
    </div>
  )
}

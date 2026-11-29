import { ArrowDownToLine, Info, ListVideo } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type { MediaInfo, PlaylistInfo } from '../../../../shared/types'
import { Button } from '../../components/ui/Button'
import { Checkbox } from '../../components/ui/Controls'
import { DialogBody, DialogFooter } from '../../components/ui/Dialog'
import { SegmentedControl } from '../../components/ui/SegmentedControl'
import { Thumbnail } from '../../components/Thumbnail'
import { useFmt, useT } from '../../i18n/useT'
import { cn } from '../../lib/cn'
import { actions } from '../../state/actions'
import { useData } from '../../state/data'
import type { ViewProps } from './AddDialog'
import { DestinationRow, SectionTitle } from './parts'
import { buildPlaylistRequests, defaultPlaylistPreset, PLAYLIST_PRESETS, playlistShortfall, type PlaylistPreset } from './requests'
import { VideoView } from './VideoView'

interface PlaylistViewProps extends ViewProps {
  playlist: PlaylistInfo
  video?: MediaInfo
}

export function PlaylistView(props: PlaylistViewProps): ReactElement {
  const t = useT()
  const { playlist, video } = props
  const [mode, setMode] = useState<'video' | 'list'>(video ? 'video' : 'list')
  const switcher = video ? (
    <SegmentedControl
      value={mode}
      onChange={setMode}
      label={t.add.titlePlaylist}
      fullWidth
      className="mb-5"
      options={[
        { value: 'video', label: t.add.playlist.onlyThis },
        { value: 'list', label: t.add.playlist.wholeList(playlist.count), icon: <ListVideo /> }
      ]}
    />
  ) : null
  if (video && mode === 'video') return <VideoView {...props} info={video} top={switcher} />
  return <PlaylistList {...props} top={switcher} />
}

function PlaylistList({ playlist, ctx, submitRef, onDone, top }: PlaylistViewProps & { top: ReactElement | null }): ReactElement {
  const t = useT()
  const fmt = useFmt()
  const settings = useData((s) => s.settings)
  const available = useMemo(() => playlist.entries.filter((e) => !e.unavailable), [playlist])
  const [picked, setPicked] = useState<Set<string>>(() => new Set(available.map((e) => e.id)))
  const [preset, setPreset] = useState<PlaylistPreset>(() => defaultPlaylistPreset(settings))
  const [outputDir, setOutputDir] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)

  const shortfall = playlistShortfall(playlist)
  const count = available.filter((e) => picked.has(e.id)).length
  const allState: boolean | 'indeterminate' = count === 0 ? false : count === available.length ? true : 'indeterminate'
  const totalDuration = available.reduce((s, e) => s + (picked.has(e.id) ? e.duration ?? 0 : 0), 0)

  const toggle = (id: string): void =>
    setPicked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const submit = async (): Promise<void> => {
    if (!count || busyRef.current) return
    busyRef.current = true
    setBusy(true)
    const built = buildPlaylistRequests(playlist, picked, preset, { ...ctx, outputDir }, { audio: t.add.playlist.presets.audio })
    const ok = await actions.submit(
      built.map((b) => b.request),
      built.map((b) => b.detail)
    )
    busyRef.current = false
    setBusy(false)
    if (ok) onDone()
  }

  useLayoutEffect(() => {
    submitRef.current = () => void submit()
  })

  const presetLabels: Record<PlaylistPreset, string> = {
    best: t.add.playlist.presets.best,
    'compat-best': t.add.playlist.presets.compat,
    h1080: t.add.playlist.presets.h1080,
    h720: t.add.playlist.presets.h720,
    audio: t.add.playlist.presets.audio,
    'audio-mp3': t.add.playlist.presets.mp3
  }
  const presetTips: Partial<Record<PlaylistPreset, string>> = {
    best: t.add.playlist.presetBestTip,
    'compat-best': t.add.playlist.presetCompatTip,
    'audio-mp3': t.add.playlist.presetMp3Tip
  }

  return (
    <>
      <DialogBody>
        {top}
        <div className="flex gap-4">
          <div className="relative w-[176px] shrink-0">
            <div className="absolute inset-x-3 -top-1.5 h-3 rounded-t-10 bg-raised opacity-70" aria-hidden />
            <div className="absolute inset-x-1.5 -top-0.5 h-3 rounded-t-10 bg-raised" aria-hidden />
            <Thumbnail src={playlist.thumbnail ?? available[0]?.thumbnail} seed={playlist.site || playlist.title} className="relative w-full" rounded="rounded-14" />
          </div>
          <div className="min-w-0 flex-1 py-0.5">
            <h3 className="selectable line-clamp-2 text-16 font-semibold leading-[22px] tracking-[-0.01em] text-fg">{playlist.title}</h3>
            <p className="mt-1.5 truncate text-13 text-muted">
              {[playlist.site, playlist.uploader, t.add.playlist.count(playlist.count), totalDuration ? fmt.duration(totalDuration) : '']
                .filter(Boolean)
                .join(' · ')}
            </p>
            {shortfall ? (
              <p className="mt-2 flex items-start gap-1.5 text-12 leading-4 text-muted">
                <Info className="mt-px size-3.5 shrink-0 text-warning-fg" />
                {t.add.playlist.partial(shortfall.listed, shortfall.total)}
              </p>
            ) : null}
          </div>
        </div>

        <SectionTitle
          right={
            <SegmentedControl
              size="sm"
              value={preset}
              onChange={setPreset}
              label={t.add.playlist.preset}
              options={PLAYLIST_PRESETS.map((p) => ({
                value: p,
                label: presetLabels[p],
                tooltip: presetTips[p]
              }))}
            />
          }
        >
          {t.add.playlist.preset}
        </SectionTitle>

        <div className="overflow-hidden rounded-14 border border-line">
          <div className="flex items-center gap-3 border-b border-line bg-sunken px-3 py-2">
            <Checkbox
              checked={allState}
              onCheckedChange={(v) => setPicked(v ? new Set(available.map((e) => e.id)) : new Set())}
              label={allState === true ? t.add.playlist.selectNone : t.add.playlist.selectAll}
            />
            <button
              type="button"
              className="text-12 font-semibold text-fg hover:text-brand-fg"
              onClick={() => setPicked(allState === true ? new Set() : new Set(available.map((e) => e.id)))}
            >
              {allState === true ? t.add.playlist.selectNone : t.add.playlist.selectAll}
            </button>
            <span className="ml-auto text-12 text-subtle tabular">{t.add.playlist.selectedOf(count, available.length)}</span>
          </div>
          <ul className="max-h-[280px] overflow-y-auto">
            {playlist.entries.map((e) => {
              const on = picked.has(e.id) && !e.unavailable
              return (
                <li key={e.id} className="border-b border-line last:border-b-0">
                  <label
                    className={cn(
                      'flex items-center gap-3 px-3 py-2 transition-colors',
                      e.unavailable ? 'opacity-45' : 'cursor-default hover:bg-raised',
                      on && 'bg-brand/[0.04]'
                    )}
                  >
                    <Checkbox checked={on} disabled={e.unavailable} onCheckedChange={() => toggle(e.id)} label={e.title} />
                    <span className="w-6 shrink-0 text-right text-12 text-subtle tabular">{e.index}</span>
                    <Thumbnail src={e.thumbnail} seed={e.title} duration={e.duration} hideDuration className="w-[64px]" rounded="rounded-6" />
                    <span className="min-w-0 flex-1">
                      <span className={cn('block truncate text-13', e.unavailable ? 'text-muted line-through' : 'text-fg')}>{e.title}</span>
                      {e.unavailable ? <span className="text-11 text-subtle">{t.add.playlist.unavailable}</span> : null}
                    </span>
                    <span className="shrink-0 text-12 text-muted tabular">{e.duration ? fmt.duration(e.duration) : ''}</span>
                  </label>
                </li>
              )
            })}
          </ul>
        </div>

        <DestinationRow
          value={outputDir}
          onChange={setOutputDir}
          hint={settings.playlistSubfolder ? t.add.playlist.subfolder(playlist.title) : undefined}
        />
      </DialogBody>
      <DialogFooter>
        <div className="min-w-0 flex-1 truncate text-12 text-muted tabular">
          {[t.add.playlist.count(count), totalDuration ? fmt.duration(totalDuration) : '', presetLabels[preset]].filter(Boolean).join(' · ')}
        </div>
        <Button variant="ghost" onClick={onDone}>
          {t.common.cancel}
        </Button>
        <Button
          variant="primary"
          icon={<ArrowDownToLine className="size-4" />}
          loading={busy}
          disabled={!count}
          onClick={() => void submit()}
          autoFocus
        >
          {t.add.playlist.downloadN(count)}
        </Button>
      </DialogFooter>
    </>
  )
}

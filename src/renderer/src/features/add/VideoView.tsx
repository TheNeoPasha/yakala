import { ArrowDownToLine, Check, ChevronDown, Gem, Info, MonitorSmartphone, Scissors } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { clipBytes, clipLabel } from '../../../../shared/clip'
import type { MediaInfo, QualityOption } from '../../../../shared/types'
import { Button } from '../../components/ui/Button'
import { DialogBody, DialogFooter } from '../../components/ui/Dialog'
import { Tooltip } from '../../components/ui/Tooltip'
import { useFmt, useT } from '../../i18n/useT'
import { cn } from '../../lib/cn'
import { actions } from '../../state/actions'
import { useData } from '../../state/data'
import type { ViewProps } from './AddDialog'
import { closedClip, readClip, type ClipState } from './clip'
import { ClipPanel, ClipToggle } from './ClipPanel'
import { DestinationRow, MediaHeader, SectionTitle } from './parts'
import { FormatsTable, QualityGrid, SubtitlePicker } from './QualityPicker'
import { QualityChip } from '../downloads/DownloadRow'
import {
  buildSubtitleOptions,
  buildVideoRequest,
  defaultSubtitleKeys,
  editFriendlyOption,
  formatHeadline,
  pickDefaultQuality,
  shortCodec,
  sortSubtitleTracks,
  type DefaultPick,
  type VideoChoice
} from './requests'

interface VideoViewProps extends ViewProps {
  info: MediaInfo
  /** Rendered above the media header (playlist mode switch). */
  top?: ReactNode
}

/**
 * Under the quality cards: a pointer to the most compatible version (H.264 · AAC in MP4, which
 * phones, TVs, messaging apps and editing programs open), to pick it or make it the default, or
 * an honest note when the default could not be honoured.
 */
function QualityNote({
  info,
  pick,
  selected,
  onPick
}: {
  info: MediaInfo
  pick: DefaultPick | undefined
  selected: QualityOption | null
  onPick: (o: QualityOption) => void
}): ReactElement | null {
  const t = useT()
  const pref = useData((s) => s.settings.defaultQuality)
  const [saved, setSaved] = useState(false)
  const edit = editFriendlyOption(info.qualities)

  if (saved) {
    return (
      <p role="status" className="mt-2.5 flex items-center gap-2 rounded-10 border border-success/25 bg-success/8 px-3 py-2 text-12 text-fg">
        <Check className="size-3.5 shrink-0 text-success-fg" strokeWidth={3} />
        {t.add.editDefaultSaved}
      </p>
    )
  }
  if (pick?.reason === 'fallback' && selected?.id === pick.option.id) {
    const label = pref === 'compat-best' ? null : t.settings.general.qualities[pref]
    return (
      <p className="mt-2.5 flex items-start gap-2 rounded-10 border border-warning/25 bg-warning/8 px-3 py-2 text-12 text-fg">
        <Info className="mt-px size-3.5 shrink-0 text-warning-fg" />
        {label ? t.add.fallbackOther(label) : t.add.fallbackCompat}
      </p>
    )
  }
  if (!edit || !selected || selected.kind === 'audio' || selected.compatible) return null
  return (
    <div className="mt-2.5 flex items-center gap-3 rounded-10 border border-line bg-sunken px-3 py-2 light:bg-raised/60">
      <MonitorSmartphone className="size-4 shrink-0 text-brand-fg" />
      <p className="min-w-0 flex-1 text-12 leading-4 text-muted">{t.add.editHint(edit.label)}</p>
      <div className="flex shrink-0 items-center gap-1">
        <Button size="xs" variant="secondary" onClick={() => onPick(edit)}>
          {t.add.editPick}
        </Button>
        {pref !== 'compat-best' ? (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              onPick(edit)
              void actions.updateSettings({ defaultQuality: 'compat-best' }).then((ok) => setSaved(ok))
            }}
          >
            {t.add.editMakeDefault}
          </Button>
        ) : null}
      </div>
    </div>
  )
}

export function VideoView({ info, ctx, submitRef, onDone, top }: VideoViewProps): ReactElement {
  const t = useT()
  const fmt = useFmt()
  const settings = useData((s) => s.settings)
  const videoOpts = useMemo(() => info.qualities.filter((q) => q.kind !== 'audio'), [info])
  const audioOpts = useMemo(() => info.qualities.filter((q) => q.kind === 'audio'), [info])
  const tracks = useMemo(() => sortSubtitleTracks(info.subtitles, settings.language), [info, settings.language])
  // Follows the current default (the badge moves after "Varsayılan yap"); the selection does not.
  const pick = useMemo(() => pickDefaultQuality(info, settings), [info, settings])

  const [choice, setChoice] = useState<VideoChoice | null>(() => {
    if (pick) return { kind: 'option', option: pick.option }
    const best = info.formats[info.formats.length - 1]
    return best ? { kind: 'format', format: best } : null
  })
  const [showFormats, setShowFormats] = useState(() => info.qualities.length === 0 && info.formats.length > 0)
  const [subKeys, setSubKeys] = useState<Set<string>>(() => new Set(defaultSubtitleKeys(tracks, settings.subtitles)))
  const [embed, setEmbed] = useState(settings.subtitles.embed)
  const [outputDir, setOutputDir] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  // A part needs the length; a running stream has none.
  const length = info.duration && info.duration >= 2 && !info.isLive ? info.duration : undefined
  const [clip, setClip] = useState<ClipState>(() => closedClip(length))
  const reading = useMemo(() => (length ? readClip(clip, length, info.chapters) : {}), [clip, length, info.chapters])

  const selectedOptionId = choice?.kind === 'option' ? choice.option.id : null
  const selectedFormatId = choice?.kind === 'format' ? choice.format.id : null
  const isAudioChoice = choice?.kind === 'option' ? choice.option.kind === 'audio' : choice ? !choice.format.hasVideo : false

  const busyRef = useRef(false)
  const submit = async (): Promise<void> => {
    if (!choice || reading.error || busyRef.current) return
    busyRef.current = true
    setBusy(true)
    const built = buildVideoRequest(info, choice, buildSubtitleOptions(tracks, subKeys, embed), { ...ctx, outputDir, clip: reading.range })
    const ok = await actions.submit([built.request], [built.detail])
    busyRef.current = false
    setBusy(false)
    if (ok) onDone()
  }

  useLayoutEffect(() => {
    submitRef.current = () => void submit()
  })

  const chosen = choice?.kind === 'option' ? choice.option : choice?.format
  const wholeFirst = !!chosen?.wholeFirst
  const chosenSize = chosen?.filesize
  const sizeOf = (o: QualityOption): { bytes?: number; approx?: boolean } =>
    reading.range ? { bytes: clipBytes(o.filesize, length, reading.range, o.kind !== 'audio'), approx: true } : { bytes: o.filesize, approx: o.filesizeApprox }
  const partChip = reading.range ? (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-6 bg-brand/14 px-1.5 py-px text-11 font-semibold text-brand-fg tabular">
      <Scissors className="size-3" />
      {clipLabel(reading.range, length)}
    </span>
  ) : null

  // Footer summary: exactly what will be downloaded.
  let summary: ReactNode = null
  if (choice?.kind === 'option') {
    const o = choice.option
    summary = (
      <>
        <QualityChip label={o.label} />
        {partChip}
        <span className="truncate">{[o.detail, o.ext.toUpperCase()].filter(Boolean).join(' · ')}</span>
        {sizeOf(o).bytes ? <span className="shrink-0 font-semibold text-fg tabular">{fmt.bytes(sizeOf(o).bytes, { approx: sizeOf(o).approx })}</span> : null}
      </>
    )
  } else if (choice?.kind === 'format') {
    const f = choice.format
    const codecs = [shortCodec(f.vcodec), shortCodec(f.acodec)].filter(Boolean).join(' · ')
    summary = (
      <>
        <QualityChip label={formatHeadline(f)} />
        {partChip}
        <span className="truncate">
          {[t.add.summaryFormat(f.id), codecs, f.hasVideo && !f.hasAudio ? t.add.bestAudioMerged : ''].filter(Boolean).join(' · ')}
        </span>
        {f.filesize ? (
          <span className="shrink-0 font-semibold text-fg tabular">{fmt.bytes(clipBytes(f.filesize, length, reading.range, f.hasVideo), { approx: f.filesizeApprox || !!reading.range })}</span>
        ) : null}
      </>
    )
  }
  const lossless = choice?.kind === 'option' ? choice.option.lossless : true

  return (
    <>
      <DialogBody>
        {top}
        <MediaHeader
          thumbnail={info.thumbnail}
          title={info.title}
          site={info.site}
          uploader={info.uploader}
          duration={info.duration}
          isLive={info.isLive}
          extra={length ? <ClipToggle open={clip.open} onToggle={() => setClip((c) => ({ ...c, open: !c.open }))} /> : undefined}
        />
        {clip.open && length ? (
          <ClipPanel
            state={clip}
            reading={reading}
            duration={length}
            chapters={info.chapters ?? []}
            audio={isAudioChoice}
            wholeSize={wholeFirst ? (chosenSize ? fmt.bytes(chosenSize, { approx: true }) : '') : undefined}
            onChange={setClip}
          />
        ) : null}

        {videoOpts.length ? (
          <>
            <SectionTitle
              right={
                <span className="flex items-center gap-1.5 text-11 text-success-fg">
                  <Gem className="size-3" />
                  {t.add.losslessNote}
                </span>
              }
            >
              {t.add.quality}
            </SectionTitle>
            <QualityGrid
              options={videoOpts}
              selectedId={selectedOptionId}
              onSelect={(option) => setChoice({ kind: 'option', option })}
              label={t.add.quality}
              defaultPick={pick}
              sizeOf={sizeOf}
            />
            <QualityNote
              info={info}
              pick={pick}
              selected={choice?.kind === 'option' ? choice.option : null}
              onPick={(option) => setChoice({ kind: 'option', option })}
            />
          </>
        ) : null}

        {audioOpts.length ? (
          <>
            <SectionTitle>{t.add.audioOnly}</SectionTitle>
            <QualityGrid
              options={audioOpts}
              selectedId={selectedOptionId}
              onSelect={(option) => setChoice({ kind: 'option', option })}
              label={t.add.audioOnly}
              defaultPick={pick}
              sizeOf={sizeOf}
            />
          </>
        ) : null}

        {info.formats.length ? (
          <div className="mt-4">
            <button
              type="button"
              aria-expanded={showFormats}
              onClick={() => setShowFormats((v) => !v)}
              className="flex items-center gap-1.5 rounded-8 px-1 py-0.5 text-12 font-semibold text-muted transition-colors hover:text-fg"
            >
              <ChevronDown className={cn('size-3.5 transition-transform duration-200', showFormats && 'rotate-180')} />
              {showFormats ? t.add.hideFormats : t.add.allFormats}
              <span className="font-normal text-subtle tabular">({info.formats.length})</span>
            </button>
            <AnimatePresence initial={false}>
              {showFormats ? (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
                  className="overflow-hidden"
                >
                  <div className="pt-2.5">
                    <FormatsTable formats={info.formats} selectedId={selectedFormatId} onSelect={(format) => setChoice({ kind: 'format', format })} />
                  </div>
                </motion.div>
              ) : null}
            </AnimatePresence>
          </div>
        ) : null}

        {tracks.length && !isAudioChoice ? (
          <>
            <SectionTitle>{t.add.subtitles}</SectionTitle>
            <SubtitlePicker
              tracks={tracks}
              selected={subKeys}
              onToggle={(key) =>
                setSubKeys((prev) => {
                  const next = new Set(prev)
                  if (next.has(key)) next.delete(key)
                  else next.add(key)
                  return next
                })
              }
              embed={embed}
              onEmbedChange={setEmbed}
            />
          </>
        ) : null}

        <DestinationRow value={outputDir} onChange={setOutputDir} />
      </DialogBody>
      <DialogFooter>
        <div className="flex min-w-0 flex-1 items-center gap-2 text-12 text-muted">
          {summary}
          {lossless ? (
            <Tooltip content={t.row.losslessTip}>
              <Gem className="size-3.5 shrink-0 text-success-fg" aria-label={t.row.lossless} />
            </Tooltip>
          ) : null}
        </div>
        <Button variant="ghost" onClick={onDone}>
          {t.common.cancel}
        </Button>
        <Button
          variant="primary"
          icon={<ArrowDownToLine className="size-4" />}
          loading={busy}
          disabled={!choice || !!reading.error}
          onClick={() => void submit()}
          autoFocus
        >
          {t.add.download}
        </Button>
      </DialogFooter>
    </>
  )
}

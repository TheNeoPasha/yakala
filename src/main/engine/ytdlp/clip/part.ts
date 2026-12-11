/**
 * A part of a video, from the decision how it is fetched to the finished file. download.ts runs yt-dlp; this says what
 * for, and makes "<base>.<ext>" of what it wrote:
 *
 *   prepare()  the video's details → the pieces the part needs (plan.ts), or the whole
 *   (yt-dlp)   writes its files, pausing and resuming as always
 *   finish()   cuts the part out and checks it (cut.ts), then gives it its name
 *
 * What is decided and done is kept in engineState: a pause, a crash or a cut that failed costs nothing that is there.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import type { AppError, DownloadItem, ErrorCode } from '../../../../shared/types'
import { EngineError, type StartContext, type TaskCallbacks } from '../../../contracts'
import { within } from '../../http/checkpoint'
import { sessionAtRisk } from '../../session'
import { buildCommonArgs, resolveFormat, selectorIds } from '../args'
import type { MediaEngineState, MediaTaskDeps } from '../download'
import { errorDetail, LOCAL_FAILURES, mapYtDlpError } from '../errors'
import { isOwnedName, listOwnedFiles, sizeOf, toDisk } from '../files'
import { giveName, type Made } from '../finish'
import type { InfoJsonLease } from '../infojson'
import type { ProgressTracker } from '../progress'
import { run } from '../run'
import type { YtInfo } from '../types'
import { checkSound, cutClip, CutError, shiftCues, type CutResult } from './cut'
import { createReader } from './fetch'
import { formatsOf, lengthOf, PART_TUNING, planPart, wholeBytes, type Holes, type PartPlan, type PartTuning, type PlanResult } from './plan'

/** What only a part of a video needs from the engine. */
export interface PartDeps {
  /** Reads the page and hands over yt-dlp's info JSON, without cookies; or the error that says why not. */
  readPage(item: DownloadItem, ctx: StartContext, signal: AbortSignal): Promise<{ text: string } | { error: AppError }>
  /** An info JSON made here, written and deleted like the probe's. */
  writeInfo(text: string): Promise<InfoJsonLease | undefined>
  tuning?: Partial<PartTuning>
}

/** Kept in engineState, so that the next start goes on from there. */
export interface PartState {
  /** 'pieces': only what the part needs; 'whole': everything, and then cut. Absent until it is decided. */
  how?: 'pieces' | 'whole'
  /** PartPlan.what of the partial files. */
  what?: string
  /** Seconds more on both sides: the pieces did not have all of the part. */
  margin?: number
  /** yt-dlp is done: its file, waiting to be cut. `trimmed`: ExtractAudio has cut the sound already. */
  fetched?: { name: string; holes?: Holes; raw?: boolean; trimmed?: boolean }
  /** Cut and checked. */
  cut?: Made
}

/**
 * The whole of a video is fetched for a part without anybody having been told up to this size or, where none is known,
 * this length. A program asks for a part because it wants little.
 */
export const WHOLE_LIMITS = {
  person: { bytes: 1024 ** 3, seconds: 3600 },
  program: { bytes: 300 * 1024 ** 2, seconds: 1200 }
}

/** After a run that failed the page is read once; and again when that was so long ago: addresses run out on the way. */
const LOOK_AGAIN_MS = 10 * 60_000

const isName = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && basename(v) === v && !/[\\/:]/.test(v)

/** `work`: what this download's files are called. */
export function parseMade(v: unknown, work: string): Made | undefined {
  const { from, name, size } = (v && typeof v === 'object' ? v : {}) as Partial<Made>
  return isName(from) && isOwnedName(from, work) && isName(name) && Number.isSafeInteger(size) ? { from, name, size: size as number } : undefined
}

/** The state as it was saved; anything that does not look like it is left out. */
export function parsePartState(v: unknown, work: string): PartState | undefined {
  if (!v || typeof v !== 'object') return undefined
  const { how, what, margin, fetched } = v as Partial<PartState>
  const out: PartState = {}
  if (how === 'pieces' || how === 'whole') out.how = how
  if (typeof what === 'string') out.what = what
  if (typeof margin === 'number' && margin > 0 && margin < 100_000) out.margin = margin
  if (isName(fetched?.name) && isOwnedName(fetched.name, work)) {
    const { gap, more } = fetched.holes ?? {}
    const holes: Holes | undefined = Array.isArray(more) ? { more: more.filter((x) => x === 'video' || x === 'audio') } : undefined
    if (holes && Array.isArray(gap) && gap.length === 2 && gap.every((x) => Number.isFinite(x))) holes.gap = [gap[0], gap[1]]
    out.fetched = { name: fetched.name, holes, raw: fetched.raw === true, trimmed: fetched.trimmed === true }
  }
  const cut = parseMade((v as Partial<PartState>).cut, work)
  if (cut) out.cut = cut
  return out
}

export interface PartOptions {
  deps: MediaTaskDeps
  item: DownloadItem
  ctx: StartContext
  st: MediaEngineState
  cb: TaskCallbacks
  /** What this download's files are called (files.ts). */
  work: string
  tracker: ProgressTracker
  /** The common part of every yt-dlp command of this download. */
  common: { proxy?: string; cookieFile?: string; headers: Array<[string, string]> }
  fingerprint: string
  tools: { ytdlp(): string; ffmpeg?: string; ffprobe?: string }
  signal: AbortSignal
  /** Throws when the download was paused or canceled. */
  check(): void
  /** Files of `work` that yt-dlp has no use for any more and could not delete. */
  useless: ReadonlySet<string>
  /** Deletes the files of `work`. */
  clear(): Promise<void>
  /** The same, and the next run counts from 0. */
  startOver(): Promise<void>
}

export function createPart(o: PartOptions) {
  const { deps, item, ctx, st, cb, work, signal, check } = o
  const { log } = deps
  const clip = item.request.clip as NonNullable<DownloadItem['request']['clip']>
  const own = deps.part as PartDeps
  const tuning: PartTuning = { ...PART_TUNING, ...own.tuning }
  const dir = st.outputDir
  let plan: PartPlan | undefined
  /** The details as they were read, until it is decided what is fetched from them. */
  let text: string | undefined
  /** Those that were kept are of no use: the page has to be read. */
  let stale = false
  /** When the page was last read because a run had failed. */
  let lookedAt: number | undefined
  let whole: { bytes?: number; seconds?: number } = {}

  const save = (part: PartState): void => {
    st.part = part
    cb.onEngineState({ ...st })
  }
  /** On the disk before anything goes on: a crash must not find new files with an old state. */
  const keep = async (part: PartState): Promise<void> => {
    save(part)
    if (cb.saveNow) await within(cb.saveNow(), 5000)
  }

  /** Is another way of fetching worth a try? Not for a broken network: the queue comes back to it. */
  const helps = (code: ErrorCode): boolean => code !== 'network' && !LOCAL_FAILURES.has(code) && !sessionAtRisk(code, ctx.cookies)

  const limit = item.request.source === 'api' ? WHOLE_LIMITS.program : WHOLE_LIMITS.person
  /** The whole video, as far as anything is known about it. */
  const known = (): { bytes?: number; seconds?: number } => {
    const { expectedSize, duration } = item.request
    // The part's estimate counts the seconds before its keyframe too (shared/clip.ts clipBytes).
    const asked = (item.duration ?? 0) + Math.min(2.5, clip.start)
    const bytes = whole.bytes ?? (expectedSize && duration && item.duration ? (expectedSize * duration) / Math.min(duration, asked) : undefined)
    return { bytes, seconds: whole.seconds ?? duration }
  }
  /** More than somebody who asked for a part would want fetched without having been told. */
  const tooLarge = (): boolean => {
    const { bytes, seconds = 0 } = known()
    return !clip.whole && (bytes === undefined ? seconds > limit.seconds : bytes > limit.bytes)
  }
  const onlyWhole = (why: string): EngineError => new EngineError('no-parts', 'Only the whole video can be downloaded here', why)

  /** From now on everything is fetched. `allowed`: whatever its size. Throws when it is too much. */
  const takeWhole = async (why: string, allowed = false, instead?: EngineError): Promise<void> => {
    if (!allowed && tooLarge()) throw instead ?? onlyWhole(why)
    plan = undefined
    await o.startOver()
    await keep({ how: 'whole' })
    log.info(`part ${item.id}: cut out of the whole (${why})`)
  }

  /** What is known about the video: as the probe left it, or from the page now (`fresh`). */
  const look = async (): Promise<{ json: YtInfo; fresh: boolean }> => {
    const kept = stale ? undefined : deps.infoJson?.([item.request.url], o.fingerprint, selectorIds(st.selector))
    text = kept && (await readFile(kept.path, 'utf8').catch(() => undefined))
    await kept?.release()
    check()
    if (text) return { json: JSON.parse(text) as YtInfo, fresh: false }
    const page = await own.readPage(item, ctx, signal)
    check()
    if ('error' in page) throw new EngineError(page.error.code, page.error.message, page.error.detail)
    stale = false
    text = page.text
    return { json: JSON.parse(text) as YtInfo, fresh: true }
  }

  const common = (): string[] => buildCommonArgs({ ...deps.binaries.commonArgs(), ...o.common })

  /** The formats the selector means here: the ids it names, else what yt-dlp chooses. */
  const chosenIds = async (json: YtInfo): Promise<string[]> => {
    const named = st.selector.split('/')[0].split('+').map((x) => x.trim())
    if (formatsOf(json, named)) return named
    const info = await own.writeInfo(JSON.stringify(json))
    if (!info) return []
    try {
      const args = [...common(), '--simulate', '-f', st.selector, '--print', '%(format_id)s', '--load-info-json', info.path]
      const r = await run({ exe: o.tools.ytdlp(), args, env: deps.binaries.processEnv(), signal, timeoutMs: 30_000, collectStdout: true }).done
      return r.code === 0 ? r.stdout.trim().split(/\r?\n/)[0].split('+').filter(Boolean) : []
    } finally {
      await info.release()
    }
  }

  const read = createReader({ exe: o.tools.ytdlp, args: common, env: () => deps.binaries.processEnv(), tempDir: deps.tempDir, writeInfo: own.writeInfo, signal })

  /** What the next run of yt-dlp fetches; undefined: the whole. */
  const prepare = async (): Promise<PartPlan | undefined> => {
    while (!plan && st.part?.how !== 'whole') {
      const { json, fresh } = await look()
      let result: PlanResult
      try {
        const ids = await chosenIds(json)
        const chosen = formatsOf(json, ids)
        whole = { bytes: chosen && wholeBytes(chosen, lengthOf(json)), seconds: lengthOf(json) }
        result = await planPart({ json, ids, clip, margin: st.part?.margin, going: st.part?.how === 'pieces', tuning, read })
      } catch (e) {
        check()
        if (!EngineError.is(e) || !helps(e.code)) throw e
        // Addresses that were kept may have run out.
        if (!fresh) {
          stale = true
          continue
        }
        if (st.yt === 'dashy') st.yt = 'plain'
        await takeWhole(`the site refuses to say where the part is: ${e.code}`, false, e)
        continue
      }
      check()
      if ('whole' in result) {
        await takeWhole(result.whole, result.asked)
        continue
      }
      plan = result.part
      text = undefined
      // Partial files of other pieces, or of another file than the site has now, cannot be continued.
      if (st.part?.what !== plan.what) {
        await o.startOver()
        await keep({ how: 'pieces', what: plan.what, margin: st.part?.margin })
      }
      log.info(`part ${item.id}: ${clip.start}-${clip.end ?? ''}, ${plan.bytes ?? '?'} bytes of "${plan.ids.join('+')}"`)
    }
    return plan
  }

  /** The pieces do not have all of the part: once more with some seconds on both sides, in the end the whole. */
  const again = async (why: string): Promise<undefined> => {
    // One keyframe distance of almost every site; then a long one, or what a playlist of rounded times can be off.
    const margin = [12, Math.max(40, clip.start / 20)].find((m) => m > (st.part?.margin ?? 0))
    if (margin === undefined) return void (await takeWhole(`its pieces do not have the part: ${why}`))
    plan = undefined
    await o.startOver()
    save({ how: 'pieces', margin })
    log.info(`part ${item.id}: again with ${Math.round(margin)} s more: ${why}`)
    return undefined
  }

  /** The finished part gets its name; undefined: nothing is there any more. */
  const name = async (made: Made): Promise<string | undefined> => {
    const besides = async (): Promise<Array<[string, string]>> =>
      (await listOwnedFiles(dir, `${work}.temp`)).flatMap((p): Array<[string, string]> => {
        const end = /\.[\w-]+\.(?:srt|vtt)$/i.exec(p)?.[0]
        return end ? [[p, end]] : []
      })
    const path = await giveName({ dir, made, besides, reserved: deps.reserved(dir), keep: (cut) => keep({ ...st.part, cut }) })
    if (path) await o.clear()
    return path
  }

  /** Cuts the file yt-dlp wrote. The file stays until the part has its name, so a cut that failed can be done again. */
  const cut = async (f: NonNullable<PartState['fetched']>): Promise<string | undefined> => {
    const { ffmpeg, ffprobe } = o.tools
    if (!ffmpeg || !ffprobe) throw new EngineError('engine-missing', 'ffmpeg is missing')
    const tools = { ffmpeg, ffprobe, signal }
    const ext = extname(f.name)
    const input = join(dir, f.name)
    const temp = join(dir, `${work}.temp${ext}`)
    let from = temp
    cb.onStatus('processing')
    let r: CutResult
    if (f.trimmed) {
      // FLAC frames carry their place in the video, and the file the length of all of it: written anew (see cutArgs).
      if (/^\.flac$/i.test(ext)) await cutClip({ ...tools, input, temp, start: 0 })
      else from = input
      r = await checkSound({ ...tools, file: from, start: clip.start, end: clip.end, holes: f.holes })
    } else r = await cutClip({ ...tools, input, temp, start: clip.start, end: clip.end, holes: f.holes, raw: f.raw })
    check()
    if ('missing' in r) return again(r.missing)
    // Subtitles next to the video: the same part of them, from the same moment on.
    for (const p of await listOwnedFiles(dir, work)) {
      if (o.useless.has(basename(p))) continue
      const m = /^\.(?!temp\.)([\w-]+)\.(srt|vtt)$/i.exec(basename(p).slice(work.length))
      const text = m && shiftCues(await readFile(p, 'utf8'), r.key, clip.end, m[2].toLowerCase() as 'srt' | 'vtt')
      if (!text) continue
      const to = join(dir, `${work}.temp${m[0]}`)
      await writeFile(to, text, 'utf8')
      await toDisk(to)
    }
    await toDisk(from)
    check()
    const done = { from: basename(from), name: `${st.base}${ext}`, size: r.size }
    // From here on a crash must find it finished, not cut it a second time.
    await keep({ ...st.part, cut: done })
    // The last moment to stop: a file with its name is a finished download.
    check()
    const path = await name(done)
    if (!path) throw new Error(`${done.from} is gone`)
    return path
  }

  const orWhyNot = async <T>(what: Promise<T>): Promise<T> => {
    try {
      return await what
    } catch (e) {
      check()
      if (EngineError.is(e)) throw e
      const lines = [e instanceof Error ? e.message : String(e), ...(e instanceof CutError ? e.lines : [])]
      const { code } = mapYtDlpError(lines.map((l) => `ERROR: ${l}`), null)
      throw new EngineError(LOCAL_FAILURES.has(code) ? code : 'unknown', 'The part could not be cut out', errorDetail(lines))
    }
  }

  return {
    prepare,
    tuning,
    onlyWhole,

    /**
     * For the run that fetches the whole: the details which that was decided from, so that the page is not read once
     * more. YouTube's other ways (download.ts) want its formats listed differently.
     */
    async infoForWhole(): Promise<InfoJsonLease | undefined> {
      const t = text
      text = undefined
      return t && st.yt !== 'plain' && st.yt !== 'ipv4' ? own.writeInfo(t) : undefined
    },

    /** Neither the size nor the length of the whole is known: yt-dlp gives up when the server says more bytes than this. */
    mostBytes(): number | undefined {
      const { bytes, seconds } = known()
      return clip.whole || bytes || seconds ? undefined : limit.bytes
    },

    /** What an earlier start left is finished without the network; undefined when there is something to fetch. */
    async resume(): Promise<string | undefined> {
      const { cut: named, fetched } = st.part ?? {}
      const path = named && (await orWhyNot(name(named)))
      if (path) return path
      if (fetched && (await orWhyNot(sizeOf(join(dir, fetched.name))))) return orWhyNot(cut(fetched))
      if (named || fetched) save({ ...st.part, cut: undefined, fetched: undefined })
      return undefined
    },

    /** yt-dlp is done. Undefined: it has to fetch again, see prepare(). */
    async finish(made: string): Promise<string | undefined> {
      const sound = resolveFormat(st.qualityId, st.selector, ctx.settings.container).audio !== false
      const { info, partCount } = o.tracker
      const fetched = {
        name: basename(made),
        holes: plan?.holes,
        // Pieces of one format that nothing rewrote: their index says where things were in the whole file.
        raw: !!plan && partCount <= 1 && !ctx.settings.embedMetadata,
        // ExtractAudio leaves a file alone unless its ending changes.
        trimmed: sound && !!info?.ext && extname(made).toLowerCase() !== `.${info.ext.toLowerCase()}`
      }
      return orWhyNot(
        toDisk(made).then(() => {
          save({ ...st.part, fetched })
          return cut(fetched)
        })
      )
    },

    /** A run for the pieces failed. True: it is worth another one, see prepare(). `refused`: why, in YouTube's case. */
    async otherWay(code: ErrorCode, refused: string | undefined): Promise<boolean> {
      if (!helps(code)) return false
      if (lookedAt === undefined || Date.now() - lookedAt > LOOK_AGAIN_MS) {
        lookedAt = Date.now()
        stale = true
        plan = undefined
        log.info(`again ${item.id}: the part’s pieces could not be fetched (${refused ?? code}); the page is read again`)
        return true
      }
      if (tooLarge()) return false
      if (refused && st.yt === 'dashy') st.yt = 'plain'
      await takeWhole(`its pieces could not be fetched: ${refused ?? code}`)
      return true
    }
  }
}

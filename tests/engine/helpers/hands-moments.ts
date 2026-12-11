/** Moments of a download at which something can happen to it (hands-*.test.ts), and what people and computers do to it then. */
import { readdirSync } from 'node:fs'
import { fakeLimiter } from './engine'
import { anyState, copy, end, until, type Chance, type Ended, type Running, type Video } from './hands'

/** What the video's files are called while it works. */
const NAME = /^parca(?: \([^)]*\))?\.yakala-[\da-f]{6}/

/** One of them, by its name in words. `span`: how long the pieces take (ms). */
export function moment(run: Running, v: Video, chance: Chance, span: number): [string, () => boolean] {
  const after = chance.next() * span * 1.2
  let t0 = 0
  const has = (re: RegExp) => (): boolean => readdirSync(v.dir).some((n) => re.test(n.replace(NAME, '')))
  const all: Array<[string, () => boolean]> = [
    [`${after.toFixed(0)} ms after its first bytes`, () => (t0 ||= v.asked.length || v.sent ? Date.now() : 0) > 0 && Date.now() - t0 >= after],
    [`${(after / 4).toFixed(0)} ms after it began`, () => (t0 ||= Date.now()) > 0 && Date.now() - t0 >= after / 4],
    ['while a look is on', () => (t0 ||= (run.states.at(-1) as { joined?: { look?: string } } | undefined)?.joined?.look ? Date.now() : 0) > 0 && Date.now() - t0 >= after / 4],
    ['while ffmpeg writes', has(/\.temp\./)],
    ['when there are details', has(/^\.meta$/)],
    ['when the file has its name', has(/^\.(?:mp4|mkv|m4a|mp3)$/)],
    ['when a format has its name', has(/^\.f[^.]+\.\w+$/)]
  ]
  return chance.one([all[0], all[0], all[0], ...all])
}

/** Pauses it, or leaves one of the states that a crash of Yakala can leave. */
export async function stop(run: Running, how: 'pause' | 'crash', chance: Chance): Promise<Ended> {
  await run.task.pause()
  const r = await end(run)
  if (how === 'crash' && !r.result) run.v.item.engineState = copy(run.states[anyState(run, chance)])
  return r
}

/** One start: something happens to it at a random moment, or it is over before. `also`: what else can happen, by its name in words. */
export async function disturbed(run: Running, v: Video, chance: Chance, span: number, limiter: ReturnType<typeof fakeLimiter>, also: Record<string, () => void> = {}): Promise<{ what: string; r: Ended }> {
  const [when, is] = moment(run, v, chance, span)
  const how = chance.one(['pause', 'pause', 'crash', 'crash', 'another limit', ...Object.keys(also)])
  const what = `${how} ${when}`
  if (!(await until(run, is))) return { what: `over before "${what}"`, r: await end(run) }
  if (how === 'pause' || how === 'crash') return { what, r: await stop(run, how, chance) }
  if (how === 'another limit') limiter.setLimit(chance.one([0, 4e6, 8e6]))
  else also[how]()
  return { what, r: await end(run) }
}

/** What happened how often, for the last line of a test: a moment that never comes would not be missed otherwise. */
export class Happened {
  private readonly times = new Map<string, number>()
  note(what: string): void {
    const it = what.replace(/^-N \d+ |^over before .*|\d+ ms (?=after)/g, (m) => (m.startsWith('over') ? 'nothing, it was over before' : ''))
    this.times.set(it, (this.times.get(it) ?? 0) + 1)
  }
  toString(): string {
    return [...this.times].sort((a, b) => b[1] - a[1]).map(([what, n]) => `${n} x ${what}`).join(', ') || 'nothing'
  }
}

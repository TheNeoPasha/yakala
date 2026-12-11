/**
 * Browser-preview bootstrap: installs the mock as window.yakala and exposes helpers as
 * window.__yakalaMock. URL parameters set up scenarios for screenshots, e.g.
 *   ?scenario=empty  ?onboarding=1  ?theme=light|dark  ?lang=en  ?ext=connected|never
 *   ?engine=updating|error|installing  ?freeze=1  ?view=settings|extension  ?probe=<url>
 *   ?clipboard=0  ?latency=<ms>
 *   ?default=<browserId>  Windows default browser (chrome, edge, brave …; default chrome)
 *   ?extopen=fail|nocopy  "open the extensions page": the browser does not start / the
 *                         address is not copied
 *   ?firefox=shipped|coming  Firefox is installed too, with / without the signed add-on file
 *   ?pair=1               a Firefox add-on asks to pair right after the start (the pairing dialog)
 *   ?ai=none|connected|other|nocli|unavailable|fail|failconnected|empty|unreadable|restart|running
 *                         Settings › Bağlantılar › Yapay zekâ bağlantısı: the demo apps not connected
 *                         (default) / connected / connected to another install / Claude Code's program
 *                         not found / development run / every change fails with the app's reason / the
 *                         same, connected / no AI app found / Cursor's settings unreadable / Cursor
 *                         connected while it ran / Claude Desktop open (see MockAi in api.ts)
 *   ?update=offer|downloading|verifying|waiting|countdown|installing|news|windows|by-hand|off or a
 *                         problem's code: Yakala's own updates (mock/update.ts)
 *   ?claude=…             the same as ?ai=… (the parameter's name before the AI connection was general)
 */
import { EXTENSIONS_PAGE } from '../../../shared/constants'
import { isLang } from '../../../shared/languages'
import { getDict, type Dict } from '../i18n'
import type { BrowserInfo, EngineStatus, Lang, ThemePref, YakalaAPI } from '../../../shared/types'
import { createMockApi, MOCK_AI_MODES, type MockAi, type MockControl } from './api'
import { demoActions, demoRelease, showcaseProbe, showcaseSeeds } from './showcase'
import { isMockUpdate } from './update'

declare global {
  interface Window {
    /** `words`: the window's texts in its language, for scripts that film it (scripts/site-pictures.mjs). */
    __yakalaMock?: MockControl & { api: YakalaAPI; words: () => Dict }
  }
}

/** What a link to the public demo may choose: the language and the look. The other two are for the pictures (scripts/site-pictures.mjs). */
const DEMO_PARAMETERS = ['lang', 'theme', 'freeze', 'latency']

const isBrowserId = (v: string | null): v is BrowserInfo['id'] => !!v && Object.hasOwn(EXTENSIONS_PAGE, v)
const isAiMode = (v: string | null): v is MockAi => !!v && (MOCK_AI_MODES as readonly string[]).includes(v)

export function installMock(): void {
  // The site's demo and the pictures: made-up rows and answers in the window's language (showcase.ts).
  // scripts/build-site.mjs puts <meta name="yakala-demo" content="<version>"> into the demo page.
  const demo = document.querySelector<HTMLMetaElement>('meta[name="yakala-demo"]')?.content
  const given = new URLSearchParams(window.location.search)
  const p = demo ? new URLSearchParams([...given].filter(([name]) => DEMO_PARAMETERS.includes(name))) : given
  const theme = p.get('theme') as ThemePref | null
  const asked = p.get('lang')
  const lang: Lang | null = isLang(asked) ? asked : null
  const ext = p.get('ext')
  const engine = p.get('engine') as EngineStatus['state'] | null
  const latency = Number(p.get('latency'))
  const defaultBrowser = p.get('default')
  const extOpen = p.get('extopen')
  const firefox = p.get('firefox')
  const ai = p.get('ai') ?? p.get('claude')
  const update = p.get('update')

  const showcase = !!demo || p.get('scenario') === 'showcase'
  let language: Lang = lang ?? 'tr'

  const { api, control } = createMockApi({
    scenario: p.get('scenario') === 'empty' ? 'empty' : 'demo',
    ...(showcase ? { seeds: showcaseSeeds, probe: showcaseProbe(() => language) } : {}),
    ...(demo ? { release: demoRelease(demo) } : {}),
    onboarded: p.get('onboarding') !== '1',
    extensionConnected: ext === 'connected',
    autoConnectExtension: !demo && ext !== 'never',
    defaultBrowser: isBrowserId(defaultBrowser) ? defaultBrowser : undefined,
    extensionsPage: extOpen === 'fail' || extOpen === 'nocopy' ? extOpen : undefined,
    firefox: firefox === 'shipped' || firefox === 'coming' ? firefox : undefined,
    ai: isAiMode(ai) ? ai : undefined,
    update: isMockUpdate(update) ? update : undefined,
    engineState: engine && ['checking', 'installing', 'updating', 'ready', 'error'].includes(engine) ? engine : undefined,
    clipboardDemoMs: demo || p.get('clipboard') === '0' ? null : 4000,
    latencyMs: Number.isFinite(latency) && latency > 0 ? latency : undefined,
    settings: {
      ...(theme && ['system', 'dark', 'light'].includes(theme) ? { theme } : {}),
      ...(lang ? { language: lang } : {})
    }
  })

  if (demo) Object.assign(api, demoActions(api))
  api.onSettings((s) => (language = s.language))
  window.yakala = api
  window.__yakalaMock = { ...control, api, words: () => getDict(language) }

  if (p.get('freeze') === '1') control.freeze(true)
  const view = p.get('view')
  const probe = p.get('probe')
  // Give the UI a moment to subscribe before sending intents.
  setTimeout(() => {
    if (view === 'settings' || view === 'extension' || view === 'downloads') control.emitIntent({ type: 'show', view })
    if (probe) control.emitIntent({ type: 'add', request: { url: probe }, autoProbe: true, source: 'app' })
    if (p.get('pair') === '1') control.requestPairing()
  }, 300)

  console.info('[yakala] mock API installed — helpers on window.__yakalaMock')
}

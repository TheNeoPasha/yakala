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
 *   ?claude=…             the same as ?ai=… (the parameter's name before the AI connection was general)
 */
import { EXTENSIONS_PAGE } from '../../../shared/constants'
import type { BrowserInfo, EngineStatus, Lang, ThemePref, YakalaAPI } from '../../../shared/types'
import { createMockApi, MOCK_AI_MODES, type MockAi, type MockControl, type MockScenario } from './api'

declare global {
  interface Window {
    __yakalaMock?: MockControl & { api: YakalaAPI }
  }
}

const isBrowserId = (v: string | null): v is BrowserInfo['id'] => !!v && Object.hasOwn(EXTENSIONS_PAGE, v)
const isAiMode = (v: string | null): v is MockAi => !!v && (MOCK_AI_MODES as readonly string[]).includes(v)

export function installMock(): void {
  const p = new URLSearchParams(window.location.search)
  const theme = p.get('theme') as ThemePref | null
  const lang = p.get('lang') as Lang | null
  const ext = p.get('ext')
  const engine = p.get('engine') as EngineStatus['state'] | null
  const latency = Number(p.get('latency'))
  const defaultBrowser = p.get('default')
  const extOpen = p.get('extopen')
  const firefox = p.get('firefox')
  const ai = p.get('ai') ?? p.get('claude')

  const { api, control } = createMockApi({
    scenario: (p.get('scenario') as MockScenario | null) ?? 'demo',
    onboarded: p.get('onboarding') !== '1',
    extensionConnected: ext === 'connected',
    autoConnectExtension: ext !== 'never',
    defaultBrowser: isBrowserId(defaultBrowser) ? defaultBrowser : undefined,
    extensionsPage: extOpen === 'fail' || extOpen === 'nocopy' ? extOpen : undefined,
    firefox: firefox === 'shipped' || firefox === 'coming' ? firefox : undefined,
    ai: isAiMode(ai) ? ai : undefined,
    engineState: engine && ['checking', 'installing', 'updating', 'ready', 'error'].includes(engine) ? engine : undefined,
    clipboardDemoMs: p.get('clipboard') === '0' ? null : 4000,
    latencyMs: Number.isFinite(latency) && latency > 0 ? latency : undefined,
    settings: {
      ...(theme && ['system', 'dark', 'light'].includes(theme) ? { theme } : {}),
      ...(lang && ['tr', 'en'].includes(lang) ? { language: lang } : {})
    }
  })

  window.yakala = api
  window.__yakalaMock = { ...control, api }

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

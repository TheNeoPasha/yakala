/**
 * Settings › Bağlantılar › Yapay zekâ bağlantısı in the renderer: what each AI app's row offers in
 * each state (src/renderer/src/lib/ai.ts), the manual setup it shows, and how the store reads and
 * changes the connection (actions.refreshAiLinks / changeAiLink) against an injected API.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AI_APP_IDS } from '../../src/shared/ai-setup'
import type { AiAppId, AiAppLink, AiLinkFailure, AiLinks, AiLinkState, YakalaAPI } from '../../src/shared/types'
import { setApi } from '../../src/renderer/src/api'
import { dicts } from '../../src/renderer/src/i18n'
import { en } from '../../src/renderer/src/i18n/en'
import { tr } from '../../src/renderer/src/i18n/tr'
import { aiButtonLabel, aiButtons, aiHint, aiManual, aiOutcome, aiReason, aiStateText, manualOpenByDefault, withAiApp } from '../../src/renderer/src/lib/ai'
import { actions } from '../../src/renderer/src/state/actions'
import { useData } from '../../src/renderer/src/state/data'
import { useToasts } from '../../src/renderer/src/state/toasts'
import { useUi } from '../../src/renderer/src/state/ui'

const c = tr.settings.connections
const TARGET = { exe: 'C:\\Users\\Kullanici\\AppData\\Local\\Programs\\yakala\\Yakala.exe', script: 'C:\\Users\\Kullanici\\AppData\\Local\\Programs\\yakala\\resources\\mcp\\yakala-mcp.mjs' }
const COMMAND = `claude mcp add --scope user yakala -e ELECTRON_RUN_AS_NODE=1 "--" "${TARGET.exe}" "${TARGET.script}"`
const row = (id: AiAppId, state: AiLinkState, extra: Partial<AiAppLink> = {}): AiAppLink => ({ id, state, ...(id === 'claude-code' ? { command: COMMAND } : {}), ...extra })
const links = (...apps: AiAppLink[]): AiLinks => ({ available: true, target: TARGET, apps })

describe('an AI app’s row', () => {
  it('offers one button per state: connect, connect again (replacing another install’s), remove, the manual setup', () => {
    expect(aiButtons(row('cursor', 'not-connected'))).toEqual(['connect'])
    expect(aiButtons(row('cursor', 'other-install'))).toEqual(['connect'])
    expect(aiButtons(row('cursor', 'connected'))).toEqual(['disconnect'])
    expect(aiButtons(row('cursor', 'restart'))).toEqual(['disconnect'])
    expect(aiButtons(row('cursor', 'unreadable'))).toEqual(['manual'])
    // Another failure changes nothing.
    expect(aiButtons(row('codex', 'other-install', { error: 'x', errorCode: 'timeout' }))).toEqual(['connect'])
  })

  it('Claude Code also offers its command: next to connecting, alone without its program, and after cmd.exe refused a path', () => {
    expect(aiButtons(row('claude-code', 'not-connected'))).toEqual(['connect', 'copy'])
    expect(aiButtons(row('claude-code', 'no-cli'))).toEqual(['copy'])
    expect(aiButtons(row('claude-code', 'other-install'))).toEqual(['connect'])
    expect(aiButtons(row('claude-code', 'other-install', { error: 'x', errorCode: 'unsafe-path' }))).toEqual(['connect', 'copy'])
    // The copied command connects; it cannot remove a connection.
    expect(aiButtons(row('claude-code', 'connected', { error: 'x', errorCode: 'unsafe-path' }))).toEqual(['disconnect'])
  })

  it('labels the buttons, and while a change runs says what it is doing (only for that app)', () => {
    expect(aiButtonLabel(c, 'connect', row('cursor', 'not-connected'), null)).toBe('Bağla')
    expect(aiButtonLabel(c, 'connect', row('cursor', 'other-install'), null)).toBe('Yeniden bağla')
    expect(aiButtonLabel(c, 'disconnect', row('cursor', 'connected'), null)).toBe('Bağlantıyı kaldır')
    expect(aiButtonLabel(c, 'copy', row('claude-code', 'no-cli'), null)).toBe('Komutu kopyala')
    expect(aiButtonLabel(c, 'manual', row('cursor', 'unreadable'), null)).toBe('Elle kur')
    expect(aiButtonLabel(c, 'connect', row('cursor', 'not-connected'), { app: 'cursor', action: 'connect' })).toBe('Bağlanıyor…')
    expect(aiButtonLabel(c, 'disconnect', row('cursor', 'connected'), { app: 'cursor', action: 'disconnect' })).toBe('Kaldırılıyor…')
    expect(aiButtonLabel(c, 'connect', row('codex', 'not-connected'), { app: 'cursor', action: 'connect' })).toBe('Bağla')
    expect(aiButtonLabel(en.settings.connections, 'connect', row('cursor', 'other-install'), null)).toBe('Reconnect')
  })

  it('the state in a few words, and the hint: how the app loads the server once connected, Claude Code’s command', () => {
    expect(aiStateText(c, row('cursor', 'restart'))).toBe('Bağlı · uygulamayı yeniden başlat')
    expect(aiStateText(en.settings.connections, row('cursor', 'other-install'))).toBe('Connected to another Yakala install')
    expect(aiHint(c, row('cursor', 'not-connected'))).toBe('')
    expect(aiHint(c, row('cursor', 'connected'))).toBe(c.aiAfter.cursor)
    expect(aiHint(c, row('cursor', 'restart'))).toBe(c.aiAfter.cursor)
    expect(aiHint(c, row('lmstudio', 'unreadable'))).toBe(c.aiUnreadable)
    // No Claude Code program, and another install has the name: the copied command does both.
    expect(aiHint(c, row('claude-code', 'no-cli', { replaces: true }))).toBe(
      'Claude Code’un programı bulunamadı. Kuruluysa komutu kopyalayıp terminalde çalıştırabilirsin. Komut önce eski bağlantıyı kaldırır, sonra bu kurulumu bağlar.'
    )
    // Another install connected: nothing to copy, so nothing to say about it…
    expect(aiHint(c, row('claude-code', 'other-install', { replaces: true }))).toBe('')
    // …until connecting from here was refused and the command is offered.
    expect(aiHint(c, row('claude-code', 'other-install', { replaces: true, error: 'x', errorCode: 'unsafe-path' }))).toBe(c.aiReplaces)
  })

  it('the reason of a failure: the app’s own in the UI language, the program’s words as they are', () => {
    expect(aiReason(c, { error: 'x', errorCode: 'timeout' })).toBe('Uygulamanın programı zamanında yanıt vermedi.')
    expect(aiReason(en.settings.connections, { error: 'x', errorCode: 'app-running' })).toMatch(/^While Claude is open it rewrites its settings itself/)
    expect(aiReason(c, { error: 'MCP server yakala already exists in user config' })).toBe('MCP server yakala already exists in user config')
    expect(aiReason(c, {})).toBe('')
  })

  it('the toast after a change: named after the app; connected (and how it picks it up), removed, or why not', () => {
    expect(aiOutcome(c, 'connect', row('claude-code', 'connected'))).toEqual({
      tone: 'success',
      title: 'Claude Code bağlandı',
      description: 'Yeni açtığın Claude Code oturumları Yakala’yı kullanabilir; açık oturumlar yeniden başlatılınca görür.'
    })
    expect(aiOutcome(c, 'disconnect', row('cursor', 'not-connected'))).toEqual({ tone: 'success', title: 'Cursor bağlantısı kaldırıldı' })
    expect(aiOutcome(c, 'connect', row('lmstudio', 'not-connected', { error: 'boom' }))).toEqual({ tone: 'error', title: 'LM Studio bağlanamadı', description: 'boom' })
    expect(aiOutcome(c, 'disconnect', row('claude-desktop', 'connected', { error: 'x', errorCode: 'app-running' }))).toEqual({
      tone: 'error',
      title: 'Claude Desktop bağlantısı kaldırılamadı',
      description: c.aiFailures['app-running']
    })
    expect(aiOutcome(en.settings.connections, 'connect', row('codex', 'connected')).title).toBe('ChatGPT & Codex connected')
  })

  it('one app’s answer replaces its row, keeps the order, and an app that is gone leaves the list', () => {
    const list = links(row('claude-code', 'not-connected'), row('cursor', 'not-connected'))
    expect(withAiApp(list, row('cursor', 'connected')).apps.map((a) => [a.id, a.state])).toEqual([
      ['claude-code', 'not-connected'],
      ['cursor', 'connected']
    ])
    expect(withAiApp(list, row('codex', 'connected')).apps.map((a) => a.id)).toEqual(['claude-code', 'codex', 'cursor'])
    expect(withAiApp(list, row('cursor', 'not-connected', { errorCode: 'not-found', error: 'x' })).apps.map((a) => a.id)).toEqual(['claude-code'])
  })

  it('has a name, a state text, an after-connecting hint and a reason for every app, state and failure, in every language', () => {
    const states: AiLinkState[] = ['connected', 'restart', 'not-connected', 'other-install', 'unreadable', 'no-cli']
    const failures: AiLinkFailure[] = ['unavailable', 'not-found', 'no-cli', 'unsafe-path', 'start-failed', 'timeout', 'cli-failed', 'not-applied', 'unreadable', 'write-failed', 'app-running', 'foreign-entry']
    for (const d of Object.values(dicts)) {
      const cc = d.settings.connections
      expect(Object.keys(cc.aiApps).sort()).toEqual([...AI_APP_IDS].sort())
      expect(Object.keys(cc.aiAfter).sort()).toEqual([...AI_APP_IDS].sort())
      expect(Object.keys(cc.aiStates).sort()).toEqual([...states].sort())
      expect(Object.keys(cc.aiFailures).sort()).toEqual([...failures].sort())
      // Not one app's connection: every AI app's.
      expect(cc.ai).not.toMatch(/Claude/)
      expect(cc.aiHint).not.toMatch(/Claude/)
    }
    expect(c.ai).toBe('Yapay zekâ bağlantısı')
    expect(en.settings.connections.ai).toBe('AI apps')
  })
})

describe('the manual setup', () => {
  it('this install’s real paths: the JSON with every backslash doubled, the Codex TOML, and the plain fields', () => {
    const m = aiManual({ target: TARGET })!
    expect(m.json).toBe(
      [
        '{',
        '  "mcpServers": {',
        '    "yakala": {',
        '      "command": "C:\\\\Users\\\\Kullanici\\\\AppData\\\\Local\\\\Programs\\\\yakala\\\\Yakala.exe",',
        '      "args": [',
        '        "C:\\\\Users\\\\Kullanici\\\\AppData\\\\Local\\\\Programs\\\\yakala\\\\resources\\\\mcp\\\\yakala-mcp.mjs"',
        '      ],',
        '      "env": {',
        '        "ELECTRON_RUN_AS_NODE": "1"',
        '      }',
        '    }',
        '  }',
        '}'
      ].join('\n')
    )
    expect(m.toml).toBe(
      '[mcp_servers.yakala]\ncommand = "C:\\\\Users\\\\Kullanici\\\\AppData\\\\Local\\\\Programs\\\\yakala\\\\Yakala.exe"\n' +
        'args = ["C:\\\\Users\\\\Kullanici\\\\AppData\\\\Local\\\\Programs\\\\yakala\\\\resources\\\\mcp\\\\yakala-mcp.mjs"]\n\n' +
        '[mcp_servers.yakala.env]\nELECTRON_RUN_AS_NODE = "1"\n'
    )
    expect(m).toMatchObject({ command: TARGET.exe, argument: TARGET.script, env: 'ELECTRON_RUN_AS_NODE=1' })
    // A development run has no paths to show.
    expect(aiManual({ target: null })).toBeNull()
  })

  it('open by default only when no app could be listed', () => {
    expect(manualOpenByDefault(links())).toBe(true)
    expect(manualOpenByDefault(links(row('cursor', 'not-connected')))).toBe(false)
  })

  it('says which apps cannot start programs, and how the apps that are not in the list take it', () => {
    for (const d of Object.values(dicts)) {
      const m = d.settings.connections.manual
      expect(m.web).toMatch(/ChatGPT/)
      expect(m.web).toMatch(/Gemini/)
      expect(m.web).toMatch(/Microsoft Copilot/)
      expect(m.web).toMatch(/Codex/)
      expect(m.apps.join('\n')).toMatch(/JetBrains AI Assistant/)
      expect(m.apps.join('\n')).toMatch(/Import from Claude/)
      expect(m.apps.join('\n')).toMatch(/%USERPROFILE%\\\.mcp\.json.*"servers"/)
      for (const name of ['Cline', 'Antigravity', 'Qwen Code', 'opencode', 'Kilo', 'Warp', 'AnythingLLM']) expect(m.apps.join('\n'), name).toContain(name)
    }
    expect(tr.settings.connections.manual.web).toBe(
      'ChatGPT’nin ve Gemini’nin web sürümleri ile Microsoft Copilot uygulaması bilgisayardaki programları başlatamaz; ChatGPT masaüstü uygulaması ise Codex ayarlarıyla başlatabilir.'
    )
  })
})

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void }
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** Every call waits until the test answers it, in any order. */
function fakeApi() {
  const pending = { get: [] as Deferred<AiLinks>[], connect: [] as Deferred<AiAppLink>[], disconnect: [] as Deferred<AiAppLink>[] }
  const asked: unknown[][] = []
  const call =
    <T>(list: Deferred<T>[], name: string) =>
    (...args: unknown[]): Promise<T> => {
      asked.push([name, ...args])
      const d = deferred<T>()
      list.push(d)
      return d.promise
    }
  const api = { getAiLinks: call(pending.get, 'get'), connectAi: call(pending.connect, 'connect'), disconnectAi: call(pending.disconnect, 'disconnect') } as unknown as YakalaAPI
  return { api, pending, asked }
}

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0))
const toasts = () => useToasts.getState().toasts.map((t) => ({ tone: t.tone, title: t.title, description: t.description }))

describe('reading and changing the connection (store)', () => {
  let f: ReturnType<typeof fakeApi>
  beforeEach(() => {
    f = fakeApi()
    setApi(f.api)
    useData.setState({ aiLinks: null })
    useUi.setState({ aiBusy: null, aiConfirm: null })
    useToasts.setState({ toasts: [] })
  })
  afterEach(() => setApi(null))

  it('reads the list into the store', async () => {
    const p = actions.refreshAiLinks()
    f.pending.get[0].resolve(links(row('cursor', 'not-connected')))
    await p
    expect(useData.getState().aiLinks).toEqual(links(row('cursor', 'not-connected')))
  })

  it('connect: busy while it runs (for every app), a second press does nothing, then the new row and a toast', async () => {
    useData.setState({ aiLinks: links(row('claude-code', 'not-connected'), row('cursor', 'not-connected')) })
    const first = actions.changeAiLink('cursor', 'connect')
    expect(useUi.getState().aiBusy).toEqual({ app: 'cursor', action: 'connect' })
    await actions.changeAiLink('cursor', 'connect')
    await actions.changeAiLink('claude-code', 'connect')
    expect(f.asked).toEqual([['connect', 'cursor']])
    f.pending.connect[0].resolve(row('cursor', 'connected'))
    await first
    expect(useUi.getState().aiBusy).toBeNull()
    expect(useData.getState().aiLinks?.apps.map((a) => a.state)).toEqual(['not-connected', 'connected'])
    expect(toasts()).toEqual([{ tone: 'success', title: 'Cursor bağlandı', description: c.aiAfter.cursor }])
  })

  it('a failure: the row as it is now and a toast with the short reason', async () => {
    useData.setState({ aiLinks: links(row('claude-desktop', 'connected')) })
    const p = actions.changeAiLink('claude-desktop', 'disconnect')
    f.pending.disconnect[0].resolve(row('claude-desktop', 'connected', { error: 'x', errorCode: 'app-running' }))
    await p
    expect(useData.getState().aiLinks?.apps[0].state).toBe('connected')
    expect(toasts()).toEqual([{ tone: 'error', title: 'Claude Desktop bağlantısı kaldırılamadı', description: c.aiFailures['app-running'] }])
  })

  it('another install’s entry: no toast, the row asks; only a yes removes it', async () => {
    useData.setState({ aiLinks: links(row('lmstudio', 'connected')) })
    const p = actions.changeAiLink('lmstudio', 'disconnect')
    f.pending.disconnect[0].resolve(row('lmstudio', 'other-install', { error: 'x', errorCode: 'foreign-entry' }))
    await p
    expect(useUi.getState().aiConfirm).toBe('lmstudio')
    expect(toasts()).toEqual([])
    expect(f.asked).toEqual([['disconnect', 'lmstudio', undefined]])
    const yes = actions.changeAiLink('lmstudio', 'disconnect', { confirmed: true })
    expect(useUi.getState().aiConfirm).toBeNull()
    f.pending.disconnect[1].resolve(row('lmstudio', 'not-connected'))
    await yes
    expect(f.asked[1]).toEqual(['disconnect', 'lmstudio', { confirmed: true }])
    expect(useData.getState().aiLinks?.apps[0].state).toBe('not-connected')
  })

  it('no answer at all (the call failed): a toast, and the list is read again', async () => {
    useData.setState({ aiLinks: links(row('cursor', 'not-connected')) })
    const p = actions.changeAiLink('cursor', 'connect')
    f.pending.connect[0].reject(new Error("Error invoking remote method 'yk:connect-ai': Error: boom"))
    await flush()
    expect(useUi.getState().aiBusy).toBeNull()
    expect(f.pending.get).toHaveLength(1)
    f.pending.get[0].resolve(links(row('cursor', 'not-connected')))
    await p
    expect(useData.getState().aiLinks?.apps[0].state).toBe('not-connected')
    expect(toasts()).toEqual([{ tone: 'error', title: 'Cursor bağlanamadı', description: 'boom' }])
  })

  it('a read that was on its way when a change started cannot overwrite the change’s answer; no read while it runs', async () => {
    useData.setState({ aiLinks: links(row('cursor', 'not-connected')) })
    const read = actions.refreshAiLinks()
    const change = actions.changeAiLink('cursor', 'connect')
    // The window got the focus while connecting: nothing is read.
    await actions.refreshAiLinks()
    expect(f.pending.get).toHaveLength(1)
    f.pending.connect[0].resolve(row('cursor', 'connected'))
    await change
    f.pending.get[0].resolve(links(row('cursor', 'not-connected')))
    await read
    expect(useData.getState().aiLinks?.apps[0].state).toBe('connected')
  })
})

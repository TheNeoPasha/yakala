/**
 * Settings › Bağlantılar › Yapay zekâ bağlantısı: what each AI app's row offers in each state, what
 * the app says after a change, and what the manual setup shows. Pure, so every state is
 * unit-tested without a browser (tests/ui/connections.test.ts).
 */
import { AI_APP_IDS, manualSetup, type ManualSetup } from '../../../shared/ai-setup'
import type { AiAppId, AiAppLink, AiLinks, AiLinkState } from '../../../shared/types'
import type { Dict } from '../i18n'

type Copy = Dict['settings']['connections']

/** What a row's button asks the main process to do. */
export type AiAction = 'connect' | 'disconnect'

/** One button of an app's row: a change, Claude Code's command copied for a terminal, or the manual setup. */
export type AiButton = AiAction | 'copy' | 'manual'

/** The change that runs right now: one at a time, for all apps. */
export interface AiBusy {
  app: AiAppId
  action: AiAction
}

/**
 * The one button of each state. Not connected: connect. Another install's entry: connect replaces
 * it. Connected (also while the app still has to be restarted): remove. A settings file that cannot
 * be read is never written: the manual setup is the way. Claude Code without its program: the
 * command for a terminal is all there is (it may be installed somewhere the search does not look).
 */
const BUTTONS: Record<AiLinkState, AiButton[]> = {
  'not-connected': ['connect'],
  'other-install': ['connect'],
  connected: ['disconnect'],
  restart: ['disconnect'],
  unreadable: ['manual'],
  'no-cli': ['copy']
}

export function aiButtons(app: Pick<AiAppLink, 'id' | 'state' | 'errorCode'>): AiButton[] {
  const buttons = BUTTONS[app.state]
  if (app.id !== 'claude-code') return buttons
  // Claude Code: next to connecting, its command for someone who prefers a terminal.
  if (app.state === 'not-connected') return ['connect', 'copy']
  // Connecting was refused because cmd.exe would misread a path: the command for a terminal is the
  // way left, so it is offered wherever it helps. It connects (removing another install's entry
  // first when that has the name); it does not disconnect.
  if (app.errorCode === 'unsafe-path' && app.state === 'other-install') return [...buttons, 'copy']
  return buttons
}

/** What the state means, in a few words. */
export function aiStateText(c: Copy, app: Pick<AiAppLink, 'state'>): string {
  return c.aiStates[app.state]
}

/**
 * The row's hint under its state: after connecting, how the app loads the new server; Claude Code's
 * command to copy; and, when that command also removes another install's entry (Claude Code refuses
 * a name that is taken), that it does: one button that puts two commands in the terminal should say so.
 */
export function aiHint(c: Copy, app: AiAppLink): string {
  const replaces = app.replaces && aiButtons(app).includes('copy') ? c.aiReplaces : ''
  switch (app.state) {
    case 'connected':
    case 'restart':
      return c.aiAfter[app.id]
    case 'unreadable':
      return c.aiUnreadable
    case 'no-cli':
      return replaces ? `${c.aiNoCli} ${replaces}` : c.aiNoCli
    default:
      return replaces
  }
}

/** A button's label, and while its change runs, what it is doing. */
export function aiButtonLabel(c: Copy, button: AiButton, app: Pick<AiAppLink, 'id' | 'state'>, busy: AiBusy | null): string {
  if (button === 'copy') return c.aiCopy
  if (button === 'manual') return c.aiManualButton
  if (busy?.app === app.id && busy.action === button) return button === 'connect' ? c.aiConnecting : c.aiDisconnecting
  if (button === 'disconnect') return c.aiDisconnect
  // Another install is connected: this click moves the connection here, it does not add a second one.
  return app.state === 'other-install' ? c.aiReconnect : c.aiConnect
}

/** Why a change did not work, in the app's language when it is one of the app's own reasons. */
export function aiReason(c: Copy, app: Pick<AiAppLink, 'error' | 'errorCode'>): string {
  if (app.errorCode) return c.aiFailures[app.errorCode]
  // Otherwise it is the first line of what the app's program printed (the main process keeps no more).
  return app.error ?? ''
}

export interface AiOutcome {
  tone: 'success' | 'error'
  title: string
  description?: string
}

/** The toast after a change: done (and, after connecting, how the app picks it up), or why not. */
export function aiOutcome(c: Copy, action: AiAction, app: AiAppLink): AiOutcome {
  const name = c.aiApps[app.id]
  if (app.error) {
    const reason = aiReason(c, app)
    return { tone: 'error', title: action === 'connect' ? c.aiConnectFailed(name) : c.aiDisconnectFailed(name), description: reason || undefined }
  }
  // Every app loads a new MCP server its own way: a new session, a restart, a refresh …
  if (action === 'connect') return { tone: 'success', title: c.aiConnected(name), description: c.aiAfter[app.id] }
  return { tone: 'success', title: c.aiDisconnected(name) }
}

/** The list after one app's change: its row replaced, or gone when the app is not on this computer any more. */
export function withAiApp(links: AiLinks, app: AiAppLink): AiLinks {
  const others = links.apps.filter((a) => a.id !== app.id)
  const apps = app.errorCode === 'not-found' ? others : [...others, app]
  apps.sort((a, b) => AI_APP_IDS.indexOf(a.id) - AI_APP_IDS.indexOf(b.id))
  return { ...links, apps }
}

/** Whether the manual setup is open before the user touched it: when no app could be listed. */
export function manualOpenByDefault(links: Pick<AiLinks, 'apps'>): boolean {
  return links.apps.length === 0
}

/** What the manual setup offers to copy, with this install's real paths. */
export function aiManual(links: Pick<AiLinks, 'target'>): ManualSetup | null {
  return links.target ? manualSetup(links.target) : null
}

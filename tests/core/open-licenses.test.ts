/**
 * Settings › Hakkında opens the licence text or the licence folder (yk:open-licenses). The main process
 * knows the two paths; whatever else the renderer sends opens nothing. Electron's shell is faked.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { IpcContext } from '../../src/main/core/ipc'
import { IPC } from '../../src/shared/ipc'

const base = mkdtempSync(join(tmpdir(), 'yakala-licences-'))
afterAll(() => rmSync(base, { recursive: true, force: true }))

/** Registers the IPC handlers against a fake Electron and returns open-licenses plus the paths it opened. */
async function openLicenses(licensesDir: string, openPathAnswer = ''): Promise<{ call: (...args: unknown[]) => Promise<unknown>; opened: string[] }> {
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const opened: string[] = []
  vi.doMock('electron', () => ({
    ipcMain: { handle: (channel: string, fn: (...args: unknown[]) => unknown) => void handlers.set(channel, fn) },
    BrowserWindow: class {},
    clipboard: {},
    dialog: {},
    shell: {
      openPath: async (p: string) => {
        opened.push(p)
        return openPathAnswer
      }
    }
  }))
  try {
    vi.resetModules()
    const { registerIpc } = await import('../../src/main/core/ipc')
    const sender = { mainFrame: {} }
    const win = { isDestroyed: () => false, webContents: sender }
    const log = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, child: () => log }
    registerIpc({ getWindow: () => win, log, licensesDir } as unknown as IpcContext)
    const handler = handlers.get(IPC.invoke.openLicenses)!
    expect(handler).toBeTypeOf('function')
    return { call: (...args) => Promise.resolve(handler({ sender, senderFrame: sender.mainFrame }, ...args)), opened }
  } finally {
    vi.doUnmock('electron')
    vi.resetModules()
  }
}

describe('yk:open-licenses', () => {
  const dir = join(base, 'licenses')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'LICENSE.txt'), 'GNU GENERAL PUBLIC LICENSE')

  it("opens <install>\\licenses\\LICENSE.txt or the folder, the main process's own paths", async () => {
    const { call, opened } = await openLicenses(dir)
    expect(await call('text')).toBe(true)
    expect(await call('folder')).toBe(true)
    expect(opened).toEqual([join(dir, 'LICENSE.txt'), dir])
  })

  it('a path or anything else from the renderer opens nothing', async () => {
    const { call, opened } = await openLicenses(dir)
    for (const sent of ['C:\\Windows\\System32\\calc.exe', '..\\..\\calc.exe', { what: 'text' }, ['text'], 'TEXT', '', undefined, null]) {
      expect(await call(sent), JSON.stringify(sent)).toBe(false)
    }
    expect(opened).toEqual([])
  })

  it('missing licence files (a development checkout before npm run licenses) answer false', async () => {
    const { call, opened } = await openLicenses(join(base, 'none'))
    expect(await call('text')).toBe(false)
    expect(await call('folder')).toBe(false)
    expect(opened).toEqual([])
  })

  it("Windows refusing to open it answers false", async () => {
    const { call } = await openLicenses(dir, 'No application is associated with the specified file')
    expect(await call('text')).toBe(false)
  })
})

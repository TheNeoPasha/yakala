/*
 * Yakala — context menu entries ("Yakala ile indir" / "Yakala'da aç…") on videos, audio,
 * links and pages. Titles follow the app language.
 */
const I18N = globalThis.YakalaI18n
const CONTEXTS = ['video', 'audio', 'link', 'page']
const PATTERNS = ['http://*/*', 'https://*/*']

export const MENU_QUICK = 'yakala-quick'
export const MENU_OPEN = 'yakala-open'

let creating = null

function createMenus() {
  if (creating) return creating
  creating = (async () => {
    try {
      await chrome.contextMenus.removeAll()
      chrome.contextMenus.create({ id: MENU_QUICK, title: I18N.t('menuQuick'), contexts: CONTEXTS, documentUrlPatterns: PATTERNS })
      chrome.contextMenus.create({ id: MENU_OPEN, title: I18N.t('menuOpen'), contexts: CONTEXTS, documentUrlPatterns: PATTERNS })
    } catch {
      /* a concurrent create already made them */
    } finally {
      creating = null
    }
  })()
  return creating
}

export function refreshMenuTitles() {
  for (const [id, key] of [
    [MENU_QUICK, 'menuQuick'],
    [MENU_OPEN, 'menuOpen']
  ]) {
    chrome.contextMenus.update(id, { title: I18N.t(key) }).catch(() => void createMenus())
  }
}

/** `onClick(action, info, tab)` with action 'quick' | 'open'. Call during start-up. */
export function initMenus(onClick) {
  chrome.runtime.onInstalled.addListener(() => void createMenus())
  chrome.runtime.onStartup.addListener(() => void createMenus())
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === MENU_QUICK) onClick('quick', info, tab)
    else if (info.menuItemId === MENU_OPEN) onClick('open', info, tab)
  })
}

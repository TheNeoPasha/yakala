/**
 * What happens when the browser extension shows up, per browser install: the guide flips to
 * "connected" (also for every further browser), and the one-time "Eklenti bağlandı" notification
 * appears for the first install of each family, Chromium and Firefox (an update, a returning install
 * or another Chromium browser is no news). Installs are told apart by the random id the extension
 * keeps (Vivaldi calls itself Chrome), and a paired Firefox add-on by its origin, which its pairing
 * removes. Only a request with the pinned or a paired Origin makes a record, and a new one never takes
 * the place of an install seen lately.
 */
import { describe, expect, it } from 'vitest'
import {
  EXT_FORGET_MS,
  EXT_FRESH_MS,
  extensionSeenEffects,
  extensionStatusOf,
  familyOf,
  installKey,
  isExtensionConnected,
  LEGACY_KEY,
  loadExtensionRecord,
  loadInstallRecords,
  MAX_INSTALLS,
  pairedOriginOf,
  recordSeen,
  serializeInstallRecords,
  unpairInstall,
  type InstallRecord
} from '../../src/main/core/ext-status'

const NOW = Date.UTC(2026, 10, 6, 12)
const DAY = 24 * 3600 * 1000
const base = { now: NOW, testProfile: false, windowFocused: false }
const CHROME_ID = 'AAAAAAAAAAAAAAAAAAAAAA'
const VIVALDI_ID = 'BBBBBBBBBBBBBBBBBBBBBB'
const FIREFOX_ID = 'CCCCCCCCCCCCCCCCCCCCCC'
const FIREFOX = 'moz-extension://0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e'

describe('extensionSeenEffects', () => {
  it('first time ever: push the status, save at once, and welcome the user once', () => {
    expect(extensionSeenEffects({ ...base, previousLastSeen: undefined })).toEqual({ pushStatus: true, persistNow: true, welcome: true })
  })

  it('a returning extension (seen weeks ago) is not welcomed again, but the guide is told', () => {
    const r = extensionSeenEffects({ ...base, previousLastSeen: NOW - EXT_FRESH_MS - 60_000 })
    expect(r).toEqual({ pushStatus: true, persistNow: false, welcome: false })
  })

  it('a connected extension using the app again changes nothing visible', () => {
    expect(extensionSeenEffects({ ...base, previousLastSeen: NOW - 5_000 })).toEqual({ pushStatus: false, persistNow: false, welcome: false })
    expect(extensionSeenEffects({ ...base, previousLastSeen: NOW - 5_000, newInstall: false })).toEqual({ pushStatus: false, persistNow: false, welcome: false })
  })

  it('a second browser set up while the first is connected: told at once; welcomed (and saved at once) only as the first of its family', () => {
    // Firefox next to Chrome: the first of its family
    expect(extensionSeenEffects({ ...base, previousLastSeen: NOW - 5_000, newInstall: true })).toEqual({ pushStatus: true, persistNow: true, welcome: true })
    // Edge next to Chrome: the guide is told, but no notification (after an update from 1.0.x it was set up long ago)
    expect(extensionSeenEffects({ ...base, previousLastSeen: NOW - 5_000, newInstall: 'another' })).toEqual({ pushStatus: true, persistNow: false, welcome: false })
  })

  it('a request that made no record (no pinned or paired Origin): nothing to welcome, nothing to save at once', () => {
    expect(extensionSeenEffects({ ...base, previousLastSeen: undefined, newInstall: false })).toEqual({ pushStatus: true, persistNow: false, welcome: false })
  })

  it('no notification on a test profile, nor while the Yakala window is in front (it shows the success screen)', () => {
    expect(extensionSeenEffects({ ...base, previousLastSeen: undefined, testProfile: true }).welcome).toBe(false)
    expect(extensionSeenEffects({ ...base, previousLastSeen: undefined, windowFocused: true }).welcome).toBe(false)
    expect(extensionSeenEffects({ ...base, previousLastSeen: NOW - 5_000, newInstall: true, windowFocused: true }).welcome).toBe(false)
    // still saved at once: the next start must not welcome again
    expect(extensionSeenEffects({ ...base, previousLastSeen: undefined, windowFocused: true }).persistNow).toBe(true)
  })
})

describe('loadExtensionRecord (the one record of a 1.0.x extension.json)', () => {
  it('keeps a record the extension wrote (it always carries its version)', () => {
    expect(loadExtensionRecord({ lastSeen: NOW, version: '1.0.0', browser: 'Chrome 158' })).toEqual({ lastSeen: NOW, version: '1.0.0', browser: 'Chrome 158' })
    expect(loadExtensionRecord({ lastSeen: NOW, version: '1.0.0' })).toEqual({ lastSeen: NOW, version: '1.0.0' })
  })
  it('drops a record without a version: an older build counted any local ping as the extension', () => {
    // The real file from 2026-11-06, written by a test harness's "is Yakala up?" ping.
    expect(loadExtensionRecord({ lastSeen: 1793955927983 })).toEqual({})
    expect(loadExtensionRecord({ lastSeen: NOW, version: '' })).toEqual({})
    expect(isExtensionConnected(loadExtensionRecord({ lastSeen: NOW }).lastSeen, NOW)).toBe(false)
  })
  it('anything malformed is "never seen"', () => {
    for (const raw of [null, 'x', 42, [], {}, { lastSeen: 'yesterday', version: '1.0.0' }, { lastSeen: Number.NaN, version: '1.0.0' }])
      expect(loadExtensionRecord(raw), JSON.stringify(raw)).toEqual({})
  })
})

describe('loadInstallRecords (extension.json at start-up)', () => {
  it('the file of a 1.0.x Yakala becomes the legacy install', () => {
    expect(loadInstallRecords({ lastSeen: NOW, version: '1.0.1', browser: 'Chrome 158' }, NOW)).toEqual([
      { key: LEGACY_KEY, lastSeen: NOW, version: '1.0.1', browser: 'Chrome 158', family: 'chromium' }
    ])
    expect(loadInstallRecords({ lastSeen: NOW }, NOW)).toEqual([])
    expect(loadInstallRecords({ lastSeen: NOW - EXT_FORGET_MS - 1, version: '1.0.1' }, NOW)).toEqual([])
  })

  it('reads its own format back, newest first, without what is broken or long forgotten', () => {
    const records: InstallRecord[] = [
      { key: `i:${CHROME_ID}`, lastSeen: NOW - 60_000, version: '1.1.0', browser: 'Chrome 142', family: 'chromium' },
      { key: `i:${FIREFOX_ID}`, lastSeen: NOW, version: '1.1.0', browser: 'Firefox 161', family: 'gecko', origin: FIREFOX }
    ]
    const raw = JSON.parse(serializeInstallRecords([...records, { key: 'i:old', lastSeen: NOW - EXT_FORGET_MS - 1, version: '1.0.9', family: 'chromium' }])) as {
      installs: unknown[]
    }
    raw.installs.push({ key: 'x', lastSeen: NOW }, { key: 7 }, null, { key: 'bad-origin', lastSeen: NOW, version: '1', origin: 'https://evil.example' })
    const loaded = loadInstallRecords(raw, NOW)
    expect(loaded.map((r) => r.key)).toEqual([`i:${FIREFOX_ID}`, 'bad-origin', `i:${CHROME_ID}`])
    expect(loaded[0]).toEqual(records[1])
    expect(loaded[1].origin).toBeUndefined()
    for (const junk of [null, 'x', [], { installs: 'x' }]) expect(loadInstallRecords(junk, NOW), JSON.stringify(junk)).toEqual([])
  })
})

describe('recordSeen', () => {
  it('a new install (its own instance id) is new; the same one again is not, and keeps what it said', () => {
    const first = recordSeen([], { version: '1.1.0', browser: 'Chrome 142', instance: CHROME_ID, family: 'chromium' }, NOW)
    expect(first.isNew).toBe(true)
    expect(first.record).toEqual({ key: `i:${CHROME_ID}`, lastSeen: NOW, version: '1.1.0', browser: 'Chrome 142', family: 'chromium' })
    const again = recordSeen(first.records, { instance: CHROME_ID, family: 'chromium' }, NOW + 1000)
    expect(again.isNew).toBe(false)
    expect(again.records).toEqual([{ key: `i:${CHROME_ID}`, lastSeen: NOW + 1000, version: '1.1.0', browser: 'Chrome 142', family: 'chromium' }])
  })

  it('only the pinned or a paired Origin makes or changes a record: a program that calls itself the extension does neither', () => {
    // No Origin: the API server gives such a request no family, whatever its client header says.
    const records = recordSeen([], { version: '1.1.0', browser: 'Chrome 142', instance: CHROME_ID, family: 'chromium' }, NOW).records
    for (const instance of [CHROME_ID, 'instance-0000000001-x', 'instance-0000000002-x', undefined]) {
      const seen = recordSeen(records, { version: '9.9.9', browser: 'Edge 1', instance }, NOW + 5_000)
      expect(seen, String(instance)).toEqual({ records, isNew: false })
    }
  })

  it('Vivaldi masking as Chrome is still another browser: it has another instance id (no welcome: Chrome is set up already)', () => {
    const chrome = recordSeen([], { browser: 'Chrome 142', version: '1.1.0', instance: CHROME_ID, family: 'chromium' }, NOW)
    const vivaldi = recordSeen(chrome.records, { browser: 'Chrome 142', version: '1.1.0', instance: VIVALDI_ID, family: 'chromium' }, NOW + 1)
    expect(vivaldi.isNew).toBe('another')
    expect(vivaldi.records.map((r) => r.key)).toEqual([`i:${VIVALDI_ID}`, `i:${CHROME_ID}`])
  })

  it('a 1.0.x install updated to 1.1 takes its legacy record over: no welcome, not a second browser', () => {
    const legacy = loadInstallRecords({ lastSeen: NOW - 3_600_000, version: '1.0.1', browser: 'Edge 156' }, NOW)
    const updated = recordSeen(legacy, { version: '1.1.0', browser: 'Edge 157', instance: CHROME_ID, family: 'chromium' }, NOW)
    expect(updated.isNew).toBe(false)
    expect(updated.records).toEqual([{ key: `i:${CHROME_ID}`, lastSeen: NOW, version: '1.1.0', browser: 'Edge 157', family: 'chromium' }])
    // 1.0.x kept one record for two browsers: the second one updated to 1.1 is no news either
    const second = recordSeen(updated.records, { version: '1.1.0', browser: 'Chrome 142', instance: VIVALDI_ID, family: 'chromium' }, NOW + 60_000)
    expect(second.isNew).toBe('another')
    expect(extensionSeenEffects({ ...base, previousLastSeen: NOW, newInstall: second.isNew }).welcome).toBe(false)
    // a Firefox add-on is not that old Chromium install
    const firefox = recordSeen(legacy, { version: '1.1.0', browser: 'Firefox 161', instance: FIREFOX_ID, origin: FIREFOX, family: 'gecko' }, NOW)
    expect(firefox.isNew).toBe(true)
    expect(firefox.records.map((r) => r.key)).toEqual([`i:${FIREFOX_ID}`, LEGACY_KEY])
  })

  it('a paired add-on keeps its origin (its pairing); without an instance id the origin is the key', () => {
    const r = recordSeen([], { version: '1.1.0', browser: 'Firefox 161', origin: FIREFOX, family: 'gecko' }, NOW)
    expect(r.record).toEqual({ key: FIREFOX, lastSeen: NOW, version: '1.1.0', browser: 'Firefox 161', family: 'gecko', origin: FIREFOX })
    expect(familyOf('Firefox 161')).toBe('gecko')
    expect(familyOf('LibreWolf 140')).toBe('gecko')
    expect(familyOf('Zen 1')).toBe('gecko')
    expect(familyOf('Chrome 142')).toBe('chromium')
    expect(familyOf(undefined)).toBe('chromium')
    expect(installKey({ instance: 'short' })).toBe(LEGACY_KEY)
    expect(installKey({ origin: 'https://evil.example' })).toBe(LEGACY_KEY)
  })

  it('remembers at most 20 installs, the newest; only the first of a family is news', () => {
    let records: InstallRecord[] = []
    const news: Array<boolean | 'another'> = []
    // A new browser install every day: once 20 are known, each new one takes the place of the one seen longest ago.
    for (let i = 0; i < MAX_INSTALLS + 5; i++) {
      const seen = recordSeen(records, { version: '1.1.0', instance: `instance-${String(i).padStart(10, '0')}-x`, family: 'chromium' }, NOW + i * DAY)
      records = seen.records
      news.push(seen.isNew)
    }
    expect(records).toHaveLength(MAX_INSTALLS)
    expect(records[0].key).toBe(`i:instance-${String(MAX_INSTALLS + 4).padStart(10, '0')}-x`)
    expect(records.at(-1)?.key).toBe(`i:instance-${String(5).padStart(10, '0')}-x`)
    expect(news.filter((n) => n === true)).toHaveLength(1)
  })

  it('new instance ids with the pinned Origin (a program can send it) cannot push out the installs seen lately', () => {
    // the user's own browsers, used this week
    let records = recordSeen([], { version: '1.1.0', browser: 'Chrome 142', instance: CHROME_ID, family: 'chromium' }, NOW - 3 * DAY).records
    records = recordSeen(records, { version: '1.1.0', browser: 'Firefox 161', instance: FIREFOX_ID, origin: FIREFOX, family: 'gecko' }, NOW - DAY).records
    // 30 made-up installs within a second
    const news: Array<boolean | 'another'> = []
    for (let i = 0; i < 30; i++) {
      const seen = recordSeen(records, { version: '1.1.0', browser: 'Chrome 1', instance: `forged-${String(i).padStart(10, '0')}-x`, family: 'chromium' }, NOW + i)
      records = seen.records
      news.push(seen.isNew)
    }
    expect(records).toHaveLength(MAX_INSTALLS)
    expect(records.map((r) => r.key)).toEqual(expect.arrayContaining([`i:${CHROME_ID}`, `i:${FIREFOX_ID}`]))
    expect(records.find((r) => r.key === `i:${FIREFOX_ID}`)?.origin).toBe(FIREFOX)
    // The ones that found the list full of recently seen installs were not recorded, and are no news;
    // none of the others was the first of its family (Chrome is set up already): no notification.
    expect(news.slice(MAX_INSTALLS - 2)).toEqual(Array(30 - (MAX_INSTALLS - 2)).fill(false))
    expect(news.filter((n) => n === true)).toEqual([])
    // the real installs go on as before
    const chrome = recordSeen(records, { instance: CHROME_ID, family: 'chromium' }, NOW + 60_000)
    expect(chrome.isNew).toBe(false)
    expect(chrome.records[0]).toMatchObject({ key: `i:${CHROME_ID}`, browser: 'Chrome 142', lastSeen: NOW + 60_000 })
    // Two weeks on, with the user's browsers still in use: a browser set up now takes a made-up one's place.
    const later = NOW + EXT_FRESH_MS + 3_600_000
    let now = recordSeen(chrome.records, { instance: CHROME_ID, family: 'chromium' }, later - 60_000).records
    now = recordSeen(now, { instance: FIREFOX_ID, origin: FIREFOX, family: 'gecko' }, later - 30_000).records
    const vivaldi = recordSeen(now, { version: '1.1.0', browser: 'Vivaldi', instance: VIVALDI_ID, family: 'chromium' }, later)
    expect(vivaldi.isNew).toBe('another')
    expect(vivaldi.records).toHaveLength(MAX_INSTALLS)
    expect(vivaldi.records.slice(0, 3).map((r) => r.key)).toEqual([`i:${VIVALDI_ID}`, `i:${FIREFOX_ID}`, `i:${CHROME_ID}`])
    expect(vivaldi.records.map((r) => r.key)).not.toContain(`i:forged-${String(0).padStart(10, '0')}-x`)
  })
})

describe('unpairInstall (Bağlantıyı kaldır)', () => {
  const firefox: InstallRecord = { key: `i:${FIREFOX_ID}`, lastSeen: NOW - 60_000, version: '1.1.0', browser: 'Firefox 161', family: 'gecko', origin: FIREFOX }
  const chrome: InstallRecord = { key: `i:${CHROME_ID}`, lastSeen: NOW, version: '1.1.0', browser: 'Chrome 142', family: 'chromium' }

  it('the pairing goes first; its install record only once that is done', () => {
    const asked: string[] = []
    const next = unpairInstall([chrome, firefox], `i:${FIREFOX_ID}`, (origin) => {
      asked.push(origin)
      return true
    })
    expect(asked).toEqual([FIREFOX])
    expect(next).toEqual([chrome])
  })

  it('a removal that cannot be saved keeps the record too: the add-on, which still works, is not news at its next request', () => {
    const records = [chrome, firefox]
    expect(() =>
      unpairInstall(records, `i:${FIREFOX_ID}`, () => {
        throw new Error('the paired browser could not be removed: its file could not be saved')
      })
    ).toThrow(/could not be removed/)
    expect(records).toEqual([chrome, firefox])
    const next = recordSeen(records, { instance: FIREFOX_ID, origin: FIREFOX, family: 'gecko' }, NOW + 1000)
    expect(next.isNew).toBe(false)
    expect(extensionSeenEffects({ ...base, previousLastSeen: NOW, newInstall: next.isNew })).toEqual({ pushStatus: false, persistNow: false, welcome: false })
  })

  it('a key without a pairing (a Chromium install) changes nothing', () => {
    const unpair = (): boolean => {
      throw new Error('not asked')
    }
    expect(unpairInstall([chrome, firefox], `i:${CHROME_ID}`, unpair)).toBeUndefined()
    // a pairing without a record yet is found by its origin
    expect(unpairInstall([chrome], FIREFOX, () => true)).toEqual([chrome])
  })
})

describe('extensionStatusOf (what the renderer gets)', () => {
  const chrome: InstallRecord = { key: `i:${CHROME_ID}`, lastSeen: NOW - EXT_FRESH_MS - 1, version: '1.0.9', browser: 'Chrome 140', family: 'chromium' }
  const firefox: InstallRecord = { key: `i:${FIREFOX_ID}`, lastSeen: NOW - 60_000, version: '1.1.0', browser: 'Firefox 161', family: 'gecko', origin: FIREFOX }

  it('connected while any install is fresh; the top-level fields are the most recent one', () => {
    const s = extensionStatusOf([chrome, firefox], NOW, [{ origin: FIREFOX, browser: 'Firefox 161', lastSeen: NOW - 60_000 }])
    expect(s).toMatchObject({ connected: true, lastSeen: NOW - 60_000, version: '1.1.0', browser: 'Firefox 161' })
    expect(s.browsers).toEqual([
      { key: `i:${FIREFOX_ID}`, browser: 'Firefox 161', family: 'gecko', version: '1.1.0', lastSeen: NOW - 60_000, connected: true, paired: true },
      { key: `i:${CHROME_ID}`, browser: 'Chrome 140', family: 'chromium', version: '1.0.9', lastSeen: NOW - EXT_FRESH_MS - 1, connected: false }
    ])
    expect(extensionStatusOf([chrome], NOW)).toMatchObject({ connected: false, browser: 'Chrome 140' })
    expect(extensionStatusOf([], NOW)).toEqual({ connected: false, browsers: [] })
  })

  it('a record whose pairing was removed is no longer "paired"; a pairing without a record is listed', () => {
    const s = extensionStatusOf([firefox], NOW, [])
    expect(s.browsers?.[0].paired).toBeUndefined()
    const other = 'moz-extension://11111111-2222-4333-8444-555555555555'
    const listed = extensionStatusOf([], NOW, [{ origin: other, browser: 'Zen 1', lastSeen: NOW - 1000 }])
    expect(listed.browsers).toEqual([{ key: other, family: 'gecko', lastSeen: NOW - 1000, connected: true, paired: true, browser: 'Zen 1' }])
  })

  it('the pairing behind a key: a paired add-on’s origin; Chromium installs have none', () => {
    expect(pairedOriginOf([firefox, chrome], `i:${FIREFOX_ID}`)).toBe(FIREFOX)
    expect(pairedOriginOf([firefox, chrome], `i:${CHROME_ID}`)).toBeUndefined()
    expect(pairedOriginOf([], FIREFOX)).toBe(FIREFOX)
    expect(pairedOriginOf([], 'legacy')).toBeUndefined()
  })
})

describe('isExtensionConnected', () => {
  it('is fresh for 14 days after the last request', () => {
    expect(isExtensionConnected(undefined, NOW)).toBe(false)
    expect(isExtensionConnected(NOW - 1000, NOW)).toBe(true)
    expect(isExtensionConnected(NOW - EXT_FRESH_MS + 1000, NOW)).toBe(true)
    expect(isExtensionConnected(NOW - EXT_FRESH_MS, NOW)).toBe(false)
  })
})

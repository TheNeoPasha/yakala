/**
 * The signed update file (src/main/update/manifest.ts): what is believed, and what is not. The files are
 * put together here by hand (helpers.ts); what the release scripts sign is read in
 * tests/build/update-manifest.test.ts. docs/specs/app-update.md is the contract.
 */
import { generateKeyPairSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { httpsUrl, keyId, ManifestError, MAX_MANIFEST_BYTES, MORE_NOTES, readManifest, SIGNED_PREFIX, type TrustedKey } from '../../src/main/update/manifest'
import { LANGS } from '../../src/shared/languages'
import { APP, envelope, newSigner } from './helpers'

const release = newSigner()
const backup = newSigner()
const stranger = newSigner()
const keys = [release.trusted, backup.trusted]
const good = {
  app: APP,
  version: '1.0.7',
  date: '2026-12-15',
  notes: { tr: ['Yakala artık kendini güncelliyor.'], en: ['Yakala now updates itself.'] },
  installer: { url: 'https://example.org/v1.0.7/Yakala-Setup-1.0.7.exe', size: 233_097_041, sha256: 'a'.repeat(64), unpacked: 715_975_037 },
  requires: { windows: '10.0.10240', yakala: '1.0.6' }
}

/** The version that was read, or why nothing was. */
function outcome(raw: Uint8Array, trusted: readonly TrustedKey[] = keys, o: { allowLoopback?: boolean } = {}): string {
  try {
    return readManifest(raw, trusted, { appId: APP, ...o }).version
  } catch (e) {
    if (e instanceof ManifestError) return e.problem
    throw e
  }
}
/** `good` with one thing changed, signed by the project. */
const changed = (patch: object): Buffer => envelope({ ...good, ...patch }, [release])
const installer = (patch: object): Buffer => changed({ installer: { ...good.installer, ...patch } })
/** The first signature goes by the name of this key. */
const under = (id: string, raw: Buffer): Buffer => {
  const e = JSON.parse(raw.toString()) as { signatures: { key: string }[] }
  e.signatures[0].key = id
  return Buffer.from(JSON.stringify(e))
}
/** The same JSON with a field more, in which a byte is no UTF-8. */
const broken = (json: Buffer | string): Buffer => Buffer.concat([Buffer.from('{"more":"'), Buffer.from([0xff]), Buffer.from('",'), Buffer.from(json).subarray(1)])

describe('who signed it', () => {
  it('the release key and the backup key are believed, each on its own', () => {
    expect(outcome(envelope(good, [release]))).toBe('1.0.7')
    expect(outcome(envelope(good, [backup]))).toBe('1.0.7')
    expect(outcome(envelope(good, [stranger, backup]))).toBe('1.0.7')
  })

  it('nobody else is: another key, no signature, no trusted key at all', () => {
    expect(outcome(envelope(good, [stranger]))).toBe('untrusted')
    expect(outcome(envelope(good, []))).toBe('untrusted')
    expect(outcome(envelope(good, [release]), [])).toBe('untrusted')
  })

  it('a foreign signature under the name of our key', () => {
    expect(outcome(under(release.trusted.id, envelope(good, [stranger])))).toBe('untrusted')
  })

  it('something else among the signatures is passed over: a later release may bring another kind', () => {
    const e = JSON.parse(envelope(good, [release]).toString()) as { signatures: unknown[] }
    e.signatures.unshift(null, 'x', {}, { key: release.trusted.id }, { key: 7, signature: [] }, { kind: 'new', signature: 'eA==' })
    expect(outcome(Buffer.from(JSON.stringify(e)))).toBe('1.0.7')
  })

  it('another payload under a genuine signature, and one changed byte', () => {
    const e = JSON.parse(envelope(good, [release]).toString()) as { payload: string }
    const payload = Buffer.from(e.payload, 'base64')
    expect(outcome(Buffer.from(JSON.stringify({ ...e, payload: Buffer.from(JSON.stringify({ ...good, version: '9.0.0' })).toString('base64') })))).toBe('untrusted')
    payload[payload.length - 2] ^= 1
    expect(outcome(Buffer.from(JSON.stringify({ ...e, payload: payload.toString('base64') })))).toBe('untrusted')
  })

  it('a signature that our key made for something else (without the prefix) is none', () => {
    expect(outcome(envelope(good, [release], ''))).toBe('untrusted')
    expect(outcome(envelope(good, [release], 'yakala-update-manifest:2\n'))).toBe('untrusted')
  })

  it('a public key under another id is not used: a mistake in update-keys.json is found out', () => {
    const mixedUp = [{ id: release.trusted.id, publicKey: stranger.trusted.publicKey }]
    expect(outcome(envelope(good, [release]), mixedUp)).toBe('untrusted')
    expect(outcome(under(release.trusted.id, envelope(good, [stranger])), mixedUp)).toBe('untrusted')
  })

  it('an entry of update-keys.json that is no key does not take the good one along', () => {
    const x25519 = generateKeyPairSync('x25519').publicKey.export({ type: 'spki', format: 'der' })
    for (const junk of [Buffer.alloc(0), Buffer.from('no key'), x25519]) {
      const bad = { id: keyId(junk), publicKey: junk.toString('base64') }
      const raw = under(bad.id, envelope(good, [stranger, backup]))
      expect(outcome(raw, [bad, backup.trusted])).toBe('1.0.7')
      expect(outcome(raw, [bad, release.trusted])).toBe('untrusted')
    }
  })

  it('what is read is what was signed, also when a field is there twice', () => {
    const e = JSON.parse(envelope(good, [release]).toString()) as { payload: string; signatures: object[] }
    const evil = Buffer.from(JSON.stringify({ ...good, version: '9.0.0' })).toString('base64')
    const twice = (a: string, b: string): Buffer => Buffer.from(`{"format":1,"payload":"${a}","payload":"${b}","signatures":${JSON.stringify(e.signatures)}}`)
    expect(outcome(twice(evil, e.payload))).toBe('1.0.7')
    expect(outcome(twice(e.payload, evil))).toBe('untrusted')
  })

  it('bytes behind it: spaces do no harm, anything else is no file of ours', () => {
    const raw = envelope(good, [release])
    const plus = (more: string | Buffer): Buffer => Buffer.concat([raw, Buffer.from(more)])
    expect(outcome(plus('\r\n \n'))).toBe('1.0.7')
    expect(outcome(plus(' '.repeat(MAX_MANIFEST_BYTES - raw.length)))).toBe('1.0.7')
    expect(outcome(plus(' '.repeat(MAX_MANIFEST_BYTES + 1 - raw.length)))).toBe('unreadable')
    for (const more of ['x', '{}', ',', '\0', raw, Buffer.from([0xff])]) expect(outcome(plus(more)), String(more).slice(0, 10)).toBe('unreadable')
    const e = JSON.parse(raw.toString()) as { payload: string }
    e.payload = Buffer.concat([Buffer.from(e.payload, 'base64'), Buffer.from(' ')]).toString('base64')
    expect(outcome(Buffer.from(JSON.stringify(e)))).toBe('untrusted')
  })

  it('a signature of the wrong length is refused, not an exception', () => {
    const e = JSON.parse(envelope(good, [release]).toString()) as { signatures: { signature: string }[] }
    for (const bytes of [0, 63, 65, 1000]) {
      e.signatures[0].signature = Buffer.alloc(bytes, 7).toString('base64')
      expect(outcome(Buffer.from(JSON.stringify(e)))).toBe('untrusted')
    }
  })

  it('at most eight signatures are looked at', () => {
    expect(outcome(envelope(good, [...Array.from({ length: 7 }, () => stranger), release]))).toBe('1.0.7')
    expect(outcome(envelope(good, [...Array.from({ length: 8 }, () => stranger), release]))).toBe('untrusted')
  })
})

describe('what is no update file at all', () => {
  it.each([
    ['a web page', Buffer.from('<html>Please sign in</html>')],
    ['nothing', Buffer.alloc(0)],
    ['broken UTF-8', broken(envelope(good, [release]))],
    ['a list', Buffer.from('[]')],
    ['another form', Buffer.from(JSON.stringify({ format: 2, payload: '', signatures: [] }))],
    ['no signatures field', Buffer.from(JSON.stringify({ format: 1, payload: '' }))]
  ])('%s', (_name, raw) => {
    expect(outcome(raw)).toBe('unreadable')
  })
})

describe('a mistake in a signed file', () => {
  it('for another program, or a version that is none', () => {
    expect(outcome(changed({ app: 'com.example.app' }))).toBe('invalid')
    const digits = [0x661, 0xff11, 0x1d7cf].map((c) => String.fromCodePoint(c)) // three more ways to write 1
    for (const version of ['1.0.7-beta', '1.0', 'v1.0.7', '1.0.7 ', '1.0.7\n', '1.0.7\0', '1.0.99999', '-1.0.7', '1.0.7.1', '1e3.0.0', ...digits.map((one) => `${one}.0.7`), 107, ['1.0.7'], undefined]) {
      expect(outcome(changed({ version })), JSON.stringify(version)).toBe('invalid')
    }
  })

  it('its payload is no object, has something behind it, or is no UTF-8', () => {
    for (const payload of ['', 'null', '[]', '7', '{', `${JSON.stringify(good)}x`, '['.repeat(40_000), broken(JSON.stringify(good))]) {
      expect(outcome(envelope(Buffer.from(payload), [release])), String(payload).slice(0, 10)).toBe('invalid')
    }
  })

  it('an installer that could not be fetched or checked', () => {
    for (const url of ['http://example.org/x.exe', 'file:///C:/x.exe', 'https://u:p@example.org/x.exe', 'x.exe', '', 7]) expect(outcome(installer({ url })), String(url)).toBe('invalid')
    for (const size of [0, 1000, 2 ** 31, 2 ** 53, 1e300, -233_097_041, 1.5, '233097041', [233_097_041], true, NaN]) expect(outcome(installer({ size })), String(size)).toBe('invalid')
    const infinite = JSON.stringify(good).replace('"size":233097041', '"size":1e999') // what JSON.parse reads of it
    expect(outcome(envelope(Buffer.from(infinite), [release]))).toBe('invalid')
    for (const sha256 of ['A'.repeat(64), 'a'.repeat(63), 'a'.repeat(65), `${'a'.repeat(64)}\n`, '', undefined]) expect(outcome(installer({ sha256 })), String(sha256)).toBe('invalid')
    expect(outcome(installer({ unpacked: -1 }))).toBe('invalid')
  })

  it('notes that are no short list, in one language', () => {
    for (const tr of [[], 'metin', [''], ['x'.repeat(301)], Array.from({ length: 13 }, () => 'x'), [7]]) {
      expect(outcome(changed({ notes: { tr, en: ['ok'] } })), JSON.stringify(tr).slice(0, 40)).toBe('invalid')
    }
    expect(outcome(changed({ notes: { tr: ['tamam'] } }))).toBe('invalid')
  })

  it('notes in the other languages of the app: read when they are there, checked like the two that must be', () => {
    const read = (notes: object): object => readManifest(changed({ notes }), keys, { appId: APP }).notes
    expect(read({ tr: ['a'], en: ['b'], de: ['Neu.'], 'pt-BR': ['Novo.'] })).toEqual({ tr: ['a'], en: ['b'], de: ['Neu.'], 'pt-BR': ['Novo.'] })
    // Without them the window shows the English notes; one this Yakala does not know is left alone, as Yakala 1.0.6
    // leaves all of them: it reads tr and en only, so those two stay required.
    expect(read({ tr: ['a'], en: ['b'], fr: ['Nouveau.'] })).toEqual({ tr: ['a'], en: ['b'] })
    expect(outcome(changed({ notes: { en: ['b'], de: ['Neu.'], es: ['c'], id: ['d'], 'pt-BR': ['e'], ru: ['f'] } }))).toBe('invalid')
    for (const ru of [[], 'текст', [''], ['x'.repeat(301)], Array.from({ length: 13 }, () => 'x'), [7], null]) {
      expect(outcome(changed({ notes: { tr: ['a'], en: ['b'], ru } })), JSON.stringify(ru)).toBe('invalid')
    }
    expect([...MORE_NOTES].sort()).toEqual(LANGS.filter((l) => l !== 'tr' && l !== 'en').sort())
  })

  it('notes as long as 1.0.6 had, in every language, fit into a file that every Yakala reads', () => {
    // 1.0.6 had ten notes of about 220 letters; here 250, all in Cyrillic (two bytes a letter) to be sure. The
    // longest that the rules allow in all of them would not fit: signing refuses those (tests/build/update-manifest.test.ts).
    const notes = Object.fromEntries(['tr', 'en', ...MORE_NOTES].map((l) => [l, Array.from({ length: 10 }, () => 'я'.repeat(250))]))
    const raw = changed({ notes })
    expect(raw.length).toBeLessThan(MAX_MANIFEST_BYTES)
    expect(outcome(raw)).toBe('1.0.7')
    expect(outcome(changed({ notes: Object.fromEntries(Object.keys(notes).map((l) => [l, Array.from({ length: 12 }, () => 'я'.repeat(300))])) }))).toBe('unreadable')
  })

  it('what it needs is not said', () => {
    expect(outcome(changed({ requires: {} }))).toBe('invalid')
    expect(outcome(changed({ requires: { windows: '11' } }))).toBe('invalid')
    expect(outcome(changed({ requires: { windows: '10.0.10240', yakala: 'old' } }))).toBe('invalid')
    expect(outcome(changed({ requires: { windows: '10.0.10240' } }))).toBe('1.0.7')
  })
})

describe('what is read of it', () => {
  it('every field, and nothing that is not known', () => {
    const { app: _app, ...rest } = good
    expect(readManifest(envelope({ ...good, somethingNew: { a: 1 } }, [release]), keys, { appId: APP })).toEqual(rest)
  })

  it('control characters and direction marks are taken out of the notes', () => {
    const rlo = String.fromCodePoint(0x202e)
    const pdi = String.fromCodePoint(0x2069)
    const m = readManifest(changed({ notes: { tr: [`a${rlo}gpj.exe\n\tb${pdi}`], en: ['x'] } }), keys, { appId: APP })
    expect(m.notes.tr).toEqual(['a gpj.exe b'])
  })

  it('http://127.0.0.1 only when a test says so, and only that', () => {
    const local = installer({ url: 'http://127.0.0.1:4000/x.exe' })
    expect(outcome(local)).toBe('invalid')
    expect(outcome(local, keys, { allowLoopback: true })).toBe('1.0.7')
    expect(outcome(installer({ url: 'http://example.org/x.exe' }), keys, { allowLoopback: true })).toBe('invalid')
    expect(httpsUrl('http://localhost/x', true)).toBeUndefined()
    expect(httpsUrl('https://example.org/x')?.href).toBe('https://example.org/x')
  })
})

describe('the format does not change', () => {
  // A Yakala that is installed today must still read what is signed in years: this file was made once, with a key that was thrown away.
  const vector = JSON.parse(readFileSync(join(__dirname, '..', 'fixtures', 'update', 'vector.json'), 'utf8')) as { key: TrustedKey; file: string; payload: string }

  it('a file from before is read', () => {
    const m = readManifest(Buffer.from(vector.file, 'utf8'), [vector.key], { appId: APP })
    expect(m.version).toBe('9.9.9')
    expect(Buffer.from((JSON.parse(vector.file) as { payload: string }).payload, 'base64').toString('utf8')).toBe(vector.payload)
  })

  it('the key’s name and the signed prefix', () => {
    expect(keyId(Buffer.from(vector.key.publicKey, 'base64'))).toBe(vector.key.id)
    expect(vector.key.id).toMatch(/^[0-9a-f]{16}$/)
    expect(SIGNED_PREFIX).toBe('yakala-update-manifest:1\n')
  })
})

// Yakala's own updates, the release side: the signing keys and the signed update file (yakala-update.json).
// Pure functions; scripts/update-manifest.mjs uses them.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomInt, sign } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { createRequire } from 'node:module'

// The reader of the app itself (Node takes the TypeScript file as it is): what is signed here and what
// installed Yakalas believe cannot drift apart.
const { keyId, loadKey, MANIFEST_FORMAT, MORE_NOTES, openEnvelope, readManifest, SIGNED_PREFIX } = createRequire(import.meta.url)('../../src/main/update/manifest.ts')
export { loadKey, readManifest }

export const MANIFEST_FILE = 'yakala-update.json'

const spkiOf = (key) => createPublicKey(key).export({ type: 'spki', format: 'der' })
export const publicEntry = (privateKey, use) => ({ id: keyId(spkiOf(privateKey)), use, publicKey: spkiOf(privateKey).toString('base64') })

/** Capital letters and digits that cannot be mistaken for one another. */
const SIGNS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/** 25 of them: 125 bits, so that the key file's weak PBKDF2 does not matter. */
export function newPassphrase() {
  return Array.from({ length: 5 }, () => Array.from({ length: 5 }, () => SIGNS[randomInt(SIGNS.length)]).join('')).join('-')
}

/** One of our pass phrases as people type it from a sheet of paper: small letters, no dashes. Anything else stays as it is. */
export function tidyPassphrase(typed) {
  const signs = typed.toUpperCase().replace(/[^A-Z0-9]/g, '')
  return new RegExp(`^[${SIGNS}]{25}$`).test(signs) ? signs.match(/.{5}/g).join('-') : typed
}

/** Is it one of ours, as newPassphrase makes them? */
export const isPassphrase = (text) => new RegExp(`^[${SIGNS}]{5}(-[${SIGNS}]{5}){4}$`).test(text)

export const newKey = () => generateKeyPairSync('ed25519').privateKey
/** The key as the text of its file; locked when there is a pass phrase. */
export const keyFile = (key, passphrase) => key.export({ type: 'pkcs8', format: 'pem', ...(passphrase ? { cipher: 'aes-256-cbc', passphrase } : {}) })
export const loadPrivateKey = (pem, passphrase) => createPrivateKey({ key: pem, format: 'pem', ...(passphrase ? { passphrase } : {}) })
/** The text of a key file that nobody opens without a pass phrase. */
export const isLocked = (pem) => pem.includes('-----BEGIN ENCRYPTED PRIVATE KEY-----') && !pem.includes('-----BEGIN PRIVATE KEY-----')

/** The key in the text of its file, with the pass phrase as somebody typed it. Undefined: it does not open. */
export function unlockKey(pem, typed = '') {
  for (const passphrase of [typed, tidyPassphrase(typed)]) {
    try {
      return loadPrivateKey(pem, passphrase)
    } catch {
      // the other spelling
    }
  }
  return undefined
}

export async function fileDigest(file) {
  const h = createHash('sha256')
  let size = 0
  for await (const b of createReadStream(file)) {
    h.update(b)
    size += b.length
  }
  return { size, sha256: h.digest('hex') }
}

/**
 * The payload's bytes: what is signed, byte for byte. Whether the app accepts it, readManifest says. The notes are
 * release-notes.json's: tr and en always, the other languages of the interface when it has them (MORE_NOTES).
 */
export function payloadOf({ appId, version, notes, repository, installer, unpacked }) {
  const payload = {
    app: appId,
    version,
    date: notes.date,
    notes: { tr: notes.tr, en: notes.en, ...Object.fromEntries(MORE_NOTES.filter((l) => notes[l] !== undefined).map((l) => [l, notes[l]])) },
    installer: { url: `${repository}/releases/download/v${version}/Yakala-Setup-${version}.exe`, size: installer.size, sha256: installer.sha256, unpacked },
    requires: { windows: notes.windows, ...(notes.from ? { yakala: notes.from } : {}) }
  }
  return Buffer.from(JSON.stringify(payload, null, 2) + '\n', 'utf8')
}

/** The file of the release: the payload and one signature per private key. */
export function signPayload(payload, privateKeys) {
  const bytes = Buffer.concat([Buffer.from(SIGNED_PREFIX, 'utf8'), payload])
  const signatures = privateKeys.map((key) => ({ key: keyId(spkiOf(key)), signature: sign(null, bytes, key).toString('base64') }))
  return Buffer.from(JSON.stringify({ format: MANIFEST_FORMAT, payload: payload.toString('base64'), signatures }, null, 2) + '\n', 'utf8')
}

/** Which of the given public keys signed this file. */
export const signersOf = (file, keys) =>
  keys.filter((k) => {
    try {
      return Boolean(openEnvelope(file, [k]))
    } catch {
      return false
    }
  })

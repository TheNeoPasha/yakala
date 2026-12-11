/**
 * The signed update file (yakala-update.json) of a release: what is read of it, and why it is believed.
 *
 * Yakala's installer has no code signature, so the proof that an update comes from the project is an
 * Ed25519 signature of our own. It covers the exact bytes of `payload` after a prefix that no other
 * signature of ours has; nothing inside the payload is looked at before one trusted key has signed it.
 * The trusted keys are part of the program (update-keys.json): no file, setting or answer adds one.
 */
import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto'

export const MANIFEST_FORMAT = 1
export const SIGNED_PREFIX = 'yakala-update-manifest:1\n'
export const MAX_MANIFEST_BYTES = 64 * 1024
const MAX_SIGNATURES = 8
const MIN_INSTALLER_BYTES = 1024 * 1024
const MAX_INSTALLER_BYTES = 1024 * 1024 * 1024

export interface TrustedKey {
  /** keyId() of the public key. */
  id: string
  /** The SPKI DER form of an Ed25519 public key, in base64 (60 characters). */
  publicKey: string
}

/**
 * The languages whose notes a release may have besides tr and en (since 1.0.7; src/shared/languages.ts). Yakala 1.0.6
 * reads tr and en only and leaves the rest alone, so tr and en stay required. A language that is missing is shown in
 * English; one that is there is checked like tr and en. (No import of the list: Node reads this file as it is, and the
 * process that signs a release runs nothing but this file and its own: tests/build/update-manifest.test.ts.)
 */
export const MORE_NOTES = ['de', 'es', 'id', 'it', 'pt-BR', 'ru'] as const

/** What is new, by language: AppUpdateNotes of src/shared/app-update.ts, written out here for the same reason. */
export type ReleaseNotes = { tr: string[]; en: string[] } & Partial<Record<(typeof MORE_NOTES)[number], string[]>>

export interface UpdateManifest {
  version: string
  /** The day of the release, YYYY-MM-DD: only shown. */
  date: string
  notes: ReleaseNotes
  installer: { url: string; size: number; sha256: string; unpacked: number }
  /** The Windows build it needs, and the oldest Yakala that can install it by itself. */
  requires: { windows: string; yakala?: string }
}

/** 'unreadable': not our file, or a newer form. 'untrusted': no trusted key signed it. 'invalid': signed, but unusable. */
export type ManifestProblem = 'unreadable' | 'untrusted' | 'invalid'

export class ManifestError extends Error {
  readonly problem: ManifestProblem
  constructor(problem: ManifestProblem, message: string) {
    super(message)
    this.name = 'ManifestError'
    this.problem = problem
  }
}

/** The name of a public key: the first 16 hex digits of the SHA-256 of its SPKI DER form. */
export const keyId = (spki: Uint8Array): string => createHash('sha256').update(spki).digest('hex').slice(0, 16)

/** Undefined when an entry of update-keys.json is no usable key: a mistake in one must not take the other one along. */
export function loadKey(k: TrustedKey): KeyObject | undefined {
  try {
    const spki = Buffer.from(k.publicKey, 'base64')
    const key = keyId(spki) === k.id ? createPublicKey({ key: spki, format: 'der', type: 'spki' }) : undefined
    return key?.asymmetricKeyType === 'ed25519' ? key : undefined
  } catch {
    return undefined
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const parse = (bytes: Uint8Array): unknown => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))

/** The bytes of the payload, once a trusted key has signed exactly them. */
export function openEnvelope(raw: Uint8Array, keys: readonly TrustedKey[]): Buffer {
  if (raw.byteLength > MAX_MANIFEST_BYTES) throw new ManifestError('unreadable', 'the update file is too large')
  let env: unknown
  try {
    env = parse(raw)
  } catch {
    throw new ManifestError('unreadable', 'the update file is not JSON')
  }
  if (!isObj(env) || env.format !== MANIFEST_FORMAT || typeof env.payload !== 'string' || !Array.isArray(env.signatures)) {
    throw new ManifestError('unreadable', 'the update file has an unknown form')
  }
  const payload = Buffer.from(env.payload, 'base64')
  const signed = Buffer.concat([Buffer.from(SIGNED_PREFIX, 'utf8'), payload])
  for (const s of (env.signatures as unknown[]).slice(0, MAX_SIGNATURES)) {
    if (!isObj(s) || typeof s.key !== 'string' || typeof s.signature !== 'string') continue
    const trusted = keys.find((k) => k.id === s.key)
    const key = trusted && loadKey(trusted)
    const signature = Buffer.from(s.signature, 'base64')
    if (key && signature.length === 64 && verify(null, signed, key, signature)) return payload
  }
  throw new ManifestError('untrusted', 'no trusted key signed the update file')
}

/** An https address without a user name. `allowLoopback` (tests only): http://127.0.0.1 too. */
export function httpsUrl(v: unknown, allowLoopback = false): URL | undefined {
  if (typeof v !== 'string' || v.length > 2048) return undefined
  let u: URL
  try {
    u = new URL(v)
  } catch {
    return undefined
  }
  if (u.username || u.password) return undefined
  if (u.protocol === 'https:') return u
  return allowLoopback && u.protocol === 'http:' && u.hostname === '127.0.0.1' ? u : undefined
}

const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g

/** Reads and checks the whole file; throws ManifestError. Unknown fields are left alone (a newer release may add some). */
export function readManifest(raw: Uint8Array, keys: readonly TrustedKey[], o: { appId: string; allowLoopback?: boolean }): UpdateManifest {
  const payload = openEnvelope(raw, keys)
  // From here on the project said it. What follows catches a mistake in a release, not an attacker.
  const bad = (what: string): never => {
    throw new ManifestError('invalid', `the update file is signed, but ${what}`)
  }
  let m: Record<string, unknown> = {}
  try {
    const p = parse(payload)
    if (isObj(p)) m = p
  } catch {
    bad('its payload is not JSON')
  }
  const str = (v: unknown, re: RegExp, what: string): string => (typeof v === 'string' && re.test(v) ? v : bad(`it has no usable ${what}`))
  const int = (v: unknown, min: number, max: number, what: string): number =>
    Number.isSafeInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : bad(`its ${what} is not plausible`)
  const notes = (v: unknown, lang: string): string[] => {
    const list = Array.isArray(v) ? v.map((n) => (typeof n === 'string' ? n.replace(CONTROL, ' ').trim() : '')) : []
    if (list.length < 1 || list.length > 12 || list.some((n) => !n || n.length > 300)) bad(`its notes (${lang}) are not a short list`)
    return list
  }
  if (m.app !== o.appId) bad('it is for another program')
  const n = isObj(m.notes) ? m.notes : {}
  const i = isObj(m.installer) ? m.installer : {}
  const r = isObj(m.requires) ? m.requires : {}
  return {
    version: str(m.version, VERSION, 'version'),
    date: str(m.date, /^\d{4}-\d\d-\d\d$/, 'date'),
    notes: { tr: notes(n.tr, 'tr'), en: notes(n.en, 'en'), ...Object.fromEntries(MORE_NOTES.filter((l) => n[l] !== undefined).map((l) => [l, notes(n[l], l)])) },
    installer: {
      url: httpsUrl(i.url, o.allowLoopback)?.href ?? bad('the address of its installer is not https'),
      size: int(i.size, o.allowLoopback ? 1 : MIN_INSTALLER_BYTES, MAX_INSTALLER_BYTES, 'installer size'),
      sha256: str(i.sha256, /^[0-9a-f]{64}$/, 'SHA-256 of the installer'),
      unpacked: int(i.unpacked, 0, 8 * MAX_INSTALLER_BYTES, 'unpacked size')
    },
    requires: {
      windows: str(r.windows, /^\d{1,3}\.\d{1,3}\.\d{1,6}$/, 'Windows version'),
      ...(r.yakala === undefined ? {} : { yakala: str(r.yakala, VERSION, 'oldest version') })
    }
  }
}

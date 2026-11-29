/**
 * Per-host memory of connection caps. When a server refuses extra connections (429 / 503 / 403
 * on a secondary connection), later downloads from that host start within the cap instead of
 * knocking with 8 connections again — upload.wikimedia.org, for one, answers repeated refused
 * requests by banning the IP for ten minutes. In memory only; entries expire.
 */
export class HostCaps {
  private readonly caps = new Map<string, { cap: number; until: number }>()

  constructor(private readonly ttlMs: number) {}

  /** `host` is a URL's `host` (name + port). */
  get(host: string, now = Date.now()): number | undefined {
    const e = this.caps.get(host)
    if (!e) return undefined
    if (now < e.until) return e.cap
    this.caps.delete(host)
    return undefined
  }

  /** Records how many connections `host` accepted when it refused one more. */
  set(host: string, cap: number, now = Date.now()): void {
    if (this.ttlMs <= 0 || !host || !Number.isFinite(cap) || cap < 1) return
    this.caps.delete(host)
    this.caps.set(host, { cap: Math.floor(cap), until: now + this.ttlMs })
    if (this.caps.size > 500) this.caps.delete(this.caps.keys().next().value as string)
  }
}

export function hostOf(url: string | undefined): string {
  if (!url) return ''
  try {
    return new URL(url).host.toLowerCase()
  } catch {
    return ''
  }
}

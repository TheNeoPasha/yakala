/**
 * "Firefox'taki Yakala eklentisi bağlanmak istiyor": a browser add-on whose origin is not pinned
 * asks to pair (src/main/core/pairing.ts). Mounted once for the whole app, so it shows over any
 * view; the main process brings the window to the front (and notifies when it was hidden).
 *
 * The person compares the code with the one the add-on shows in their browser (the dialog's text
 * asks for exactly that). Only "Bağla" pairs; Reddet, Esc and the request running out all refuse it.
 * A request that has just appeared, or replaced the one shown, cannot be approved for a moment:
 * the second click of a double-click, or a click meant for the code that was there, must never
 * approve another add-on's code.
 */
import { Link2 } from 'lucide-react'
import { useEffect, useRef, useState, type ReactElement } from 'react'
import type { PairRequest } from '../../../../shared/types'
import { api, hasApi } from '../../api'
import { Button } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { useTicker } from '../../hooks/useEnvironment'
import { useT } from '../../i18n/useT'
import { toast } from '../../state/toasts'
import { brandOf, remaining } from './guide'

/** "Bağla" waits this long after the request in the dialog changed. */
const PAIR_ARM_MS = 1000

export function PairDialog(): ReactElement {
  const t = useT()
  const p = t.extension.pairing
  const [request, setRequest] = useState<PairRequest | null>(null)
  const [busy, setBusy] = useState(false)
  // The request "Bağla" may approve: the one shown, once it has been there for PAIR_ARM_MS.
  const [armedId, setArmedId] = useState<string | null>(null)
  const denyRef = useRef<HTMLButtonElement>(null)
  // The countdown.
  useTicker(1000, !!request)
  const now = Date.now()
  const shownId = request?.id ?? null

  useEffect(() => {
    if (!shownId) return
    // Another code is shown: the safe answer gets the focus again, and Bağla waits a moment.
    denyRef.current?.focus({ preventScroll: true })
    const timer = setTimeout(() => setArmedId(shownId), PAIR_ARM_MS)
    return () => clearTimeout(timer)
  }, [shownId])
  const armed = shownId !== null && armedId === shownId

  useEffect(() => {
    if (!hasApi()) return
    const a = api()
    let alive = true
    // Subscribed before the first read: a request that arrives in between is not lost.
    const off = a.onPairRequest((r) => {
      if (alive) setRequest(r ?? null)
    })
    a.getPairRequest()
      .then((r) => {
        if (alive) setRequest((cur) => cur ?? r ?? null)
      })
      .catch(() => undefined)
    return () => {
      alive = false
      off()
    }
  }, [])

  // Void once its time is up: the app tells the add-on so, the dialog just goes.
  const expired = !!request && now >= request.expiresAt
  useEffect(() => {
    if (expired) setRequest(null)
  }, [expired])

  const brand = brandOf(request?.browser) || undefined

  const decide = async (allow: boolean): Promise<void> => {
    if (!request || busy || (allow && !armed)) return
    const { id } = request
    const name = request.browser ?? t.extension.paired.unknownBrowser
    setBusy(true)
    try {
      const ok = await api().decidePairing(id, allow)
      if (!ok) toast({ tone: 'error', title: p.expired, key: 'pair' })
      // The same key as the general "Tarayıcı eklentisi bağlandı" (state/sync.ts): this one, naming the browser, replaces it.
      else if (allow) toast({ tone: 'success', title: p.connected(name), key: 'ext' })
      else toast({ tone: 'info', title: p.denied, key: 'pair' })
    } catch {
      toast({ tone: 'error', title: p.failed, key: 'pair' })
    } finally {
      setBusy(false)
      setRequest((cur) => (cur && cur.id === id ? null : cur))
    }
  }

  return (
    <Dialog
      open={!!request && !expired}
      // Esc refuses too: the add-on stops waiting, and its code is not left to be approved later.
      onOpenChange={(open) => {
        if (!open) void decide(false)
      }}
      size="sm"
      modalLock
      hideClose
      title={p.title(brand)}
      description={p.text}
      footer={
        <div className="ml-auto flex items-center gap-2">
          {/* The safe answer has the focus: Enter alone never pairs an add-on. */}
          <Button ref={denyRef} variant="ghost" onClick={() => void decide(false)} disabled={busy} autoFocus>
            {p.deny}
          </Button>
          <Button variant="primary" icon={<Link2 className="size-4" />} loading={busy} disabled={!armed} onClick={() => void decide(true)}>
            {p.allow}
          </Button>
        </div>
      }
    >
      {request ? (
        <div className="rounded-14 border border-line bg-sunken px-4 py-4 text-center">
          <p className="text-12 text-muted">{p.codeLabel}</p>
          <p className="selectable mt-1 font-mono text-28 font-semibold tracking-[0.18em] text-fg" data-pair-code>
            {request.code}
          </p>
          <p className="mt-2 text-12 text-subtle tabular">{p.expiresIn(remaining(request.expiresAt, now))}</p>
        </div>
      ) : null}
    </Dialog>
  )
}

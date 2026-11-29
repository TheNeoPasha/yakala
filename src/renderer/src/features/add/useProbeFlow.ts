import { useCallback, useEffect, useState } from 'react'
import type { ProbeResult } from '../../../../shared/types'
import { api } from '../../api'
import { isHttpUrl } from '../../lib/urls'
import type { AddDialogRequest } from '../../state/ui'

export type ProbePhase = 'idle' | 'probing' | 'done'

export interface ProbeFlow {
  phase: ProbePhase
  url: string
  result?: ProbeResult
  /** Start (or restart) probing, optionally with another URL. */
  probe: (url?: string) => void
}

interface State {
  key: number
  phase: ProbePhase
  url: string
  attempt: number
  result?: ProbeResult
}

function initial(req: AddDialogRequest | null): State {
  return {
    key: req?.key ?? -1,
    phase: req ? (req.autoProbe ? 'probing' : 'idle') : 'idle',
    url: req?.request.url ?? '',
    attempt: 0
  }
}

/** Probe lifecycle for one Add-dialog request. Stale results (closed / replaced) are ignored. */
export function useProbeFlow(req: AddDialogRequest | null): ProbeFlow {
  const [state, setState] = useState<State>(() => initial(req))
  let current = state
  if (req && req.key !== state.key) {
    current = initial(req)
    setState(current)
  }

  useEffect(() => {
    if (!req || current.phase !== 'probing' || current.key !== req.key) return
    let alive = true
    const key = req.key
    const url = current.url
    const finish = (result: ProbeResult): void => {
      if (!alive) return
      setState((s) => (s.key === key && s.url === url ? { ...s, phase: 'done', result } : s))
    }
    if (!isHttpUrl(url)) {
      finish({ type: 'error', error: { code: 'invalid-url', message: 'Not an http(s) URL' } })
      return
    }
    api()
      .probe({ ...req.request, url })
      .then((r) => finish(r ?? { type: 'error', error: { code: 'unknown', message: 'Empty probe result' } }))
      .catch((e: unknown) => finish({ type: 'error', error: { code: 'unknown', message: e instanceof Error ? e.message : String(e) } }))
    return () => {
      alive = false
    }
    // attempt re-runs the effect for "Tekrar dene" with the same URL.
  }, [req, current.phase, current.url, current.key, current.attempt])

  const probe = useCallback((url?: string) => {
    setState((s) => ({ ...s, phase: 'probing', url: (url ?? s.url).trim(), attempt: s.attempt + 1, result: undefined }))
  }, [])

  return { phase: current.phase, url: current.url, result: current.result, probe }
}

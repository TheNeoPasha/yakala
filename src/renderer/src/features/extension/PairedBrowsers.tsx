/**
 * Settings › Bağlantılar › Tarayıcı eklentisi: the browsers that connected through a pairing
 * (Firefox and its forks), each with "Bağlantıyı kaldır". Removing one forgets its secret: the
 * add-on there has to be approved again. Chromium installs need no pairing and are not listed.
 */
import { Unlink } from 'lucide-react'
import { useState, type ReactElement } from 'react'
import { api } from '../../api'
import { Button } from '../../components/ui/Button'
import { useNow } from '../../hooks/useEnvironment'
import { useFmt, useT } from '../../i18n/useT'
import { useData } from '../../state/data'
import { toast } from '../../state/toasts'

export function PairedBrowsers(): ReactElement | null {
  const t = useT()
  const x = t.extension.paired
  const fmt = useFmt()
  const now = useNow()
  // The list itself is selected (a filtered copy would be a new value on every read).
  const browsers = useData((s) => s.extension.browsers)
  const [busy, setBusy] = useState<string | null>(null)
  const paired = (browsers ?? []).filter((b) => b.paired)
  if (!paired.length) return null

  const remove = async (key: string, name: string): Promise<void> => {
    if (busy) return
    setBusy(key)
    try {
      const status = await api().unpairBrowser(key)
      if (status && typeof status === 'object') useData.setState({ extension: status })
      toast({ tone: 'success', title: x.unpaired(name), key: 'unpair' })
    } catch {
      toast({ tone: 'error', title: x.unpairFailed, key: 'unpair' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="px-5 pb-4" data-paired-browsers>
      <p className="text-12 font-medium text-fg">{x.title}</p>
      <p className="mt-0.5 text-12 leading-[17px] text-muted">{x.hint}</p>
      <ul className="mt-2 divide-y divide-line overflow-hidden rounded-10 border border-line bg-sunken">
        {paired.map((b) => {
          const name = b.browser ?? x.unknownBrowser
          const detail = [b.version ? `v${b.version}` : '', t.extension.lastSeen(fmt.relative(b.lastSeen, now))].filter(Boolean).join(' · ')
          return (
            <li key={b.key} className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="min-w-0 truncate text-13 text-fg">
                {name}
                <span className="text-12 text-muted"> · {detail}</span>
              </span>
              <Button
                size="sm"
                variant="secondary"
                icon={<Unlink className="size-3.5" />}
                loading={busy === b.key}
                disabled={busy !== null}
                onClick={() => void remove(b.key, name)}
              >
                {x.unpair}
              </Button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

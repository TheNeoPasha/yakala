import { Link2 } from 'lucide-react'
import { useState, type ReactElement } from 'react'
import { Button } from '../../components/ui/Button'
import { DialogBody, DialogFooter } from '../../components/ui/Dialog'
import { Input } from '../../components/ui/Input'
import { useT } from '../../i18n/useT'
import { extractUrl, isHttpUrl } from '../../lib/urls'

/** Prefilled but not auto-probed intent: confirm the link first. */
export function IdleView({ url, onProbe, onCancel }: { url: string; onProbe: (url: string) => void; onCancel: () => void }): ReactElement {
  const t = useT()
  const [value, setValue] = useState(url)
  const [invalid, setInvalid] = useState(false)
  const go = (): void => {
    const u = isHttpUrl(value.trim()) ? value.trim() : extractUrl(value)
    if (!u) {
      setInvalid(true)
      return
    }
    onProbe(u)
  }
  return (
    <>
      <DialogBody>
        <Input
          autoFocus
          icon={<Link2 />}
          value={value}
          invalid={invalid}
          onChange={(e) => {
            setValue(e.target.value)
            setInvalid(false)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              e.stopPropagation()
              go()
            }
          }}
          placeholder={t.paste.placeholder}
          aria-label={t.paste.aria}
          wrapperClassName="h-11"
        />
        {invalid ? <p className="mt-2 text-12 text-warning-fg">{t.paste.invalid}</p> : null}
      </DialogBody>
      <DialogFooter>
        <div className="flex-1" />
        <Button variant="ghost" onClick={onCancel}>
          {t.common.cancel}
        </Button>
        <Button variant="primary" onClick={go}>
          {t.add.fetch}
        </Button>
      </DialogFooter>
    </>
  )
}

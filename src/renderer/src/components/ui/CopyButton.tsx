import { Check, Copy } from 'lucide-react'
import { useEffect, useState, type ReactElement } from 'react'
import { useT } from '../../i18n/useT'
import { copyText } from '../../state/actions'
import { Button, type ButtonSize } from './Button'

interface CopyButtonProps {
  /** What goes on the clipboard; the button waits (disabled) while there is nothing yet. */
  text: string
  label: string
  variant?: 'primary' | 'secondary'
  size?: ButtonSize
}

/** A copy button that answers "Kopyalandı" for a moment. */
export function CopyButton({ text, label, variant = 'secondary', size }: CopyButtonProps): ReactElement {
  const t = useT()
  const [done, setDone] = useState(false)
  useEffect(() => {
    if (!done) return
    const timer = setTimeout(() => setDone(false), 1800)
    return () => clearTimeout(timer)
  }, [done])
  return (
    <Button
      variant={variant}
      size={size}
      disabled={!text}
      icon={done ? <Check className="size-4" strokeWidth={3} /> : <Copy className="size-4" />}
      onClick={async () => setDone(await copyText(text))}
    >
      {done ? t.common.copied : label}
    </Button>
  )
}

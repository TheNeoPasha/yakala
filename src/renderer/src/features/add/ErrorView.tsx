import { ChevronDown, ExternalLink, FolderCog, Globe, Puzzle, RotateCw, Wrench } from 'lucide-react'
import { motion } from 'motion/react'
import type { ReactElement } from 'react'
import type { AppError } from '../../../../shared/types'
import { ErrorArt } from '../../components/Art'
import { Button } from '../../components/ui/Button'
import { DialogBody, DialogFooter } from '../../components/ui/Dialog'
import { errorText } from '../../i18n'
import { useT } from '../../i18n/useT'
import { browserPageFor, needsBrowserSession } from '../../lib/items'
import { actions } from '../../state/actions'
import { useData } from '../../state/data'
import { ui } from '../../state/ui'
import { UrlPill } from './ProbingView'

interface ErrorViewProps {
  error: AppError
  url: string
  /** Page the link came from (extension); opened in the browser for the extension route. */
  pageUrl?: string
  onRetry: () => void
  onCancel: () => void
}

export function ErrorView({ error, url, pageUrl, onRetry, onCancel }: ErrorViewProps): ReactElement {
  const t = useT()
  const connected = useData((s) => s.extension.connected)
  const text = errorText(t, error.code)
  const retryable = error.code !== 'drm' && error.code !== 'invalid-url' && error.code !== 'link-expired'
  const page = browserPageFor(error.code, url, pageUrl)
  // Signed-in / age-gated videos: the extension (with the browser's session) is THE fix, so it
  // is the primary action; "Tekrar dene" from the app alone would only fail again.
  const sessionFix = needsBrowserSession(error.code)
  const hint =
    error.code === 'login-required' ? (connected ? t.add.error.sessionConnected : t.add.error.sessionInstall) : text.hint
  const extensionRoute = {
    label: connected ? t.add.error.openInBrowser : t.add.error.installExtension,
    icon: connected ? <ExternalLink className="size-4" /> : <Puzzle className="size-4" />,
    onClick: () => actions.downloadWithExtension(pageUrl || url)
  }

  const go = (fn: () => void): void => {
    onCancel()
    fn()
  }

  let extra: ReactElement | null = null
  if (!sessionFix && (error.code === 'rate-limited' || error.code === 'unsupported')) {
    // The extension can still help: your own session (rate limits) or sniffing the page's player.
    extra = (
      <Button variant="secondary" icon={<span className="text-brand-fg">{extensionRoute.icon}</span>} onClick={extensionRoute.onClick}>
        {extensionRoute.label}
      </Button>
    )
  } else if (error.code === 'geo-blocked') {
    extra = (
      <Button variant="secondary" icon={<Globe className="size-4" />} onClick={() => go(() => ui.setView('settings', 'downloads'))}>
        {t.add.error.setProxy}
      </Button>
    )
  } else if (error.code === 'engine-missing') {
    extra = (
      <Button variant="secondary" icon={<Wrench className="size-4" />} onClick={() => go(() => ui.setView('settings', 'engine'))}>
        {t.add.error.engineSettings}
      </Button>
    )
  } else if (error.code === 'disk-full' || error.code === 'permission') {
    extra = (
      <Button variant="secondary" icon={<FolderCog className="size-4" />} onClick={() => go(() => ui.setView('settings', 'general'))}>
        {t.add.error.folderSettings}
      </Button>
    )
  }

  return (
    <>
      <DialogBody className="flex flex-col items-center px-8 pb-8 pt-4 text-center">
        <motion.div initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', bounce: 0.35, duration: 0.5 }}>
          <ErrorArt code={error.code} />
        </motion.div>
        <h3 className="mt-4 max-w-md text-16 font-semibold text-fg">{text.title}</h3>
        {hint ? <p className="mt-1.5 max-w-md text-13 text-muted">{hint}</p> : null}
        <div className="mt-5 flex max-w-full justify-center">
          <UrlPill url={url} />
        </div>
        {extra ? <div className="mt-5">{extra}</div> : null}
        {error.detail || (error.code === 'unknown' && error.message) ? (
          <details className="group mt-5 w-full max-w-lg text-left">
            <summary className="mx-auto flex w-fit cursor-default list-none items-center gap-1 rounded-6 px-2 py-0.5 text-12 font-medium text-subtle hover:text-muted [&::-webkit-details-marker]:hidden">
              <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" />
              {t.common.details}
            </summary>
            <pre className="selectable mt-2 max-h-32 overflow-auto whitespace-pre-wrap break-words rounded-10 border border-line bg-sunken p-3 font-mono text-11 text-muted">
              {[error.message, error.detail].filter(Boolean).join('\n\n')}
            </pre>
          </details>
        ) : null}
      </DialogBody>
      <DialogFooter>
        <div className="flex-1" />
        <Button variant={retryable ? 'ghost' : 'secondary'} onClick={onCancel} autoFocus={!retryable}>
          {t.common.close}
        </Button>
        {sessionFix ? (
          <>
            <Button variant="secondary" icon={<RotateCw className="size-4" />} onClick={onRetry}>
              {t.add.error.tryAgain}
            </Button>
            <Button variant="primary" icon={extensionRoute.icon} onClick={extensionRoute.onClick} autoFocus>
              {extensionRoute.label}
            </Button>
          </>
        ) : page ? (
          <>
            {retryable ? (
              <Button variant="secondary" icon={<RotateCw className="size-4" />} onClick={onRetry}>
                {t.add.error.tryAgain}
              </Button>
            ) : null}
            <Button variant="primary" icon={<ExternalLink className="size-4" />} onClick={() => go(() => void actions.openExternal(page))} autoFocus>
              {t.add.error.openInBrowser}
            </Button>
          </>
        ) : retryable ? (
          <Button variant="primary" icon={<RotateCw className="size-4" />} onClick={onRetry} autoFocus>
            {t.add.error.tryAgain}
          </Button>
        ) : null}
      </DialogFooter>
    </>
  )
}

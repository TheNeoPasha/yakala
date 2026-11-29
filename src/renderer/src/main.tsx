import '@fontsource-variable/inter/wght.css'
import './styles/index.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App, ErrorBoundary } from './App'
import { startSync } from './state/sync'

async function boot(): Promise<void> {
  // Browser preview (npm run web, the UI tests) and development without a preload: install the mock
  // API (separate chunk). An Electron production build has no such branch: __YAKALA_WEB__ is false
  // there, so the import is dropped and no mock chunk ships in app.asar.
  if ((import.meta.env.DEV || __YAKALA_WEB__) && !(window as { yakala?: unknown }).yakala) {
    const { installMock } = await import('./mock')
    installMock()
  }
  void startSync(window.yakala).catch((e: unknown) => console.error('[yakala:ui] sync failed', e))
  const root = document.getElementById('root')
  if (!root) throw new Error('#root missing')
  createRoot(root).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>
  )
}

void boot()

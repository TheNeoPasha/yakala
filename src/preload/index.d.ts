import type { YakalaAPI } from '../shared/types'

declare global {
  interface Window {
    /** Present inside Electron. In the browser preview (npm run web) the renderer installs a mock. */
    yakala: YakalaAPI
  }
}

export {}

import type { Lang } from '../../../shared/types'
import { getFormatter, type Formatter } from '../lib/format'
import { useData } from '../state/data'
import { getDict, type Dict } from './index'

export function useLang(): Lang {
  return useData((s) => s.settings.language)
}

export function useT(): Dict {
  return getDict(useLang())
}

export function useFmt(): Formatter {
  return getFormatter(useLang())
}

/** Non-hook access for actions / toasts. */
export function getT(): Dict {
  return getDict(useData.getState().settings.language)
}

export function getFmt(): Formatter {
  return getFormatter(useData.getState().settings.language)
}

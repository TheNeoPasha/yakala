import { Check, Plus } from 'lucide-react'
import { useState, type ReactElement } from 'react'
import { subtitleLangsOf } from '../../../../shared/languages'
import { languageName } from '../../i18n'
import { useLang, useT } from '../../i18n/useT'
import { cn } from '../../lib/cn'

const COMMON = ['tr', 'en', 'de', 'fr', 'es', 'it', 'pt', 'ru', 'ar', 'ja', 'ko', 'zh', 'nl', 'az', 'id']
const MAX = 20

/** Toggle chips for preferred subtitle languages (order = priority). */
export function SubtitleLangPicker({ value, onChange }: { value: string[]; onChange: (langs: string[]) => void }): ReactElement {
  const lang = useLang()
  const t = useT()
  const [custom, setCustom] = useState('')
  // The interface language's own codes stay offered once untaken ("pt-br" is not among the common ones).
  const all = Array.from(new Set([...value, ...subtitleLangsOf(lang), ...COMMON]))
  const toggle = (code: string): void => {
    if (value.includes(code)) onChange(value.filter((c) => c !== code))
    else if (value.length < MAX) onChange([...value, code])
  }
  const addCustom = (): void => {
    const code = custom.trim().toLowerCase()
    if (/^[a-z]{2,3}([-_][a-z0-9]{2,8})?$/i.test(code) && !value.includes(code) && value.length < MAX) onChange([...value, code])
    setCustom('')
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {all.map((code) => {
        const on = value.includes(code)
        const order = value.indexOf(code)
        return (
          <button
            key={code}
            type="button"
            aria-pressed={on}
            onClick={() => toggle(code)}
            className={cn(
              'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-12 font-medium transition-colors',
              on ? 'border-brand/45 bg-brand/14 text-fg' : 'border-line bg-sunken text-muted hover:border-line-strong hover:text-fg'
            )}
          >
            {on ? (
              <span className="grid size-4 place-items-center rounded-full bg-brand text-[9px] font-bold text-white tabular">{order + 1}</span>
            ) : null}
            {languageName(lang, code)}
            {on ? <Check className="size-3 text-brand-fg" strokeWidth={3} /> : null}
          </button>
        )
      })}
      <span className="inline-flex h-7 items-center rounded-full border border-dashed border-line-strong pl-2.5 pr-1">
        <input
          value={custom}
          onChange={(e) => setCustom(e.target.value.slice(0, 12))}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              addCustom()
            }
          }}
          placeholder="pt-BR"
          aria-label={t.settings.subtitles.addLang}
          title={t.settings.subtitles.addLang}
          className="w-14 bg-transparent text-12 text-fg outline-none placeholder:text-subtle"
        />
        <button type="button" aria-label={t.settings.subtitles.addLang} onClick={addCustom} className="grid size-5 place-items-center rounded-full text-subtle hover:bg-raised hover:text-fg">
          <Plus className="size-3.5" />
        </button>
      </span>
    </div>
  )
}

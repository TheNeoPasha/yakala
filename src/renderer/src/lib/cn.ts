import { clsx, type ClassValue } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

/*
 * tailwind-merge must know our custom tokens: without this, `text-13 text-muted` would be
 * treated as two text colours and the font size would silently disappear.
 */
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ['11', '12', '13', '14', '16', '20', '28'],
      radius: ['6', '8', '10', '14', '20'],
      color: [
        'app',
        'sidebar',
        'card',
        'raised',
        'sunken',
        'popover',
        'line',
        'line-strong',
        'fg',
        'muted',
        'subtle',
        'brand',
        'brand-2',
        'brand-fg',
        'success',
        'warning',
        'danger',
        'info',
        'success-fg',
        'warning-fg',
        'danger-fg',
        'info-fg'
      ],
      shadow: ['card', 'pop', 'dialog', 'glow', 'brand']
    }
  }
})

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}

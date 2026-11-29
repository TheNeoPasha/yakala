/**
 * Text colours of both themes keep WCAG AA contrast (4.5:1 for small text) on every surface they
 * are used on, including the hover tint and, for status colours, their own badge tint. Reads the
 * real tokens from the renderer's stylesheet, so a later palette tweak cannot silently drop below.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(join(__dirname, '../../src/renderer/src/styles/index.css'), 'utf8')

function block(selector: string): Record<string, string> {
  const start = css.indexOf(selector)
  expect(start, selector).toBeGreaterThan(-1)
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start))
  const vars: Record<string, string> = {}
  for (const m of body.matchAll(/--yk-([\w-]+):\s*(#[0-9a-f]{6})\s*;/gi)) vars[m[1]] = m[2]
  return vars
}

type Rgb = [number, number, number]
const hex = (h: string): Rgb => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb
const over = (top: Rgb, alpha: number, under: Rgb): Rgb => top.map((v, i) => v * alpha + under[i] * (1 - alpha)) as Rgb
const lum = (c: Rgb): number => {
  const f = (v: number): number => {
    v /= 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2])
}
const contrast = (a: Rgb, b: Rgb): number => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

const themes = {
  dark: { vars: block(":root[data-theme='dark']"), hover: [[255, 255, 255], 0.05] as const },
  light: { vars: block(":root[data-theme='light']"), hover: [[0, 0, 0], 0.04] as const }
}

describe.each(Object.entries(themes))('%s theme contrast', (_name, { vars, hover }) => {
  const surfaces = ['app', 'sidebar', 'card', 'raised', 'popover'].map((s) => {
    expect(vars[s], s).toMatch(/^#/)
    return [s, hex(vars[s])] as const
  })

  it.each(['fg', 'muted', 'subtle'])('--yk-%s is readable on every surface (also hovered)', (token) => {
    const fg = hex(vars[token])
    for (const [name, bg] of surfaces) {
      expect(contrast(fg, bg), `${token} on ${name}`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(fg, over(hover[0] as unknown as Rgb, hover[1], bg)), `${token} on hovered ${name}`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it.each([
    ['success', 0.13],
    ['warning', 0.15],
    ['danger', 0.13],
    ['info', 0.13],
    ['brand', 0.14]
  ] as const)('%s text is readable on its own badge tint and on hovered rows', (tone, alpha) => {
    const fg = hex(vars[`${tone}-fg`])
    for (const [name, bg] of surfaces) {
      expect(contrast(fg, over(hex(vars[tone]), alpha, bg)), `${tone}-fg on ${tone} tint over ${name}`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(fg, over(hover[0] as unknown as Rgb, hover[1], bg)), `${tone}-fg on hovered ${name}`).toBeGreaterThanOrEqual(4.5)
    }
  })
})

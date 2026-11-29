/** Pure helpers of the progress bar (no DOM, no JSX: the unit tests import them directly). */

/** Percent → `translateX` of the moving part (0 % → fully hidden on the left). */
export function progressOffset(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return -100
  const pct = Math.min(100, Math.max(0, value))
  // Keep a sliver visible as soon as anything happened.
  const shown = pct > 0 && pct < 1.5 ? 1.5 : pct
  return shown - 100
}

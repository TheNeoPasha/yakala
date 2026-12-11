/** 1.0.10 is newer than 1.0.9; anything that is no dotted number is never newer. */
export function isNewerVersion(a: string | undefined, b: string | undefined): boolean {
  const parse = (v: string | undefined): number[] | null => (v !== undefined && /^\d{1,6}(\.\d{1,6}){0,3}$/.test(v) ? v.split('.').map(Number) : null)
  const x = parse(a)
  const y = parse(b)
  if (!x || !y) return false
  for (let i = 0; i < 4; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
  return false
}

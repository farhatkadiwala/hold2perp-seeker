export const usd = (n: number | null | undefined, dp?: number) => {
  if (n == null || !Number.isFinite(n)) return '—'
  const d = dp ?? (Math.abs(n) >= 1000 ? 2 : Math.abs(n) >= 1 ? 2 : 4)
  return (n < 0 ? '−$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })
}
export const signedUsd = (n: number) => (n >= 0 ? '+' : '−') + '$' + Math.abs(n).toFixed(2)
export const pct = (n: number | null | undefined, dp = 2) => (n == null || !Number.isFinite(n) ? '—' : `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(dp)}%`)
export const tone = (n: number | null | undefined) => (n == null ? undefined : n >= 0 ? 'up' : 'down')

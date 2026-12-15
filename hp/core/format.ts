// Number formatting shared by every surface. en-US grouping, USD.
import type { CloseResult } from './types.ts'

const int = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const fixed2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** $51,243.87 → { whole: '$51,243', cents: '87' } (the big price draws its own decimal point). */
export function splitPrice(p: number) {
  const s = fixed2.format(p)
  const [w, c] = s.split('.')
  return { whole: '$' + w, cents: c ?? '00' }
}

export const usd2 = (p: number) => '$' + fixed2.format(p)

/** Signed P&L: +$1.24 / −$0.80 (true minus sign). */
/** '+$1.24' / '−$0.80'; anything that rounds to zero reads '$0.00' (never '−$0.00'). */
export const signedUsd = (v: number) => (Math.abs(v) < 0.005 ? '$0.00' : (v < 0 ? '−$' : '+$') + fixed2.format(Math.abs(v)))

/** Stake chips: $10, $25, $12.50. */
export const stakeLabel = (v: number) => '$' + (Number.isInteger(v) ? int.format(v) : fixed2.format(v))

/** Where a row's "Txn" goes: its close transaction, else (Jupiter, closed before closeTx was recorded, or liquidated
 *  by the keeper) its position account, whose page lists the open and the close. Phoenix ids are not addresses. */
const BASE58_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
export function txnHref(t: CloseResult): string | null {
  if (t.closeTx) return `https://solscan.io/tx/${t.closeTx}`
  if (t.venueRef && BASE58_ADDRESS.test(t.venueRef)) return `https://solscan.io/account/${t.venueRef}`
  return null
}

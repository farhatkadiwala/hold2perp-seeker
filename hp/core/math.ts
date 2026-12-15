// Isolated-margin math. Pure functions, unit-tested in math.test.ts. The backend must use the same formulas.
import type { Market, Side } from './types.ts'

export const sign = (side: Side) => (side === 'long' ? 1 : -1)

export const feeUsd = (notionalUsd: number, bps: number) => (notionalUsd * bps) / 10_000

/**
 * Liquidation price for an isolated position.
 * Equity at price P = stake − openFee + s·(P − entry)·size. Maintenance at P = size·P / leverage × maintenanceRatio.
 * Solving equity = maintenance:  P = (entry·size − s·(stake − openFee)) / (size·(1 − s·k)),  k = maintenanceRatio / leverage.
 */
export function liquidationPrice(m: Pick<Market, 'maintenanceRatio'>, side: Side, stakeUsd: number, leverage: number, entry: number, size: number, openFee: number) {
  const s = sign(side)
  const k = m.maintenanceRatio / leverage
  return (entry * size - s * (stakeUsd - openFee)) / (size * (1 - s * k))
}

export function sizeFor(stakeUsd: number, leverage: number, price: number) {
  return (stakeUsd * leverage) / price
}

/** Net P&L if closed at `exit`, after both fees. Isolated: a loss never exceeds the stake. */
export function pnlUsd(m: Pick<Market, 'takerFeeBps'>, p: { side: Side; size: number; entryPrice: number; openFeeUsd: number; stakeUsd: number }, exit: number) {
  const gross = sign(p.side) * (exit - p.entryPrice) * p.size
  const net = gross - p.openFeeUsd - feeUsd(p.size * exit, m.takerFeeBps)
  return Math.max(net, -p.stakeUsd)
}

export const isLiquidated = (side: Side, liq: number, price: number) => (side === 'long' ? price <= liq : price >= liq)

/** Distance to liquidation as a fraction of price (0.002 = 0.2%). */
export const liqDistance = (price: number, liq: number) => Math.abs(price - liq) / price

// ── Leverage scale ────────────────────────────────────────────────────────────
// The slider has BAR_COUNT bars; every 7th is a major tick (11 majors = 10 segments, as drawn in Figma).
export const BAR_COUNT = 71
export const MAJOR_EVERY = 7
const LADDER = [1, 2, 3, 5, 10, 15, 20, 25, 30, 40, 50, 75, 100, 150, 200, 250, 300, 400, 500, 750, 1000]

/** 11 leverage values at the major ticks, log-spaced and snapped to round numbers. */
export function majorStops(min: number, max: number): number[] {
  const n = (BAR_COUNT - 1) / MAJOR_EVERY // 10 segments
  // a narrow range (e.g. the on-chain program's 500–1000×) has too few ladder values: step linearly in round numbers
  const onLadder = LADDER.filter((v) => v >= min && v <= max).length
  // a small range starting near zero (Phoenix 1–40×): even multiples of max/n, first stop = min → 1, 4, 8 … 40
  if (min < max / n && Number.isInteger(max / n)) return Array.from({ length: n + 1 }, (_, k) => (k === 0 ? min : (max / n) * k))
  if (onLadder < n + 1) {
    const raw = (max - min) / n
    const mag = Math.pow(10, Math.floor(Math.log10(raw)))
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw * 0.999) ?? raw
    const out: number[] = []
    for (let k = 0; k <= n; k++) out.push(Math.min(max, Math.round(min + step * k)))
    out[n] = max
    for (let k = 1; k <= n; k++) if (out[k] <= out[k - 1]) out[k] = out[k - 1] + 1 // strictly increasing on tiny ranges
    // a range with fewer whole leverages than stops (Phoenix 1–10×, 1–15×, 1–3×): the pushes above ran past max (11×, 18×).
    // Evenly spaced fractional stops instead; leverageAt rounds every bar to a whole leverage, and detents() labels
    // whole values where they fall
    if (out.some((v, k) => v > max || (k > 0 && v <= out[k - 1]))) return Array.from({ length: n + 1 }, (_, k) => min + ((max - min) * k) / n)
    return out
  }
  const out: number[] = []
  for (let k = 0; k <= n; k++) {
    const target = Math.exp(Math.log(min) + ((Math.log(max) - Math.log(min)) * k) / n)
    let best = LADDER.filter((v) => v >= min && v <= max).reduce((a, b) => (Math.abs(Math.log(b / target)) < Math.abs(Math.log(a / target)) ? b : a), min)
    const prev = out.at(-1)
    if (prev !== undefined && best <= prev) best = prev + 1
    out.push(Math.min(best, max))
  }
  out[0] = min
  out[n] = max
  return out
}

/** Leverage at bar index i (0…BAR_COUNT−1): linear between the major stops either side. */
export function leverageAt(i: number, stops: number[]) {
  const seg = Math.min(Math.floor(i / MAJOR_EVERY), stops.length - 2)
  const t = (i - seg * MAJOR_EVERY) / MAJOR_EVERY
  return Math.round(stops[seg] + (stops[seg + 1] - stops[seg]) * t)
}

/** The bar index whose leverage is closest to `lev`. */
export function indexFor(lev: number, stops: number[]) {
  let best = 0
  for (let i = 0; i < BAR_COUNT; i++) if (Math.abs(leverageAt(i, stops) - lev) < Math.abs(leverageAt(best, stops) - lev)) best = i
  return best
}

/** The bar `bars` away from `lev` (negative: down). A small range (Phoenix 1–40×) has more bars than whole leverages,
 *  so several bars round to the same value: step from that run's major stop if it has one (a major jump lands on the
 *  next major), and never stop inside the run (a key press always changes the leverage). */
export function stepIndex(lev: number, stops: number[], bars: number) {
  const clampI = (i: number) => Math.max(0, Math.min(BAR_COUNT - 1, i))
  let a = indexFor(lev, stops) // the first bar closest to lev
  const v = leverageAt(a, stops)
  let b = a
  while (b + 1 < BAR_COUNT && leverageAt(b + 1, stops) === v) b++
  while (a > 0 && leverageAt(a - 1, stops) === v) a--
  let major = a
  while (major <= b && major % MAJOR_EVERY) major++
  const i = clampI((major <= b ? major : bars > 0 ? b : a) + bars)
  return i >= a && i <= b ? clampI(bars > 0 ? b + 1 : a - 1) : i
}

/** Every other major stop, labelled (1×, 5×, 25×, 100×, 500× on 1–500). */
const LABELLED = [0, 2, 4, 6, 8, 10]

/**
 * The clickable labels under the slider: `{ value, index }` (index = the bar it sits over). Whole-number stops: every
 * other major. Fractional stops (a small range, see majorStops): round values at their own bars, never more than six,
 * always the two ends; a middle label closer than 60% of a step to an end is dropped so labels never crowd.
 */
export function detents(min: number, max: number, stops = majorStops(min, max)): { value: number; index: number }[] {
  if (stops.every(Number.isInteger)) return LABELLED.filter((k) => stops[k] != null).map((k) => ({ value: stops[k], index: k * MAJOR_EVERY }))
  const at = (v: number) => Math.round(((v - min) / (max - min)) * (BAR_COUNT - 1))
  const step = [1, 2, 5, 10, 20, 50, 100].find((st) => (max - min) / st <= 5) ?? max - min
  const mid: number[] = []
  for (let v = Math.ceil(min / step) * step; v < max; v += step) if (v - min >= step * 0.6 && max - v >= step * 0.6) mid.push(v)
  return [min, ...mid, max].map((value) => ({ value, index: at(value) }))
}

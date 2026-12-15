// Phoenix price history for a chart that opens mid-session (ported from the web app: tick-stocks src/core/feeds/phoenix.ts).
// Marks this app has seen are the truth over the stretches they cover; elsewhere Phoenix's REST history fills in: 1-minute
// mark candles (open, close) plus recent fills. Framework-free.
import { phoenixFetch } from './phoenixFetch.ts'
import { PHOENIX_API } from './feeds-phoenix.ts'

export type Pt = { time: number; price: number }
/** Phoenix's REST history for one market: recent fills and 1-minute mark candles (its 1s/5s candles come back empty). */
export type PhoenixRawHistory = { at: number; fills: Pt[]; bars: { time: number; markOpen: number; markClose: number }[] }

/** How long one REST history read serves every chart that asks (window switches, basket panes, remounts). */
export const HISTORY_TTL_MS = 20_000
/** How far back the REST read reaches: covers the longest chart window (1 m) plus its margin. */
const RAW_SPAN_MS = 3 * 60_000

/** Marks closer than this are one continuous stretch of watching (the socket marks ~1/s; REST polls back off to 8 s). */
export const SEEN_GAP_MS = 5000

/** The stretches the marks actually cover: [first, last] of each run whose neighbours are ≤ SEEN_GAP_MS apart. */
function covered(local: Pt[]): [number, number][] {
  const runs: [number, number][] = []
  for (const p of local) {
    const r = runs.at(-1)
    if (r && p.time - r[1] <= SEEN_GAP_MS) r[1] = p.time
    else runs.push([p.time, p.time])
  }
  return runs
}

/** Whether marks seen alone draw the window: they start at its left edge, reach now, and have no gap. */
export function seenCovers(local: Pt[], since: number, now: number): boolean {
  const inside = local.filter((p) => p.time >= since)
  const runs = covered(inside)
  return inside.length > 1 && runs.length === 1 && inside[0].time - since < 2000 && now - runs[0][1] <= SEEN_GAP_MS
}

/**
 * One window of history, oldest first, from what is known:
 * - marks seen this visit (or the last one) are the truth over the stretches they cover;
 * - outside those (before them, or a gap such as a reload after time away), the 1-minute mark candles give the mark at
 *   each minute (open at the bar's start, close at its end, or at the read for the bar still forming), and fills add
 *   the traded price in between;
 * - the price at `since` is carried in from the last known point before it, so the line spans the whole window
 *   instead of starting wherever the first point happens to fall.
 */
export function buildHistory(raw: PhoenixRawHistory | null, local: Pt[], since: number, now: number): Pt[] {
  const known: Pt[] = []
  for (const b of raw?.bars ?? []) {
    if (b.markOpen > 0) known.push({ time: b.time, price: b.markOpen })
    if (b.markClose > 0) known.push({ time: Math.min(b.time + 60_000, raw!.at), price: b.markClose })
  }
  for (const f of raw?.fills ?? []) known.push(f)
  const seen = local.filter((p) => p.time <= now)
  const runs = covered(seen)
  // REST points inside a watched stretch only add noise (a fill trades off the mark): dropped there, kept elsewhere
  const rest = known.filter((p) => p.time <= now && !runs.some(([a, b]) => p.time >= a && p.time <= b))
  const all = [...rest, ...seen].sort((a, b) => a.time - b.time)
  const before = all.filter((p) => p.time < since).at(-1)
  const inside = all.filter((p) => p.time >= since)
  return before && inside[0]?.time !== since ? [{ time: since, price: before.price }, ...inside] : inside
}


/** Fills + 1-minute mark candles for the last few minutes (the web's loadRaw); null when both reads fail. */
export async function loadRaw(market: string, f: typeof fetch = phoenixFetch, api = PHOENIX_API): Promise<PhoenixRawHistory | null> {
  const get = async <T,>(path: string): Promise<T | null> => {
    try {
      const r = await f(api + path)
      return r.ok ? ((await r.json()) as T) : null
    } catch {
      return null
    }
  }
  const at = Date.now()
  const sym = encodeURIComponent(market)
  const [fills, candles] = await Promise.all([
    get<{ data?: { price: string; timestamp: string }[] }>(`/v1/trades/${sym}/fills`),
    get<{ bars?: { time: number; markOpen?: number; markClose?: number }[] }>(`/v1/candles_v2/${sym}?timeframe=1m&from=${Math.floor(at - RAW_SPAN_MS - 60_000)}&to=${at}&limit=10&includePartial=true`),
  ])
  if (!fills && !candles) return null
  const out: PhoenixRawHistory = { at: Date.now(), fills: [], bars: [] }
  for (const b of candles?.bars ?? []) if (Number.isFinite(b.time)) out.bars.push({ time: b.time, markOpen: Number(b.markOpen) || 0, markClose: Number(b.markClose) || 0 })
  for (const x of fills?.data ?? []) {
    const time = Date.parse(x.timestamp)
    const price = Number(x.price)
    if (time >= at - RAW_SPAN_MS && price > 0) out.fills.push({ time, price })
  }
  return out
}

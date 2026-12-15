// Stocks demo (?venue=stocks): which Phoenix markets the app lists, with Phoenix's own numbers, logos, earnings dates and
// trading calendars, all read from Phoenix's public API (GET /v1/view/exchange/markets). Framework-free.
// Paper money: the venue is PaperVenue; prices are Phoenix's live mark + book (PhoenixFeed).
import { phoenixFetch } from './phoenixFetch.ts'
import { hoursAt, type Calendar, type Hours } from './hours.ts'
import type { Market } from './types.ts'

export const PHOENIX_API = 'https://perp-api.phoenix.trade'

export type AssetClass = 'stocks' | 'crypto'
export type Earnings = { date: string; time: 'bmo' | 'amc' | null } // bmo = before the open, amc = after the close
export type MarketInfo = { id: string; cls: AssetClass; logo: string | null; color: string | null; earnings: Earnings | null; calendarUri: string | null }

/**
 * The lists, in order. Stocks: the most-asked names on Phoenix plus the two with earnings this week (ORCL 14 Dec after
 * the close, MU 17 Dec after the close, per Phoenix's metadata on 2026-12-14). Crypto: majors plus Solana long tail priced
 * above $1 (the price formatting is cents everywhere; sub-dollar coins like PUMP or kBONK would read $0.00).
 */
export const STOCKS = ['ANT', 'SPCX', 'NVDA', 'TSLA', 'ORCL', 'MU', 'CBRS', 'HOOD'] as const
export const CRYPTO = ['BTC', 'ETH', 'SOL', 'HYPE', 'ZEC', 'ORE'] as const

type Raw = {
  symbol: string
  marketStatus: string
  takerFee: number
  isolatedOnly: boolean
  leverageTiers: { maxLeverage: number }[]
  riskFactors?: { maintenanceBps?: number }
  metadata: {
    name: string
    assetClass?: string
    logoUri?: string
    displayColor?: string
    earningsDatesV2?: { date: string; time: string | null }[]
    calendar?: { calendarUri?: string } | null
  }
}

export type Catalog = { markets: Market[]; info: Record<string, MarketInfo> }

export async function loadCatalog(f: typeof fetch = phoenixFetch, api = PHOENIX_API): Promise<Catalog> {
  const r = await f(`${api}/v1/view/exchange/markets`)
  if (!r.ok) throw new Error(`Phoenix markets ${r.status}`)
  const body = (await r.json()) as Raw[] | { markets: Raw[] }
  const all = Array.isArray(body) ? body : body.markets
  const markets: Market[] = []
  const info: Record<string, MarketInfo> = {}
  for (const id of [...STOCKS, ...CRYPTO]) {
    const x = all.find((m) => m.symbol === id && m.marketStatus === 'active')
    if (!x) continue // delisted or paused: leave it out rather than show a market that can't trade
    markets.push({
      id,
      name: x.metadata.name,
      minLeverage: 1,
      maxLeverage: Math.floor(x.leverageTiers[0]?.maxLeverage ?? 1), // tier 0: what a demo-sized order gets
      takerFeeBps: x.takerFee * 1e4, // 0.00035 → 3.5 bp
      maintenanceRatio: (x.riskFactors?.maintenanceBps ?? 5000) / 1e4, // 5000 → half of initial margin
      minHoldMs: 0,
      minStakeUsd: 1,
      maxStakeUsd: 1000,
    })
    const e = x.metadata.earningsDatesV2?.[0]
    info[id] = {
      id,
      cls: x.metadata.assetClass === 'equities' ? 'stocks' : 'crypto',
      logo: x.metadata.logoUri ?? null,
      color: x.metadata.displayColor ?? null,
      earnings: e ? { date: e.date, time: e.time === 'bmo' || e.time === 'amc' ? e.time : null } : null,
      calendarUri: x.metadata.calendar?.calendarUri ?? null,
    }
  }
  return { markets, info }
}

const calendars = new Map<string, Promise<Calendar | null>>()
/** One read per calendar per page (every stock shares us_equities_extended). */
export function loadCalendar(uri: string, f: typeof fetch = fetch): Promise<Calendar | null> {
  let p = calendars.get(uri)
  if (!p) {
    p = f(uri).then((r) => (r.ok ? (r.json() as Promise<Calendar>) : null)).catch(() => null)
    calendars.set(uri, p)
  }
  return p
}

/** Market hours for one market: crypto never closes; a stock whose calendar failed to load counts as open (the price
 *  feed still shows whether it moves) rather than locking the user out on a network blip. */
export function hoursFor(info: MarketInfo | undefined, cal: Calendar | null, now: number): Hours {
  if (!info || info.cls === 'crypto' || !cal) return { session: 'regular', open: true, next: null }
  return hoursAt(cal, now)
}

/** Whole days from `now` (Eastern date) to an earnings date, or null when it is past or more than `within` days off. */
export function daysToEarnings(e: Earnings | null, todayEastern: string, within = 7): number | null {
  if (!e) return null
  const d = (Date.parse(e.date) - Date.parse(todayEastern)) / 86_400_000
  return d >= 0 && d <= within ? Math.round(d) : null
}

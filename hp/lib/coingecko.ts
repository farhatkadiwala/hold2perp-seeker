// CoinGecko, the app's market data: logos, spot price, 24h change and volume, market cap, the 7-day sparkline, a
// coin's 24h chart, and what is trending. Calls go to EXPO_PUBLIC_CG_BASE, our own proxy (proxy/ in this repo, which
// adds the API key on the server), so no key ever ships in the APK. Without it, the keyless public API.
// Framework-free: React Native and Node (tests) both run it.

export const CG_BASE = (typeof process !== 'undefined' && process.env?.EXPO_PUBLIC_CG_BASE) || 'https://api.coingecko.com/api/v3'

/** Phoenix perp market → the CoinGecko coin that is its spot. Stocks map to their tokenized share on Solana
 *  (xStocks; Ondo where xStocks has none), so every perp has an on-chain spot to compare with. */
export const CG_ID: Record<string, string> = {
  BTC: 'bitcoin',
  ETH: 'ethereum',
  SOL: 'solana',
  HYPE: 'hyperliquid',
  ZEC: 'zcash',
  ORE: 'ore',
  ANT: 'anthropic-xstock',
  SPCX: 'spacex-xstocks',
  NVDA: 'nvidia-xstock',
  TSLA: 'tesla-xstock',
  ORCL: 'oracle-xstock',
  MU: 'micron-technology-ondo-tokenized-stock',
  CBRS: 'cerebras-systems-ondo-tokenized',
  HOOD: 'robinhood-xstock',
}

export type CgMarket = {
  id: string // CoinGecko id
  symbol: string // as CoinGecko lists it (nvdax)
  name: string
  image: string
  price: number
  change24h: number | null // percent
  change7d: number | null // percent
  volume24h: number
  marketCap: number
  rank: number | null
  ath: number | null
  spark7d: number[] // hourly closes, oldest first
  updatedAt: number // ms epoch
}

export type CgTrending = { id: string; symbol: string; name: string; image: string; rank: number | null; price: number | null; change24h: number | null }

type Fetch = typeof fetch
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** GET a CoinGecko path; a 429 waits (Retry-After, else a doubling backoff) and asks again, up to 3 times. */
/** The URL for a CoinGecko path: through our proxy (…/api/cg?p=<path>) when one is set, else straight to the API. */
export const cgUrl = (path: string, base = CG_BASE) => (base.endsWith('/api/cg') ? `${base}?p=${encodeURIComponent(path)}` : base + path)

export async function cg<T>(path: string, f: Fetch = fetch, base = CG_BASE): Promise<T> {
  let wait = 1500
  for (let i = 1; ; i++) {
    const r = await f(cgUrl(path, base), { headers: { accept: 'application/json' } })
    if (r.ok) return (await r.json()) as T
    if (r.status !== 429 || i >= 3) throw new Error(`CoinGecko ${r.status} ${path.split('?')[0]}`)
    const after = Number(r.headers.get('retry-after'))
    await sleep(after > 0 ? Math.min(after * 1000, 15_000) : wait)
    wait *= 2
  }
}

type RawMarket = {
  id: string
  symbol: string
  name: string
  image: string
  current_price: number | null
  price_change_percentage_24h_in_currency?: number | null
  price_change_percentage_7d_in_currency?: number | null
  price_change_percentage_24h?: number | null
  total_volume: number | null
  market_cap: number | null
  market_cap_rank: number | null
  ath: number | null
  sparkline_in_7d?: { price: number[] } | null
  last_updated: string | null
}

export const toMarket = (x: RawMarket): CgMarket => ({
  id: x.id,
  symbol: x.symbol,
  name: x.name,
  image: x.image,
  price: x.current_price ?? 0,
  change24h: x.price_change_percentage_24h_in_currency ?? x.price_change_percentage_24h ?? null,
  change7d: x.price_change_percentage_7d_in_currency ?? null,
  volume24h: x.total_volume ?? 0,
  marketCap: x.market_cap ?? 0,
  rank: x.market_cap_rank,
  ath: x.ath,
  spark7d: (x.sparkline_in_7d?.price ?? []).filter((p) => Number.isFinite(p)),
  updatedAt: x.last_updated ? Date.parse(x.last_updated) : Date.now(),
})

/** One read for many coins: /coins/markets with the 7-day sparkline and 24h/7d change. */
export async function markets(ids: string[], f?: Fetch): Promise<CgMarket[]> {
  if (!ids.length) return []
  const q = `/coins/markets?vs_currency=usd&ids=${ids.map(encodeURIComponent).join(',')}&sparkline=true&price_change_percentage=24h,7d&per_page=250`
  return (await cg<RawMarket[]>(q, f)).map(toMarket)
}

/** What CoinGecko users are searching for right now (top coins of /search/trending). */
export async function trending(f?: Fetch): Promise<CgTrending[]> {
  type Raw = { coins: { item: { id: string; symbol: string; name: string; large?: string; thumb: string; market_cap_rank: number | null; data?: { price?: number; price_change_percentage_24h?: { usd?: number } } } }[] }
  const r = await cg<Raw>('/search/trending', f)
  return r.coins.map(({ item: c }) => ({
    id: c.id,
    symbol: c.symbol,
    name: c.name,
    image: c.large ?? c.thumb,
    rank: c.market_cap_rank,
    price: c.data?.price ?? null,
    change24h: c.data?.price_change_percentage_24h?.usd ?? null,
  }))
}

/** A coin's last 24 hours of price (CoinGecko returns ~5-minute points for days=1). */
export async function chart24h(id: string, f?: Fetch): Promise<{ time: number; price: number }[]> {
  const r = await cg<{ prices: [number, number][] }>(`/coins/${encodeURIComponent(id)}/market_chart?vs_currency=usd&days=1`, f)
  return r.prices.filter(([, p]) => p > 0).map(([time, price]) => ({ time, price }))
}

/** Perp price over CoinGecko's spot, in percent: + = the perp trades rich (longs pay up), − = cheap. */
export const basisPct = (perp: number | null | undefined, spot: number | null | undefined): number | null =>
  perp && spot ? ((perp - spot) / spot) * 100 : null

/** $1.2B, $84.8M, $940K: market caps and volumes at a glance. */
export function compactUsd(v: number): string {
  const a = Math.abs(v)
  const [d, s] = a >= 1e12 ? [1e12, 'T'] : a >= 1e9 ? [1e9, 'B'] : a >= 1e6 ? [1e6, 'M'] : a >= 1e3 ? [1e3, 'K'] : [1, '']
  const n = v / d
  return `$${n >= 100 || d === 1 ? n.toFixed(0) : n.toFixed(1)}${s}`
}

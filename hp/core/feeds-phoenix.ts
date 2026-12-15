// Phoenix's live mark price, read over REST once a second for each market on screen (the perp's own price, the one a
// trade fills against). Phoenix rate-limits per IP, so every read goes through phoenixFetch (4 at a time, 429 retried)
// and a refused read backs off to 8 s. Framework-free.
import { phoenixFetch } from './phoenixFetch.ts'
import type { FeedStatus, MarketId, PriceFeed, Tick, Unsubscribe } from './types.ts'

export const PHOENIX_API = 'https://perp-api.phoenix.trade'

type Sub = { onTick: (t: Tick) => void; onStatus: (s: FeedStatus) => void }
type Stream = { subs: Set<Sub>; stop: boolean; last: Tick | null; status: FeedStatus }

export class PhoenixPollFeed implements PriceFeed {
  readonly source = 'Phoenix'
  private streams = new Map<MarketId, Stream>()
  private o: { pollMs?: number; fetch?: typeof fetch; api?: string }
  constructor(o: { pollMs?: number; fetch?: typeof fetch; api?: string } = {}) {
    this.o = o
  }

  subscribe(market: MarketId, onTick: (t: Tick) => void, onStatus: (s: FeedStatus) => void): Unsubscribe {
    let s = this.streams.get(market)
    if (!s) {
      s = { subs: new Set(), stop: false, last: null, status: 'connecting' }
      this.streams.set(market, s)
      void this.run(market, s)
    }
    const sub = { onTick, onStatus }
    s.subs.add(sub)
    onStatus(s.status)
    if (s.last) onTick(s.last)
    return () => {
      s!.subs.delete(sub)
      if (!s!.subs.size) {
        s!.stop = true
        this.streams.delete(market)
      }
    }
  }

  /** The latest mark seen for a market, or null. */
  last(market: MarketId): number | null {
    return this.streams.get(market)?.last?.price ?? null
  }

  private set(s: Stream, st: FeedStatus) {
    if (s.status === st) return
    s.status = st
    s.subs.forEach((x) => x.onStatus(st))
  }

  private async run(market: MarketId, s: Stream) {
    const every = this.o.pollMs ?? 1000
    const f = this.o.fetch ?? phoenixFetch
    let wait = every
    let fails = 0
    while (!s.stop) {
      const sent = Date.now()
      try {
        const r = await f(`${this.o.api ?? PHOENIX_API}/v1/market/${encodeURIComponent(market)}/mark-price`)
        const j = r.ok ? ((await r.json()) as { markPrice?: { price?: number } }) : null
        const p = Number(j?.markPrice?.price)
        if (p > 0) {
          fails = 0
          wait = every
          const now = Date.now()
          const t: Tick = { market, price: p, time: now, received: now }
          s.last = t
          this.set(s, 'live')
          if (!s.stop) s.subs.forEach((x) => x.onTick(t))
        } else throw new Error(String(r.status))
      } catch {
        fails++
        wait = Math.min(8_000, wait * 2)
        this.set(s, fails > 3 ? 'offline' : 'stale')
      }
      await new Promise((r) => setTimeout(r, Math.max(0, wait - (Date.now() - sent))))
    }
  }
}

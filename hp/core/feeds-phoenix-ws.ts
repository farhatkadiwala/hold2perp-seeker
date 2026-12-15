// Phoenix's live mark price over its public WebSocket (wss://perp-api.phoenix.trade/v1/ws, channel `markPrice`): one
// socket for every market on screen, ~18 marks/s per market, no REST rate limit to hit. Each market is throttled to one
// tick per `intervalMs` (latest wins, trailing tick delivered). The socket reconnects with backoff and resubscribes; a
// market silent for `staleMs` goes 'stale'. Framework-free: takes any WebSocket constructor (global in RN and Node 22).
import type { FeedStatus, MarketId, PriceFeed, Tick, Unsubscribe } from './types.ts'

export const PHOENIX_WS = 'wss://perp-api.phoenix.trade/v1/ws'

type Sub = { onTick: (t: Tick) => void; onStatus: (s: FeedStatus) => void }
type Stream = { subs: Set<Sub>; last: Tick | null; status: FeedStatus; sentAt: number; trailing: ReturnType<typeof setTimeout> | null; heardAt: number }
type Opts = { url?: string; intervalMs?: number; staleMs?: number; WebSocket?: typeof WebSocket }

import { HISTORY_TTL_MS, buildHistory, loadRaw, seenCovers, type PhoenixRawHistory, type Pt } from './phoenix-history.ts'

/** Marks kept per market for history(): the last 3 minutes, at most one per 250 ms. */
const SEEN_MS = 180_000

const msg = (type: 'subscribe' | 'unsubscribe', symbol: string) => JSON.stringify({ type, subscription: { channel: 'markPrice', symbol } })

export class PhoenixWsFeed implements PriceFeed {
  readonly source = 'Phoenix'
  private o: Required<Omit<Opts, 'WebSocket'>> & { WebSocket?: typeof WebSocket }
  private streams = new Map<MarketId, Stream>()
  private seen = new Map<MarketId, Pt[]>()
  private raw = new Map<MarketId, { at: number; p: Promise<PhoenixRawHistory | null> }>()
  private ws: WebSocket | null = null
  private open = false
  private heard = 0 // last message on the current socket
  private backoff = 500
  private reconnect: ReturnType<typeof setTimeout> | null = null
  private watchdog: ReturnType<typeof setInterval> | null = null

  constructor(o: Opts = {}) {
    this.o = { url: o.url ?? PHOENIX_WS, intervalMs: o.intervalMs ?? 250, staleMs: o.staleMs ?? 5000, WebSocket: o.WebSocket }
  }

  subscribe(market: MarketId, onTick: (t: Tick) => void, onStatus: (s: FeedStatus) => void): Unsubscribe {
    let s = this.streams.get(market)
    if (!s) {
      s = { subs: new Set(), last: null, status: 'connecting', sentAt: 0, trailing: null, heardAt: Date.now() }
      this.streams.set(market, s)
      if (this.open && this.ws) this.ws.send(msg('subscribe', market))
      this.ensure()
    }
    const sub = { onTick, onStatus }
    s.subs.add(sub)
    onStatus(s.status)
    if (s.last) onTick(s.last)
    return () => {
      s!.subs.delete(sub)
      if (s!.subs.size) return
      if (s!.trailing) clearTimeout(s!.trailing)
      this.streams.delete(market)
      if (this.open && this.ws) this.ws.send(msg('unsubscribe', market))
      if (!this.streams.size) this.close()
    }
  }

  last(market: MarketId): number | null {
    return this.streams.get(market)?.last?.price ?? null
  }

  close() {
    if (this.reconnect) clearTimeout(this.reconnect)
    if (this.watchdog) clearInterval(this.watchdog)
    this.reconnect = this.watchdog = null
    const ws = this.ws
    this.ws = null
    this.open = false
    if (ws) {
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null
      ws.close()
    }
  }

  private ensure() {
    if (this.ws || this.reconnect) return
    const W = this.o.WebSocket ?? globalThis.WebSocket
    const ws = new W(this.o.url)
    this.ws = ws
    // last-resort guard for a connect that never resolves. Not shorter: Android's HTTP client spends 10 s on each
    // unreachable IPv6 address before IPv4 (seen: 40 s on a network that drops IPv6), and cutting it short never lets
    // it reach IPv4
    const hung = setTimeout(() => {
      if (this.ws !== ws || this.open) return
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null
      try {
        ws.close()
      } catch {}
      this.dropped()
    }, 45_000)
    ws.onopen = () => {
      clearTimeout(hung)
      if (this.ws !== ws) return
      this.open = true
      this.heard = Date.now()
      this.backoff = 500
      for (const m of this.streams.keys()) ws.send(msg('subscribe', m))
    }
    ws.onmessage = (e) => {
      this.heard = Date.now()
      let m: { channel?: string; symbol?: string; markPrice?: number }
      try {
        m = JSON.parse(String(e.data))
      } catch {
        return
      }
      if (m.channel !== 'markPrice' || !m.symbol || !(Number(m.markPrice) > 0)) return
      const s = this.streams.get(m.symbol)
      if (s) this.mark(m.symbol, s, Number(m.markPrice))
    }
    ws.onclose = () => {
      clearTimeout(hung)
      if (this.ws === ws) this.dropped()
    }
    ws.onerror = () => ws.close()
    this.watchdog ??= setInterval(() => {
      const now = Date.now()
      // a socket that went silent (a network switch leaves it half-open: no close, no data) is dropped and redialled,
      // instead of sitting 'stale' forever
      const sock = this.ws
      if (sock && this.open && this.streams.size && now - this.heard > 2 * this.o.staleMs) {
        sock.onopen = sock.onmessage = sock.onclose = sock.onerror = null
        try {
          sock.close()
        } catch {}
        this.dropped()
      }
      this.streams.forEach((s) => now - s.heardAt > this.o.staleMs && this.set(s, now - s.heardAt > 4 * this.o.staleMs ? 'offline' : 'stale'))
    }, 1000)
  }

  /** The socket is gone: mark every market stale and reconnect with backoff. */
  private dropped() {
    this.ws = null
    this.open = false
    if (!this.streams.size) return
    this.streams.forEach((s) => this.set(s, 'stale'))
    this.reconnect = setTimeout(() => ((this.reconnect = null), this.ensure()), this.backoff)
    this.backoff = Math.min(10_000, this.backoff * 2)
  }

  /**
   * Recent prices, oldest first (the web feed's history): marks seen here when they cover the window, else Phoenix's
   * REST history (fills + 1-minute mark candles) merged with them. One REST read per market per 20 s, shared.
   */
  async history(market: MarketId, windowMs: number): Promise<Pt[]> {
    const t = Date.now()
    const seen = this.seen.get(market) ?? []
    if (seenCovers(seen, t - windowMs, t)) return seen.filter((p) => p.time >= t - windowMs)
    let hit = this.raw.get(market)
    if (!hit || Date.now() - hit.at >= HISTORY_TTL_MS) {
      hit = { at: Date.now(), p: loadRaw(market).then((r) => {
          if (!r) this.raw.delete(market) // both reads failed: the next ask reads again
          return r
        }) }
      this.raw.set(market, hit)
    }
    const raw = await hit.p
    const now = Date.now()
    return buildHistory(raw, this.seen.get(market) ?? [], now - windowMs, now)
  }

  private mark(market: MarketId, s: Stream, price: number) {
    const now = Date.now()
    const seen = this.seen.get(market) ?? []
    if (!seen.length || now - seen[seen.length - 1].time >= 250) {
      seen.push({ time: now, price })
      while (seen.length && seen[0].time < now - SEEN_MS) seen.shift()
      this.seen.set(market, seen)
    }
    s.heardAt = now
    s.last = { market, price, time: now, received: now }
    this.set(s, 'live')
    const due = s.sentAt + this.o.intervalMs - now
    if (due <= 0) return this.emit(s)
    s.trailing ??= setTimeout(() => ((s.trailing = null), this.emit(s)), due)
  }

  private emit(s: Stream) {
    s.sentAt = Date.now()
    const t = s.last
    if (t) s.subs.forEach((x) => x.onTick(t))
  }

  private set(s: Stream, st: FeedStatus) {
    if (s.status === st) return
    s.status = st
    s.subs.forEach((x) => x.onStatus(st))
  }
}

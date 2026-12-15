// Paper venue: simulates the devnet sequencer locally with the same math the vault program uses (math.ts).
// Fills at the live bid/ask (spread is real), simulates sequencer latency, liquidates on the live feed.
import { feeUsd, isLiquidated, liquidationPrice, pnlUsd, sizeFor } from '../math.ts'
import { DEVNET_MARKETS } from '../markets.ts'
import { VenueError, type CloseResult, type Market, type OpenRequest, type Position, type PriceFeed, type Tick, type TradingVenue, type Unsubscribe } from '../types.ts'

export type KeyValue = { get(k: string): string | null; set(k: string, v: string): void }
export type PaperOptions = {
  feed: PriceFeed
  /** A fixed list, or a loader (the stocks demo reads Phoenix's list once; a failed read is retried on the next call). */
  markets?: Market[] | (() => Promise<Market[]>)
  /** Refuses an open when this returns a reason (the stocks demo: a stock outside its trading hours). */
  canOpen?: (market: string) => string | null
  startBalance?: number
  latencyMs?: [number, number] // simulated sequencer round trip, min..max
  maxQuoteDrift?: number // reject an open if the price moved more than this fraction since the quote
  staleMs?: number // reject if the last tick is older than this
  storage?: KeyValue
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

export class PaperVenue implements TradingVenue {
  readonly kind = 'paper' as const
  /** Basket holds: up to three markets at once (opened in parallel with `open`; the session rolls back a refused leg). */
  readonly maxLegs = 3
  private o: Required<Omit<PaperOptions, 'storage' | 'canOpen'>> & Pick<PaperOptions, 'storage' | 'canOpen'>
  private list: Market[] = []
  private bal: number
  private positions = new Map<string, { p: Position; unsub: Unsubscribe; last?: Tick }>()
  private ticks = new Map<string, Tick>()
  private forced = new Set<(r: CloseResult) => void>()
  private seq = 0

  constructor(o: PaperOptions) {
    this.o = { markets: DEVNET_MARKETS, startBalance: 1000, latencyMs: [60, 140], maxQuoteDrift: 0.003, staleMs: 4000, ...o }
    const saved = Number(this.o.storage?.get('paper:balance'))
    this.bal = Number.isFinite(saved) && saved > 0 ? saved : this.o.startBalance
  }

  async markets() {
    const m = this.o.markets
    this.list = typeof m === 'function' ? await m() : m
    return this.list
  }
  async balance() {
    return this.bal
  }

  /** Resets the paper balance (devnet faucet stand-in). */
  reset() {
    this.setBalance(this.o.startBalance)
  }
  /** Moves money in or out of the paper balance (the demo's deposit / withdraw / wallet top-up stand-ins). */
  adjust(deltaUsd: number) {
    this.setBalance(Math.max(0, this.bal + deltaUsd))
  }

  /** Basket holds: a leg whose market is closed refuses the whole basket before any leg opens (no fees, no rollback). */
  async openMany(reqs: OpenRequest[]): Promise<PromiseSettledResult<Position>[]> {
    for (const r of reqs) {
      const closed = this.o.canOpen?.(r.market)
      if (closed) throw new VenueError('REJECTED', closed)
    }
    return Promise.allSettled(reqs.map((r) => this.open(r)))
  }

  async open(req: OpenRequest): Promise<Position> {
    const m = this.market(req.market)
    const closed = this.o.canOpen?.(req.market)
    if (closed) throw new VenueError('REJECTED', closed)
    if (req.stakeUsd < m.minStakeUsd) throw new VenueError('BELOW_MIN_STAKE')
    if (req.stakeUsd > m.maxStakeUsd) throw new VenueError('ABOVE_MAX_STAKE')
    if (req.leverage < m.minLeverage || req.leverage > m.maxLeverage) throw new VenueError('BAD_LEVERAGE')
    if (req.stakeUsd > this.bal + 1e-9) throw new VenueError('INSUFFICIENT_BALANCE')
    // hold the stake while the order is in flight, as the vault would
    this.setBalance(this.bal - req.stakeUsd)
    const unsub = this.o.feed.subscribe(req.market, (t) => this.onTick(t), () => {})
    try {
      await wait(this.latency())
      const t = this.ticks.get(req.market) ?? (await this.firstTick(req.market))
      if (Date.now() - t.received > this.o.staleMs) throw new VenueError('STALE_PRICE')
      if (Math.abs(t.price - req.quotedPrice) / req.quotedPrice > this.o.maxQuoteDrift) throw new VenueError('PRICE_MOVED')
      const entry = req.side === 'long' ? (t.ask ?? t.price) : (t.bid ?? t.price)
      const size = sizeFor(req.stakeUsd, req.leverage, entry)
      const openFeeUsd = feeUsd(size * entry, m.takerFeeBps)
      const p: Position = {
        id: `paper-${Date.now().toString(36)}-${++this.seq}`,
        clientId: req.clientId,
        market: req.market,
        side: req.side,
        stakeUsd: req.stakeUsd,
        leverage: req.leverage,
        size,
        entryPrice: entry,
        liquidationPrice: liquidationPrice(m, req.side, req.stakeUsd, req.leverage, entry, size, openFeeUsd),
        openFeeUsd,
        openedAt: Date.now(),
      }
      this.positions.set(p.id, { p, unsub })
      return p
    } catch (e) {
      unsub()
      this.setBalance(this.bal + req.stakeUsd)
      throw e instanceof VenueError ? e : new VenueError('NETWORK', String(e))
    }
  }

  async close(positionId: string): Promise<CloseResult> {
    const rec = this.positions.get(positionId)
    if (!rec) throw new VenueError('NOT_FOUND')
    const m = this.market(rec.p.market)
    if (Date.now() - rec.p.openedAt < m.minHoldMs) throw new VenueError('MIN_HOLD')
    await wait(this.latency())
    if (!this.positions.has(positionId)) throw new VenueError('NOT_FOUND') // liquidated while in flight
    const t = this.ticks.get(rec.p.market)!
    const exit = rec.p.side === 'long' ? (t.bid ?? t.price) : (t.ask ?? t.price)
    return this.settle(rec.p, exit, 'user')
  }

  onForcedClose(cb: (r: CloseResult) => void): Unsubscribe {
    this.forced.add(cb)
    return () => this.forced.delete(cb)
  }

  private onTick(t: Tick) {
    this.ticks.set(t.market, t)
    for (const { p } of this.positions.values()) {
      if (p.market === t.market && isLiquidated(p.side, p.liquidationPrice, t.price)) {
        const r = this.settle(p, p.liquidationPrice, 'liquidated')
        this.forced.forEach((cb) => cb(r))
      }
    }
  }

  private settle(p: Position, exit: number, reason: CloseResult['reason']): CloseResult {
    const rec = this.positions.get(p.id)
    rec?.unsub()
    this.positions.delete(p.id)
    const m = this.market(p.market)
    const pnl = reason === 'liquidated' ? -p.stakeUsd : pnlUsd(m, p, exit)
    this.setBalance(this.bal + p.stakeUsd + pnl)
    const now = Date.now()
    return { positionId: p.id, market: p.market, side: p.side, stakeUsd: p.stakeUsd, leverage: p.leverage, entryPrice: p.entryPrice, exitPrice: exit, pnlUsd: pnl, closedAt: now, heldMs: now - p.openedAt, reason }
  }

  private firstTick(market: string) {
    return new Promise<Tick>((resolve, reject) => {
      const to = setTimeout(() => (unsub(), reject(new VenueError('STALE_PRICE'))), this.o.staleMs)
      const unsub = this.o.feed.subscribe(market, (t) => (clearTimeout(to), this.ticks.set(market, t), queueMicrotask(unsub), resolve(t)), () => {})
    })
  }

  private market(id: string) {
    const m = (Array.isArray(this.o.markets) ? this.o.markets : this.list).find((x) => x.id === id)
    if (!m) throw new VenueError('REJECTED', `Unknown market ${id}`)
    return m
  }
  private latency() {
    const [a, b] = this.o.latencyMs
    return a + Math.random() * (b - a)
  }
  private setBalance(v: number) {
    this.bal = Math.round(v * 1e6) / 1e6
    this.o.storage?.set('paper:balance', String(this.bal))
  }
}

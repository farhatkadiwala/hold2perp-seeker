// TradeSession: the one state machine behind the trade screen. Framework-free (a React hook just subscribes).
//   idle ──press──▶ opening ──venue.open──▶ open ──release──▶ closing ──venue.close──▶ idle (+ result)
// Releasing during `opening` closes as soon as the open lands. A forced close (liquidation) returns to idle from any phase.
import { pnlUsd } from './math.ts'
import { usd2 } from './format.ts'
import { VenueError, type VenueHistory, type CloseResult, type FeedStatus, type Market, type Position, type PriceFeed, type Side, type Tick, type TradingVenue, type Unsubscribe } from './types.ts'
import type { KeyValue } from './venue/paper.ts'

export type Phase = 'idle' | 'opening' | 'open' | 'closing'
export type Notice = { text: string; side: Side | null; at: number }

export type SessionState = {
  markets: Market[]
  market: Market | null
  feed: FeedStatus
  stake: number
  leverage: number
  balance: number | null
  phase: Phase
  side: Side | null // the side being held, from press until idle
  position: Position | null
  result: CloseResult | null // the last close; the UI shows it briefly
  notice: Notice | null // the last refusal or error, in one short line
  /** What the venue is doing for the current hold beyond the order itself ("Getting SOL for fees…"), else null. */
  activity: string | null
  trades: CloseResult[] // this session's closes, newest first (max 100)
  loadError: string | null // markets or balance could not be loaded yet; start() keeps retrying
  /** The markets one hold trades, primary (= `market`) first. More than one: "Hold to long all" opens a leg in each,
   * the stake split evenly. Paper venue only for now (Farhat 2026-12-07: demo first, live venues later). */
  basket: string[]
  /** The open legs of a basket hold (one per market); a single-market hold leaves this empty and uses `position`. */
  legs: Position[]
}

const money = (n: number) => (Number.isInteger(n) ? '$' + n.toLocaleString('en-US') : usd2(n))

/** One short line (≤ ~24 chars, it sits on the hold button) saying why an order did not go through. */
export function messageFor(e: unknown, market: Pick<Market, 'minStakeUsd' | 'maxStakeUsd' | 'minLeverage' | 'maxLeverage'> | null, venueKind: TradingVenue['kind'], currency?: string): string {
  if (!(e instanceof VenueError)) return 'Order rejected'
  switch (e.code) {
    case 'BELOW_MIN_STAKE':
      return market ? `Min stake ${money(market.minStakeUsd)}` : 'Stake too small'
    case 'ABOVE_MAX_STAKE':
      return market ? `Max stake ${money(market.maxStakeUsd)}` : 'Stake too large'
    case 'BAD_LEVERAGE':
      return market ? `Leverage ${market.minLeverage}–${market.maxLeverage}× only` : 'Leverage out of range'
    case 'INSUFFICIENT_BALANCE':
      // a venue may name the token that is short ("Not enough USDC" when paying with USDC)
      // …but the selected pay token wins over the venue's own wording (Jupiter says JupUSD even when paying with USDC)
      if (currency && /^Not enough \w+$/.test(e.message)) return `Not enough ${currency}`
      if (e.message !== e.code && e.message.length <= 24) return e.message
      return currency ? `Not enough ${currency}` : venueKind === 'chain' ? 'Not enough USDC' : 'Not enough balance'
    case 'STALE_PRICE':
      return 'Waiting for price…'
    case 'PRICE_MOVED':
      return 'Price moved, hold again'
    case 'NETWORK':
      return 'Network busy, hold again'
    case 'MIN_HOLD':
      return 'Hold a little longer'
    case 'NOT_FOUND':
      return 'Position already closed'
    case 'REJECTED':
      // venues put a short human reason in the message ("Connect a wallet", "Rejected: RiskCap")
      return e.message && e.message !== e.code && e.message.length <= 32 ? e.message : 'Order rejected'
  }
}

/**
 * One short line for a close that did not go through. The position is still open, so it always ends by saying what to
 * do; a venue's own short reason ("Cancelled in wallet", "Connect a wallet") replaces the generic one, so a failure
 * is never silent about why (2026-12-07: a Phoenix close failed and the screen only said "Close failed").
 */
export function closeMessageFor(e: unknown): string {
  if (e instanceof VenueError) {
    if (e.code === 'STALE_PRICE') return 'No price yet, release again'
    if (e.code === 'MIN_HOLD') return 'Hold a little longer'
    if (e.code === 'REJECTED' && e.message && e.message !== e.code && e.message.length <= 32) return e.message
  }
  return 'Close failed, release again'
}

/** A local close the venue does not list yet is kept this long (its history trails the chain by a few seconds). */
export const HISTORY_GRACE_MS = 120_000

/**
 * The trades list after a venue history read. The venue's records are the truth: each replaces the local record of
 * the same trade (matched by the venue's id, else by market, side, entry within 0.2% and close within 2 min), keeping
 * the local id (later reports of it dedupe) and the local stake where the venue could not say. Local records the venue
 * does not list are kept only when older than its history reaches (`since`) or closed in the last HISTORY_GRACE_MS;
 * any other one did not happen as recorded (2026-12-07: a position still open was recorded "liquidated").
 */
/** Two records of one trade when neither has the venue's id: same market and side, entry within 0.2%, close within 2 min. */
export const sameTrade = (a: CloseResult, b: CloseResult) => a.market === b.market && a.side === b.side && Math.abs(a.closedAt - b.closedAt) <= 120_000 && Math.abs(a.entryPrice - b.entryPrice) <= a.entryPrice * 0.002

/** Of `list`, the record of `r` by the venue's id, else (`fuzzy`) the sameTrade one closed nearest in time. */
function matchTrade(list: readonly CloseResult[], r: CloseResult, fuzzy: (t: CloseResult) => boolean): number {
  if (r.venueRef != null) {
    const i = list.findIndex((t) => t.venueRef === r.venueRef)
    if (i >= 0) return i
  }
  let best = -1
  list.forEach((t, i) => {
    if (fuzzy(t) && sameTrade(t, r) && (best < 0 || Math.abs(t.closedAt - r.closedAt) < Math.abs(list[best].closedAt - r.closedAt))) best = i
  })
  return best
}

export function mergeTrades(local: readonly CloseResult[], h: VenueHistory, now: number, max = 100): CloseResult[] {
  const used = new Set<CloseResult>()
  const out: CloseResult[] = []
  for (const r of h.trades) {
    const free = local.filter((l) => !used.has(l))
    const at = matchTrade(free, r, (l) => l.venueRef == null)
    const mine = at >= 0 ? free[at] : undefined
    if (!mine) {
      out.push({ ...r, checked: true })
      continue
    }
    used.add(mine)
    const stake = r.stakeUsd > 0 ? r.stakeUsd : mine.stakeUsd
    const leverage = r.stakeUsd > 0 ? r.leverage : mine.leverage
    // keeps the local id and claim: a row this app settled stays settled here (no `source`)
    out.push({ ...r, positionId: mine.positionId, source: mine.source, closeTx: r.closeTx ?? mine.closeTx, checked: true, stakeUsd: stake, leverage, pnlUsd: stake > 0 ? Math.max(-stake, r.pnlUsd) : r.pnlUsd })
  }
  const keep = new Set(h.keep ?? [])
  for (const l of local) if (!used.has(l) && (l.closedAt < h.since || now - l.closedAt <= HISTORY_GRACE_MS || keep.has(l.venueRef ?? l.positionId))) out.push(l)
  return out.sort((a, b) => b.closedAt - a.closedAt).slice(0, max)
}

/**
 * Slack added to a venue's minimum hold before the close goes out. Chain venues stamp `openedAt` from on-chain
 * seconds (floored) and the client clock can be off, so the bare cooldown can end up to ~1 s early and the venue
 * refuses (Jupiter: position_updated_recently) after the user already let go.
 */
export const MIN_HOLD_MARGIN_MS = 1000

/**
 * A release means "close it". A close that fails for a passing reason (network, no price yet, the venue's API lagging)
 * is retried for this long, backing off, while the button says so; only then is the position handed back as open.
 * Origin 2026-12-07: a Phoenix close failed once after release and the real position sat open for 3 minutes.
 */
export const CLOSE_RETRY_MS = 60_000
/** Failures only the user can fix (wallet cancelled, disconnected, another wallet): retrying would not help. */
const needsUser = (e: unknown) => e instanceof VenueError && e.code === 'REJECTED' && /wallet/i.test(e.message)

/** When a position may be closed (ms epoch): the venue's minimum hold plus the safety margin. */
export const closableAt = (p: Pick<Position, 'openedAt'>, m: Pick<Market, 'minHoldMs'>) => (m.minHoldMs > 0 ? p.openedAt + m.minHoldMs + MIN_HOLD_MARGIN_MS : p.openedAt)

const uid = () => globalThis.crypto?.randomUUID?.() ?? `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
/** Markets every venue lists; their prices are requested at start, before markets() answers. */
const WARM_MARKETS = ['BTC', 'ETH', 'SOL']
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

export class TradeSession {
  private venue: TradingVenue
  private feed: PriceFeed
  private storage?: KeyValue
  private s: SessionState
  private listeners = new Set<() => void>()
  private tickListeners = new Set<(t: Tick) => void>()
  private unsubFeed: Unsubscribe | null = null
  private unsubForced: Unsubscribe
  private last: Tick | null = null
  private releaseRequested = false
  private queued: Side | null = null // a press made while the previous close was landing
  private adoptable: Position[] = [] // positions found open on the venue, shown one at a time

  /** Storage key for this account's closed trades (per wallet on chain venues); null = keep none. */
  private unsubActivity: () => void
  private tradesKey: () => string | null

  /** First retry delay of start(); doubles up to 15 s. */
  private retryMs: number
  private disposed = false
  private wake: (() => void) | null = null // cuts a start() retry wait short (focus, back online)

  constructor(o: { venue: TradingVenue; feed: PriceFeed; storage?: KeyValue; defaults?: { stake?: number; leverage?: number }; tradesKey?: () => string | null; retryMs?: number }) {
    this.tradesKey = o.tradesKey ?? (() => 'trades')
    this.retryMs = o.retryMs ?? 1000
    this.venue = o.venue
    this.feed = o.feed
    this.storage = o.storage
    // A saved value wins; otherwise the venue's default (venues differ: Demo 500–1000×, Phoenix 1–40×), then the global fallback.
    this.s = { markets: [], market: null, feed: 'connecting', stake: Number(o.storage?.get('stake')) || o.defaults?.stake || 25, leverage: Number(o.storage?.get('leverage')) || o.defaults?.leverage || 50, balance: null, phase: 'idle', side: null, position: null, result: null, notice: null, activity: null, trades: [], loadError: null, basket: [], legs: [] }
    this.unsubForced = this.venue.onForcedClose((r) => this.onClosed(r))
    this.unsubActivity = this.venue.onActivity?.((activity) => this.set({ activity })) ?? (() => {})
  }

  /**
   * Loads markets and the balance, retrying with backoff until both are in (an RPC hiccup at page load must not
   * leave the screen on skeletons). Markets and balance load independently; the balance goes through
   * refreshBalance, so a newer read (e.g. after login) is never overwritten by this older one.
   */
  async start() {
    this.set({ trades: this.savedTrades() })
    // warm the feed before the market list arrives (Phoenix: one more ~0.6 s round trip): its socket and first-price
    // reads start now, in parallel, instead of after markets(). Released once the screen's own subscriptions exist.
    const warm = WARM_MARKETS.flatMap((m) => {
      try {
        return [this.feed.subscribe(m, () => {}, () => {})]
      } catch {
        return [] // a feed without this market
      }
    })
    setTimeout(() => warm.forEach((off) => off()), 8000)
    for (let attempt = 0; !this.disposed; attempt++) {
      await Promise.all([this.s.markets.length ? null : this.loadMarkets(), this.s.balance != null ? null : this.refreshBalance()])
      if (this.disposed) return
      if (this.s.markets.length && this.s.balance != null) return void (this.set({ loadError: null }), this.syncTrades())
      this.set({ loadError: "Can't connect, retrying…" })
      await new Promise<void>((r) => {
        const t = setTimeout(r, Math.min(15_000, this.retryMs * 2 ** attempt))
        this.wake = () => (clearTimeout(t), r())
      })
      this.wake = null
    }
  }

  private async loadMarkets() {
    try {
      const markets = await this.venue.markets()
      if (!markets.length) throw new Error('no markets')
      const want = this.storage?.get('market')
      this.set({ markets })
      // the markets open last visit come back (Farhat: a reload must not drop the second chart); ids the venue no longer
      // lists are dropped, and never more than the venue can hold
      const saved = this.savedBasket(markets)
      if (saved.length > 1) {
        this.switchMarket(saved[0], { basket: saved })
        this.syncBasketFeeds()
      } else this.selectMarket(saved[0] ?? markets.find((m) => m.id === want)?.id ?? markets[0].id)
      this.adoptNext()
    } catch (e) {
      console.warn('[tick] markets did not load', e)
    }
  }

  dispose() {
    this.disposed = true
    this.syncTimers.forEach(clearTimeout)
    this.wake?.()
    this.unsubFeed?.()
    this.dropBasketFeeds()
    this.unsubForced()
    this.unsubActivity()
    this.listeners.clear()
    this.tickListeners.clear()
  }

  // ── store API (useSyncExternalStore) ──
  getState = () => this.s
  subscribe = (fn: () => void) => (this.listeners.add(fn), () => void this.listeners.delete(fn))
  private releaseListeners = new Set<() => void>()
  /** The moment the user lets go of a hold (opening or open), before any state changes: a release during `opening`
   *  only takes effect once the open lands, so the state alone cannot tell when it happened (?bench, core/bench.ts). */
  onRelease = (fn: () => void) => (this.releaseListeners.add(fn), () => void this.releaseListeners.delete(fn))
  /** Every tick of the current market. Not part of state: far too frequent for re-renders. */
  onTick = (fn: (t: Tick) => void) => {
    this.tickListeners.add(fn)
    if (this.last) fn(this.last)
    return () => void this.tickListeners.delete(fn)
  }
  lastTick = () => this.last
  /** The price source's name, for labels. */
  feedSource = () => this.feed.source ?? 'Feed'
  /** Ticks for any market (e.g. a watchlist), without changing the selected one. */
  watch = (market: string, fn: (t: Tick) => void, onStatus: (s: FeedStatus) => void = () => {}) => this.feed.subscribe(market, fn, onStatus)
  /** watch(), but a market the feed does not carry (a stale saved id) gives nothing instead of throwing. */
  watchSafe = (market: string, fn: (t: Tick) => void): Unsubscribe => {
    try {
      return this.feed.subscribe(market, fn, () => {})
    } catch {
      return () => {}
    }
  }
  /**
   * The market start() will most likely select: the current one, else last visit's (basket first), else the first
   * warmed one. Lets a screen draw that market's chart and price before markets() answers (Phoenix: ~1.5 s).
   */
  expectedMarket = (): string => {
    if (this.s.market) return this.s.market.id
    try {
      const b = JSON.parse(this.storage?.get('basket') ?? '[]')
      if (Array.isArray(b) && typeof b[0] === 'string' && b[0]) return b[0]
    } catch {}
    return this.storage?.get('market') || WARM_MARKETS[0]
  }
  /** Recent prices for any market (a basket's other charts). */
  historyFor = (market: string, windowMs: number) => (this.feed.history ? this.feed.history(market, windowMs).catch(() => []) : Promise.resolve([]))
  /** Recent prices for the current market, when the feed can provide them. */
  history = (windowMs: number) => {
    const id = this.s.market?.id
    return id && this.feed.history ? this.feed.history(id, windowMs).catch(() => []) : Promise.resolve([])
  }

  // ── inputs ──
  selectMarket(id: string) {
    if (this.s.phase !== 'idle') return
    this.dropBasketFeeds()
    this.switchMarket(id, { basket: [id] })
  }

  /** Whether this venue can hold several markets at once (the venue says how many: paper, Phoenix, live Jupiter = 3). */
  get canBasket() {
    return (this.venue.maxLegs ?? 0) > 1
  }

  /**
   * Adds a market to the hold, or takes it out (at least one stays). Taking out the primary makes the next one
   * primary. On venues without baskets this is a plain market switch.
   */
  toggleMarket(id: string) {
    if (this.s.phase !== 'idle' || !this.s.markets.some((m) => m.id === id)) return
    if (!this.canBasket) return this.selectMarket(id)
    if (!this.s.basket.includes(id) && this.s.basket.length >= (this.venue.maxLegs ?? 1)) return
    const cur = this.s.basket.length ? this.s.basket : this.s.market ? [this.s.market.id] : []
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]
    if (!next.length) return
    if (next[0] !== this.s.market?.id) this.switchMarket(next[0], { basket: next })
    else (this.set({ basket: next }), this.storage?.set('basket', JSON.stringify(next)))
    this.syncBasketFeeds()
  }

  private savedBasket(markets: Market[]): string[] {
    if (!this.canBasket) return []
    try {
      const ids = JSON.parse(this.storage?.get('basket') ?? '[]')
      if (!Array.isArray(ids)) return []
      return [...new Set(ids.filter((x): x is string => typeof x === 'string' && markets.some((m) => m.id === x)))].slice(0, this.venue.maxLegs ?? 1)
    } catch {
      return []
    }
  }

  // last tick of every basket market other than the primary (the primary's is `last`)
  private ticksBy = new Map<string, Tick>()
  private basketFeeds = new Map<string, Unsubscribe>()
  private syncBasketFeeds() {
    const want = new Set(this.s.basket.slice(1))
    for (const [id, off] of this.basketFeeds) if (!want.has(id)) (off(), this.basketFeeds.delete(id), this.ticksBy.delete(id))
    for (const id of want) if (!this.basketFeeds.has(id)) this.basketFeeds.set(id, this.feed.subscribe(id, (t) => t.market === id && this.ticksBy.set(id, t), () => {}))
  }
  private dropBasketFeeds() {
    this.basketFeeds.forEach((off) => off())
    this.basketFeeds.clear()
    this.ticksBy.clear()
  }
  private tickFor(id: string) {
    return id === this.s.market?.id ? this.last : (this.ticksBy.get(id) ?? null)
  }
  private get isBasket() {
    return this.canBasket && this.s.basket.length > 1
  }

  /** Market switch + `extra` in ONE state update, so listeners never see the in-between (see adoptNext). */
  private switchMarket(id: string, extra: Partial<SessionState>): boolean {
    const market = this.s.markets.find((m) => m.id === id)
    if (!market) return false
    this.unsubFeed?.()
    this.last = null
    this.storage?.set('market', id)
    const basket = extra.basket ?? (this.s.basket.includes(id) ? this.s.basket : [id])
    this.storage?.set('basket', JSON.stringify(basket))
    this.set({ market, basket, feed: 'connecting', leverage: clamp(this.s.leverage, market.minLeverage, market.maxLeverage), stake: stakeFor(this.s.stake, market), result: null, notice: null, ...extra })
    this.unsubFeed = this.feed.subscribe(
      id,
      (t) => {
        if (t.market !== this.s.market?.id) return
        this.last = t
        this.tickListeners.forEach((fn) => fn(t))
      },
      (feed) => this.set({ feed }),
    )
    return true
  }

  setStake(stake: number) {
    if (!(stake > 0)) return
    this.storage?.set('stake', String(stake))
    this.set({ stake })
  }

  setLeverage(leverage: number) {
    const m = this.s.market
    if (!m) return
    leverage = clamp(Math.round(leverage), m.minLeverage, m.maxLeverage)
    this.storage?.set('leverage', String(leverage))
    this.set({ leverage })
  }

  /**
   * A position the venue found already open (live venue: opened before a reload, or in another tab). It is shown
   * as the open position, so a tap on its side (press + release) closes it. Waits until the screen is free.
   */
  adopt(p: Position) {
    if (this.s.position?.id === p.id || this.s.legs.some((q) => q.id === p.id) || this.adoptable.some((q) => q.id === p.id) || this.s.trades.some((t) => t.positionId === p.id)) return
    this.adoptable.push(p)
    this.adoptNext()
  }

  /**
   * The wallet changed (logout, another login): forget positions found for the previous one, including the one
   * on screen if it is just sitting open. A close already in flight finishes normally.
   */
  ownerChanged() {
    this.adoptable = []
    if (this.s.phase === 'open') this.set({ phase: 'idle', side: null, position: null, notice: null })
    this.queued = null
  }

  private adoptNext(): void {
    if (this.s.phase !== 'idle' || !this.s.markets.length) return
    // several positions found open (a basket before a reload): show them together as one basket hold, one leg per
    // market on the same side. Which basket they came from is not stored; same side is the grouping.
    // never one the screen already holds or already settled (the venue re-reports what it tracks on every poll)
    this.adoptable = this.adoptable.filter((p) => this.s.markets.some((m) => m.id === p.market) && !this.s.trades.some((t) => t.positionId === p.id) && !this.s.legs.some((q) => q.id === p.id))
    if (this.canBasket && this.adoptable.length > 1) {
      const side = this.adoptable[0].side
      const legs: Position[] = []
      for (const p of this.adoptable) if (p.side === side && !legs.some((q) => q.market === p.market)) legs.push(p)
      if (legs.length > 1) {
        this.adoptable = this.adoptable.filter((p) => !legs.includes(p))
        this.queued = null
        const open = { phase: 'open' as const, side, position: legs[0], legs, basket: legs.map((p) => p.market), result: null, notice: { text: 'Open, tap to close', side, at: Date.now() } }
        if (this.s.market?.id === legs[0].market) this.set(open)
        else this.switchMarket(legs[0].market, open)
        this.syncBasketFeeds()
        return
      }
    }
    for (let p = this.adoptable.shift(); p; p = this.adoptable.shift()) {
      if (!this.s.markets.some((m) => m.id === p!.market)) continue // a market this screen does not offer
      this.queued = null
      // ONE state update: market switch + open phase + position. Switching market first (selectMarket) notified
      // listeners while still idle, and one that adopted in that moment showed a second position mid-switch
      // (market SOL, position ETH, feed on ETH). Reentrant calls now see 'open' and wait their turn.
      const open = { phase: 'open' as const, side: p.side, position: p, result: null, notice: { text: 'Open, tap to close', side: p.side, at: Date.now() } }
      if (this.s.market?.id === p.market) this.set(open)
      else this.switchMarket(p.market, open)
      return
    }
  }

  /** Finger down on a side. */
  async press(side: Side) {
    const { market, phase, feed, stake, leverage, balance } = this.s
    if (phase === 'closing') return void (this.queued = side) // opens the moment the close lands, if still held
    if (!market || phase !== 'idle') return
    if (this.isBasket) return this.pressBasket(side)
    const tick = this.last
    if (feed !== 'live' || !tick) return this.refuse('Waiting for price…', side)
    if (balance !== null && stake > balance) return this.refuse(messageFor(new VenueError('INSUFFICIENT_BALANCE'), market, this.venue.kind, this.venue.currency), side)
    this.releaseRequested = false
    this.set({ phase: 'opening', side, position: null, result: null, notice: null })
    try {
      const position = await this.venue.open({ clientId: uid(), market: market.id, side, stakeUsd: stake, leverage, quotedPrice: tick.price, sentAt: Date.now() })
      if (this.s.phase !== 'opening') return // a forced close already resolved it
      // a recovery scan may have seen this very order land before open() answered: it is on screen now, not waiting
      this.adoptable = this.adoptable.filter((q) => q.id !== position.id)
      this.set({ phase: 'open', position })
      if (this.releaseRequested) await this.closeOpen()
    } catch (e) {
      this.set({ phase: 'idle', side: null })
      this.refuse(messageFor(e, market, this.venue.kind, this.venue.currency), side)
      this.adoptNext() // a position recovered while this order was opening shows now
    }
    this.refreshBalance()
  }

  /**
   * A basket hold: one leg per market, opened together, the stake split evenly. All or nothing: if any leg is
   * refused, the legs that did open close again at once and the hold reports the refusal.
   */
  private async pressBasket(side: Side) {
    const { stake, leverage, balance, basket } = this.s
    const markets = basket.map((id) => this.s.markets.find((m) => m.id === id)!).filter(Boolean)
    const ticks = markets.map((m) => this.tickFor(m.id))
    if (this.s.feed !== 'live' || ticks.some((t) => !t)) return this.refuse('Waiting for price…', side)
    const each = Math.floor((stake / markets.length) * 100) / 100
    const small = markets.find((m) => each < m.minStakeUsd)
    if (small) return this.refuse(`Min ${money(small.minStakeUsd * markets.length)} for ${markets.length}`, side)
    if (balance !== null && each * markets.length > balance) return this.refuse(messageFor(new VenueError('INSUFFICIENT_BALANCE'), this.s.market, this.venue.kind, this.venue.currency), side)
    this.releaseRequested = false
    this.set({ phase: 'opening', side, position: null, legs: [], result: null, notice: null })
    const reqs = markets.map((m, i) => ({ clientId: uid(), market: m.id, side, stakeUsd: each, leverage: clamp(leverage, m.minLeverage, m.maxLeverage), quotedPrice: ticks[i]!.price, sentAt: Date.now() }))
    // live venues build, sign and preflight every leg before any is sent (openMany throws if nothing went out);
    // paper opens them side by side
    let got: PromiseSettledResult<Position>[]
    try {
      got = this.venue.openMany ? await this.venue.openMany(reqs) : await Promise.allSettled(reqs.map((r) => this.venue.open(r)))
    } catch (e) {
      got = [{ status: 'rejected', reason: e }]
    }
    const legs = got.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
    const failed = got.find((r): r is PromiseRejectedResult => r.status === 'rejected')
    if (failed) {
      // all or nothing: never leave the user holding two of three legs they did not ask for. The legs that did land
      // close through the normal path, so a venue cooldown (Jupiter: 15 s) shows "Closes in …" instead of failing.
      this.refuse(messageFor(failed.reason, this.s.market, this.venue.kind, this.venue.currency), side)
      if (!legs.length) {
        this.set({ phase: 'idle', side: null, position: null, legs: [] })
        return void this.refreshBalance()
      }
      this.set({ phase: 'open', position: legs[0], legs })
      return this.closeLegs()
    }
    if (this.s.phase !== 'opening') return
    this.set({ phase: 'open', position: legs[0], legs })
    void this.refreshBalance()
    if (this.releaseRequested) await this.closeOpen()
  }

  /** Finger up (or lost: pointer cancel, tab hidden, blur). Safe to call in any phase. */
  release() {
    if (this.queued) return void (this.queued = null) // let go before the queued press could open
    if (this.s.phase === 'opening' || this.s.phase === 'open') this.releaseListeners.forEach((fn) => fn())
    if (this.s.phase === 'opening') this.releaseRequested = true
    else if (this.s.phase === 'open') void this.closeOpen()
  }

  /** Live P&L of the open position at the latest tick, net of fees. */
  livePnl(): number | null {
    if (this.s.legs.length) {
      let sum = 0
      for (const p of this.s.legs) {
        const t = this.tickFor(p.market), m = this.s.markets.find((x) => x.id === p.market)
        if (!t || !m) return null
        const px = p.side === 'long' ? (t.bid ?? t.price) : (t.ask ?? t.price)
        sum += this.venue.estimatePnl?.(p.id, px) ?? pnlUsd(m, p, px)
      }
      return sum
    }
    const { position: p } = this.s
    const t = this.last
    if (!p || !t) return null
    return this.pnlAt(p.side === 'long' ? (t.bid ?? t.price) : (t.ask ?? t.price))
  }

  /** P&L of the open position if it closed at `price`. Uses the venue's own settlement when it has one (chain). */
  pnlAt(price: number): number | null {
    const { position: p, market: m } = this.s
    if (!p || !m) return null
    return this.venue.estimatePnl?.(p.id, price) ?? pnlUsd(m, p, price)
  }

  private async closeOpen() {
    if (this.s.legs.length) return this.closeLegs()
    const { position: p, market: m } = this.s
    if (!p || !m) return
    this.set({ phase: 'closing' })
    // a timer may fire a millisecond early (Date.now() vs timer clocks): wait until the time has really passed, or the
    // venue refuses the close as too soon (CI caught it at 1199 of 1200 ms)
    for (let left = closableAt(p, m) - Date.now(); left > 0; left = closableAt(p, m) - Date.now()) await wait(left)
    const until = Date.now() + CLOSE_RETRY_MS
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await this.venue.close(p.id)
        this.onClosed(r)
        return
      } catch (e) {
        if (this.closeFailed(e, p, m, until, attempt)) return
        await wait(Math.min(4_000, 500 * 2 ** attempt))
        // resolved meanwhile (a forced close, another tab) or the user pressed to take over
        if (this.s.phase !== 'closing' || this.s.position?.id !== p.id) return
      }
    }
  }

  /** One failed close attempt. True when done (gone, or handed back to the user); false = retry. */
  private closeFailed(e: unknown, p: Position, m: Market, until: number, attempt: number): boolean {
    if (e instanceof VenueError && e.code === 'NOT_FOUND') {
      // liquidated while closing: the venue reports it as a forced close. If none came, never leave the screen
      // stuck in `closing` (every control locked, presses queued forever): the position is gone either way.
      if (this.s.phase === 'closing' && this.s.position?.id === p.id) {
        this.set({ phase: 'idle', side: null, position: null })
        this.refuse(messageFor(e, m, this.venue.kind, this.venue.currency), p.side)
        this.queued = null
        void this.refreshBalance()
        this.adoptNext()
      }
      return true
    }
    if (this.s.phase !== 'closing' || this.s.position?.id !== p.id) return true // resolved meanwhile
    if (!needsUser(e) && Date.now() < until) {
      console.warn(`[tick] close failed (attempt ${attempt + 1}), retrying`, e)
      this.set({ notice: { text: 'Close failed, retrying', side: p.side, at: Date.now() } })
      return false
    }
    // could not close: keep the position open, say why, and let the user try again
    console.warn('[tick] close failed', e)
    this.set({ phase: 'open' })
    this.refuse(closeMessageFor(e), p.side)
    return true
  }

  /** Closes every open leg together (after the slowest leg's minimum hold); a leg that fails stays open to retry. */
  private async closeLegs() {
    const legs = this.s.legs
    this.set({ phase: 'closing' })
    const at = Math.max(...legs.map((p) => closableAt(p, this.s.markets.find((m) => m.id === p.market)!)))
    for (let left = at - Date.now(); left > 0; left = at - Date.now()) await wait(left)
    // a release means close: legs that fail for a passing reason are retried (backing off) up to CLOSE_RETRY_MS
    const until = Date.now() + CLOSE_RETRY_MS
    for (let attempt = 0; ; attempt++) {
      const open = this.s.legs
      const got = await Promise.allSettled(open.map((p) => this.venue.close(p.id)))
      got.forEach((r, i) => {
        if (r.status === 'fulfilled') this.onClosed(r.value)
        else if (r.reason instanceof VenueError && r.reason.code === 'NOT_FOUND') this.dropLeg(open[i].id) // liquidated meanwhile
      })
      if (!this.s.legs.length || this.s.phase !== 'closing') return
      const failed = got.find((r): r is PromiseRejectedResult => r.status === 'rejected' && !(r.reason instanceof VenueError && r.reason.code === 'NOT_FOUND'))
      if (failed && !needsUser(failed.reason) && Date.now() < until) {
        console.warn(`[tick] close failed (attempt ${attempt + 1}), retrying`, failed.reason)
        this.set({ notice: { text: 'Close failed, retrying', side: legs[0].side, at: Date.now() } })
        await wait(Math.min(4_000, 500 * 2 ** attempt))
        if (this.s.phase !== 'closing') return
        continue
      }
      if (failed) console.warn('[tick] close failed', failed.reason)
      this.set({ phase: 'open', position: this.s.legs[0] })
      this.refuse(closeMessageFor(failed?.reason), legs[0].side)
      return
    }
  }

  // leg results of the hold now closing, summed into one result for the button when the last leg settles
  private legResults: CloseResult[] = []
  private dropLeg(id: string) {
    const legs = this.s.legs.filter((p) => p.id !== id)
    if (legs.length) return this.set({ legs, position: legs[0] })
    this.finishLegs()
  }
  private finishLegs() {
    const rs = this.legResults
    this.legResults = []
    const sum = rs.length ? { ...rs[0], positionId: `basket-${rs[0].positionId}`, stakeUsd: rs.reduce((a, r) => a + r.stakeUsd, 0), pnlUsd: rs.reduce((a, r) => a + r.pnlUsd, 0) } : null
    this.set({ phase: 'idle', side: null, position: null, legs: [], result: sum })
    void this.refreshBalance()
  }

  private onClosed(r: CloseResult) {
    if (this.s.legs.some((p) => p.id === r.positionId)) {
      if (this.settledHere(r.positionId)) return
      this.record(r)
      this.legResults.push(r)
      return this.dropLeg(r.positionId)
    }
    // one settlement per position: a second report (a liquidation poll racing the user's close) is ignored
    if (this.settledHere(r.positionId)) return
    // a recovered position still waiting its turn settled (liquidated): record it, drop it from the queue, and
    // leave the displayed position alone
    const waiting = this.adoptable.findIndex((q) => q.id === r.positionId)
    if (waiting >= 0) this.adoptable.splice(waiting, 1)
    // the position on screen settles the screen, even if a copy of it was also waiting in the queue
    if (waiting >= 0 && this.s.position?.id !== r.positionId) {
      this.record(r)
      void this.refreshBalance()
      return
    }
    if (this.s.position && this.s.position.id !== r.positionId) return
    this.set({ phase: 'idle', side: null, position: null, result: r })
    this.record(r)
    const q = this.queued
    this.queued = null
    // another position already open on the venue comes first; otherwise a queued press waits for the settled
    // balance, then opens
    if (this.adoptable.length) return void (this.adoptNext(), this.refreshBalance())
    void this.refreshBalance().then(() => {
      if (q && this.s.phase === 'idle') void this.press(q)
    })
  }

  /** Already settled by this app. A row imported from the venue's history (a sync can read a close that landed
   *  while it was still settling here) does not count: the close must still finish (record() claims that row). */
  private settledHere(id: string) {
    return this.s.trades.some((t) => t.positionId === id && t.source !== 'venue')
  }

  /** Adds a closed trade to the history (and storage). */
  private record(r: CloseResult) {
    // a history sync may have imported this very trade while its close was settling here: one row, not two. The
    // imported row has the venue's numbers; it takes this close's id so any later report of it dedupes too.
    const i = matchTrade(this.s.trades, r, (t) => t.source === 'venue')
    if (i >= 0 && (r.venueRef != null || this.s.trades[i].source === 'venue')) {
      const t = this.s.trades[i]
      const trades = [...this.s.trades]
      trades[i] = { ...t, positionId: r.positionId, source: undefined, stakeUsd: t.stakeUsd > 0 ? t.stakeUsd : r.stakeUsd, leverage: t.leverage > 0 ? t.leverage : r.leverage }
      this.set({ trades })
    } else this.set({ trades: [r, ...this.s.trades].slice(0, 100) })
    this.saveTrades()
    this.syncSoon()
  }

  private syncTimers: ReturnType<typeof setTimeout>[] = []
  /**
   * A live close is shown the moment it lands, with an estimated P&L; the venue's own record (Phoenix's position
   * history) arrives seconds to minutes later. Re-sync then, so the list shows the venue's exact numbers.
   */
  private syncSoon() {
    if (!this.venue.tradeHistory) return
    this.syncTimers.forEach(clearTimeout)
    this.syncTimers = [8_000, 30_000, 90_000].map((ms) => setTimeout(() => void this.syncTrades(), ms))
  }

  private saveTrades() {
    const k = this.tradesKey()
    if (k) this.storage?.set(k, JSON.stringify(this.s.trades))
  }

  private refuse(text: string, side: Side | null) {
    this.set({ notice: { text, side, at: Date.now() } })
  }

  /** Re-read the balance now (e.g. a wallet connected after start, or funds arrived). */
  refresh() {
    this.wake?.() // still loading: retry now rather than at the end of the backoff
    this.set({ trades: this.savedTrades() }) // the account may have changed (wallet connected): show its history
    void this.syncTrades()
    return this.refreshBalance()
  }

  private historySeq = 0
  /**
   * Brings the trades list in line with the venue's own records (Phoenix: its closed positions). The local list shows
   * at once; this corrects it, adds trades made elsewhere, and saves the result. A failed read changes nothing.
   */
  async syncTrades(): Promise<void> {
    if (!this.venue.tradeHistory) return
    const key = this.tradesKey()
    if (!key) return
    const seq = ++this.historySeq
    // still the answer this list asked for: no newer sync, same wallet
    const current = () => seq === this.historySeq && key === this.tradesKey() && !this.disposed
    const apply = (h: VenueHistory) => {
      this.set({ trades: mergeTrades(this.s.trades, h, Date.now()) })
      this.saveTrades()
    }
    let h: VenueHistory | null
    try {
      // what the list already has (by the venue's id): a venue that reads trades one by one (Jupiter, from the chain) skips them
      // only rows with the venue's own numbers: a close settled here (Jupiter: the wallet's balance change, which
      // misses profit queued for later) is read once to correct it
      // each trade the venue reads shows at once (a partial history removes nothing); the full answer settles the rest
      h = await this.venue.tradeHistory(
        new Set(this.s.trades.filter((t) => t.checked).map((t) => t.venueRef ?? t.positionId)),
        (part) => void (current() && apply(part)),
      )
    } catch (e) {
      return void console.warn('[tick] trade history did not load', e)
    }
    // a newer sync started, or the wallet changed while reading: this answer is for another list
    if (!h || !current()) return
    apply(h)
  }

  /** Closed trades survive a reload (the list is the user's record of what happened, real money on live venues). */
  private savedTrades(): CloseResult[] {
    const k = this.tradesKey()
    if (!k || !this.storage) return []
    try {
      const v = JSON.parse(this.storage.get(k) ?? '[]')
      return Array.isArray(v) ? v.slice(0, 100) : []
    } catch {
      return []
    }
  }

  private balanceSeq = 0
  private async refreshBalance() {
    const seq = ++this.balanceSeq
    try {
      const balance = await this.venue.balance()
      // reads can overlap (wallet switched mid-read): only the latest one may land
      if (seq === this.balanceSeq) this.set({ balance })
    } catch {}
  }

  private set(p: Partial<SessionState>) {
    this.s = { ...this.s, ...p }
    this.listeners.forEach((fn) => fn())
  }
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

/** A saved stake brought into a market's range. Below the minimum it snaps up to $10 (the smallest preset) when
 * that fits, rather than to an odd minimum like $5.10. */
export function stakeFor(stake: number, m: Pick<Market, 'minStakeUsd' | 'maxStakeUsd'>): number {
  if (!(stake >= m.minStakeUsd)) return Math.min(m.maxStakeUsd, Math.max(m.minStakeUsd, 10))
  return Math.min(stake, m.maxStakeUsd)
}

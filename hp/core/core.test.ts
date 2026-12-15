// node --test (no deps). Run: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BAR_COUNT, indexFor, leverageAt, liquidationPrice, majorStops, pnlUsd, sizeFor, stepIndex } from './math.ts'
import { splitPrice, signedUsd } from './format.ts'
import { DEVNET_MARKETS } from './markets.ts'
import { PaperVenue } from './venue/paper.ts'
import { TradeSession } from './session.ts'
import type { FeedStatus, PriceFeed, Tick } from './types.ts'

const m = DEVNET_MARKETS[0]

test('liquidation price: equity equals maintenance there', () => {
  for (const side of ['long', 'short'] as const)
    for (const lev of [2, 40, 100, 500]) {
      const entry = 51243.87, stake = 25
      const size = sizeFor(stake, lev, entry)
      const fee = (size * entry * m.takerFeeBps) / 1e4
      const liq = liquidationPrice(m, side, stake, lev, entry, size, fee)
      const s = side === 'long' ? 1 : -1
      const equity = stake - fee + s * (liq - entry) * size
      const maint = ((size * liq) / lev) * m.maintenanceRatio
      assert.ok(Math.abs(equity - maint) < 1e-9, `${side} ${lev}x`)
      assert.ok(side === 'long' ? liq < entry : liq > entry)
    }
})

test('pnl: fees on both sides, loss capped at stake', () => {
  const p = { side: 'long' as const, size: 0.01, entryPrice: 50000, openFeeUsd: 0.025, stakeUsd: 10 }
  assert.ok(Math.abs(pnlUsd(m, p, 50100) - (1 - 0.025 - 0.02505)) < 1e-9)
  assert.equal(pnlUsd(m, p, 1), -10)
})

test('leverage scale: 11 increasing stops, ends exact, round trip', () => {
  // the on-chain program accepts only 500–1000×: round linear stops, strictly increasing
  assert.deepEqual(majorStops(500, 1000), [500, 550, 600, 650, 700, 750, 800, 850, 900, 950, 1000])
  assert.deepEqual(majorStops(1, 40), [1, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40]) // Phoenix
  const narrow = majorStops(2, 5)
  for (let k = 1; k < narrow.length; k++) assert.ok(narrow[k] > narrow[k - 1])
  const stops = majorStops(1, 500)
  assert.equal(stops.length, 11)
  assert.equal(stops[0], 1)
  assert.equal(stops[10], 500)
  for (let i = 1; i < stops.length; i++) assert.ok(stops[i] > stops[i - 1])
  assert.equal(leverageAt(BAR_COUNT - 1, stops), 500)
  for (const lev of stops) assert.equal(leverageAt(indexFor(lev, stops), stops), lev)
})

test('leverage keys: one step always changes the leverage, even when bars outnumber whole values', () => {
  const press = (min: number, max: number, from: number, bars: number, n = 8) => {
    const stops = majorStops(min, max)
    const out = [from]
    for (let k = 0; k < n; k++) out.push(leverageAt(stepIndex(out.at(-1)!, stops, bars), stops))
    return out
  }
  // Phoenix 1–40×: 71 bars, 40 values; ] used to stay at 1×
  const up = press(1, 40, 1, 1)
  for (let k = 1; k < up.length; k++) assert.ok(up[k] > up[k - 1], `] ${up.join(' ')}`)
  const down = press(1, 40, 40, -1)
  for (let k = 1; k < down.length; k++) assert.ok(down[k] < down[k - 1], `[ ${down.join(' ')}`)
  // the ends stay put
  assert.deepEqual(press(1, 40, 40, 1, 2), [40, 40, 40])
  assert.deepEqual(press(1, 40, 1, -1, 2), [1, 1, 1])
  // { } one major still moves a major
  assert.deepEqual(press(1, 40, 1, 7, 2), [1, 4, 8])
  // Jupiter 500–1000× is unchanged
  assert.deepEqual(press(500, 1000, 500, 1, 3), [500, 507, 514, 521])
})

test('format', () => {
  assert.deepEqual(splitPrice(51243.871), { whole: '$51,243', cents: '87' })
  assert.equal(signedUsd(-0.8), '−$0.80')
  assert.equal(signedUsd(1.239), '+$1.24')
  assert.equal(signedUsd(-0.004), '$0.00')
})

// A feed we drive by hand.
class HandFeed implements PriceFeed {
  ticks = new Set<(t: Tick) => void>()
  last: Tick | null = null
  subscribe(_m: string, onTick: (t: Tick) => void, onStatus: (s: FeedStatus) => void) {
    this.ticks.add(onTick)
    onStatus('live')
    if (this.last) onTick(this.last) // like the real feeds: replay the latest tick
    return () => void this.ticks.delete(onTick)
  }
  push(price: number) {
    const now = Date.now()
    this.last = { market: 'BTC', price, bid: price, ask: price, time: now, received: now }
    this.ticks.forEach((f) => f({ market: 'BTC', price, bid: price, ask: price, time: now, received: now }))
  }
}
const until = async (f: () => boolean, ms = 2000) => {
  const t0 = Date.now()
  while (!f()) {
    if (Date.now() - t0 > ms) throw new Error('timeout')
    await new Promise((r) => setTimeout(r, 5))
  }
}

test('session: hold → open → release → idle with result', async () => {
  const feed = new HandFeed()
  const venue = new PaperVenue({ feed, latencyMs: [5, 10] })
  const s = new TradeSession({ venue, feed })
  await s.start()
  feed.push(50000)
  s.setStake(10)
  s.setLeverage(100)
  void s.press('long')
  assert.equal(s.getState().phase, 'opening')
  await until(() => s.getState().phase === 'open')
  feed.push(50050)
  s.release()
  await until(() => s.getState().phase === 'idle')
  const r = s.getState().result!
  assert.equal(r.reason, 'user')
  assert.ok(r.pnlUsd > 0)
  assert.ok(Math.abs(s.getState().balance! - (1000 + r.pnlUsd)) < 1e-6)
  s.dispose()
})

test('session: release while opening closes right after the fill', async () => {
  const feed = new HandFeed()
  const venue = new PaperVenue({ feed, latencyMs: [20, 30] })
  const s = new TradeSession({ venue, feed })
  await s.start()
  feed.push(50000)
  void s.press('short')
  s.release()
  await until(() => s.getState().phase === 'idle' && !!s.getState().result)
  assert.equal(s.getState().position, null)
  s.dispose()
})

test('session: liquidation loses exactly the stake', async () => {
  const feed = new HandFeed()
  const venue = new PaperVenue({ feed, latencyMs: [5, 10] })
  const s = new TradeSession({ venue, feed })
  await s.start()
  feed.push(50000)
  s.setStake(10)
  s.setLeverage(500)
  void s.press('long')
  await until(() => s.getState().phase === 'open')
  feed.push(49900) // −0.2% at 500x
  await until(() => s.getState().phase === 'idle')
  assert.equal(s.getState().result!.reason, 'liquidated')
  assert.equal(s.getState().result!.pnlUsd, -10)
  assert.ok(Math.abs(s.getState().balance! - 990) < 1e-6)
  s.dispose()
})

test('session: refuses on low balance without opening', async () => {
  const feed = new HandFeed()
  const venue = new PaperVenue({ feed, startBalance: 5 })
  const s = new TradeSession({ venue, feed })
  await s.start()
  feed.push(50000)
  s.setStake(10)
  await s.press('long')
  assert.equal(s.getState().phase, 'idle')
  assert.equal(s.getState().notice?.text, 'Not enough balance')
  s.dispose()
})

test('session: a press during a landing close opens right after it', async () => {
  const feed = new HandFeed()
  const venue = new PaperVenue({ feed, latencyMs: [30, 40] })
  const s = new TradeSession({ venue, feed })
  await s.start()
  feed.push(50000)
  void s.press('long')
  await until(() => s.getState().phase === 'open')
  s.release()
  assert.equal(s.getState().phase, 'closing')
  void s.press('short') // finger already down on the other side
  await until(() => s.getState().phase === 'open' && s.getState().side === 'short')
  s.release()
  await until(() => s.getState().phase === 'idle')
  assert.equal(s.getState().trades.length, 2)
  s.dispose()
})

test('session: a queued press released before the close lands does not open', async () => {
  const feed = new HandFeed()
  const venue = new PaperVenue({ feed, latencyMs: [30, 40] })
  const s = new TradeSession({ venue, feed })
  await s.start()
  feed.push(50000)
  void s.press('long')
  await until(() => s.getState().phase === 'open')
  s.release()
  void s.press('long')
  s.release()
  await until(() => s.getState().phase === 'idle')
  await new Promise((r) => setTimeout(r, 120))
  assert.equal(s.getState().phase, 'idle')
  assert.equal(s.getState().trades.length, 1)
  s.dispose()
})

/** A paper venue whose markets()/balance() we script, to test start-up loading. */
function scripted(feed: PriceFeed, o: { markets?: () => Promise<import('./types.ts').Market[]>; balance?: () => Promise<number> }) {
  const v = new PaperVenue({ feed })
  if (o.markets) v.markets = o.markets
  if (o.balance) v.balance = o.balance
  return v
}

test('session: start retries a failed or empty markets load, shows an error meanwhile, then recovers', async () => {
  const feed = new HandFeed()
  let calls = 0
  const real = new PaperVenue({ feed })
  const venue = scripted(feed, {
    markets: async () => {
      calls++
      if (calls === 1) throw new Error('HTTP 429')
      if (calls === 2) return [] // no priced markets must not crash on markets[0]
      return real.markets()
    },
  })
  const s = new TradeSession({ venue, feed, retryMs: 10 })
  const started = s.start()
  await until(() => s.getState().loadError != null)
  await started
  assert.equal(calls, 3)
  assert.equal(s.getState().loadError, null)
  assert.ok(s.getState().markets.length > 0)
  assert.equal(s.getState().market?.id, s.getState().markets[0].id)
  s.dispose()
})

test('session: a failed balance read at start is retried too', async () => {
  const feed = new HandFeed()
  let n = 0
  const venue = scripted(feed, { balance: async () => (++n < 3 ? Promise.reject(new Error('503')) : 42) })
  const s = new TradeSession({ venue, feed, retryMs: 10 })
  await s.start()
  assert.equal(s.getState().balance, 42)
  s.dispose()
})

test('session: start never overwrites a newer balance read (login lands while markets load)', async () => {
  const feed = new HandFeed()
  let owner: string | null = null
  const real = new PaperVenue({ feed })
  const venue = scripted(feed, {
    markets: async () => (await new Promise((r) => setTimeout(r, 60)), real.markets()), // slow RPC / cold proxy
    balance: async () => (owner ? 42 : 0), // logged out: 0 at once
  })
  const s = new TradeSession({ venue, feed })
  const started = s.start()
  await new Promise((r) => setTimeout(r, 10))
  owner = 'wallet' // Privy restores the session: onOwner → refresh()
  await s.refresh()
  assert.equal(s.getState().balance, 42)
  await started
  assert.equal(s.getState().balance, 42)
  s.dispose()
})

test('session: a release inside the minimum hold closes only after it plus a 1 s margin (floored on-chain seconds)', async () => {
  const { MIN_HOLD_MARGIN_MS } = await import('./session.ts')
  const feed = new HandFeed()
  const base = (await new PaperVenue({ feed }).markets())[0]
  const market = { ...base, minHoldMs: 200 }
  const openedAt = Math.floor(Date.now() / 1000) * 1000 // the chain's updateTime, floored to the second
  let closedAt = 0
  const venue = scripted(feed, { markets: async () => [market] })
  venue.open = async (r) => ({ id: 'p', clientId: r.clientId, market: r.market, side: r.side, stakeUsd: r.stakeUsd, leverage: r.leverage, size: 1, entryPrice: 50000, liquidationPrice: 1, openFeeUsd: 0, openedAt })
  venue.close = async () => ((closedAt = Date.now()), { positionId: 'p', market: market.id, side: 'long', stakeUsd: 10, leverage: 2, entryPrice: 50000, exitPrice: 50000, pnlUsd: 0, closedAt, heldMs: closedAt - openedAt, reason: 'user' })
  const s = new TradeSession({ venue, feed })
  await s.start()
  feed.push(50000)
  s.setStake(10)
  await s.press('long')
  s.release()
  assert.equal(s.getState().phase, 'closing')
  await until(() => s.getState().phase === 'idle', 3000)
  assert.ok(closedAt >= openedAt + market.minHoldMs + MIN_HOLD_MARGIN_MS, `closed ${closedAt - openedAt} ms after the on-chain open`)
  s.dispose()
})

// A feed per market, driven by hand (basket holds watch several at once).
class MultiFeed implements PriceFeed {
  subs = new Map<string, Set<(t: Tick) => void>>()
  last = new Map<string, Tick>()
  subscribe(m: string, onTick: (t: Tick) => void, onStatus: (s: FeedStatus) => void) {
    const set = this.subs.get(m) ?? new Set()
    this.subs.set(m, set)
    set.add(onTick)
    onStatus('live')
    const l = this.last.get(m)
    if (l) onTick(l)
    return () => void set.delete(onTick)
  }
  push(market: string, price: number) {
    const now = Date.now()
    const t = { market, price, bid: price, ask: price, time: now, received: now }
    this.last.set(market, t)
    this.subs.get(market)?.forEach((f) => f(t))
  }
}

test('basket: toggle markets, hold opens one leg each with the stake split, release closes all', async () => {
  const feed = new MultiFeed()
  const venue = new PaperVenue({ feed, latencyMs: [5, 10] })
  const s = new TradeSession({ venue, feed })
  await s.start()
  const ids = s.getState().markets.map((x) => x.id)
  assert.ok(ids.length >= 3)
  for (const id of ids) feed.push(id, 1000)
  s.selectMarket(ids[0])
  s.toggleMarket(ids[1])
  s.toggleMarket(ids[2])
  assert.deepEqual(s.getState().basket, ids.slice(0, 3))
  s.setStake(30)
  s.setLeverage(10)
  void s.press('long')
  await until(() => s.getState().phase === 'open')
  const legs = s.getState().legs
  assert.equal(legs.length, 3)
  assert.deepEqual(legs.map((p) => p.stakeUsd), [10, 10, 10])
  assert.deepEqual(new Set(legs.map((p) => p.market)), new Set(ids.slice(0, 3)))
  for (const id of ids.slice(0, 3)) feed.push(id, 1010)
  assert.ok(s.livePnl()! > 0)
  s.release()
  await until(() => s.getState().phase === 'idle')
  const st = s.getState()
  assert.equal(st.legs.length, 0)
  assert.equal(st.trades.length, 3)
  assert.ok(Math.abs(st.result!.pnlUsd - st.trades.reduce((a, r) => a + r.pnlUsd, 0)) < 1e-9)
  assert.ok(Math.abs(st.balance! - (1000 + st.result!.pnlUsd)) < 1e-6)
  // taking the primary out makes the next one primary; the last one cannot be taken out
  s.toggleMarket(ids[0])
  assert.equal(s.getState().market!.id, ids[1])
  s.toggleMarket(ids[1])
  s.toggleMarket(ids[2])
  assert.deepEqual(s.getState().basket, [ids[2]])
  s.dispose()
})

test('basket: a refused leg rolls the others back (all or nothing)', async () => {
  const feed = new MultiFeed()
  const venue = new PaperVenue({ feed, latencyMs: [5, 10], maxQuoteDrift: 0.001 })
  const s = new TradeSession({ venue, feed })
  await s.start()
  const ids = s.getState().markets.map((x) => x.id)
  for (const id of ids) feed.push(id, 1000)
  s.selectMarket(ids[0])
  s.toggleMarket(ids[1])
  s.setStake(20)
  s.setLeverage(10)
  void s.press('short')
  feed.push(ids[1], 1100) // moves past the drift limit while the order is in flight
  await until(() => s.getState().phase === 'idle' && !!s.getState().notice)
  await until(() => venue['positions'].size === 0)
  assert.equal(s.getState().legs.length, 0)
  s.dispose()
})

test('basket: several recovered positions on one side show as one basket hold', async () => {
  const feed = new MultiFeed()
  const venue = new PaperVenue({ feed, latencyMs: [5, 10] })
  const s = new TradeSession({ venue, feed })
  await s.start()
  const ids = s.getState().markets.map((x) => x.id)
  for (const id of ids) feed.push(id, 1000)
  const a = await venue.open({ clientId: 'a', market: ids[0], side: 'long', stakeUsd: 10, leverage: 10, quotedPrice: 1000, sentAt: Date.now() })
  const b = await venue.open({ clientId: 'b', market: ids[1], side: 'long', stakeUsd: 10, leverage: 10, quotedPrice: 1000, sentAt: Date.now() })
  s.ownerChanged()
  s['adoptable'].push(a, b)
  s['adoptNext']()
  const st = s.getState()
  assert.equal(st.phase, 'open')
  assert.deepEqual(st.legs.map((p) => p.id), [a.id, b.id])
  assert.deepEqual(st.basket, [ids[0], ids[1]])
  s.release()
  await until(() => s.getState().phase === 'idle')
  assert.equal(s.getState().trades.length, 2)
  s.dispose()
})

test('basket: the open markets survive a reload (saved per storage), unknown ids dropped', async () => {
  const mem = new Map<string, string>()
  const storage = { get: (k: string) => mem.get(k) ?? null, set: (k: string, v: string) => void mem.set(k, v) }
  const feed = new MultiFeed()
  const a = new TradeSession({ venue: new PaperVenue({ feed, latencyMs: [5, 10] }), feed, storage })
  await a.start()
  const ids = a.getState().markets.map((x) => x.id)
  a.selectMarket(ids[0])
  a.toggleMarket(ids[1])
  assert.deepEqual(a.getState().basket, ids.slice(0, 2))
  a.dispose()
  const b = new TradeSession({ venue: new PaperVenue({ feed, latencyMs: [5, 10] }), feed, storage })
  await b.start()
  assert.deepEqual(b.getState().basket, ids.slice(0, 2))
  assert.equal(b.getState().market?.id, ids[0])
  b.toggleMarket(ids[0]) // closing the primary: the next one leads, and that is what comes back
  const c = new TradeSession({ venue: new PaperVenue({ feed, latencyMs: [5, 10] }), feed, storage })
  await c.start()
  assert.deepEqual(c.getState().basket, [ids[1]])
  mem.set('basket', JSON.stringify(['NOPE', ids[2], ids[2]]))
  const d = new TradeSession({ venue: new PaperVenue({ feed, latencyMs: [5, 10] }), feed, storage })
  await d.start()
  assert.deepEqual(d.getState().basket, [ids[2]])
})

test('trades: "Txn" opens the close transaction, else a Jupiter position account; Phoenix ids get none', async () => {
  const { txnHref } = await import('./format.ts')
  const t = { positionId: 'x', market: 'BTC', side: 'long', stakeUsd: 5, leverage: 2, entryPrice: 1, exitPrice: 1, pnlUsd: 0, closedAt: 0, heldMs: 0, reason: 'user' } as const
  assert.equal(txnHref({ ...t, closeTx: 'sig1', venueRef: 'pos-1-54' }), 'https://solscan.io/tx/sig1')
  assert.equal(txnHref({ ...t, reason: 'liquidated', venueRef: '9Su1o6x7fxgD9LZPFXJ2kB9RLc7gUAwoXM5EmXv2mvBq' }), 'https://solscan.io/account/9Su1o6x7fxgD9LZPFXJ2kB9RLc7gUAwoXM5EmXv2mvBq')
  assert.equal(txnHref({ ...t, venueRef: '2-478588094-175-8' }), null)
  assert.equal(txnHref(t), null)
})

test('paper basket: one closed market refuses the whole basket before any leg opens', async () => {
  const feed = new HandFeed()
  const venue = new PaperVenue({ feed, latencyMs: [5, 10], canOpen: (id) => (id === 'ETH' ? 'Opens Sun 8 PM ET' : null) })
  feed.push(50000)
  const req = (market: string) => ({ clientId: market, market, side: 'long' as const, stakeUsd: 10, leverage: 5, quotedPrice: 50000, sentAt: Date.now() })
  await assert.rejects(venue.openMany([req('BTC'), req('ETH')]), /Opens Sun 8 PM ET/)
  assert.equal(await venue.balance(), 1000)
  const [btc] = await venue.openMany([req('BTC')])
  assert.equal(btc.status, 'fulfilled')
})

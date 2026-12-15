// One trading session for the app: Phoenix's live mark price, and (Demo) a paper venue with $1,000 that fills at
// that price with Phoenix's own leverage caps, fees and market hours.
import { TradeSession } from '../core/session.ts'
import { PaperVenue, type KeyValue } from '../core/venue/paper.ts'
import { PhoenixWsFeed } from '../core/feeds-phoenix-ws.ts'
import { closedReason, phoenixMarkets } from './catalog.ts'

/** In-memory storage (the session and paper venue keep balance, stake and trades here for the app's lifetime). */
export const memoryStore = (): KeyValue => {
  const m = new Map<string, string>()
  return { get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v) }
}

export function createDemoSession(store: KeyValue = memoryStore()) {
  const feed = new PhoenixWsFeed({ intervalMs: 250 })
  const venue = new PaperVenue({ feed, storage: store, markets: phoenixMarkets, canOpen: closedReason, latencyMs: [250, 450] })
  const session = new TradeSession({ venue, feed, storage: store, defaults: { stake: 10, leverage: 10 } })
  return { session, feed, venue }
}

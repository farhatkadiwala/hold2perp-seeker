// Phoenix's market list (names, leverage caps, logos, asset class, trading calendar), read once, retried until it
// lands, with the hours of each stock (pre-market, regular, after-hours, overnight, closed). Same rules as the web app
// (tick src/app/stocks.ts): a stock is never tradable on a guess before its calendar has loaded.
import { CRYPTO, STOCKS, hoursFor, loadCalendar, loadCatalog, type Catalog, type MarketInfo } from '../core/phoenixCatalog.ts'
import type { Calendar, Hours } from '../core/hours.ts'
import type { Market } from '../core/types.ts'

let catalog: Catalog | null = null
let pending: Promise<Catalog> | null = null
let retryIn = 1000
const cals = new Map<string, Calendar | null>()
const listeners = new Set<() => void>()

export const onCatalog = (f: () => void) => (listeners.add(f), () => void listeners.delete(f))
export const catalogReady = () => catalog != null

export function phoenixMarkets(): Promise<Market[]> {
  pending ??= (async () => {
    const c = await loadCatalog()
    for (const i of Object.values(c.info)) if (i.calendarUri && !cals.has(i.calendarUri)) cals.set(i.calendarUri, await loadCalendar(i.calendarUri))
    catalog = c
    listeners.forEach((f) => f())
    return c
  })().catch((e) => {
    pending = null
    retryIn = Math.min(retryIn * 2, 30_000)
    setTimeout(() => void phoenixMarkets().catch(() => {}), retryIn)
    throw e
  })
  return pending.then((c) => c.markets)
}

export const infoFor = (id: string): MarketInfo | undefined => catalog?.info[id]
export const isStock = (id: string) => (infoFor(id)?.cls ? infoFor(id)!.cls === 'stocks' : (STOCKS as readonly string[]).includes(id))
export const ALL = [...CRYPTO, ...STOCKS] as string[]

export function hoursOf(id: string, now = Date.now()): Hours {
  const i = infoFor(id)
  return hoursFor(i, i?.calendarUri ? (cals.get(i.calendarUri) ?? null) : null, now)
}

const SESSION: Record<string, string> = { pre: 'Pre-market', regular: 'Market open', after: 'After hours', overnight: 'Overnight', closed: 'Closed' }
export const sessionLabel = (id: string) => (isStock(id) ? SESSION[hoursOf(id).session] ?? '' : '24/7')

/** Why a hold can't open now, or null. Used as the paper venue's canOpen, so demo follows the real hours too. */
export function closedReason(id: string): string | null {
  if (!catalog && isStock(id)) return 'Checking hours…'
  const h = hoursOf(id)
  if (h.open) return null
  if (!h.next) return 'Market closed'
  const d = new Date(h.next)
  return `Opens ${d.toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })} ET`
}

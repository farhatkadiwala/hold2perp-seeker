import { useEffect, useState, useSyncExternalStore } from 'react'
import type { TradeSession } from '../core/session.ts'
import { CG_ID, markets as cgMarkets, trending as cgTrending, chart24h, type CgMarket, type CgTrending } from '../lib/coingecko.ts'
import { onCatalog } from './catalog.ts'
import AsyncStorage from '@react-native-async-storage/async-storage'

export const useSession = (s: TradeSession) => useSyncExternalStore(s.subscribe, s.getState)

/** Re-render when Phoenix's catalog lands, and every 15 s (market sessions change on the minute). */
export function useClock(ms = 15_000) {
  const [, set] = useState(0)
  useEffect(() => {
    const off = onCatalog(() => set((n) => n + 1))
    const t = setInterval(() => set((n) => n + 1), ms)
    return () => (off(), clearInterval(t))
  }, [ms])
}

/** CoinGecko spot data for every Phoenix market, keyed by Phoenix symbol. One shared store for every screen: one read a
 * minute (15 s after a failure), the last good copy kept on the phone so a cold start shows it at once. */
type CgState = { data: Record<string, CgMarket>; error: string | null; at: number }
const CG_KEY = 'hp.cg.markets.v1'
let cg: CgState = { data: {}, error: null, at: 0 }
const cgSubs = new Set<() => void>()
let cgTimer: ReturnType<typeof setTimeout> | null = null
const cgSet = (n: Partial<CgState>) => ((cg = { ...cg, ...n }), cgSubs.forEach((f) => f()))
const bySym = Object.fromEntries(Object.entries(CG_ID).map(([sym, id]) => [id, sym]))

let cgBusy = false
async function cgLoad() {
  cgTimer = null
  cgBusy = true
  let next = 60_000
  try {
    const rows = await cgMarkets(Object.values(CG_ID))
    const out: Record<string, CgMarket> = {}
    for (const r of rows) if (bySym[r.id]) out[bySym[r.id]] = r
    cgSet({ data: out, error: null, at: Date.now() })
    void AsyncStorage.setItem(CG_KEY, JSON.stringify(cg)).catch(() => {})
  } catch (e) {
    cgSet({ error: String((e as Error)?.message ?? e) })
    next = 15_000
  }
  cgBusy = false
  if (cgSubs.size) cgTimer = setTimeout(cgLoad, next)
}
let cgBooted = false
function cgSubscribe(f: () => void) {
  cgSubs.add(f)
  if (!cgBooted) {
    cgBooted = true
    void AsyncStorage.getItem(CG_KEY)
      .then((raw) => {
        const saved = raw ? (JSON.parse(raw) as CgState) : null
        if (saved && !cg.at) cgSet({ data: saved.data, at: saved.at })
      })
      .catch(() => {})
  }
  if (!cgTimer && !cgBusy) void cgLoad()
  return () => {
    cgSubs.delete(f)
    if (!cgSubs.size && cgTimer) (clearTimeout(cgTimer), (cgTimer = null))
  }
}
export const useCgMarkets = () => useSyncExternalStore(cgSubscribe, () => cg)

/** CoinGecko's trending coins; refreshed every 5 minutes. */
export function useTrending() {
  const [list, setList] = useState<CgTrending[] | null>(null)
  useEffect(() => {
    let live = true
    const go = () => cgTrending().then((x) => live && setList(x)).catch(() => {})
    void go()
    const t = setInterval(go, 300_000)
    return () => ((live = false), clearInterval(t))
  }, [])
  return list
}

/** A coin's last 24 h from CoinGecko (the trade screen's backdrop chart). */
export function useChart24h(cgId: string | undefined) {
  const [pts, setPts] = useState<{ time: number; price: number }[] | null>(null)
  useEffect(() => {
    if (!cgId) return
    let live = true
    setPts(null)
    chart24h(cgId).then((x) => live && setPts(x)).catch(() => live && setPts([]))
    return () => void (live = false)
  }, [cgId])
  return pts
}

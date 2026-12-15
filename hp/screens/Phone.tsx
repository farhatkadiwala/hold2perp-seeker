// The phone screen, from hold2perp.com's mobile view (tick-stocks src/app/TradeScreen.tsx): a header (market pill left,
// wallet key right), the hero (market name, big price, CoinGecko's 24 h move), the live dot chart with CoinGecko's credit
// as a watermark, and one card at the bottom holding the order: leverage fader, stake with the demo balance, hold keys.
import { useEffect, useMemo, useRef, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import * as Haptics from 'expo-haptics'
import type { TradeSession } from '../core/session.ts'
import { ALL, closedReason, hoursOf, isStock, sessionLabel } from '../state/catalog.ts'
import { useCgMarkets, useClock, useSession, useTrending } from '../state/hooks.ts'
import { C, F, R, SH } from '../state/theme.ts'
import { BigPrice, Ground, HoldBank, Keycap, LeverageFader, StakePicker, signedUsd, usd2, type KeyView } from '../ui/kit.tsx'
import { LiveChart, type Pt } from '../ui/LiveChart.tsx'
import { MarketPill, MarketSheet, type SheetTab } from '../ui/MarketSheet.tsx'

const STAKES = [5, 10, 25, 50]

type Wallet = { label: string; busy: boolean; error: string | null; onPress: () => void }

export function Phone({ session, marks, wallet }: { session: TradeSession; marks: Record<string, number>; wallet: Wallet }) {
  useClock(30_000)
  const inset = useSafeAreaInsets()
  const s = useSession(session)
  const { data: cg } = useCgMarkets()
  const trending = useTrending()
  const id = s.market?.id ?? session.expectedMarket()
  const g = cg[id]
  const idle = s.phase === 'idle'

  // the current market's ticks: a 35 s buffer for the chart and the 30 s move; direction of each tick for the pulse
  const [pts, setPts] = useState<Pt[]>([])
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    setPts([])
    // the window before this screen opened: Phoenix's history (fills + 1-minute mark candles, as the web chart reads it),
    // merged under the live marks that arrive meanwhile
    let alive = true
    void session.historyFor(id, 35_000).then((h) => {
      if (!alive || !h.length) return
      setPts((live) => {
        const first = live[0]?.t ?? Infinity
        return [...h.filter((x) => x.time < first).map((x) => ({ t: x.time, p: x.price })), ...live]
      })
    })
    let last: number | null = null
    const off = session.onTick((t) => {
      const at = Date.now()
      last = t.price
      setPts((a) => {
        // trim to 35 s, but carry the price at the cut so the line still reaches the left edge
        const cut = at - 35_000
        const before = a.filter((x) => x.t <= cut).at(-1)
        return [...(before ? [{ t: cut, p: before.p }] : []), ...a.filter((x) => x.t > cut), { t: at, p: t.price }]
      })
      setNow(at)
    })
    return () => ((alive = false), off())
  }, [session, id])
  useEffect(() => {
    const h = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(h)
  }, [])
  const price = pts.length ? pts[pts.length - 1].p : session.lastTick()?.price ?? null

  // the order keys: the text is the state (web useHoldControls); a closed stock says so on its keys
  const shut = idle ? closedReason(id) : null
  const pnl = s.position ? session.livePnl() : null
  const [flash, setFlash] = useState<{ side: 'long' | 'short'; text: string; up: boolean } | null>(null)
  const lastTrade = s.trades[0]
  const seen = useRef(lastTrade?.closedAt)
  useEffect(() => {
    if (!lastTrade || lastTrade.closedAt === seen.current) return
    seen.current = lastTrade.closedAt
    setFlash({ side: lastTrade.side, text: signedUsd(lastTrade.pnlUsd), up: lastTrade.pnlUsd >= 0 })
    void Haptics.notificationAsync(lastTrade.pnlUsd >= 0 ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning).catch(() => {})
    const h = setTimeout(() => setFlash(null), 1800)
    return () => clearTimeout(h)
  }, [lastTrade])
  const wasOpen = useRef(false)
  useEffect(() => {
    if (s.phase === 'open' && !wasOpen.current) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {})
    wasOpen.current = s.phase === 'open'
  }, [s.phase])
  const key = (side: 'long' | 'short'): KeyView => {
    if (shut) return { text: side === 'long' ? 'Market closed' : shortHours(id), state: 'disabled', tone: null }
    if (s.side === side) {
      if (s.phase === 'opening') return { text: 'Opening…', state: 'held', tone: null }
      if (s.phase === 'closing') return { text: 'Closing…', state: 'held', tone: null }
      return { text: pnl != null ? signedUsd(pnl) : 'Open', state: 'held', tone: pnl == null ? null : pnl >= 0 ? 'up' : 'down' }
    }
    if (s.side) return { text: side === 'long' ? 'Hold to long' : 'Hold to short', state: 'disabled', tone: null }
    if (flash?.side === side) return { text: flash.text, state: 'idle', tone: flash.up ? 'up' : 'down' }
    return { text: side === 'long' ? 'Hold to long' : 'Hold to short', state: 'idle', tone: null }
  }

  // the market sheet
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<SheetTab>(() => (isStock(id) ? 'stocks' : 'crypto'))
  const listed = s.markets.length ? s.markets.map((m) => m.id) : ALL
  const names = useMemo(() => Object.fromEntries(s.markets.map((m) => [m.id, m.name])), [s.markets])
  const notes = useMemo(() => Object.fromEntries(listed.map((x) => [x, isStock(x) && hoursOf(x).session !== 'regular' ? sessionLabel(x) : null])), [listed, now - (now % 60_000)])
  const sheetIds = listed.filter((x) => (tab === 'stocks' ? isStock(x) : !isStock(x)))

  const [chartY, setChartY] = useState(0)
  const m = s.market
  const stakes = STAKES.filter((v) => !m || (v >= m.minStakeUsd && v <= m.maxStakeUsd))
  const live = s.feed === 'live' && price != null

  return (
    <View style={st.screen}>
      <Ground />
      <View style={{ paddingTop: inset.top + 12, paddingHorizontal: 20 }}>
        <View style={st.top}>
          <MarketPill id={id} image={g?.image} onOpen={() => (setTab(isStock(id) ? 'stocks' : 'crypto'), setOpen(true))} disabled={!idle} />
          <Keycap testID="wallet-button" text={wallet.label} onPress={wallet.onPress} disabled={wallet.busy} />
        </View>
        {wallet.error && <Text style={st.err} numberOfLines={2}>{wallet.error}</Text>}

        <View style={st.hero}>
          <Text numberOfLines={1} style={st.name}>
            {s.market?.name ?? names[id] ?? id}
          </Text>
          <BigPrice price={price} dimmed={!live} />
          {g?.change24h != null && (
            <Text style={[st.change, { color: g.change24h >= 0 ? C.long : C.loss }]}>
              {`${g.change24h >= 0 ? '+' : '−'}${Math.abs(g.change24h).toFixed(2)}%`}
              <Text style={st.changeK}> 24h</Text>
            </Text>
          )}
        </View>
      </View>

      <View style={st.chart} onLayout={(e) => setChartY(e.nativeEvent.layout.y)}>
        {/* feed down: the chart holds its last 30 s, dimmed, instead of scrolling into blank */}
        <LiveChart points={pts} now={live || !pts.length ? now : pts[pts.length - 1].t} offsetY={chartY} dimmed={!live && price != null} />
        {/* CoinGecko's credit as a chart watermark: faint, bottom-left, out of the way of the line and the axis */}
        <Text pointerEvents="none" style={st.credit}>
          Data by CoinGecko API
        </Text>
      </View>

      <View style={[st.card, { marginBottom: Math.max(8, inset.bottom) }]}>
        <LeverageFader value={s.leverage} min={m?.minLeverage ?? 1} max={m?.maxLeverage ?? 20} onChange={(v) => session.setLeverage(v)} disabled={!idle || !m} />
        <StakePicker balance={s.balance ?? 0} value={s.stake} options={stakes} onChange={(v) => session.setStake(v)} disabled={!idle} />
        <HoldBank long={key('long')} short={key('short')} onPress={(side) => void session.press(side)} onRelease={() => session.release()} />
      </View>

      <MarketSheet
        open={open}
        onClose={() => setOpen(false)}
        tab={tab}
        onTab={setTab}
        ids={sheetIds}
        current={id}
        names={names}
        marks={marks}
        cg={cg}
        trending={trending}
        notes={notes}
        onPick={(x) => session.selectMarket(x)}
      />
    </View>
  )
}

function shortHours(id: string) {
  const r = closedReason(id)
  return r ?? 'Closed'
}

const st = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 40 },
  hero: { alignItems: 'center', gap: 10, paddingTop: 24 },
  err: { fontFamily: F.sans, fontSize: 11, color: C.loss, textAlign: 'center' },
  change: { fontFamily: F.monoMed, fontSize: 14, letterSpacing: -0.28, color: C.muted },
  name: { flexShrink: 1, fontFamily: F.monoMed, fontSize: 12, letterSpacing: -0.24, color: C.ink2 },
  changeK: { fontFamily: F.mono, color: C.muted },
  credit: { position: 'absolute', left: 20, bottom: 4, fontFamily: F.sansMed, fontSize: 10, letterSpacing: 0.2, color: C.ink, opacity: 0.18 },
  chart: { flex: 1, minHeight: 120, marginTop: 4, marginBottom: 12 },
  card: { marginHorizontal: 8, paddingTop: 20, paddingHorizontal: 16, paddingBottom: 16, gap: 24, borderRadius: R.lg, backgroundColor: C.surface, boxShadow: SH.plate },
})

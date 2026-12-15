// Trade: one market. Phoenix's live mark (what a hold fills at), the perp's basis over CoinGecko's spot, CoinGecko's
// 24 h chart and facts, then leverage, stake and the two keys: hold to long, hold to short, let go to close.
import { useEffect, useRef, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import * as Haptics from 'expo-haptics'
import type { TradeSession } from '../core/session.ts'
import type { Side } from '../core/types.ts'
import { CG_ID, basisPct, compactUsd } from '../lib/coingecko.ts'
import { closedReason, sessionLabel } from '../state/catalog.ts'
import { useCgMarkets, useChart24h, useClock, useSession } from '../state/hooks.ts'
import { pct, signedUsd, usd } from '../state/format.ts'
import { C, MONO, R } from '../state/theme.ts'
import { Logo } from '../ui/Logo.tsx'
import { DotSpark } from '../ui/Spark.tsx'
import { Attribution } from '../ui/bits.tsx'

const STAKES = [5, 10, 25, 50]

export function Trade({ session, onBack }: { session: TradeSession; onBack: () => void }) {
  useClock(5_000)
  const s = useSession(session)
  const m = s.market
  const id = m?.id ?? ''
  const { data: cgAll } = useCgMarkets()
  const cg = cgAll[id]
  const chart = useChart24h(CG_ID[id])
  const [mark, setMark] = useState<number | null>(session.lastTick()?.price ?? null)
  const [, setFrame] = useState(0)
  useEffect(() => session.onTick((t) => (setMark(t.price), setFrame((n) => n + 1))), [session])

  const idle = s.phase === 'idle'
  const shut = closedReason(id)
  const basis = basisPct(mark, cg?.price)
  const pnl = s.position ? session.livePnl() : null
  const levs = m ? [1, 2, 5, 10, 20, m.maxLeverage].filter((x, i, a) => x <= m.maxLeverage && a.indexOf(x) === i) : []

  return (
    <ScrollView style={st.fill} contentContainerStyle={st.pad}>
      <View style={st.head}>
        <Pressable onPress={onBack} disabled={!idle} hitSlop={12} style={st.back}>
          <Text style={st.backText}>‹</Text>
        </Pressable>
        <Logo key={cg?.image ?? id} uri={cg?.image} size={22} />
        <Text style={st.name}>{m?.name ?? id}</Text>
        <Text style={st.pair}>{id}-PERP</Text>
        <View style={st.grow} />
        <Text style={st.session}>{sessionLabel(id)}</Text>
      </View>

      <Text style={st.price}>{usd(mark)}</Text>
      <Text style={st.basis}>
        {basis != null ? `${pct(basis, 2)} vs spot ${usd(cg?.price)}` : 'Spot loading…'}
        <Text style={st.muted}>{s.feed === 'live' ? '' : `   ${s.feed === 'stale' ? 'Reconnecting' : s.feed === 'offline' ? 'Offline' : 'Connecting'}`}</Text>
      </Text>

      <View style={st.chart}>
        <DotSpark data={(chart ?? []).map((p) => p.price)} cols={56} rows={14} pitch={5.4} cell={2.6} color={C.lav} />
        <Text style={st.chartLabel}>24h</Text>
      </View>

      <View style={st.facts}>
        <Fact k="24h" v={pct(cg?.change24h)} tone={cg?.change24h} />
        <Fact k="7d" v={pct(cg?.change7d)} tone={cg?.change7d} />
        <Fact k="Volume" v={cg ? compactUsd(cg.volume24h) : '—'} />
        <Fact k="Mkt cap" v={cg ? compactUsd(cg.marketCap) : '—'} />
      </View>
      <Attribution />

      <Text style={st.label}>Leverage</Text>
      <View style={st.chips}>
        {levs.map((l) => (
          <Chip key={l} on={s.leverage === l} disabled={!idle} onPress={() => session.setLeverage(l)} text={`${l}×`} />
        ))}
      </View>
      <Text style={st.label}>Bet with USDC</Text>
      <View style={st.chips}>
        {STAKES.map((v) => (
          <Chip key={v} on={s.stake === v} disabled={!idle} onPress={() => session.setStake(v)} text={`$${v}`} />
        ))}
      </View>

      <View style={st.keys}>
        <HoldKey side="long" session={session} phase={s.phase} held={s.side} pnl={pnl} blocked={shut} />
        <HoldKey side="short" session={session} phase={s.phase} held={s.side} pnl={pnl} blocked={shut} />
      </View>
      {s.notice && <Text style={st.notice}>{s.notice.text}</Text>}

      <View style={st.rowBetween}>
        <Text style={st.muted}>Demo balance</Text>
        <Text style={st.val}>{usd(s.balance)}</Text>
      </View>
      {s.trades.slice(0, 5).map((t) => (
        <View key={t.closedAt + t.market} style={st.rowBetween}>
          <Text style={[st.muted, { color: t.side === 'long' ? C.long : C.loss }]}>
            {t.market} {t.side === 'long' ? 'Long' : 'Short'} {t.leverage}×
          </Text>
          <Text style={[st.val, { color: t.pnlUsd >= 0 ? C.long : C.loss }]}>{signedUsd(t.pnlUsd)}</Text>
        </View>
      ))}
    </ScrollView>
  )
}

/** A hold key: press opens, release closes. A haptic on press, a heavier one when the position is live. */
function HoldKey({ side, session, phase, held, pnl, blocked }: { side: Side; session: TradeSession; phase: string; held: Side | null; pnl: number | null; blocked: string | null }) {
  const mine = held === side
  const other = held != null && !mine
  const wasOpen = useRef(false)
  useEffect(() => {
    if (mine && phase === 'open' && !wasOpen.current) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    wasOpen.current = mine && phase === 'open'
  }, [mine, phase])
  const label = blocked ? (side === 'long' ? 'Closed' : blocked) : mine ? (phase === 'opening' ? 'Opening…' : phase === 'closing' ? 'Closing…' : pnl != null ? signedUsd(pnl) : 'Open') : side === 'long' ? 'Hold to long' : 'Hold to short'
  const bg = mine && phase === 'open' ? (side === 'long' ? C.long : C.loss) : mine ? C.chipOn : C.surface
  return (
    <Pressable
      disabled={!!blocked || other}
      onPressIn={() => (void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium), void session.press(side))}
      onPressOut={() => session.release()}
      style={[st.key, { backgroundColor: bg }, (!!blocked || other) && st.dim]}
    >
      <Text style={[st.keyText, mine && phase === 'open' && { color: '#0b0a0a' }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  )
}

const Fact = ({ k, v, tone }: { k: string; v: string; tone?: number | null }) => (
  <View style={st.fact}>
    <Text style={st.factK}>{k}</Text>
    <Text style={[st.factV, tone != null && { color: tone >= 0 ? C.long : C.loss }]}>{v}</Text>
  </View>
)
const Chip = ({ on, text, onPress, disabled }: { on: boolean; text: string; onPress: () => void; disabled?: boolean }) => (
  <Pressable disabled={disabled} onPress={onPress} style={[st.chip, on && st.chipOn]}>
    <Text style={[st.chipText, on && { color: C.ink }]}>{text}</Text>
  </Pressable>
)

const st = StyleSheet.create({
  fill: { flex: 1 },
  pad: { padding: 16, paddingBottom: 40, gap: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  back: { paddingRight: 6 },
  backText: { color: C.ink2, fontSize: 28, lineHeight: 28 },
  logo: { width: 22, height: 22, borderRadius: 11 },
  name: { color: C.ink, fontSize: 16, fontWeight: '600' },
  pair: { color: C.muted, fontSize: 13 },
  grow: { flex: 1 },
  session: { color: C.lav, fontSize: 12 },
  price: { color: C.lav, fontFamily: MONO, fontSize: 40, fontWeight: '700', letterSpacing: -1.5, marginTop: 6 },
  basis: { color: C.ink2, fontFamily: MONO, fontSize: 12 },
  muted: { color: C.muted, fontSize: 13 },
  chart: { backgroundColor: C.surface, borderRadius: R.md, padding: 14, borderWidth: 1, borderColor: C.ring, alignItems: 'center' },
  chartLabel: { position: 'absolute', right: 14, top: 10, color: C.muted, fontSize: 11 },
  facts: { flexDirection: 'row', justifyContent: 'space-between' },
  fact: { gap: 4 },
  factK: { color: C.muted, fontSize: 11 },
  factV: { color: C.ink, fontFamily: MONO, fontSize: 13 },
  label: { color: C.muted, fontSize: 13, marginTop: 4 },
  chips: { flexDirection: 'row', gap: 6, backgroundColor: C.well, padding: 4, borderRadius: R.sm + 4, borderWidth: 1, borderColor: C.ring },
  chip: { flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: R.sm },
  chipOn: { backgroundColor: C.lavSel },
  chipText: { color: C.ink2, fontFamily: MONO, fontSize: 14 },
  keys: { flexDirection: 'row', gap: 8, marginTop: 8, backgroundColor: C.well, padding: 6, borderRadius: R.lg, borderWidth: 1, borderColor: C.ring },
  key: { flex: 1, height: 112, borderRadius: R.md, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: C.ring2 },
  keyText: { color: C.ink, fontSize: 16, fontWeight: '600' },
  dim: { opacity: 0.45 },
  notice: { color: C.loss, fontSize: 13, textAlign: 'center' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4 },
  val: { color: C.ink, fontFamily: MONO, fontSize: 13 },
})

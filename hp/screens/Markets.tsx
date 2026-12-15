// Markets: every Phoenix perp with its live mark, and CoinGecko's spot data beside it (logo, 24h change, 7-day
// sparkline, volume, and the perp's basis over spot). Below, what is trending on CoinGecko, with the ones you can
// trade here marked.
import { useMemo, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import type { TradeSession } from '../core/session.ts'
import { CG_ID, basisPct, compactUsd, type CgMarket } from '../lib/coingecko.ts'
import { ALL, isStock, sessionLabel, closedReason } from '../state/catalog.ts'
import { useCgMarkets, useClock, useSession, useTrending } from '../state/hooks.ts'
import { pct, usd } from '../state/format.ts'
import { C, MONO, R } from '../state/theme.ts'
import { Logo } from '../ui/Logo.tsx'
import { DotSpark } from '../ui/Spark.tsx'
import { Attribution, Segmented } from '../ui/bits.tsx'

type Tab = 'stocks' | 'crypto' | 'trending'

export function Markets({ session, marks, onOpen }: { session: TradeSession; marks: Record<string, number>; onOpen: (id: string) => void }) {
  useClock()
  const s = useSession(session)
  const { data: cg, error } = useCgMarkets()
  const trending = useTrending()
  const [tab, setTab] = useState<Tab>('stocks')
  const ids = useMemo(() => {
    const listed = s.markets.length ? s.markets.map((m) => m.id) : ALL
    return listed.filter((id) => (tab === 'stocks' ? isStock(id) : !isStock(id)))
  }, [s.markets, tab])

  return (
    <View style={st.fill}>
      <Segmented value={tab} onChange={setTab} options={[{ value: 'stocks', label: 'Stocks' }, { value: 'crypto', label: 'Crypto' }, { value: 'trending', label: 'Trending' }]} />
      <ScrollView contentContainerStyle={st.list}>
        {tab !== 'trending'
          ? ids.map((id) => <Row key={id} id={id} mark={marks[id] ?? null} cg={cg[id]} onPress={() => onOpen(id)} />)
          : (trending ?? []).map((t) => {
              const sym = Object.entries(CG_ID).find(([, v]) => v === t.id)?.[0]
              return (
                <Pressable key={t.id} style={({ pressed }) => [st.row, pressed && st.pressed]} onPress={() => (sym ? onOpen(sym) : undefined)} disabled={!sym}>
                  <View style={st.left}>
                    <View style={st.symLine}>
                      <Logo key={t.image} uri={t.image} />
                      <Text style={st.sym}>{t.symbol.toUpperCase()}</Text>
                      {sym && <Text style={st.tag}>Trade</Text>}
                    </View>
                    <Text style={st.sub} numberOfLines={1}>
                      {t.name}
                      {t.rank ? `  #${t.rank}` : ''}
                    </Text>
                  </View>
                  <View style={st.right}>
                    <Text style={st.px}>{t.price != null ? usd(t.price) : '—'}</Text>
                    <Text style={[st.ch, t.change24h != null && { color: t.change24h >= 0 ? C.long : C.loss }]}>{pct(t.change24h)}</Text>
                  </View>
                </Pressable>
              )
            })}
        {tab === 'trending' && !trending && <Text style={st.note}>Loading what is trending…</Text>}
        {error && !Object.keys(cg).length && <Text style={st.note}>CoinGecko is not answering. Retrying.</Text>}
        <Attribution />
      </ScrollView>
    </View>
  )
}

function Row({ id, mark, cg, onPress }: { id: string; mark: number | null; cg?: CgMarket; onPress: () => void }) {
  const basis = basisPct(mark, cg?.price)
  const shut = closedReason(id)
  return (
    <Pressable style={({ pressed }) => [st.row, pressed && st.pressed]} onPress={onPress}>
      <View style={st.left}>
        <View style={st.symLine}>
          <Logo key={cg?.image ?? id} uri={cg?.image} />
          <Text style={st.sym}>{id}</Text>
          <Text style={[st.session, shut ? { color: C.muted } : null]}>{sessionLabel(id)}</Text>
        </View>
        <View style={st.pxLine}>
          <Text style={st.px}>{usd(mark ?? cg?.price ?? null)}</Text>
          <Text style={[st.ch, cg?.change24h != null && { color: cg.change24h >= 0 ? C.long : C.loss }]}>{pct(cg?.change24h)}</Text>
        </View>
        <Text style={st.sub} numberOfLines={1}>
          {cg ? `Vol ${compactUsd(cg.volume24h)}` : ' '}
          {basis != null ? `   Basis ${pct(basis, 2)}` : ''}
        </Text>
      </View>
      <DotSpark data={cg?.spark7d ?? []} />
    </Pressable>
  )
}

const st = StyleSheet.create({
  fill: { flex: 1 },
  list: { paddingHorizontal: 12, paddingBottom: 24 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 12, paddingHorizontal: 10, borderRadius: R.sm },
  pressed: { backgroundColor: C.active },
  left: { flex: 1, gap: 6, minWidth: 0 },
  right: { alignItems: 'flex-end', gap: 6 },
  symLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pxLine: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  logo: { width: 18, height: 18, borderRadius: 9 },
  logoEmpty: { backgroundColor: C.chip },
  sym: { color: C.ink, fontFamily: MONO, fontSize: 15, fontWeight: '600' },
  session: { color: C.lav, fontSize: 11 },
  tag: { color: C.lav, fontSize: 11, fontWeight: '600' },
  px: { color: C.ink2, fontFamily: MONO, fontSize: 13 },
  ch: { color: C.muted, fontFamily: MONO, fontSize: 12 },
  sub: { color: C.muted, fontFamily: MONO, fontSize: 11 },
  note: { color: C.muted, fontSize: 13, padding: 16 },
})

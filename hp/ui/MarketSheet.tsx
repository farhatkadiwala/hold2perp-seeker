// MarketPill + MarketSheet (web: src/ui/components/MarketPill, MarketSheet). The pill shows the market and opens a
// bottom sheet: a Stocks | Crypto | Trending switch, then one 52px row per market with CoinGecko's logo, 24h change,
// volume and the perp's basis over spot. Trending is CoinGecko's trending list; the ones Phoenix lists can be traded.
import { useEffect, useRef, useState } from 'react'
import { Animated, Easing, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import Svg, { Path } from 'react-native-svg'
import { CG_ID, basisPct, compactUsd, type CgMarket, type CgTrending } from '../lib/coingecko.ts'
import { C, F, R, SH } from '../state/theme.ts'
import { Logo } from './Logo.tsx'
import { usd2 } from './kit.tsx'

const pct = (n: number | null | undefined, dp = 2) => (n == null || !Number.isFinite(n) ? '—' : `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(dp)}%`)
const priceText = (p: number | null | undefined) => (p == null ? '—' : p < 1 ? '$' + p.toPrecision(3) : usd2(p))

export function MarketPill({ id, image, onOpen, disabled }: { id: string; image?: string; onOpen: () => void; disabled?: boolean }) {
  return (
    <Pressable testID="market-pill" onPress={onOpen} disabled={disabled} hitSlop={4} style={({ pressed }) => [st.pill, pressed && { transform: [{ scale: 0.96 }] }, disabled && { opacity: 0.5 }]}>
      <Logo key={image ?? id} uri={image} size={24} radius={R.sm} />
      <Text style={st.pillText}>{id}</Text>
      <Svg width={10} height={10} viewBox="0 0 10 10">
        <Path d="M2 3.6 5 6.6 8 3.6" stroke={C.ink} strokeWidth={1.6} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
    </Pressable>
  )
}

export type SheetTab = 'stocks' | 'crypto' | 'trending'
type Props = {
  open: boolean
  onClose: () => void
  tab: SheetTab
  onTab: (t: SheetTab) => void
  ids: string[]
  current: string
  names: Record<string, string>
  marks: Record<string, number>
  cg: Record<string, CgMarket>
  trending: CgTrending[] | null
  notes: Record<string, string | null>
  onPick: (id: string) => void
}

export function MarketSheet({ open, onClose, tab, onTab, ids, current, names, marks, cg, trending, notes, onPick }: Props) {
  const y = useRef(new Animated.Value(0)).current
  const [shown, setShown] = useState(open)
  useEffect(() => {
    if (open) setShown(true)
    Animated.timing(y, { toValue: open ? 1 : 0, duration: open ? 300 : 200, easing: open ? Easing.out(Easing.back(0.6)) : Easing.in(Easing.cubic), useNativeDriver: true }).start(({ finished }) => finished && !open && setShown(false))
  }, [open, y])
  if (!shown) return null
  const pick = (id: string) => (onPick(id), onClose())
  return (
    <View style={StyleSheet.absoluteFill}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.55)', opacity: y }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
      </Animated.View>
      <Animated.View testID="market-sheet" style={[st.panel, { transform: [{ translateY: y.interpolate({ inputRange: [0, 1], outputRange: [700, 0] }) }] }]}>
        <View style={st.grip} />
        <View style={st.head}>
          <View style={st.seg}>
            {(['stocks', 'crypto', 'trending'] as const).map((t) => (
              <Pressable key={t} onPress={() => onTab(t)} style={[st.segCell, t === tab && st.segOn]}>
                <Text style={[st.segText, t === tab && { color: C.ink }]}>{t === 'stocks' ? 'Stocks' : t === 'crypto' ? 'Crypto' : 'Trending'}</Text>
              </Pressable>
            ))}
          </View>
        </View>
        <ScrollView style={{ maxHeight: 460 }} contentContainerStyle={st.list}>
          {tab !== 'trending'
            ? ids.map((id) => {
                const g = cg[id]
                const basis = basisPct(marks[id], g?.price)
                const note = notes[id]
                return (
                  <Pressable key={id} onPress={() => pick(id)} style={({ pressed }) => [st.row, (pressed || id === current) && st.rowOn]}>
                    <Logo key={g?.image ?? id} uri={g?.image} size={28} radius={R.sm} />
                    <View style={st.mid}>
                      <Text style={st.sym}>
                        {id} <Text style={st.name}>{names[id] ?? g?.name ?? ''}</Text>
                      </Text>
                      <Text style={st.sub} numberOfLines={1}>
                        {note ?? (g ? `Vol ${compactUsd(g.volume24h)}${basis != null ? `  Basis ${pct(basis)}` : ''}` : ' ')}
                      </Text>
                    </View>
                    <View style={st.right}>
                      <Text style={st.px}>{priceText(marks[id] ?? g?.price)}</Text>
                      <Text style={[st.ch, g?.change24h != null && { color: g.change24h >= 0 ? C.long : C.loss }]}>{pct(g?.change24h)}</Text>
                    </View>
                  </Pressable>
                )
              })
            : (trending ?? []).map((t) => {
                const sym = Object.entries(CG_ID).find(([, v]) => v === t.id)?.[0]
                const can = !!sym && ids.concat(Object.keys(marks)).includes(sym)
                return (
                  <Pressable key={t.id} disabled={!can} onPress={() => sym && pick(sym)} style={({ pressed }) => [st.row, pressed && st.rowOn]}>
                    <Logo key={t.image} uri={t.image} size={28} radius={R.sm} />
                    <View style={st.mid}>
                      <Text style={st.sym}>
                        {t.symbol.toUpperCase()} <Text style={st.name}>{t.name}</Text>
                      </Text>
                      <Text style={[st.sub, can && { color: C.lav }]} numberOfLines={1}>
                        {can ? 'Trade on Phoenix' : t.rank ? `Rank #${t.rank}` : ' '}
                      </Text>
                    </View>
                    <View style={st.right}>
                      <Text style={st.px}>{priceText(t.price)}</Text>
                      <Text style={[st.ch, t.change24h != null && { color: t.change24h >= 0 ? C.long : C.loss }]}>{pct(t.change24h)}</Text>
                    </View>
                  </Pressable>
                )
              })}
          {tab === 'trending' && !trending && <Text style={st.empty}>Loading CoinGecko trending…</Text>}
          <Pressable onPress={() => void Linking.openURL('https://www.coingecko.com/en/api')} hitSlop={8} style={{ alignSelf: 'center', paddingVertical: 12 }}>
            <Text style={st.credit}>Data by CoinGecko API</Text>
          </Pressable>
        </ScrollView>
      </Animated.View>
    </View>
  )
}

const st = StyleSheet.create({
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6, paddingLeft: 6, paddingRight: 8, borderRadius: R.r, backgroundColor: C.chip },
  pillText: { fontFamily: F.sans, fontSize: 16, letterSpacing: -0.16, color: C.ink },
  panel: { position: 'absolute', left: 8, right: 8, bottom: 8, paddingTop: 8, paddingHorizontal: 6, paddingBottom: 6, borderRadius: R.lg, backgroundColor: C.chip, boxShadow: 'inset 0 1px 1px 0 rgba(255,255,255,0.10), 0 10px 30px rgba(0,0,0,0.4)' },
  grip: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: C.trackOff, marginBottom: 8 },
  head: { paddingHorizontal: 6, paddingBottom: 8 },
  seg: { flexDirection: 'row', gap: 2, padding: 4, borderRadius: R.well, backgroundColor: C.holdWell, boxShadow: SH.holdWell },
  segCell: { flex: 1, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: R.r },
  segOn: { backgroundColor: C.chipOn, boxShadow: SH.plate },
  segText: { fontFamily: F.sansMed, fontSize: 14, letterSpacing: -0.14, color: C.muted },
  list: { gap: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, height: 52, paddingLeft: 12, paddingRight: 14, borderRadius: R.well },
  rowOn: { backgroundColor: C.chipOn },
  mid: { flex: 1, gap: 4, minWidth: 0 },
  sym: { fontFamily: F.sansMed, fontSize: 16, letterSpacing: -0.16, color: C.ink },
  name: { fontFamily: F.sansMed, fontSize: 13, color: C.muted },
  sub: { fontFamily: F.mono, fontSize: 11, color: C.muted, letterSpacing: -0.22 },
  right: { alignItems: 'flex-end', gap: 4 },
  px: { fontFamily: F.monoMed, fontSize: 13, color: C.ink, letterSpacing: -0.26 },
  ch: { fontFamily: F.mono, fontSize: 12, color: C.muted, letterSpacing: -0.24 },
  empty: { fontFamily: F.sans, fontSize: 13, color: C.muted, padding: 16, textAlign: 'center' },
  credit: { fontFamily: F.sans, fontSize: 11, color: C.muted },
})

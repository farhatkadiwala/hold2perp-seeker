// The web phone view's controls, in React Native (tick-stocks src/ui/components: BigPrice, FeedPulse, LeverageSlider,
// StakePicker, HoldButton look "skeu"). Same tokens, sizes and states; CSS box-shadows and gradients carry over as
// strings (RN 0.88 draws boxShadow, inset included, and backgroundImage gradients).
import { useEffect, useMemo, useRef, useState } from 'react'
import { Animated, Easing, PanResponder, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native'
import Svg, { Circle, Defs, Pattern, Rect } from 'react-native-svg'
import * as Haptics from 'expo-haptics'
import { BAR_COUNT, MAJOR_EVERY, detents, indexFor, leverageAt, majorStops } from '../core/math.ts'
import { C, F, KEY_LAV, R, SH, heat, rgba } from '../state/theme.ts'

/** The page's dot matrix (tokens.css --dots: a 0.8px dot every 14px at 4% white). */
export function Ground() {
  return (
    <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
      <Defs>
        <Pattern id="dots" x="0" y="0" width="14" height="14" patternUnits="userSpaceOnUse">
          <Circle cx="1" cy="1" r="0.8" fill={C.dot} />
        </Pattern>
      </Defs>
      <Rect x={0} y={0} rx={0} ry={0} width="100%" height="100%" fill="url(#dots)" />
    </Svg>
  )
}

const fixed2 = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const usd2 = (n: number) => '$' + fixed2(n)
export const signedUsd = (v: number) => (Math.abs(v) < 0.005 ? '$0.00' : (v < 0 ? '−$' : '+$') + fixed2(Math.abs(v)))

/** BigPrice: whole dollars in Geist Mono Bold, a square for the decimal point, cents in Light; lavender. */
export function BigPrice({ price, size = 40, dimmed }: { price: number | null; size?: number; dimmed?: boolean }) {
  if (price == null) return <View style={{ width: size * 5.3, height: size * 0.74, borderRadius: 6, backgroundColor: C.chip, marginTop: size * 0.2 }} />
  const [w, c] = fixed2(price).split('.')
  const t = { fontSize: size, lineHeight: size * 1.05, letterSpacing: -0.04 * size, color: C.lav, includeFontPadding: false }
  const dot = (size * 5) / 32
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: size / 8, opacity: dimmed ? 0.4 : 1 }}>
      <Text style={[t, { fontFamily: F.monoBold }]}>${w}</Text>
      <View style={{ width: dot, height: dot, backgroundColor: C.lav, marginBottom: size * 0.2 }} />
      <Text style={[t, { fontFamily: F.monoLight }]}>{c}</Text>
    </View>
  )
}

/** FeedPulse: twelve 2px bars, the newest tick's direction lit, then the market name. */
export function FeedPulse({ dirs, status, children }: { dirs: ('up' | 'down' | 'flat')[]; status: string; children: string }) {
  const live = status === 'live'
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1, minWidth: 0 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2, height: 14 }}>
        {Array.from({ length: 12 }, (_, i) => {
          const d = dirs[dirs.length - 12 + i]
          // the dots carry the feed's state: red when it dropped, dim while connecting, tick colours when live
          const down = status === 'stale' || status === 'offline'
          const bg = down ? C.loss : !live || !d ? C.muted : d === 'up' ? C.long : d === 'down' ? C.loss : C.muted
          const op = down ? 0.7 : !live || !d ? 0.35 : d === 'flat' ? 0.8 : 1
          return <View key={i} style={{ width: 2, height: 2, borderRadius: 1, backgroundColor: bg, opacity: op }} />
        })}
      </View>
      <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: F.monoMed, fontSize: 12, letterSpacing: -0.24, color: C.ink2 }}>
        {children}
      </Text>
    </View>
  )
}

/** A raised dark keycap (the web's compact account / log-in key). */
export function Keycap({ text, onPress, disabled, glyph = true, testID }: { text: string; onPress: () => void; disabled?: boolean; glyph?: boolean; testID?: string }) {
  return (
    <Pressable testID={testID} onPress={onPress} disabled={disabled} hitSlop={6} style={({ pressed }) => [st.cap, pressed && { transform: [{ scale: 0.96 }] }, disabled && { opacity: 0.6 }]}>
      {glyph && <View style={st.capGlyph} />}
      <Text style={st.capText}>{text}</Text>
    </Pressable>
  )
}

const tick = (major: boolean) => void (major ? Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light) : Haptics.selectionAsync()).catch(() => {})

/**
 * LeverageSlider: a recessed channel with engraved ticks (71 positions, a major every 7th), a lavender fill and a
 * lavender keycap thumb whose colour heats from lavender to pink. Drag tracks 1:1; a tap or a detent label jumps.
 */
export function LeverageFader({ value, min, max, onChange, disabled }: { value: number; min: number; max: number; onChange: (v: number) => void; disabled?: boolean }) {
  const PAD = 4, THUMB = 30
  const stops = useMemo(() => majorStops(min, max), [min, max])
  const marks = useMemo(() => detents(min, max, stops), [min, max, stops])
  const index = indexFor(value, stops)
  const [w, setW] = useState(0)
  const run = Math.max(1, w - PAD * 2 - THUMB)
  const p = index / (BAR_COUNT - 1)
  const anim = useRef(new Animated.Value(p)).current
  const dragging = useRef(false)
  const last = useRef(index)
  const cb = useRef({ onChange, stops, disabled, run })
  cb.current = { onChange, stops, disabled, run }
  useEffect(() => {
    if (dragging.current) anim.setValue(p)
    else Animated.spring(anim, { toValue: p, useNativeDriver: false, stiffness: 520, damping: 38, mass: 1 }).start()
  }, [p, anim])
  const pick = (x: number) => {
    const i = Math.max(0, Math.min(BAR_COUNT - 1, Math.round(((x - PAD - THUMB / 2) / cb.current.run) * (BAR_COUNT - 1))))
    if (i !== last.current) {
      last.current = i
      tick(i % MAJOR_EVERY === 0)
    }
    cb.current.onChange(leverageAt(i, cb.current.stops))
  }
  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !cb.current.disabled,
        onMoveShouldSetPanResponder: () => !cb.current.disabled,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (e) => ((dragging.current = true), pick(e.nativeEvent.locationX)),
        onPanResponderMove: (e) => pick(e.nativeEvent.locationX),
        onPanResponderRelease: () => void (dragging.current = false),
        onPanResponderTerminate: () => void (dragging.current = false),
      }),
    [],
  )
  const hot = heat(p)
  const left = anim.interpolate({ inputRange: [0, 1], outputRange: [PAD, PAD + run] })
  const fillW = anim.interpolate({ inputRange: [0, 1], outputRange: [THUMB, THUMB + run] })
  return (
    <View style={[{ gap: 12 }, disabled && { opacity: 0.5 }]}>
      <View style={st.levHead}>
        <Text style={st.label}>Leverage</Text>
        <Text style={[st.levVal, { color: hot }]}>
          {value}
          <Text style={st.levX}>×</Text>
        </Text>
      </View>
      <View style={st.track} onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)} {...pan.panHandlers}>
        <View pointerEvents="none" style={[st.ticks, { left: PAD + THUMB / 2, right: PAD + THUMB / 2 }]}>
          {Array.from({ length: BAR_COUNT }, (_, i) => (
            <View key={i} style={[st.tick, i % MAJOR_EVERY === 0 && { height: 16 }]} />
          ))}
        </View>
        <Animated.View
          pointerEvents="none"
          style={[
            st.fill,
            {
              left: PAD,
              width: fillW,
              backgroundImage: `linear-gradient(90deg, ${rgba(hot, 0.1)}, ${rgba(hot, 0.38)})`,
              boxShadow: `inset 0 0 0 1px ${rgba(hot, 0.35)}, inset 0 -10px 18px ${rgba(hot, 0.22)}`,
            },
          ]}
        />
        <Animated.View
          pointerEvents="none"
          style={[
            st.thumb,
            {
              left,
              width: THUMB,
              backgroundImage: `radial-gradient(140% 90% at 50% -20%, rgba(255,255,255,0.16), rgba(255,255,255,0.05) 45%, rgba(255,255,255,0) 80%), linear-gradient(180deg, ${rgba(hot, 0.62)}, ${rgba(hot, 0.44)})`,
              backgroundColor: '#1e1c24',
              boxShadow: `inset 0 0 0 1px ${rgba(hot, 0.3)}, inset 0 1px 0 rgba(235,233,255,0.5), 0 0 0 1px rgba(10,6,28,0.85), 0 2px 0 #0e0b1e, 0 4px 10px rgba(0,0,0,0.45), 0 0 18px ${rgba(hot, 0.25)}`,
            },
          ]}
        >
          {[0, 1, 2].map((k) => (
            <View key={k} style={st.grip} />
          ))}
        </Animated.View>
      </View>
      <View style={{ height: 14, marginHorizontal: PAD + THUMB / 2 }}>
        {w > 0 &&
          marks.map((m) => {
            const x = (m.index / (BAR_COUNT - 1)) * (w - (PAD + THUMB / 2) * 2)
            const on = m.value === value
            return (
              <Pressable key={m.value} disabled={disabled} hitSlop={10} onPress={() => (tick(true), onChange(m.value))} style={{ position: 'absolute', left: x - 30, width: 60, alignItems: 'center' }}>
                <Text style={[st.detent, on && { color: hot }]}>{m.value}×</Text>
              </Pressable>
            )
          })}
      </View>
    </View>
  )
}

/** StakePicker: "Bet with" + USDC, a recessed well of amounts, the picked one on the lavender keycap. */
export function StakePicker({ value, options, onChange, disabled, balance }: { value: number; options: number[]; onChange: (v: number) => void; disabled?: boolean; balance?: number }) {
  return (
    <View style={[{ gap: 4 }, disabled && { opacity: 0.5 }]}>
      <View style={st.stakeHead}>
        <Text style={st.label}>Bet with</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={st.usdc}>
            <Text style={st.usdcS}>$</Text>
          </View>
          {/* what you bet from: the demo USDC balance, beside the amounts */}
          <Text style={st.usdcT}>{balance == null ? 'USDC' : usd2(balance)}</Text>
          {balance != null && <Text style={st.demoK}>demo</Text>}
        </View>
      </View>
      <View style={[st.stakeWell, { marginTop: 10 }]}>
        {options.map((v) => {
          const on = v === value
          return (
            <Pressable key={v} disabled={disabled} onPress={() => !on && (void Haptics.selectionAsync().catch(() => {}), onChange(v))} style={[st.cell, on && st.cellOn]}>
              <Text style={[st.cellText, on && { color: C.lavInk }]}>${v}</Text>
            </Pressable>
          )
        })}
      </View>
    </View>
  )
}

export type KeyView = { text: string; state: 'idle' | 'held' | 'disabled'; tone: 'up' | 'down' | null }

/** The hold switch bank (HoldButton look "skeu"): two segments split by a black seam; held, one sinks and lights. */
export function HoldBank({ long, short, onPress, onRelease }: { long: KeyView; short: KeyView; onPress: (side: 'long' | 'short') => void; onRelease: () => void }) {
  return (
    <View style={st.bank}>
      <HoldSeg side="long" v={long} onPress={onPress} onRelease={onRelease} />
      <HoldSeg side="short" v={short} onPress={onPress} onRelease={onRelease} />
    </View>
  )
}

function HoldSeg({ side, v, onPress, onRelease }: { side: 'long' | 'short'; v: KeyView; onPress: (s: 'long' | 'short') => void; onRelease: () => void }) {
  const [down, setDown] = useState(false)
  const held = v.state === 'held' || down
  const lit = side === 'long' ? '114,255,198' : '255,143,110'
  const glow = useRef(new Animated.Value(0)).current
  useEffect(() => {
    Animated.timing(glow, { toValue: held ? 1 : 0, duration: held ? 90 : 260, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start()
  }, [held, glow])
  const r = side === 'long' ? { borderTopLeftRadius: R.well, borderBottomLeftRadius: R.well } : { borderTopRightRadius: R.well, borderBottomRightRadius: R.well }
  const ink = v.tone === 'up' ? C.long : v.tone === 'down' ? C.loss : held ? '#fff' : '#8a8a8e'
  return (
    <Pressable
      testID={`hold-${side}`}
      disabled={v.state === 'disabled'}
      onPressIn={() => (setDown(true), void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {}), onPress(side))}
      onPressOut={() => (setDown(false), onRelease())}
      style={[st.seg, r, held ? st.segHeld : st.segRest, v.state === 'disabled' && { opacity: 0.55 }]}
    >
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, r, { opacity: glow, boxShadow: `inset 0 0 0 1px rgba(${lit},0.55), inset 0 3px 8px rgba(0,0,0,0.55), inset 0 -16px 24px rgba(${lit},0.22)` }]}
      />
      <Text numberOfLines={1} style={[st.segText, { color: ink, textShadowColor: held ? `rgba(${lit},0.9)` : 'rgba(0,0,0,0.6)', textShadowRadius: held ? 12 : 0, textShadowOffset: { width: 0, height: held ? 0 : -1 } }]}>
        {v.text}
      </Text>
    </Pressable>
  )
}

const st = StyleSheet.create({
  label: { fontFamily: F.sans, fontSize: 14, letterSpacing: -0.14, color: C.muted },
  cap: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 30, paddingHorizontal: 11, borderRadius: R.r, backgroundColor: C.chipOn, boxShadow: SH.plate },
  capGlyph: { width: 6, height: 6, borderRadius: 1, backgroundColor: C.muted },
  capText: { fontFamily: F.sansMed, fontSize: 13, letterSpacing: -0.13, color: C.ink },
  levHead: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' },
  levVal: { fontFamily: F.monoBold, fontSize: 20, letterSpacing: -0.8 },
  levX: { fontFamily: F.mono, fontSize: 16, opacity: 0.8 },
  track: { height: 44, borderRadius: R.well, backgroundColor: C.holdWell, boxShadow: SH.holdWell },
  ticks: { position: 'absolute', top: 4, bottom: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  tick: { width: 1, height: 8, borderRadius: 1, backgroundColor: C.embossHi, boxShadow: `1px 0 0 ${C.embossLo}` },
  fill: { position: 'absolute', top: 4, bottom: 4, borderRadius: R.r },
  thumb: { position: 'absolute', top: 4, bottom: 4, borderRadius: R.r, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3 },
  grip: { width: 1.5, height: 12, borderRadius: 1, backgroundColor: C.lavInk, opacity: 0.85 },
  detent: { fontFamily: F.mono, fontSize: 12, color: C.muted, letterSpacing: -0.24 },
  stakeHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 2 },
  usdc: { width: 16, height: 16, borderRadius: 8, backgroundColor: '#2775ca', alignItems: 'center', justifyContent: 'center' },
  usdcS: { color: '#fff', fontFamily: F.sansSemi, fontSize: 10, lineHeight: 12 },
  demoK: { fontFamily: F.sans, fontSize: 13, color: C.muted, marginLeft: -2 },
  usdcT: { fontFamily: F.mono, fontSize: 13, color: C.ink2, letterSpacing: -0.26 },
  stakeWell: { flexDirection: 'row', gap: 2, padding: 4, borderRadius: R.well, backgroundColor: C.holdWell, boxShadow: SH.holdWell },
  cell: { flex: 1, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: R.r },
  cellOn: { backgroundImage: KEY_LAV, backgroundColor: '#2a2366', boxShadow: SH.keyLav },
  cellText: { fontFamily: F.monoMed, fontSize: 15, letterSpacing: -0.3, color: C.muted },
  bank: { flexDirection: 'row', gap: 1, borderRadius: R.well, backgroundColor: '#000', overflow: 'hidden', boxShadow: '0 0 0 1.5px #000, 0 1px 0 1.5px rgba(255,255,255,0.06), 0 14px 30px rgba(0,0,0,0.55)' },
  seg: { flex: 1, height: 84, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  segRest: { backgroundImage: 'linear-gradient(180deg, #333335, #262628)', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.08), inset 0 -1px 0 rgba(0,0,0,0.4)' },
  segHeld: { backgroundImage: 'linear-gradient(180deg, #19191a, #1e1e20)', boxShadow: 'inset 0 3px 8px rgba(0,0,0,0.7)' },
  segText: { fontFamily: F.sansMed, fontSize: 14, letterSpacing: -0.14 },
})

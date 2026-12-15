// The web phone's price chart (PriceChart, dot-matrix mode): no stroked line. The price lights the page's own 14px
// dot grid cell by cell, the area under it glows faintly, the price column sits at the right (64px) with the live
// price on a lavender tag. 30 s window, the head at the right edge of the plot.
import { useState } from 'react'
import { Text, View, type LayoutChangeEvent } from 'react-native'
import Svg, { Circle, Rect } from 'react-native-svg'
import { C, F } from '../state/theme.ts'
import { usd2 } from './kit.tsx'

export type Pt = { t: number; p: number }
const PITCH = 14, AXIS = 64, ROW_GAP = 45, WINDOW = 30_000

export function LiveChart({ points, now, offsetY, dimmed }: { points: Pt[]; now: number; offsetY: number; dimmed?: boolean }) {
  const [box, setBox] = useState({ w: 0, h: 0 })
  const onLayout = (e: LayoutChangeEvent) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })
  const { w, h } = box
  const plotR = w - AXIS - 6
  // the window plus the last point before it (the price at the left edge), so a quiet market's line still spans the chart
  const cut = now - WINDOW - 2000
  const lead = points.filter((x) => x.t < cut).at(-1)
  const pts = [...(lead ? [{ t: cut, p: lead.p }] : []), ...points.filter((x) => x.t >= cut)]
  let lo = Infinity, hi = -Infinity
  for (const x of pts) (lo = Math.min(lo, x.p)), (hi = Math.max(hi, x.p))
  const has = pts.length > 1 && w > 0 && h > 0
  if (has) {
    // a flat market still gets a visible range, and never so small that two axis rows round to the same cent
    const nRows = Math.max(2, Math.floor((h - 8) / ROW_GAP))
    const span = Math.max(hi - lo, hi * 0.0002, (0.01 * (nRows + 1)) / 1.24)
    const mid = (hi + lo) / 2
    lo = mid - span * 0.62
    hi = mid + span * 0.62
  }
  const yOf = (p: number) => 12 + (1 - (p - lo) / (hi - lo)) * (h - 36)
  const xOf = (t: number) => plotR - ((now - t) / WINDOW) * plotR
  const priceAt = (t: number) => {
    if (t <= pts[0].t) return pts[0].p
    for (let i = 1; i < pts.length; i++) if (pts[i].t >= t) {
      const a = pts[i - 1], b = pts[i]
      return a.p + ((b.p - a.p) * (t - a.t)) / Math.max(1, b.t - a.t)
    }
    return pts[pts.length - 1].p
  }
  const dots: { x: number; y: number; a: number; on: boolean }[] = []
  let headX = 0, headY = 0
  if (has) {
    const last = pts[pts.length - 1]
    headX = Math.min(plotR, xOf(last.t))
    headY = yOf(last.p)
    // columns and rows on the page grid: dots at 1 + k·14 in screen space; this view starts offsetY down the screen
    const fy = (((1 - offsetY) % PITCH) + PITCH) % PITCH
    const firstX = xOf(pts[0].t)
    for (let cx = 1; cx <= headX + 0.5; cx += PITCH) {
      if (cx < firstX - PITCH) continue
      // the path's vertical extent across this column (half a pitch either side), so a steep move stays one line
      const at = (x: number) => yOf(priceAt(now - ((plotR - Math.min(x, headX)) / plotR) * WINDOW))
      const py = at(cx), pa = at(cx - PITCH / 2), pb = at(cx + PITCH / 2)
      const top = Math.min(py, pa, pb), bot = Math.max(py, pa, pb)
      const colA = Math.min(1, (headX - cx) / PITCH + 0.35)
      for (let cy = fy; cy < h - 2; cy += PITCH) {
        const d = cy < top ? top - cy : cy > bot ? cy - bot : 0
        if (d < PITCH * 0.95) dots.push({ x: cx, y: cy, a: (1 - d / (PITCH * 0.95)) * colA, on: true })
        else if (cy > py) dots.push({ x: cx, y: cy, a: 0.07 * colA, on: false })
      }
    }
  }
  const rows = h > 0 ? Math.max(2, Math.floor((h - 8) / ROW_GAP)) : 0
  const labels = has ? Array.from({ length: rows }, (_, k) => ({ y: 4 + k * ROW_GAP, p: hi - ((4 + k * ROW_GAP + 8 - 12) / (h - 36)) * (hi - lo) })) : []
  const last = has ? pts[pts.length - 1].p : null
  return (
    <View style={{ flex: 1, opacity: dimmed ? 0.45 : 1 }} onLayout={onLayout}>
      {has && (
        <Svg width={w} height={h} style={{ position: 'absolute' }}>
          {dots.map((d, i) => (d.on ? <Circle key={i} cx={d.x} cy={d.y} r={1.5} fill={C.lav} opacity={Math.max(0.12, d.a)} /> : <Circle key={i} cx={d.x} cy={d.y} r={0.9} fill="#fff" opacity={d.a} />))}
          <Rect x={headX - 3} y={headY - 3} width={6} height={6} rx={1} fill="#fff" transform={`rotate(45 ${headX} ${headY})`} />
        </Svg>
      )}
      {labels
        .filter((l) => last == null || Math.abs(l.y + 8 - headY) > 18)
        .filter((l, i, a) => i === 0 || usd2(l.p) !== usd2(a[i - 1].p))
        .map((l) => (
          <Text key={l.y} style={{ position: 'absolute', right: 14, top: l.y, fontFamily: '' + F.mono, fontSize: 11, color: C.muted, letterSpacing: -0.22 }}>
            {usd2(l.p)}
          </Text>
        ))}
      {last != null && (
        <View style={{ position: 'absolute', right: 6, top: headY - 11, height: 22, paddingHorizontal: 8, borderRadius: 6, backgroundColor: C.lav, justifyContent: 'center' }}>
          <Text style={{ fontFamily: F.monoMed, fontSize: 11, color: C.bg, letterSpacing: -0.22 }}>{usd2(last)}</Text>
        </View>
      )}
    </View>
  )
}

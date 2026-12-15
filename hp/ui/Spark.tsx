// A price line as a dot matrix (the web app's chart language): one column per time step, the price cell bright, the
// fill under it quiet. Used for CoinGecko's 7-day sparkline in rows and for the 24 h chart on the trade screen.
import Svg, { Circle } from 'react-native-svg'
import { C } from '../state/theme.ts'

export function DotSpark({ data, cols = 18, rows = 6, pitch = 4, cell = 2.4, color = C.ink2 }: { data: number[]; cols?: number; rows?: number; pitch?: number; cell?: number; color?: string }) {
  const w = cols * pitch, h = rows * pitch
  const dots: { x: number; y: number; a: number }[] = []
  if (data.length > 1) {
    const lo = Math.min(...data), hi = Math.max(...data), span = hi - lo || 1
    for (let c = 0; c < cols; c++) {
      const v = data[Math.round((c / (cols - 1)) * (data.length - 1))]
      const top = Math.round(1 + ((v - lo) / span) * (rows - 1))
      for (let r = 1; r <= rows; r++) dots.push({ x: c * pitch, y: h - r * pitch, a: r === top ? 1 : r < top ? 0.28 : 0.09 })
    }
  } else for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) dots.push({ x: c * pitch, y: r * pitch, a: 0.09 })
  return (
    <Svg width={w} height={h}>
      {dots.map((d, i) => (
        <Circle key={i} cx={d.x + cell / 2} cy={d.y + cell / 2} r={cell / 2} fill={d.a === 1 ? color : C.muted} opacity={d.a === 1 ? 1 : d.a} />
      ))}
    </Svg>
  )
}

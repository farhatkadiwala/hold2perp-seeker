// hold2perp's tokens, ported from the web app (tick-stocks src/ui/tokens.css, dark). Android has no corner-shape, so the
// radii are tokens.css's round-corner fallback (--r-xs 4 … --r-xl 28), not the squircle set.
export const C = {
  bg: '#100f0f',
  surface: '#1a1919',
  chip: '#1f1e1e',
  chipOn: '#2b2a2a',
  holdWell: '#0b0a0a',
  ring: 'rgba(255,255,255,0.08)',
  ring2: 'rgba(255,255,255,0.10)',
  ink: '#ffffff',
  ink2: '#bcbbbb',
  muted: '#8f8e8e',
  lav: '#c0bdff',
  lavInk: '#f4f3ff',
  long: '#1ac18c',
  loss: '#ff6a5c',
  trackOff: '#343333',
  embossHi: '#232323',
  embossLo: '#000000',
  dot: 'rgba(255,255,255,0.04)',
}
export const R = { xs: 4, sm: 8, r: 12, well: 16, lg: 24, xl: 28 }

/** Geist / Geist Mono at the weights the web app uses (loaded in app/index.tsx). */
export const F = {
  sans: 'Geist_400Regular',
  sansMed: 'Geist_500Medium',
  sansSemi: 'Geist_600SemiBold',
  mono: 'GeistMono_400Regular',
  monoLight: 'GeistMono_300Light',
  monoMed: 'GeistMono_500Medium',
  monoBold: 'GeistMono_700Bold',
}

// depth tokens (CSS box-shadow strings; RN 0.88 draws them, inset included)
export const SH = {
  plate: 'inset 0 1px 0 rgba(255,255,255,0.06), 0 0 0 1px rgba(255,255,255,0.08), 0 1px 2px rgba(0,0,0,0.35)',
  holdWell: 'inset 0 1px 2px rgba(0,0,0,0.8), 0 0 0 1px rgba(255,255,255,0.06), 0 1px 0 rgba(255,255,255,0.04)',
  keyLav:
    'inset 0 0 0 1px rgba(192,189,255,0.28), inset 0 1px 0 rgba(235,233,255,0.55), inset 0 -10px 18px -10px rgba(192,189,255,0.35), 0 0 0 1px rgba(10,6,28,0.85), 0 2px 0 #0e0b1e, 0 4px 10px rgba(0,0,0,0.45), 0 0 18px rgba(160,150,255,0.22)',
}
/** The lavender keycap (tokens.css --key-lav), without the blend modes Android lacks. */
export const KEY_LAV =
  'radial-gradient(140% 90% at 50% -20%, rgba(255,255,255,0.16), rgba(255,255,255,0.05) 45%, rgba(255,255,255,0) 80%), linear-gradient(180deg, rgba(150,140,255,0.5), rgba(118,104,240,0.42) 55%, rgba(96,82,210,0.5)), linear-gradient(180deg, #4a3fa6, #3a3090)'

/** The fader's colour: lavender, violet by the middle, pink at the top (LeverageSlider.css --heat). */
export function heat(p: number): string {
  const mix = (a: number[], b: number[], t: number) => a.map((v, i) => Math.round(v + (b[i] - v) * t))
  const lav = [192, 189, 255], vio = [167, 123, 255], pink = [255, 92, 158]
  const t = Math.max(0, Math.min(1, p))
  const c = t <= 0.5 ? mix(lav, vio, t * 2) : mix(vio, pink, (t - 0.5) * 2)
  return `rgb(${c[0]},${c[1]},${c[2]})`
}
export const rgba = (rgb: string, a: number) => rgb.replace('rgb(', 'rgba(').replace(')', `,${a})`)

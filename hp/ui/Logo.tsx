// A CoinGecko coin logo. CoinGecko serves the same images from two hosts; some networks stall coin-images.coingecko.com
// (no error, just a hang), so the logo loads from assets.coingecko.com first and retries once on the other host. A
// plain disc sits behind it, so a slow or failed load never leaves a gap.
import { useState } from 'react'
import { Image, View, type ImageStyle } from 'react-native'
import { C } from '../state/theme.ts'

const A = '://assets.coingecko.com/'
const B = '://coin-images.coingecko.com/'
export const primary = (u: string) => u.replace(B, A)
const other = (u: string) => (u.includes(A) ? u.replace(A, B) : u.replace(B, A))

export function Logo({ uri, size = 18, radius }: { uri?: string | null; size?: number; radius?: number }) {
  const [src, setSrc] = useState(uri ? primary(uri) : null)
  const [retried, setRetried] = useState(false)
  const [dead, setDead] = useState(false)
  const s: ImageStyle = { width: size, height: size, borderRadius: radius ?? size / 2, overflow: 'hidden', backgroundColor: C.chip }
  if (!src || dead) return <View style={s} />
  return <Image source={{ uri: src }} style={s} onError={() => (retried ? setDead(true) : (setRetried(true), setSrc(other(src))))} />
}

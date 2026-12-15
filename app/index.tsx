// hold2perp for Seeker: hold to trade perps (crypto and US stocks) on Phoenix, with CoinGecko's market data.
import { useEffect, useMemo, useState } from 'react'
import { View } from 'react-native'
import { StatusBar } from 'expo-status-bar'
import { useFonts } from 'expo-font'
import { Geist_400Regular, Geist_500Medium, Geist_600SemiBold } from '@expo-google-fonts/geist'
import { GeistMono_300Light, GeistMono_400Regular, GeistMono_500Medium, GeistMono_700Bold } from '@expo-google-fonts/geist-mono'
import { useSeekerWallet } from '@/components/seeker-wallet-provider'
import { AppConfig } from '@/constants/app-config'
import { createDemoSession } from '@/hp/state/session.ts'
import { ALL } from '@/hp/state/catalog.ts'
import { PhoenixWsFeed } from '@/hp/core/feeds-phoenix-ws.ts'
import { balances } from '@/hp/lib/solana.ts'
import { short } from '@/hp/lib/base58.ts'
import { C } from '@/hp/state/theme.ts'
import { Phone } from '@/hp/screens/Phone.tsx'

export default function Home() {
  const [fonts] = useFonts({ Geist_400Regular, Geist_500Medium, Geist_600SemiBold, GeistMono_300Light, GeistMono_400Regular, GeistMono_500Medium, GeistMono_700Bold })
  const { session } = useMemo(() => createDemoSession(), [])
  // the sheet's marks: one socket, each market at most every 2 s (the trade screen's own feed ticks every 250 ms)
  const listFeed = useMemo(() => new PhoenixWsFeed({ intervalMs: 2000 }), [])
  const wallet = useSeekerWallet()
  const acct = wallet.account
  const [bal, setBal] = useState<{ sol: number; usdc: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [marks, setMarks] = useState<Record<string, number>>({})

  useEffect(() => {
    void session.start()
    return () => session.dispose()
  }, [session])

  useEffect(() => {
    const offs = ALL.map((id) => listFeed.subscribe(id, (t) => setMarks((m) => (m[id] === t.price ? m : { ...m, [id]: t.price })), () => {}))
    return () => offs.forEach((o) => o())
  }, [listFeed])

  useEffect(() => {
    if (!acct) return void setBal(null)
    let live = true
    const go = () => balances(acct.address).then((b) => live && setBal(b)).catch(() => {})
    void go()
    const t = setInterval(go, 30_000)
    return () => ((live = false), clearInterval(t))
  }, [acct])

  // Connect = Sign in With Solana through Seeker Connect / MWA: one wallet sheet connects and proves the wallet is yours
  const onWallet = async () => {
    setErr(null)
    setBusy(true)
    try {
      if (acct) await wallet.disconnect()
      else await wallet.signIn({ chainId: wallet.chain, uri: AppConfig.identity.uri, statement: 'Sign in to hold2perp to trade.', issuedAt: new Date().toISOString() })
    } catch (e) {
      setErr(String((e as Error)?.message ?? e).slice(0, 90))
    } finally {
      setBusy(false)
    }
  }

  if (!fonts) return <View style={{ flex: 1, backgroundColor: C.bg }} />
  const label = busy ? 'Connecting…' : acct ? short(acct.address) : 'Connect'
  return (
    <>
      <StatusBar style="light" />
      <Phone session={session} marks={marks} wallet={{ label, busy, error: err, onPress: () => void onWallet() }} />
    </>
  )
}

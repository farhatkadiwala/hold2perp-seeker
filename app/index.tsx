// hold2perp for Seeker: hold to trade perps (crypto and US stocks) on Phoenix, with CoinGecko's market data.
import { useEffect, useMemo, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { StatusBar } from 'expo-status-bar'
import { useSeekerWallet } from '@/components/seeker-wallet-provider'
import { AppConfig } from '@/constants/app-config'
import { createDemoSession } from '@/hp/state/session.ts'
import { ALL } from '@/hp/state/catalog.ts'
import { PhoenixWsFeed } from '@/hp/core/feeds-phoenix-ws.ts'
import { balances } from '@/hp/lib/solana.ts'
import { short } from '@/hp/lib/base58.ts'
import { C, R } from '@/hp/state/theme.ts'
import { Markets } from '@/hp/screens/Markets.tsx'
import { Trade } from '@/hp/screens/Trade.tsx'

export default function Home() {
  const { session } = useMemo(() => createDemoSession(), [])
  // the list's marks: one socket, each market at most every 2 s (the trade screen's own feed ticks every 250 ms)
  const listFeed = useMemo(() => new PhoenixWsFeed({ intervalMs: 2000 }), [])
  const wallet = useSeekerWallet()
  const acct = wallet.account
  const [screen, setScreen] = useState<'markets' | 'trade'>('markets')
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
      else await wallet.signIn({ chainId: wallet.chain, uri: AppConfig.identity.uri, statement: 'Sign in to hold2perp to trade.' })
    } catch (e) {
      setErr(String((e as Error)?.message ?? e).slice(0, 90))
    } finally {
      setBusy(false)
    }
  }

  return (
    <SafeAreaView style={st.app}>
      <StatusBar style="light" />
      <View style={st.top}>
        <Text style={st.word}>
          hold<Text style={{ color: C.lav }}>2</Text>perp
        </Text>
        <Text style={st.mode}>Demo</Text>
        <View style={{ flex: 1 }} />
        <Pressable onPress={onWallet} disabled={busy} style={[st.wallet, acct && st.walletOn]} testID="wallet-button">
          <Text style={[st.walletText, acct && { color: C.ink }]}>{busy ? 'Connecting…' : acct ? `${short(acct.address)}${bal ? `  $${bal.usdc.toFixed(2)}` : ''}` : 'Connect'}</Text>
        </Pressable>
      </View>
      {err && <Text style={st.err}>{err}</Text>}
      {screen === 'markets' ? (
        <Markets session={session} marks={marks} onOpen={(id) => (session.selectMarket(id), setScreen('trade'))} />
      ) : (
        <Trade session={session} onBack={() => setScreen('markets')} />
      )}
    </SafeAreaView>
  )
}

const st = StyleSheet.create({
  app: { flex: 1, backgroundColor: C.bg },
  top: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 4 },
  word: { color: C.ink, fontSize: 20, fontWeight: '600', letterSpacing: -0.6 },
  mode: { color: C.lav, fontSize: 12, borderWidth: 1, borderColor: C.lav, borderRadius: R.sm, paddingHorizontal: 8, paddingVertical: 3 },
  wallet: { borderRadius: R.sm, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: C.lavSel },
  walletOn: { backgroundColor: C.chip },
  walletText: { color: C.lav, fontSize: 13, fontWeight: '600' },
  err: { color: C.loss, fontSize: 12, paddingHorizontal: 16 },
})

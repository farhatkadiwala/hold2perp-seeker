# hold2perp for Seeker

Hold to trade perps on your phone. Hold **long** or **short**, let go to close.

Perps on [Phoenix](https://phoenix.trade) for crypto (BTC, ETH, SOL, HYPE, ZEC, ORE) and US stocks (Anthropic, SpaceX, NVIDIA, Tesla, Oracle, Micron, Cerebras, Robinhood), with market data from the CoinGecko API.

Built for the Superteam × CoinGecko **Long Tail** hackathon, Seeker Mobile Apps track.

- **Demo video:** [youtu.be/-Os1EKaVtq8](https://youtu.be/-Os1EKaVtq8)
- **APK:** [hold2perp-seeker-v1.1.0.apk](https://github.com/farhatkadiwala/hold2perp-seeker/releases/download/v1.1.0/hold2perp-seeker-v1.1.0.apk) (Android 7+, arm64 phones and x86_64 emulators)

| Trade screen | Press to open |
| --- | --- |
| <img src="docs/screens/1-trade.jpg" width="400"> | <img src="docs/screens/2-press-to-open.jpg" width="400"> |
| **Holding long** | **Markets** |
| <img src="docs/screens/3-holding-long.jpg" width="400"> | <img src="docs/screens/4-markets.jpg" width="400"> |

## How it works

One screen:

1. **Header:** the market you're on (tap to switch) and your wallet.
2. **Price:** Phoenix's live mark, with CoinGecko's 24h change under it.
3. **Chart:** the last 30 seconds of Phoenix's price.
4. **Order card:** leverage (up to each market's Phoenix cap), stake ($5–$50), and two keys: hold to long, hold to short. Release to close.

The market sheet has three tabs: **Stocks**, **Crypto** and **Trending**.

## CoinGecko API

- **`/coins/markets`** gives every market its logo, spot price, 24h change and 24h volume. It is one read for all 14 markets, refreshed every minute. Trending refreshes every 5 minutes.
- **Basis:** each market row shows how far Phoenix's perp trades above or below CoinGecko's spot. Stocks use their tokenized shares on Solana (xStocks) as spot.
- **`/search/trending`** fills the Trending tab. Trending coins that Phoenix lists open straight into a trade.
- **Credit:** "Data by CoinGecko API" shows on the chart and under the market list, linking to coingecko.com.
- **No API key in the APK:** the app reads the public API by default. For a paid key, deploy `proxy/api/cg.ts` (a Vercel function). It adds the key on the server, allows only the endpoints the app uses, and caches for 20 s. Then build with `EXPO_PUBLIC_CG_BASE=https://<your-proxy>/api/cg`.

Code: `hp/lib/coingecko.ts`, `hp/state/hooks.ts`, `hp/ui/MarketSheet.tsx`.

## Solana

- **Sign in with Solana** through Mobile Wallet Adapter: Seed Vault on Seeker, or Phantom, Solflare or Fake Wallet elsewhere. The wallet signs a SIWS message, and the session is restored on the next launch (`app/index.tsx`).
- **Mainnet balances:** SOL and USDC for the connected wallet, read from Solana RPC (`hp/lib/solana.ts`).
- **Phoenix:**
  - live marks over one WebSocket (`hp/core/feeds-phoenix-ws.ts`);
  - price history for the chart (`hp/core/phoenix-history.ts`);
  - Phoenix's own market list, leverage caps, fees and US market hours (`hp/core/phoenixCatalog.ts`).
- **Scaffold:** `npx solana-mobile create` with the `expo-kit-minimal` template.

## Demo mode

Trades in this build use a $1,000 demo balance. They fill at Phoenix's live mark, with Phoenix's leverage caps, fees and market hours, so a stock can't open while its market is closed.

The web app at [hold2perp.com](https://hold2perp.com) places the same trades with real USDC on Phoenix.

## Run it

Needs Node 22+, JDK 17 and the Android SDK.

```bash
cp .env.example .env    # optional: EXPO_PUBLIC_CG_BASE for the proxy
npm install
npm run android         # builds, installs on the emulator or a USB phone, starts Metro
```

To test the wallet on an emulator, install Solana Mobile's Fake Wallet with `adb install`. It's `fakewallet-v1-debug.apk` from the [mobile-wallet-adapter v2.1.1 release](https://github.com/solana-mobile/mobile-wallet-adapter/releases/tag/v2.1.1).

Release APK:

```bash
npx expo prebuild -p android
cd android && ./gradlew app:assembleRelease -PreactNativeArchitectures=arm64-v8a,x86_64
# → android/app/build/outputs/apk/release/app-release.apk
```

## Tests

```bash
npm run test:core       # trading core, CoinGecko client, Phoenix feed, base58 (40 tests)
```

# hold2perp for Seeker

Hold to trade perps on your phone. Press and hold **long** or **short**, let go to close. Crypto (BTC, ETH, SOL, HYPE, ZEC, ORE) and US stocks (Anthropic, SpaceX, NVIDIA, Tesla, Oracle, Micron, Cerebras, Robinhood) on [Phoenix](https://phoenix.trade), with CoinGecko's market data on every market.

Built for the Superteam × CoinGecko **Long Tail** hackathon, Seeker Mobile Apps track.

**APK:** [hold2perp-seeker-v1.0.0.apk](https://github.com/farhatkadiwala/hold2perp-seeker/releases/download/v1.0.0/hold2perp-seeker-v1.0.0.apk) (Android 7+, arm64 phones and x86_64 emulators) · **Demo video:** [docs/demo.mp4](docs/demo.mp4) (88 s, emulator with Fake Wallet)

| Markets | Hold to trade | Trending | Sign in with Solana |
| --- | --- | --- | --- |
| ![Markets](docs/1-markets.png) | ![Hold to trade](docs/2-hold-to-trade.png) | ![Trending](docs/3-trending.png) | ![Sign in](docs/4-sign-in.png) |

## How the CoinGecko API is used

CoinGecko is the app's market data. Every market pairs Phoenix's perp with a CoinGecko coin as its spot. Stocks are paired with their tokenized shares on Solana (xStocks: NVDAx, SPCXx, TSLAx and others).

- **Markets list:** logo, 24h change, 24h volume and the 7-day sparkline for every market come from `/coins/markets` (one read for all 14, refreshed every minute).
- **Basis:** the perp's premium or discount to CoinGecko's spot price, on every row and on the trade screen. A trader sees at a glance when a perp runs rich or cheap.
- **Trade screen:** CoinGecko's 24 h chart (`/coins/{id}/market_chart`), plus 24h and 7d change, volume and market cap.
- **Trending:** what CoinGecko users are searching right now (`/search/trending`), with the coins you can trade here marked **Trade**.
- **Attribution:** "Data by CoinGecko API" sits under every screen that shows CoinGecko data, and links to coingecko.com.
- **No key in the APK:** the v1.0.0 APK reads CoinGecko's public API with no key at all. For a paid key there is a proxy (`proxy/api/cg.ts`, a Vercel function): it adds `COINGECKO_API_KEY` on the server, allows only the four read endpoints the app uses, and caches for 20 s so every phone shares one read. Build with `EXPO_PUBLIC_CG_BASE=https://<your-proxy>/api/cg` to use it. Rate limits are handled (429s retried with `Retry-After`), and the last good data is kept on the phone so a cold start shows it at once.

Code: `hp/lib/coingecko.ts`, `hp/state/hooks.ts`, `hp/screens/Markets.tsx`, `hp/screens/Trade.tsx`.

## How Solana Mobile is used

- **Seeker Connect / Mobile Wallet Adapter:** "Connect" opens the phone's wallet (Seed Vault on Seeker; Phantom, Solflare or Fake Wallet elsewhere). One sheet authorizes the app on Solana mainnet and signs a Sign in With Solana message, so the app knows the wallet is yours. The session is restored on the next launch (`app/index.tsx`, `components/seeker-wallet-provider.tsx`).
- **Scaffolded from the official template:** `npx solana-mobile create` with `expo-kit-minimal` (Expo, React Native, Solana Kit, Seeker Connect).
- **Mainnet balances:** SOL and USDC for the connected wallet, read from Solana RPC (`hp/lib/solana.ts`).
- **Phoenix:** live mark prices from Phoenix's mainnet WebSocket, one socket for every market on screen (`hp/core/feeds-phoenix-ws.ts`), and Phoenix's own market list, leverage caps, fees and US market hours (`hp/core/phoenixCatalog.ts`, `hp/core/hours.ts`).
- **Native feel:** haptics on every press, and a stronger one when the position is live.

## Demo mode

Trades in this build are on paper: $1,000, filled at Phoenix's live mark with Phoenix's own leverage caps, fees and market hours (a stock can't open when its market is closed). The web app at [hold2perp.com](https://hold2perp.com) places the same trades with real USDC on Phoenix.

## What was built for this hackathon (from 1 Dec)

hold2perp started as a web app. This native Android app, the CoinGecko integration (spot pairing, basis, trending, charts, facts) and the CoinGecko proxy are new for Long Tail. The trading core (`hp/core/`) is shared with the web app.

## Run it

Needs Node 22+, JDK 17 and the Android SDK.

```bash
cp .env.example .env    # set EXPO_PUBLIC_CG_BASE to your proxy (leave unset to use the public API)
npm install
npm run android         # builds, installs on the emulator or a USB phone, starts Metro
```

Testing the wallet on an emulator: install Solana Mobile's Fake Wallet (`fakewallet-v1-debug.apk` from the
[mobile-wallet-adapter v2.1.1 release](https://github.com/solana-mobile/mobile-wallet-adapter/releases/tag/v2.1.1)) with `adb install`.

Release APK (what the GitHub release ships):

```bash
npx expo prebuild -p android
cd android && ./gradlew app:assembleRelease -PreactNativeArchitectures=arm64-v8a,x86_64
# → android/app/build/outputs/apk/release/app-release.apk
```

## Tests

```bash
npm run test:core       # core trading, CoinGecko client, Phoenix feed, base58; one live demo trade against Phoenix
```

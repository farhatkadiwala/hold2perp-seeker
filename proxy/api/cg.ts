// CoinGecko proxy for the hold2perp Android app. The app calls  <this host>/api/cg?p=/coins/markets?...  and this
// function adds the key on the server (COINGECKO_API_KEY, a Vercel env var), so no key ships in the APK.
// Only read endpoints the app uses are allowed, and responses are cached at the edge for 20 s, so every phone
// shares one CoinGecko read instead of each spending the rate limit.
export const config = { runtime: 'nodejs' }

const ALLOWED = [/^\/coins\/markets\?/, /^\/search\/trending$/, /^\/coins\/[a-z0-9-]+\/market_chart\?/, /^\/simple\/price\?/]

export default async function handler(req: Request): Promise<Response> {
  const p = new URL(req.url).searchParams.get('p') ?? ''
  if (!ALLOWED.some((r) => r.test(p))) return new Response('not allowed', { status: 400 })
  const key = process.env.COINGECKO_API_KEY
  // Analyst/Pro keys use the pro host and header; no key falls back to the public API
  const base = key ? 'https://pro-api.coingecko.com/api/v3' : 'https://api.coingecko.com/api/v3'
  const r = await fetch(base + p, { headers: key ? { 'x-cg-pro-api-key': key, accept: 'application/json' } : { accept: 'application/json' } })
  return new Response(r.body, {
    status: r.status,
    headers: {
      'content-type': r.headers.get('content-type') ?? 'application/json',
      'cache-control': r.ok ? 'public, s-maxage=20, stale-while-revalidate=60' : 'no-store',
      ...(r.headers.get('retry-after') ? { 'retry-after': r.headers.get('retry-after')! } : {}),
    },
  })
}

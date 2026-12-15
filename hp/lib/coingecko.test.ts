import { test } from 'node:test'
import assert from 'node:assert/strict'
import { basisPct, cg, cgUrl, compactUsd, markets, toMarket, CG_ID } from './coingecko.ts'

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })

test('coingecko: a market row maps every field the app shows', () => {
  const m = toMarket({ id: 'nvidia-xstock', symbol: 'nvdax', name: 'NVIDIA xStock', image: 'i', current_price: 123.88, price_change_percentage_24h_in_currency: -0.4, price_change_percentage_7d_in_currency: 2.1, total_volume: 6406673, market_cap: 124761207, market_cap_rank: 190, ath: 140, sparkline_in_7d: { price: [120, NaN, 123] }, last_updated: '2026-12-15T14:00:00Z' })
  assert.equal(m.price, 123.88)
  assert.equal(m.change24h, -0.4)
  assert.deepEqual(m.spark7d, [120, 123]) // a gap in the sparkline is dropped, not drawn as zero
  assert.equal(m.updatedAt, Date.parse('2026-12-15T14:00:00Z'))
})

test('coingecko: one /coins/markets read for every market, with the sparkline', async () => {
  let url = ''
  const f = (async (u: string) => ((url = u), ok([]))) as unknown as typeof fetch
  await markets(Object.values(CG_ID), f)
  assert.match(url, /\/coins\/markets\?vs_currency=usd&ids=bitcoin,ethereum/)
  assert.match(url, /sparkline=true/)
  assert.equal(Object.keys(CG_ID).length, 14) // every Phoenix market has a spot
})

test('coingecko: a 429 waits and asks again; a 404 fails at once', async () => {
  let n = 0
  const f = (async () => (++n < 2 ? new Response('', { status: 429, headers: { 'retry-after': '0.01' } }) : ok({ x: 1 }))) as unknown as typeof fetch
  assert.deepEqual(await cg('/x', f, ''), { x: 1 })
  assert.equal(n, 2)
  const nf = (async () => new Response('', { status: 404 })) as unknown as typeof fetch
  await assert.rejects(cg('/y', nf, ''), /404/)
})

test('coingecko: basis is the perp over spot, in percent; compact dollars', () => {
  assert.equal(basisPct(101, 100), 1)
  assert.equal(basisPct(null, 100), null)
  assert.equal(compactUsd(919_222_632_173), '$919B')
  assert.equal(compactUsd(84_756_246), '$84.8M')
  assert.equal(compactUsd(940), '$940')
})

test('coingecko: through the proxy the path rides in ?p=, straight to the API it is appended', () => {
  assert.equal(cgUrl('/search/trending', 'https://h.app/api/cg'), 'https://h.app/api/cg?p=%2Fsearch%2Ftrending')
  assert.equal(cgUrl('/search/trending', 'https://api.coingecko.com/api/v3'), 'https://api.coingecko.com/api/v3/search/trending')
})

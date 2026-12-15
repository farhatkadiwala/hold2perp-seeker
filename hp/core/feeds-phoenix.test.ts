import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PhoenixPollFeed } from './feeds-phoenix.ts'

test('phoenix feed: marks arrive as ticks; the last subscriber leaving stops the reads', async () => {
  let reads = 0
  const f = (async () => (reads++, new Response(JSON.stringify({ markPrice: { price: 56.15 } })))) as unknown as typeof fetch
  const feed = new PhoenixPollFeed({ pollMs: 20, fetch: f })
  const ticks: number[] = []
  const statuses: string[] = []
  const off = feed.subscribe('SOL', (t) => ticks.push(t.price), (s) => statuses.push(s))
  await new Promise((r) => setTimeout(r, 70))
  off()
  const n = reads
  await new Promise((r) => setTimeout(r, 60))
  assert.ok(ticks.length >= 2 && ticks.every((p) => p === 56.15))
  assert.deepEqual(statuses.slice(0, 2), ['connecting', 'live'])
  assert.ok(reads <= n + 1, 'no reads after unsubscribe')
  assert.equal(feed.last('SOL'), null) // stream gone
})

test('phoenix feed: refused reads go stale, then offline, and keep trying', async () => {
  const f = (async () => new Response('', { status: 429 })) as unknown as typeof fetch
  const feed = new PhoenixPollFeed({ pollMs: 1, fetch: f })
  const statuses: string[] = []
  const off = feed.subscribe('BTC', () => {}, (s) => statuses.push(s))
  await new Promise((r) => setTimeout(r, 120))
  off()
  assert.equal(statuses[1], 'stale')
  assert.ok(statuses.includes('offline'))
})

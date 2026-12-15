// Live: Phoenix's WebSocket delivers SOL and NVDA marks, throttled per market, and closes when the last sub leaves.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PhoenixWsFeed } from './feeds-phoenix-ws.ts'

test('PhoenixWsFeed: live marks for crypto and a stock, throttled', async () => {
  const f = new PhoenixWsFeed({ intervalMs: 500 })
  const got: Record<string, number[]> = { SOL: [], NVDA: [] }
  const offs = ['SOL', 'NVDA'].map((m) => f.subscribe(m, (t) => got[m].push(t.price), () => {}))
  await new Promise((r) => setTimeout(r, 3200))
  offs.forEach((o) => o())
  for (const m of ['SOL', 'NVDA']) {
    assert.ok(got[m].length >= 3, `${m} ticks ${got[m].length}`)
    assert.ok(got[m].length <= 9, `${m} throttled, got ${got[m].length}`)
    assert.ok(got[m].every((p) => p > 0))
  }
  assert.equal(f.last('SOL'), null) // stream released
})

test('PhoenixWsFeed: a socket closed before it opens cannot revive the feed', async () => {
  const made: FakeWs[] = []
  class FakeWs {
    onopen: (() => void) | null = null
    onmessage: ((e: { data: string }) => void) | null = null
    onclose: (() => void) | null = null
    onerror: (() => void) | null = null
    sent: string[] = []
    constructor() {
      made.push(this)
    }
    send(m: string) {
      this.sent.push(m)
    }
    close() {}
  }
  const f = new PhoenixWsFeed({ WebSocket: FakeWs as unknown as typeof WebSocket })
  const off = f.subscribe('SOL', () => {}, () => {})
  const first = made[0]
  off() // last sub leaves: feed closes first socket
  first.onopen?.() // handlers were cleared, so nothing happens even if it fires late
  const got: number[] = []
  f.subscribe('ETH', (t) => got.push(t.price), () => {}) // must not throw
  const second = made[1]
  second.onopen!()
  assert.deepEqual(second.sent.map((m) => JSON.parse(m).subscription.symbol), ['ETH'])
  second.onmessage!({ data: JSON.stringify({ channel: 'markPrice', symbol: 'ETH', markPrice: 3000 }) })
  assert.deepEqual(got, [3000])
  f.close()
})

test('history fills a chart window that opens mid-session from Phoenix REST (live)', async () => {
  const f = new PhoenixWsFeed()
  const h = await f.history('BTC', 30_000)
  assert.ok(h.length >= 2, 'at least two points')
  assert.ok(h.at(-1)!.time - h[0].time >= 25_000, 'spans the window')
  assert.ok(h.every((p) => p.price > 0))
})

test('a socket that goes silent (half-open after a network switch) is redialled, and ticks resume', async () => {
  const made: any[] = []
  class Fake {
    onopen: any; onmessage: any; onclose: any; onerror: any
    sent: string[] = []
    constructor() {
      made.push(this)
      const n = made.length
      setTimeout(() => {
        this.onopen?.()
        // the first socket never speaks again; the redialled one delivers a mark once subscribed
        if (n > 1) this.onmessage?.({ data: JSON.stringify({ channel: 'markPrice', symbol: 'BTC', markPrice: 50000 }) })
      }, 5)
    }
    send(x: string) { this.sent.push(x) }
    close() {}
  }
  const f = new PhoenixWsFeed({ WebSocket: Fake as any, staleMs: 100, intervalMs: 0 })
  const got: number[] = []
  const off = f.subscribe('BTC', (t) => got.push(t.price), () => {})
  await new Promise((r) => setTimeout(r, 2500))
  off()
  f.close()
  assert.ok(made.length >= 2, `redialled (sockets made: ${made.length})`)
  assert.ok(made[1].sent.some((x: string) => x.includes('BTC')), 'resubscribed on the new socket')
  assert.ok(got.includes(50000), 'ticks resume')
})

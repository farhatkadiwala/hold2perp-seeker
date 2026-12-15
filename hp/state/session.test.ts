import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDemoSession } from './session.ts'

// live: reads Phoenix's real market list and mark price (network), then holds a demo long on SOL for ~2 s
test('demo session: Phoenix markets load and a paper hold on SOL opens and closes at the live mark', { timeout: 30_000 }, async () => {
  const { session } = createDemoSession()
  await session.start()
  for (let i = 0; i < 100 && !session.getState().markets.length; i++) await new Promise((r) => setTimeout(r, 200))
  assert.ok(session.getState().markets.some((m) => m.id === 'NVDA'), 'stocks listed')
  session.selectMarket('SOL')
  for (let i = 0; i < 50 && session.getState().feed !== 'live'; i++) await new Promise((r) => setTimeout(r, 200))
  const before = session.getState().balance
  await session.press('long')
  for (let i = 0; i < 30 && session.getState().phase !== 'open'; i++) await new Promise((r) => setTimeout(r, 100))
  assert.equal(session.getState().phase, 'open')
  await new Promise((r) => setTimeout(r, 1500))
  session.release()
  for (let i = 0; i < 30 && session.getState().phase !== 'idle'; i++) await new Promise((r) => setTimeout(r, 100))
  const s = session.getState()
  assert.equal(s.trades[0]?.market, 'SOL')
  assert.notEqual(s.balance, before)
  session.dispose()
})

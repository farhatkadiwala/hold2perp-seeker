import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hoursAt, sessionAt, whenLabel, type Calendar } from './hours.ts'
import { daysToEarnings, hoursFor } from './phoenixCatalog.ts'

// The shape of Phoenix's us_equities_extended calendar (phoenixcdn.trade, read 2026-12-14), weekdays abbreviated.
const wk = {
  OVERNIGHT: [{ start: '00:00:00', end: '04:00:00' }, { start: '20:00:00', end: '00:00:00' }],
  PRE_MARKET: [{ start: '04:00:00', end: '09:30:00' }],
  CASH_SESSION: [{ start: '09:30:00', end: '16:00:00' }],
  POST_MARKET: [{ start: '16:00:00', end: '20:00:00' }],
}
const cal: Calendar = {
  id: 'us_equities_extended',
  weekly_schedule: {
    Mon: wk, Tue: wk, Wed: wk, Thu: wk,
    Fri: { ...wk, OVERNIGHT: [wk.OVERNIGHT[0]], INTERNAL: [{ start: '20:00:00', end: '00:00:00' }] },
    Sat: { INTERNAL: [{ start: '00:00:00', end: '12:00:00' }, { start: '12:00:00', end: '00:00:00' }] },
    Sun: { INTERNAL: [{ start: '00:00:00', end: '20:00:00' }], OVERNIGHT: [{ start: '20:00:00', end: '00:00:00' }] },
  },
  date_overrides: { '2026-12-25': { INTERNAL: [{ start: '00:00:00', end: '00:00:00' }] } },
}
const at = (iso: string) => Date.parse(iso)

test('sessions follow Eastern time (EST = UTC−5 in December)', () => {
  assert.equal(sessionAt(cal, at('2026-12-14T13:00:00Z')), 'pre') // Mon 08:00
  assert.equal(sessionAt(cal, at('2026-12-14T14:30:00Z')), 'regular') // Mon 09:30, the open itself
  assert.equal(sessionAt(cal, at('2026-12-14T21:05:00Z')), 'after') // Mon 16:05
  assert.equal(sessionAt(cal, at('2026-12-15T02:00:00Z')), 'overnight') // Mon 21:00
  assert.equal(sessionAt(cal, at('2026-12-19T12:00:00Z')), 'closed') // Sat
})

test('the weekend close and reopen match Phoenix (nextMarketTransitionUtc 2026-12-19T01:00Z)', () => {
  const fri = hoursAt(cal, at('2026-12-18T20:30:00Z'))
  assert.deepEqual([fri.open, fri.next], [true, at('2026-12-19T01:00:00Z')])
  const sat = hoursAt(cal, at('2026-12-19T15:00:00Z'))
  assert.deepEqual([sat.open, sat.session, sat.next], [false, 'closed', at('2026-12-21T01:00:00Z')]) // Sun 20:00 ET
})

test('a holiday override closes a weekday', () => {
  assert.equal(sessionAt(cal, at('2026-12-25T16:00:00Z')), 'closed')
})

test('labels name the Eastern day', () => {
  const now = at('2026-12-19T15:00:00Z') // Sat 10:00 ET
  assert.equal(whenLabel(at('2026-12-21T01:00:00Z'), now), 'tomorrow 8:00 PM')
  assert.equal(whenLabel(at('2026-12-21T01:00:00Z'), at('2026-12-19T01:30:00Z')), 'Sun 8:00 PM')
})

test('crypto never closes; a missing calendar never locks a stock', () => {
  const now = at('2026-12-19T15:00:00Z')
  assert.equal(hoursFor({ id: 'BTC', cls: 'crypto', logo: null, color: null, earnings: null, calendarUri: null }, cal, now).open, true)
  assert.equal(hoursFor({ id: 'ANT', cls: 'stocks', logo: null, color: null, earnings: null, calendarUri: 'x' }, null, now).open, true)
  assert.equal(hoursFor({ id: 'ANT', cls: 'stocks', logo: null, color: null, earnings: null, calendarUri: 'x' }, cal, now).open, false)
})

test('earnings within a week', () => {
  assert.equal(daysToEarnings({ date: '2026-12-14', time: 'amc' }, '2026-12-14'), 0)
  assert.equal(daysToEarnings({ date: '2026-12-17', time: 'amc' }, '2026-12-14'), 3)
  assert.equal(daysToEarnings({ date: '2027-02-24', time: null }, '2026-12-14'), null)
  assert.equal(daysToEarnings({ date: '2026-12-10', time: null }, '2026-12-14'), null)
})

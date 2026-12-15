// Trading hours for Phoenix's stock markets, from the calendar Phoenix publishes with each market
// (metadata.calendar.calendarUri, e.g. phoenixcdn.trade/calendars/us_equities_extended.json).
// The calendar is in US Eastern time: per weekday, named sessions with [start, end) clock times, plus date overrides
// (holidays, early closes). Every session except INTERNAL trades (OVERNIGHT, PRE_MARKET, CASH_SESSION, POST_MARKET);
// INTERNAL is Phoenix's closed state (Fri 20:00 → Sun 20:00 ET). Checked 2026-12-14: Phoenix's own
// nextMarketTransitionUtc for ANT is 2026-12-19T01:00Z = Fri 20:00 EST, the start of INTERNAL.

export type Span = { start: string; end: string } // 'HH:MM:SS', end '00:00:00' = midnight
export type DaySchedule = Partial<Record<string, Span[]>>
export type Calendar = { id: string; weekly_schedule: Record<string, DaySchedule>; date_overrides?: Record<string, DaySchedule> }

export type SessionName = 'overnight' | 'pre' | 'regular' | 'after' | 'closed'
export type Hours = { session: SessionName; open: boolean; /** ms epoch of the next open↔closed change, null if none within a week */ next: number | null }

const NAMES: Record<string, SessionName> = { OVERNIGHT: 'overnight', PRE_MARKET: 'pre', CASH_SESSION: 'regular', POST_MARKET: 'after', INTERNAL: 'closed' }
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const TZ = 'America/New_York'

const parts = new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short', hourCycle: 'h23' })

/** The Eastern wall clock at `t`: date key, weekday, seconds since midnight. */
export function eastern(t: number) {
  const p: Record<string, string> = {}
  for (const x of parts.formatToParts(t)) p[x.type] = x.value
  return { date: `${p.year}-${p.month}-${p.day}`, day: p.weekday, sec: Number(p.hour) * 3600 + Number(p.minute) * 60 + Number(p.second) }
}

const secs = (hms: string) => {
  const [h, m, s] = hms.split(':').map(Number)
  return h * 3600 + m * 60 + (s || 0)
}

/** Which session the calendar puts at `t` (a gap in the schedule counts as closed). */
export function sessionAt(cal: Calendar, t: number): SessionName {
  const e = eastern(t)
  const day = cal.date_overrides?.[e.date] ?? cal.weekly_schedule[e.day] ?? {}
  for (const [name, spans] of Object.entries(day)) {
    for (const s of spans ?? []) {
      const a = secs(s.start)
      const b = s.end === '00:00:00' ? 86400 : secs(s.end)
      if (e.sec >= a && e.sec < b) return NAMES[name] ?? 'closed'
    }
  }
  return 'closed'
}

const memo = new Map<string, Hours>()
/** The session now and when the market next opens (if closed) or closes (if open), right to the minute.
 *  Scans in 15-minute strides (every boundary in Phoenix's calendars is on :00 or :30), then narrows to the minute.
 *  Memoised per calendar per minute: the screen asks for every stock on every render, and each probe formats a date
 *  (the first version stepped a minute at a time, ~6,500 probes per stock per render, and dropped the page to 5 fps). */
export function hoursAt(cal: Calendar, now: number): Hours {
  const minute = Math.floor(now / 60_000)
  const key = `${cal.id}:${minute}`
  const hit = memo.get(key)
  if (hit) return hit
  const session = sessionAt(cal, now)
  const open = session !== 'closed'
  const flips = (t: number) => (sessionAt(cal, t) !== 'closed') !== open
  const min = 60_000, stride = 15 * min
  let next: number | null = null
  for (let t = (minute + 1) * min; t < now + 8 * 86_400_000; t += stride) {
    if (!flips(t)) continue
    let a = Math.max((minute + 1) * min, t - stride + min)
    while (a < t && !flips(a)) a += min
    next = a
    break
  }
  const out = { session, open, next }
  if (memo.size > 64) memo.clear()
  memo.set(key, out)
  return out
}

/** 'Sun 8:00 PM' (Eastern), or 'Today 8:00 PM' / 'Tomorrow 9:30 AM' when that close. Used for "Opens …" / "Closes …". */
export function whenLabel(t: number, now: number) {
  const time = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).format(t)
  const d = eastern(t).date
  if (d === eastern(now).date) return `today ${time}`
  if (d === eastern(now + 86_400_000).date) return `tomorrow ${time}`
  return `${DAYS[DAYS.indexOf(eastern(t).day)]} ${time}`
}

export const SESSION_LABEL: Record<SessionName, string> = { overnight: 'Overnight', pre: 'Pre-market', regular: 'Market open', after: 'After hours', closed: 'Closed' }

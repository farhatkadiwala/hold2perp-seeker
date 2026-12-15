// Phoenix's public REST API rate-limits per IP (429). A page with 14 markets asked for price, fills and candles of each
// at once (~42 requests) and most came back 429 (hold2perp.com, 2026-12-15): stocks had no price, chart or logo, and
// the hold keys read "Market closed". Every Phoenix REST read goes through this queue: a few at a time, and a 429 waits
// (Retry-After, else a doubling backoff) and asks again. Framework-free.

const MAX_LIVE = 4
const TRIES = 4
let live = 0
const waiting: (() => void)[] = []
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function slot<T>(run: () => Promise<T>): Promise<T> {
  if (live >= MAX_LIVE) await new Promise<void>((r) => waiting.push(r))
  live++
  try {
    return await run()
  } finally {
    live--
    waiting.shift()?.()
  }
}

/** fetch, queued and retried on 429. Same signature, so it drops in wherever a `fetch` is taken. */
export const phoenixFetch: typeof fetch = async (input, init) => {
  let wait = 500
  for (let i = 1; ; i++) {
    const r = await slot(() => fetch(input, init))
    if (r.status !== 429 || i >= TRIES) return r
    const after = Number(r.headers.get('retry-after'))
    await sleep(after > 0 ? Math.min(after * 1000, 10_000) : wait)
    wait *= 2
  }
}

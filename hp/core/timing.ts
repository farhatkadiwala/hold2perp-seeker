// Per-step timings the venues already measure for their console logs ("[tick:phoenix] close BTC ms {…}",
// "[tick:live] open ms {…}"), also handed to listeners (the ?bench recorder, core/bench.ts). No listener: no cost.

export type StepLaps = {
  /** which venue's timer: 'phoenix' | 'jupiter' */
  source: string
  /** 'open' | 'close', from the timer's label ("close BTC") */
  op: 'open' | 'close' | 'other'
  /** ms since the step timer started, per step, cumulative ({ state: 310, build: 720, … }) */
  ms: Record<string, number>
  ok: boolean
  error?: string
  at: number
}

const listeners = new Set<(l: StepLaps) => void>()

export function onStepLaps(cb: (l: StepLaps) => void): () => void {
  listeners.add(cb)
  return () => void listeners.delete(cb)
}

export function reportStepLaps(source: string, label: string, ms: Record<string, number>, err?: unknown) {
  if (!listeners.size) return
  const op = label.startsWith('open') ? 'open' : label.startsWith('close') ? 'close' : 'other'
  const l: StepLaps = { source, op, ms: { ...ms }, ok: err === undefined, ...(err !== undefined ? { error: err instanceof Error ? err.message : String(err) } : {}), at: Date.now() }
  listeners.forEach((cb) => cb(l))
}

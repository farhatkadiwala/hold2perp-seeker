// Devnet market config used by the paper venue. The remote venue serves its own from GET /markets.
// Numbers here are product decisions, not exchange facts: keep them in step with the backend's vault config.
import type { Market } from './types.ts'

const house = { minLeverage: 1, maxLeverage: 500, takerFeeBps: 0.5, maintenanceRatio: 0.5, minHoldMs: 0, minStakeUsd: 1, maxStakeUsd: 1000 }

export const DEVNET_MARKETS: Market[] = [
  { id: 'BTC', name: 'Bitcoin', ...house },
  { id: 'ETH', name: 'Ethereum', ...house },
  { id: 'SOL', name: 'Solana', ...house },
]

// The two product venues (Farhat 2026-12-05). Demo = our own protocol, devnet money, 500–1000×.
// PHOENIX_MARKETS is only the paper stand-in (?venue=phoenix-paper). The live Phoenix venue (venue/phoenix.ts) reads
// leverage (tier 0: BTC 40×, ETH/SOL 25×), taker fee (3.5 bp) and maintenance (50%) from Phoenix's API.
const venueBase = { takerFeeBps: 0.5, maintenanceRatio: 0.5, minHoldMs: 0, maxStakeUsd: 1000 }
const demo = { ...venueBase, minLeverage: 500, maxLeverage: 1000, minStakeUsd: 5 }
const phoenix = { ...venueBase, minLeverage: 1, maxLeverage: 40, minStakeUsd: 1 }

export const DEMO_MARKETS: Market[] = [
  { id: 'BTC', name: 'Bitcoin', ...demo },
  { id: 'ETH', name: 'Ethereum', ...demo },
  { id: 'SOL', name: 'Solana', ...demo },
]

export const PHOENIX_MARKETS: Market[] = [
  { id: 'BTC', name: 'Bitcoin', ...phoenix },
  { id: 'ETH', name: 'Ethereum', ...phoenix },
  { id: 'SOL', name: 'Solana', ...phoenix },
]

/** Which Coinbase product prices each market. */
export const COINBASE_PRODUCT: Record<string, string> = { BTC: 'BTC-USD', ETH: 'ETH-USD', SOL: 'SOL-USD' }

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { base58, fromBase64, toBase64 } from './base58.ts'

test('base58: Solana addresses round-trip from MWA base64', () => {
  // the System Program: 32 zero bytes
  assert.equal(base58(new Uint8Array(32)), '11111111111111111111111111111111')
  // USDC mint bytes → its well-known address
  const usdc = Uint8Array.from(Buffer.from('c6fa7af3bedbad3a3d65f36aabc97431b1bbe4c2d2f6e0e47ca60203452f5d61', 'hex'))
  assert.equal(base58(usdc), 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')
  assert.deepEqual(fromBase64(toBase64(usdc)), usdc)
})

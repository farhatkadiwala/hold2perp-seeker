// Base58 (Bitcoin alphabet): Solana addresses. MWA hands accounts over as base64 bytes.
const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
export function base58(bytes: Uint8Array): string {
  const digits: number[] = []
  for (const b of bytes) {
    let carry = b
    for (let i = 0; i < digits.length; i++) {
      carry += digits[i] * 256
      digits[i] = carry % 58
      carry = (carry / 58) | 0
    }
    while (carry) (digits.push(carry % 58), (carry = (carry / 58) | 0))
  }
  let out = ''
  for (const b of bytes) {
    if (b !== 0) break
    out += '1'
  }
  for (let i = digits.length - 1; i >= 0; i--) out += A[digits[i]]
  return out
}
export function fromBase64(s: string): Uint8Array {
  const bin = globalThis.atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}
export const toBase64 = (b: Uint8Array) => globalThis.btoa(String.fromCharCode(...b))
export const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`

// Balances read straight from Solana mainnet RPC (no SDK): SOL, and USDC across the owner's token accounts.
export const RPC = (typeof process !== 'undefined' && process.env?.EXPO_PUBLIC_RPC) || 'https://api.mainnet-beta.solana.com'
export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'

async function rpc<T>(method: string, params: unknown[], f: typeof fetch = fetch): Promise<T> {
  const r = await f(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  const j = (await r.json()) as { result?: T; error?: { message: string } }
  if (j.error || j.result === undefined) throw new Error(j.error?.message ?? `RPC ${r.status}`)
  return j.result
}

export async function balances(owner: string, f?: typeof fetch): Promise<{ sol: number; usdc: number }> {
  const [lamports, tokens] = await Promise.all([
    rpc<{ value: number }>('getBalance', [owner], f),
    rpc<{ value: { account: { data: { parsed: { info: { tokenAmount: { uiAmount: number | null } } } } } }[] }>('getTokenAccountsByOwner', [owner, { mint: USDC_MINT }, { encoding: 'jsonParsed' }], f),
  ])
  const usdc = tokens.value.reduce((s, a) => s + (a.account.data.parsed.info.tokenAmount.uiAmount ?? 0), 0)
  return { sol: lamports.value / 1e9, usdc }
}

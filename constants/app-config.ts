import { DappIdentity } from '@solana-mobile/seeker-connect-react-native'
import {
  createSolanaDevnet,
  createSolanaMainnet,
  createSolanaLocalnet,
  createSolanaTestnet,
  SolanaCluster,
} from '@wallet-ui/react-native-kit'

export class AppConfig {
  static identity: DappIdentity = { name: 'hold2perp', uri: 'https://hold2perp.com', icon: 'icon-512.png' }
  // mainnet first: Phoenix and the wallet's real USDC live there
  static networks: SolanaCluster[] = [
    createSolanaMainnet({ url: process.env.EXPO_PUBLIC_RPC || 'https://api.mainnet-beta.solana.com' }),
    createSolanaDevnet({ url: 'https://api.devnet.solana.com' }),
    createSolanaLocalnet({ url: 'http://localhost:8899' }),
    createSolanaTestnet({ url: 'https://api.testnet.solana.com' }),
  ]
}

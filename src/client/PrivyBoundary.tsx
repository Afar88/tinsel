import type { ReactNode } from 'react'
import { PrivyProvider } from '@privy-io/react-auth'
import type { PrivyClientConfig } from '@privy-io/react-auth'
import { createSolanaRpc, createSolanaRpcSubscriptions } from '@solana/kit'

type SolanaRpcs = NonNullable<NonNullable<PrivyClientConfig['solana']>['rpcs']>

const solanaHttpUrl = import.meta.env.VITE_SOLANA_RPC_URL ?? 'https://solana-rpc.publicnode.com'
const solanaWsUrl = solanaHttpUrl.replace(/^https:/, 'wss:')

const solanaRpcs = {
  'solana:mainnet': {
    rpc: createSolanaRpc(solanaHttpUrl),
    rpcSubscriptions: createSolanaRpcSubscriptions(solanaWsUrl),
    blockExplorerUrl: 'https://solscan.io',
  },
} as SolanaRpcs

export default function PrivyBoundary({ children }: { children: ReactNode }) {
  return (
    <PrivyProvider
      appId={import.meta.env.VITE_PRIVY_APP_ID}
      config={{
        embeddedWallets: {
          solana: { createOnLogin: 'users-without-wallets' },
        },
        solana: { rpcs: solanaRpcs },
      }}
    >
      {children}
    </PrivyProvider>
  )
}

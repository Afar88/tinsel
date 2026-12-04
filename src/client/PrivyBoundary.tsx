import type { ReactNode } from 'react'
import { PrivyProvider } from '@privy-io/react-auth'
import { defaultSolanaRpcsPlugin } from '@privy-io/react-auth/solana'

export default function PrivyBoundary({ children }: { children: ReactNode }) {
  return (
    <PrivyProvider
      appId={import.meta.env.VITE_PRIVY_APP_ID}
      config={{
        embeddedWallets: {
          solana: { createOnLogin: 'users-without-wallets' },
        },
        plugins: [defaultSolanaRpcsPlugin()],
      }}
    >
      {children}
    </PrivyProvider>
  )
}

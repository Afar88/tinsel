export type AssetKind = 'crypto' | 'stock' | 'gold'
export type TokenProgram = 'spl-token' | 'token-2022' | 'native'

export interface GiftAsset {
  symbol: string
  name: string
  mint: string
  decimals: number
  kind: AssetKind
  tokenProgram: TokenProgram
  plainEnglish: string
  issuer?: string
  logo?: string
}

export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
export const WSOL_MINT = 'So11111111111111111111111111111111111111112'

export const ASSETS: GiftAsset[] = [
  {
    symbol: 'USDC',
    name: 'US Dollar Coin',
    mint: USDC_MINT,
    decimals: 6,
    kind: 'crypto',
    tokenProgram: 'spl-token',
    plainEnglish: 'A digital dollar designed to stay close to one US dollar. It is a common first crypto asset because its price usually does not move much.',
  },
  {
    symbol: 'SOL',
    name: 'Solana',
    mint: WSOL_MINT,
    decimals: 9,
    kind: 'crypto',
    tokenProgram: 'native',
    plainEnglish: 'The coin that powers Solana. It pays for activity on the network, and its price can move up or down quickly.',
  },
  {
    symbol: 'BONK',
    name: 'Bonk',
    mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    decimals: 5,
    kind: 'crypto',
    tokenProgram: 'spl-token',
    plainEnglish: 'A popular community token on Solana. Its price can move a lot, so treat it as a fun gift rather than savings.',
  },
  {
    symbol: 'JUP',
    name: 'Jupiter',
    mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
    decimals: 6,
    kind: 'crypto',
    tokenProgram: 'spl-token',
    plainEnglish: 'The token of Jupiter, a widely used Solana exchange. Its price can move up or down.',
  },
  {
    symbol: 'TSLAx',
    name: 'Tesla xStock',
    mint: 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB',
    decimals: 8,
    kind: 'stock',
    tokenProgram: 'token-2022',
    issuer: 'Backed xStocks',
    plainEnglish: 'A digital token designed to follow Tesla’s share price. It is issued by Backed, but it is not the same as owning Tesla stock in a brokerage account.',
  },
  {
    symbol: 'AAPLx',
    name: 'Apple xStock',
    mint: 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp',
    decimals: 8,
    kind: 'stock',
    tokenProgram: 'token-2022',
    issuer: 'Backed xStocks',
    plainEnglish: 'A digital token designed to follow Apple’s share price. It is issued by Backed, but it is not the same as owning Apple stock in a brokerage account.',
  },
  {
    symbol: 'NVDAx',
    name: 'NVIDIA xStock',
    mint: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh',
    decimals: 8,
    kind: 'stock',
    tokenProgram: 'token-2022',
    issuer: 'Backed xStocks',
    plainEnglish: 'A digital token designed to follow NVIDIA’s share price. It is issued by Backed, but it is not the same as owning NVIDIA stock in a brokerage account.',
  },
  {
    symbol: 'SPYx',
    name: 'S&P 500 xStock',
    mint: 'XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W',
    decimals: 8,
    kind: 'stock',
    tokenProgram: 'token-2022',
    issuer: 'Backed xStocks',
    plainEnglish: 'A digital token designed to follow the S&P 500 index. It is issued by Backed, but it is not the same as owning index funds in a brokerage account.',
  },
  {
    symbol: 'MSFTx',
    name: 'Microsoft xStock',
    mint: 'XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX',
    decimals: 8,
    kind: 'stock',
    tokenProgram: 'token-2022',
    issuer: 'Backed xStocks',
    plainEnglish: 'A digital token designed to follow Microsoft’s share price. It is issued by Backed, but it is not the same as owning Microsoft stock in a brokerage account.',
  },
  {
    symbol: 'GOOGLx',
    name: 'Alphabet xStock',
    mint: 'XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN',
    decimals: 8,
    kind: 'stock',
    tokenProgram: 'token-2022',
    issuer: 'Backed xStocks',
    plainEnglish: 'A digital token designed to follow Alphabet’s share price. It is issued by Backed, but it is not the same as owning Alphabet stock in a brokerage account.',
  },
  {
    symbol: 'AMZNx',
    name: 'Amazon xStock',
    mint: 'Xs3eBt7uRfJX8QUs4suhyU8p2M6DoUDrJyWBa8LLZsg',
    decimals: 8,
    kind: 'stock',
    tokenProgram: 'token-2022',
    issuer: 'Backed xStocks',
    plainEnglish: 'A digital token designed to follow Amazon’s share price. It is issued by Backed, but it is not the same as owning Amazon stock in a brokerage account.',
  },
  {
    symbol: 'METAx',
    name: 'Meta xStock',
    mint: 'Xsa62P5mvPszXL1krVUnU5ar38bBSVcWAB6fmPCo5Zu',
    decimals: 8,
    kind: 'stock',
    tokenProgram: 'token-2022',
    issuer: 'Backed xStocks',
    plainEnglish: 'A digital token designed to follow Meta’s share price. It is issued by Backed, but it is not the same as owning Meta stock in a brokerage account.',
  },
  {
    symbol: 'PAXG',
    name: 'PAX Gold',
    mint: '5GgRAEmv8ZxF2PR5hY72Qs5x1bnQ6UK2RbTPoqJ3wSwW',
    decimals: 6,
    kind: 'gold',
    tokenProgram: 'token-2022',
    issuer: 'Paxos',
    plainEnglish: 'A token backed by physical gold. One token represents one fine troy ounce of gold held by Paxos, so its value usually follows the gold price.',
  },
]

export const assetBySymbol = new Map(ASSETS.map((asset) => [asset.symbol, asset]))
export const assetByMint = new Map(ASSETS.map((asset) => [asset.mint, asset]))

export function getAsset(symbol: string): GiftAsset {
  const asset = assetBySymbol.get(symbol)
  if (!asset) throw new Error(`Unsupported asset: ${symbol}`)
  return asset
}

export function requiresCountryCheck(asset: GiftAsset): boolean {
  return asset.kind === 'stock' || asset.kind === 'gold'
}

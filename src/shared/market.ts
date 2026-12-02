export interface PricePoint {
  timestamp: number
  price: number
}

export interface PriceQuote {
  mint: string
  priceUsd: number | null
  change24h: number | null
  source: 'coingecko' | 'fallback'
}

export interface AssetInfo {
  mint: string
  name: string
  symbol: string
  decimals: number
  imageUrl: string | null
  priceUsd: number | null
  description: string
  attribution: 'Data by CoinGecko API'
}

import type { AssetInfo, PricePoint, PriceQuote } from '../shared/market.js'

export async function fetchPrices(mints: string[]): Promise<PriceQuote[]> {
  const response = await fetch(`/api/prices?mints=${encodeURIComponent(mints.join(','))}`)
  if (!response.ok) throw new Error('Could not load prices')
  const body = await response.json() as { prices: PriceQuote[] }
  return body.prices
}

export async function fetchAssetInfo(mint: string): Promise<AssetInfo> {
  const response = await fetch(`/api/assets/${encodeURIComponent(mint)}`)
  if (!response.ok) throw new Error('Could not load asset information')
  const body = await response.json() as { asset: AssetInfo }
  return body.asset
}

export async function fetchHistory(mint: string, sinceMs: number): Promise<PricePoint[]> {
  const since = Math.floor(sinceMs / 1000)
  const response = await fetch(`/api/history/${encodeURIComponent(mint)}?since=${since}`)
  if (!response.ok) throw new Error('Could not load price history')
  const body = await response.json() as { points: PricePoint[] }
  return body.points
}

export async function fetchUsdRate(currency: string): Promise<number | null> {
  if (currency === 'USD') return 1
  const response = await fetch(`/api/fx?currency=${encodeURIComponent(currency)}`)
  if (!response.ok) return null
  const body = await response.json() as { fx?: { usdRate?: number | null } }
  return body.fx?.usdRate ?? null
}

import { assetByMint } from '../shared/assets.js'
import type { AssetInfo, PricePoint, PriceQuote } from '../shared/market.js'
import { usdRateFromExchangeRates, type ExchangeRatesBody } from '../shared/currency.js'

export interface FxQuote {
  currency: string
  usdRate: number | null
  source: 'coingecko' | 'unavailable'
}

const COINGECKO_NETWORK = 'solana'
const DEFAULT_BASE_URL = 'https://api.coingecko.com/api/v3'

const FALLBACK_PRICES: Record<string, number> = {
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: 1,
  So11111111111111111111111111111111111111112: 140,
  DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: 0.000012,
  JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: 0.4,
  XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB: 430,
  XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp: 275,
  Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh: 180,
  '5GgRAEmv8ZxF2PR5hY72Qs5x1bnQ6UK2RbTPoqJ3wSwW': 4100,
}

function cacheKey(parts: unknown[]): string {
  return JSON.stringify(parts)
}

async function fallbackPricesFromJupiter(mints: string[]): Promise<PriceQuote[]> {
  return Promise.all(mints.map(async (mint) => {
    const local = assetByMint.get(mint)
    if (!local) return { mint, priceUsd: FALLBACK_PRICES[mint] ?? null, change24h: null, source: 'fallback' as const }
    if (mint === 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v') {
      return { mint, priceUsd: 1, change24h: null, source: 'fallback' as const }
    }
    try {
      const amount = 10_000_000
      const params = new URLSearchParams({
        inputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
        outputMint: mint,
        amount: String(amount),
        slippageBps: '100',
        restrictIntermediateTokens: 'true',
      })
      const response = await fetch(`https://api.jup.ag/swap/v1/quote?${params}`)
      if (!response.ok) throw new Error('Jupiter fallback quote failed')
      const quote = await response.json() as { outAmount?: string }
      const outputUnits = Number(quote.outAmount ?? 0) / 10 ** local.decimals
      const priceUsd = outputUnits > 0 ? 10 / outputUnits : FALLBACK_PRICES[mint] ?? null
      return { mint, priceUsd, change24h: null, source: 'fallback' as const }
    } catch {
      return { mint, priceUsd: FALLBACK_PRICES[mint] ?? null, change24h: null, source: 'fallback' as const }
    }
  }))
}

export class CoinGeckoService {
  private readonly apiKey = process.env.COINGECKO_API_KEY ?? ''
  private readonly baseUrl = process.env.COINGECKO_API_BASE ?? DEFAULT_BASE_URL
  private readonly cache = new Map<string, { expires: number; value: unknown }>()

  private headers(): Record<string, string> {
    if (!this.apiKey) return { accept: 'application/json' }
    const header = this.baseUrl.includes('pro-api') ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key'
    return { accept: 'application/json', [header]: this.apiKey }
  }

  private async cached<T>(keyParts: unknown[], ttlMs: number, loader: () => Promise<T>): Promise<T> {
    const key = cacheKey(keyParts)
    const hit = this.cache.get(key)
    if (hit && hit.expires > Date.now()) return hit.value as T
    const value = await loader()
    if (this.cache.size >= 500) this.cache.delete(this.cache.keys().next().value ?? key)
    this.cache.set(key, { expires: Date.now() + ttlMs, value })
    return value
  }

  private async request<T>(path: string): Promise<T> {
    let response = await fetch(`${this.baseUrl}${path}`, { headers: this.headers(), signal: AbortSignal.timeout(10_000) })
    if (!response.ok && this.apiKey && !this.baseUrl.includes('pro-api') && (response.status === 400 || response.status === 401 || response.status === 403)) {
      response = await fetch(`https://pro-api.coingecko.com/api/v3${path}`, {
        headers: { accept: 'application/json', 'x-cg-pro-api-key': this.apiKey },
        signal: AbortSignal.timeout(10_000),
      })
    }
    if (!response.ok) throw new Error(`CoinGecko ${response.status}`)
    return response.json() as Promise<T>
  }

  async prices(mints: string[]): Promise<PriceQuote[]> {
    const unique = [...new Set(mints)].slice(0, 100)
    try {
      return await this.cached(['prices', unique], 30_000, async () => {
        const path = `/onchain/simple/networks/${COINGECKO_NETWORK}/token_price/${unique.join(',')}?include_24hr_price_change=true&include_inactive_source=true`
        const body = await this.request<{
          data?: { attributes?: { token_prices?: Record<string, string>; h24_price_change_percentage?: Record<string, string> } }
        }>(path)
        const prices = body.data?.attributes?.token_prices ?? {}
        const changes = body.data?.attributes?.h24_price_change_percentage ?? {}
        return unique.map((mint) => ({
          mint,
          priceUsd: prices[mint] === undefined ? null : Number(prices[mint]),
          change24h: changes[mint] === undefined ? null : Number(changes[mint]),
          source: 'coingecko' as const,
        }))
      })
    } catch {
      return fallbackPricesFromJupiter(unique)
    }
  }

  async assetInfo(mint: string): Promise<AssetInfo> {
    const local = assetByMint.get(mint)
    try {
      return await this.cached(['asset', mint], 5 * 60_000, async () => {
        const body = await this.request<{
          data?: { attributes?: { name?: string; symbol?: string; decimals?: number; image_url?: string; price_usd?: string } }
        }>(`/onchain/networks/${COINGECKO_NETWORK}/tokens/${mint}?include_inactive_source=true`)
        const attributes = body.data?.attributes ?? {}
        return {
          mint,
          name: attributes.name ?? local?.name ?? 'Unknown asset',
          symbol: attributes.symbol ?? local?.symbol ?? 'TOKEN',
          decimals: attributes.decimals ?? local?.decimals ?? 6,
          imageUrl: attributes.image_url ?? null,
          priceUsd: attributes.price_usd === undefined ? null : Number(attributes.price_usd),
          description: local?.plainEnglish ?? 'A token on Solana.',
          attribution: 'Data by CoinGecko API' as const,
        }
      })
    } catch {
      const fallback = await fallbackPricesFromJupiter([mint])
      return {
        mint,
        name: local?.name ?? 'Unknown asset',
        symbol: local?.symbol ?? 'TOKEN',
        decimals: local?.decimals ?? 6,
        imageUrl: null,
        priceUsd: fallback[0]?.priceUsd ?? FALLBACK_PRICES[mint] ?? null,
        description: local?.plainEnglish ?? 'A token on Solana.',
        attribution: 'Data by CoinGecko API',
      }
    }
  }

  async history(mint: string, sinceSeconds: number): Promise<PricePoint[]> {
    try {
      return await this.cached(['history', mint, sinceSeconds], 5 * 60_000, async () => {
        const ageSeconds = Math.max(0, Math.floor(Date.now() / 1000) - sinceSeconds)
        const timeframe = ageSeconds <= 24 * 60 * 60 ? 'minute' : ageSeconds <= 45 * 24 * 60 * 60 ? 'hour' : 'day'
        const aggregate = timeframe === 'minute' ? '5' : '1'
        const intervalSeconds = timeframe === 'minute' ? 5 * 60 : timeframe === 'hour' ? 60 * 60 : 24 * 60 * 60
        const body = await this.request<{
          data?: { attributes?: { ohlcv_list?: [number, number, number, number, number, number][] } }
        }>(`/onchain/networks/${COINGECKO_NETWORK}/tokens/${mint}/ohlcv/${timeframe}?aggregate=${aggregate}&limit=1000&currency=usd&include_empty_intervals=true&include_inactive_source=true`)
        const points = (body.data?.attributes?.ohlcv_list ?? [])
          .map(([timestamp, , , , close]) => ({ timestamp, price: close }))
          .filter((point) => point.timestamp + intervalSeconds >= sinceSeconds)
          .sort((a, b) => a.timestamp - b.timestamp)
        if (points.length > 0) return points
        throw new Error('No CoinGecko history points')
      })
    } catch {
      const fallback = await fallbackPricesFromJupiter([mint])
      const price = fallback[0]?.priceUsd ?? FALLBACK_PRICES[mint] ?? 1
      const start = Math.max(sinceSeconds, Math.floor(Date.now() / 1000) - 24 * 60 * 60)
      return [
        { timestamp: start, price },
        { timestamp: Math.floor(Date.now() / 1000), price },
      ]
    }
  }

  /** One US dollar in `currency`, from CoinGecko /exchange_rates. Cached 5 minutes; null rate on failure. */
  async fx(currency: string): Promise<FxQuote> {
    const code = currency.toUpperCase()
    if (code === 'USD') return { currency: code, usdRate: 1, source: 'coingecko' }
    try {
      const body = await this.cached(['exchange_rates'], 5 * 60_000, () => this.request<ExchangeRatesBody>('/exchange_rates'))
      const usdRate = usdRateFromExchangeRates(body, code)
      return { currency: code, usdRate, source: usdRate === null ? 'unavailable' : 'coingecko' }
    } catch {
      return { currency: code, usdRate: null, source: 'unavailable' }
    }
  }
}

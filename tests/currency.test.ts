import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultCurrency, formatMoney, isSupportedCurrency, localMoney, usdRateFromExchangeRates } from '../src/shared/currency'
import { CoinGeckoService } from '../src/server/coingecko'

const RATES = {
  rates: {
    btc: { value: 1, type: 'crypto' },
    usd: { value: 100_000, type: 'fiat' },
    ngn: { value: 155_000_000, type: 'fiat' },
    eur: { value: 92_000, type: 'fiat' },
  },
}

describe('default currency', () => {
  it('uses the time zone first, so Lagos gets naira', () => {
    expect(defaultCurrency('en-US', 'Africa/Lagos')).toBe('NGN')
  })
  it('falls back to the locale region', () => {
    expect(defaultCurrency('en-GB', 'UTC')).toBe('GBP')
    expect(defaultCurrency('de-DE', undefined)).toBe('EUR')
    expect(defaultCurrency('en-NG', undefined)).toBe('NGN')
  })
  it('defaults to USD when nothing matches', () => {
    expect(defaultCurrency('en', 'UTC')).toBe('USD')
    expect(defaultCurrency(undefined, undefined)).toBe('USD')
  })
})

describe('currency helpers', () => {
  it('only accepts listed currencies', () => {
    expect(isSupportedCurrency('NGN')).toBe(true)
    expect(isSupportedCurrency('ngn')).toBe(true)
    expect(isSupportedCurrency('XYZ')).toBe(false)
    expect(isSupportedCurrency(undefined)).toBe(false)
  })
  it('turns CoinGecko BTC-based rates into a USD rate', () => {
    expect(usdRateFromExchangeRates(RATES, 'NGN')).toBe(1550)
    expect(usdRateFromExchangeRates(RATES, 'USD')).toBe(1)
    expect(usdRateFromExchangeRates(RATES, 'GBP')).toBeNull()
    expect(usdRateFromExchangeRates({}, 'NGN')).toBeNull()
  })
  it('formats local money and skips it without a rate', () => {
    expect(localMoney(2, 'NGN', 1550)).toBe(formatMoney(3100, 'NGN'))
    expect(formatMoney(3100, 'NGN')).toContain('3,100')
    expect(localMoney(2, 'NGN', null)).toBeNull()
    expect(localMoney(2, 'USD', 1)).toBeNull()
  })
})

describe('CoinGecko fx rates', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('returns the rate from /exchange_rates', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(RATES), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const service = new CoinGeckoService()
    const quote = await service.fx('NGN')
    expect(quote).toEqual({ currency: 'NGN', usdRate: 1550, source: 'coingecko' })
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain('/exchange_rates')
  })

  it('caches the rates between calls', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(RATES), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const service = new CoinGeckoService()
    await service.fx('NGN')
    await service.fx('EUR')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reports unavailable instead of throwing when CoinGecko fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('down', { status: 500 })))
    const service = new CoinGeckoService()
    await expect(service.fx('NGN')).resolves.toEqual({ currency: 'NGN', usdRate: null, source: 'unavailable' })
  })

  it('needs no network for USD', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const service = new CoinGeckoService()
    await expect(service.fx('USD')).resolves.toEqual({ currency: 'USD', usdRate: 1, source: 'coingecko' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

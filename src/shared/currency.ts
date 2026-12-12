// Local-currency display for gift values. Rates come from CoinGecko's
// /exchange_rates endpoint through Tinsel's server (/api/fx); the browser never
// sees the API key.

export interface CurrencyOption {
  code: string
  label: string
}

export const CURRENCIES: CurrencyOption[] = [
  { code: 'USD', label: 'US dollar' },
  { code: 'NGN', label: 'Nigerian naira' },
  { code: 'EUR', label: 'Euro' },
  { code: 'GBP', label: 'British pound' },
  { code: 'CAD', label: 'Canadian dollar' },
  { code: 'AUD', label: 'Australian dollar' },
  { code: 'INR', label: 'Indian rupee' },
  { code: 'PHP', label: 'Philippine peso' },
  { code: 'MYR', label: 'Malaysian ringgit' },
  { code: 'ZAR', label: 'South African rand' },
]

export const CURRENCY_STORAGE_KEY = 'tinsel-currency'

const SUPPORTED = new Set(CURRENCIES.map((item) => item.code))

export function isSupportedCurrency(code: unknown): code is string {
  return typeof code === 'string' && SUPPORTED.has(code.toUpperCase())
}

const EURO_ZONE = new Set(['AT', 'BE', 'HR', 'CY', 'EE', 'FI', 'FR', 'DE', 'GR', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PT', 'SK', 'SI', 'ES'])

const REGION_TO_CURRENCY: Record<string, string> = {
  US: 'USD', NG: 'NGN', GB: 'GBP', CA: 'CAD', AU: 'AUD', IN: 'INR', PH: 'PHP', MY: 'MYR', ZA: 'ZAR',
}

const TIMEZONE_TO_CURRENCY: Record<string, string> = {
  'Africa/Lagos': 'NGN',
  'Africa/Johannesburg': 'ZAR',
  'Europe/London': 'GBP',
  'Asia/Kolkata': 'INR',
  'Asia/Calcutta': 'INR',
  'Asia/Manila': 'PHP',
  'Asia/Kuala_Lumpur': 'MYR',
}

/** Picks a starting currency from the browser's time zone, then its locale region. Falls back to USD. */
export function defaultCurrency(locale: string | undefined, timeZone: string | undefined): string {
  if (timeZone && TIMEZONE_TO_CURRENCY[timeZone]) return TIMEZONE_TO_CURRENCY[timeZone]
  if (timeZone?.startsWith('Australia/')) return 'AUD'
  const region = locale?.split(/[-_]/)[1]?.toUpperCase()
  if (region) {
    if (REGION_TO_CURRENCY[region]) return REGION_TO_CURRENCY[region]
    if (EURO_ZONE.has(region)) return 'EUR'
  }
  return 'USD'
}

export interface ExchangeRatesBody {
  rates?: Record<string, { value?: number; type?: string }>
}

/** How many units of `code` one US dollar buys, from CoinGecko's BTC-based exchange rates. */
export function usdRateFromExchangeRates(body: ExchangeRatesBody, code: string): number | null {
  const key = code.toLowerCase()
  if (key === 'usd') return 1
  const usd = body.rates?.usd?.value
  const target = body.rates?.[key]?.value
  if (!usd || !target || !Number.isFinite(usd) || !Number.isFinite(target) || usd <= 0 || target <= 0) return null
  return target / usd
}

export function formatMoney(value: number, currency: string): string {
  if (!Number.isFinite(value)) return '—'
  const digits = value >= 100 ? 0 : value >= 1 ? 2 : 4
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency, currencyDisplay: 'narrowSymbol', maximumFractionDigits: digits }).format(value)
  } catch {
    return `${value.toFixed(2)} ${currency}`
  }
}

/** Converts a USD value to local money text, or null when no usable rate is known. */
export function localMoney(usdValue: number, currency: string, usdRate: number | null | undefined): string | null {
  if (currency === 'USD') return null
  if (!usdRate || !Number.isFinite(usdRate) || usdRate <= 0 || !Number.isFinite(usdValue)) return null
  return formatMoney(usdValue * usdRate, currency)
}

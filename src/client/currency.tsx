import { useEffect, useState } from 'react'
import { CURRENCIES, CURRENCY_STORAGE_KEY, defaultCurrency, formatMoney, isSupportedCurrency, localMoney } from '../shared/currency'
import { formatUsd } from '../shared/format'
import { fetchUsdRate } from './api'

const CHANGE_EVENT = 'tinsel-currency-change'

function initialCurrency(): string {
  try {
    const stored = localStorage.getItem(CURRENCY_STORAGE_KEY)
    if (isSupportedCurrency(stored)) return stored.toUpperCase()
  } catch {}
  return defaultCurrency(navigator.language, Intl.DateTimeFormat().resolvedOptions().timeZone)
}

/** The receiver's chosen display currency and today's USD rate for it (null while loading or if unavailable). */
export function useLocalCurrency() {
  const [currency, setCurrencyState] = useState(initialCurrency)
  const [usdRate, setUsdRate] = useState<number | null>(currency === 'USD' ? 1 : null)

  useEffect(() => {
    const onChange = (event: Event) => setCurrencyState((event as CustomEvent<string>).detail)
    window.addEventListener(CHANGE_EVENT, onChange)
    return () => window.removeEventListener(CHANGE_EVENT, onChange)
  }, [])

  useEffect(() => {
    let active = true
    setUsdRate(currency === 'USD' ? 1 : null)
    fetchUsdRate(currency).then((rate) => { if (active) setUsdRate(rate) }).catch(() => { if (active) setUsdRate(null) })
    return () => { active = false }
  }, [currency])

  const setCurrency = (code: string) => {
    if (!isSupportedCurrency(code)) return
    try { localStorage.setItem(CURRENCY_STORAGE_KEY, code) } catch {}
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: code }))
  }

  return { currency, usdRate, setCurrency }
}

export function CurrencyPicker({ currency, onChange }: { currency: string; onChange: (code: string) => void }) {
  return (
    <label className="currency-picker">Show in
      <select value={currency} onChange={(event) => onChange(event.target.value)}>
        {CURRENCIES.map((item) => <option key={item.code} value={item.code}>{item.code} · {item.label}</option>)}
      </select>
    </label>
  )
}

/** "About ₦3,100 today" with the dollar amount underneath; plain USD when no local rate is available. */
export function LocalValue({ usd, currency, usdRate, prefix = 'About', suffix = 'today' }: { usd: number; currency: string; usdRate: number | null; prefix?: string; suffix?: string }) {
  const local = localMoney(usd, currency, usdRate)
  if (!local) return <span className="local-value">{prefix} {formatUsd(usd)}{suffix ? ` ${suffix}` : ''}</span>
  return (
    <span className="local-value">
      {prefix} {local}{suffix ? ` ${suffix}` : ''}
      <small className="usd-under">{formatUsd(usd)}</small>
    </span>
  )
}

export { formatMoney }

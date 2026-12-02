import type { GiftAsset } from './assets.js'
import { requiresCountryCheck } from './assets.js'

export const XSTOCK_BLOCKED_COUNTRIES = new Set(['US', 'GB', 'CA', 'AU'])
export const EU_COUNTRIES = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE',
])

export interface CountryDecision {
  requiresCheck: boolean
  directClaimAllowed: boolean
  fallbackToUsdc: boolean
  reason: string
}

export function normalizeCountryCode(countryCode: string | null | undefined): string {
  return (countryCode ?? '').trim().toUpperCase()
}

export function isBlockedForAsset(asset: GiftAsset, countryCode: string | null | undefined): boolean {
  const country = normalizeCountryCode(countryCode)
  if (!country) return false
  if (asset.kind === 'stock') return XSTOCK_BLOCKED_COUNTRIES.has(country)
  if (asset.kind === 'gold') return EU_COUNTRIES.has(country)
  return false
}

export function evaluateCountryClaim(asset: GiftAsset, countryCode: string | null | undefined): CountryDecision {
  if (!requiresCountryCheck(asset)) {
    return {
      requiresCheck: false,
      directClaimAllowed: true,
      fallbackToUsdc: false,
      reason: 'Crypto gifts do not require a country check.',
    }
  }

  const country = normalizeCountryCode(countryCode)
  if (!country) {
    return {
      requiresCheck: true,
      directClaimAllowed: false,
      fallbackToUsdc: false,
      reason: 'Choose your country before claiming this gift.',
    }
  }

  if (isBlockedForAsset(asset, country)) {
    const restriction = asset.kind === 'stock'
      ? 'These stock tokens are not offered to people in the US, UK, Canada, or Australia.'
      : 'PAXG gifts are not offered to EU residents.'
    return {
      requiresCheck: true,
      directClaimAllowed: false,
      fallbackToUsdc: true,
      reason: `${restriction} You can still receive the same value in digital dollars (USDC).`,
    }
  }

  return {
    requiresCheck: true,
    directClaimAllowed: true,
    fallbackToUsdc: false,
    reason: 'You confirmed that this asset is available in your country.',
  }
}

export const RECLAIM_AFTER_MS = 7 * 24 * 60 * 60 * 1000

export function canReclaim(sentAtMs: number, nowMs: number): boolean {
  return nowMs - sentAtMs >= RECLAIM_AFTER_MS
}

export function reclaimAvailableAt(sentAtMs: number): number {
  return sentAtMs + RECLAIM_AFTER_MS
}

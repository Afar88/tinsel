import type { GiftAsset } from './assets.js'
import { getAsset } from './assets.js'
import { evaluateCountryClaim } from './compliance.js'

export type ClaimMode = 'direct' | 'usdc-fallback' | 'needs-country' | 'unavailable'

export interface ClaimPlan {
  mode: ClaimMode
  claimAssetSymbol: string
  requiresSwapBeforeSweep: boolean
  explanation: string
}

export function buildClaimPlan(asset: GiftAsset, countryCode: string | null | undefined): ClaimPlan {
  const decision = evaluateCountryClaim(asset, countryCode)
  if (decision.fallbackToUsdc) {
    return {
      mode: 'usdc-fallback',
      claimAssetSymbol: 'USDC',
      requiresSwapBeforeSweep: asset.symbol !== 'USDC',
      explanation: decision.reason,
    }
  }
  if (decision.requiresCheck && !decision.directClaimAllowed) {
    return {
      mode: 'needs-country',
      claimAssetSymbol: asset.symbol,
      requiresSwapBeforeSweep: false,
      explanation: decision.reason,
    }
  }
  return {
    mode: 'direct',
    claimAssetSymbol: asset.symbol,
    requiresSwapBeforeSweep: false,
    explanation: decision.reason,
  }
}

export interface GiftState {
  assetSymbol: string
  sentAtMs: number
  claimed: boolean
}

export type GiftAction = 'claim' | 'reclaim' | 'wait' | 'empty'

export function decideGiftAction(state: GiftState, nowMs: number): GiftAction {
  if (state.claimed) return 'empty'
  if (nowMs - state.sentAtMs >= 7 * 24 * 60 * 60 * 1000) return 'reclaim'
  return 'claim'
}

export function validateSendAmount(usd: number): { valid: boolean; error?: string } {
  if (!Number.isFinite(usd)) return { valid: false, error: 'Enter a dollar amount.' }
  if (usd < 1) return { valid: false, error: 'The smallest gift is $1.' }
  if (usd > 50) return { valid: false, error: 'The largest gift is $50.' }
  return { valid: true }
}

export function planFallbackSwap(assetSymbol: string, countryCode: string): { input: string; output: 'USDC' } | null {
  const asset = getAsset(assetSymbol)
  const plan = buildClaimPlan(asset, countryCode)
  if (plan.mode !== 'usdc-fallback') return null
  return { input: asset.symbol, output: 'USDC' }
}

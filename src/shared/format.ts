export function formatUsd(value: number): string {
  if (!Number.isFinite(value)) return '$—'
  if (value >= 1) return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(value)
  if (value >= 0.01) return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 4 }).format(value)
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumSignificantDigits: 3 }).format(value)
}

export function formatTokenAmount(value: number): string {
  if (!Number.isFinite(value)) return '0'
  return new Intl.NumberFormat('en-US', {
    notation: Math.abs(value) >= 1000 ? 'compact' : 'standard',
    maximumFractionDigits: Math.abs(value) >= 1000 ? 2 : 4,
  }).format(value)
}

export function clampGiftAmount(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.min(50, Math.max(1, value))
}

export function estimateTokenAmount(usdAmount: number, priceUsd: number | null | undefined): number | null {
  if (!Number.isFinite(usdAmount) || !priceUsd || priceUsd <= 0) return null
  return usdAmount / priceUsd
}

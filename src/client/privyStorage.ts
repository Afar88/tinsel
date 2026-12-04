export type StoredGift = {
  asset: string
  tokenAmount: number
  baseAmount?: string
  usd: number
  sentAt: number
  sender?: string
  note?: string
}

export function rememberReceivedGift(address: string, gift: StoredGift) {
  const key = `tinsel-received:${address}`
  try {
    const existing = JSON.parse(localStorage.getItem(key) ?? '[]') as StoredGift[]
    localStorage.setItem(key, JSON.stringify([gift, ...existing].slice(0, 50)))
  } catch {}
}

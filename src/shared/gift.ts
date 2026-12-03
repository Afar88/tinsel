import { PublicKey } from '@solana/web3.js'
import { assetBySymbol } from './assets.js'

export interface GiftPublicPayload {
  v: 1
  gift: string
  asset: string
  usd: number
  sentAt: number
  note: string
  card: string
  sender?: string
  recipient?: string
}

export interface GiftLinkParts {
  payload: GiftPublicPayload
  secretKey: string
}

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

export function base64UrlToBytes(value: string): Uint8Array {
  const padded = value.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - (value.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

export function encodePayload(payload: GiftPublicPayload): string {
  return bytesToBase64Url(textEncoder.encode(JSON.stringify(payload)))
}

export function decodePayload(encoded: string): GiftPublicPayload {
  const parsed = JSON.parse(textDecoder.decode(base64UrlToBytes(encoded))) as GiftPublicPayload
  validatePayload(parsed)
  return parsed
}

export function validatePayload(payload: GiftPublicPayload): void {
  if (payload.v !== 1) throw new Error('Unsupported gift version')
  try {
    new PublicKey(payload.gift)
    if (payload.sender) new PublicKey(payload.sender)
  } catch {
    throw new Error('Gift address is invalid')
  }
  if (!payload.asset) throw new Error('Gift asset is missing')
  if (!assetBySymbol.has(payload.asset)) throw new Error('Gift asset is unsupported')
  if (!Number.isFinite(payload.usd) || payload.usd < 1 || payload.usd > 50) throw new Error('Gift amount must be $1 to $50')
  if (!Number.isFinite(payload.sentAt) || payload.sentAt <= 0) throw new Error('Gift send time is missing')
  if (payload.note.length > 160) throw new Error('Gift note is too long')
  if (payload.recipient && payload.recipient.length > 32) throw new Error('Recipient name is too long')
}

export function makeGiftPath(payload: GiftPublicPayload): string {
  return `/g/${encodePayload(payload)}`
}

export function makeGiftUrl(origin: string, payload: GiftPublicPayload, secretKey: string): string {
  return `${origin.replace(/\/$/, '')}${makeGiftPath(payload)}#k=${secretKey}`
}

export function parseGiftPath(pathname: string): GiftPublicPayload | null {
  const match = pathname.match(/^\/g\/([A-Za-z0-9_-]+)\/?$/)
  if (!match) return null
  try {
    return decodePayload(match[1])
  } catch {
    return null
  }
}

export function parseSecretFragment(hash: string): string | null {
  const params = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash)
  return params.get('k')
}

export function parseGiftLocation(pathname: string, hash: string): GiftLinkParts | null {
  const payload = parseGiftPath(pathname)
  const secretKey = parseSecretFragment(hash)
  if (!payload || !secretKey) return null
  return { payload, secretKey }
}

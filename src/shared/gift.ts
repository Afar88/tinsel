import { Keypair, PublicKey, type Connection } from '@solana/web3.js'
import bs58 from 'bs58'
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

export function secretSeedFromKeypairBytes(secretKey: Uint8Array): Uint8Array {
  return secretKey.slice(0, 32)
}

export function makeShortGiftUrl(origin: string, secretKey: string): string {
  return `${origin.replace(/\/$/, '')}/g#k=${secretKey}`
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const output = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let offset = 0
  for (const part of parts) {
    output.set(part, offset)
    offset += part.length
  }
  return output
}

function encryptionSecretBytes(secretKey: string): Uint8Array {
  const decoded = bs58.decode(secretKey)
  if (decoded.length === 64) return decoded.slice(0, 32)
  if (decoded.length === 32) return decoded
  throw new Error('Gift secret is invalid')
}

async function giftMetadataKey(secretKey: string) {
  const seed = encryptionSecretBytes(secretKey)
  const digestInput = concatBytes(textEncoder.encode('tinsel:gift-metadata:v1:'), seed)
  const digest = await crypto.subtle.digest('SHA-256', digestInput.buffer as ArrayBuffer)
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

export const ENCRYPTED_MEMO_PREFIX = 'tinsel2:'

export async function encryptGiftMetadata(payload: GiftPublicPayload, secretKey: string): Promise<string> {
  const { gift: _gift, v: _v, ...metadata } = payload
  const nonce = crypto.getRandomValues(new Uint8Array(12))
  const key = await giftMetadataKey(secretKey)
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, textEncoder.encode(JSON.stringify(metadata))))
  return `${ENCRYPTED_MEMO_PREFIX}${bytesToBase64Url(concatBytes(nonce, encrypted))}`
}

export async function decryptGiftMetadata(memo: string, secretKey: string, gift: string): Promise<GiftPublicPayload> {
  if (!memo.startsWith(ENCRYPTED_MEMO_PREFIX)) throw new Error('Encrypted gift metadata is missing')
  const bytes = base64UrlToBytes(memo.slice(ENCRYPTED_MEMO_PREFIX.length))
  const nonce = bytes.slice(0, 12)
  const encrypted = bytes.slice(12)
  const key = await giftMetadataKey(secretKey)
  const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, encrypted)
  const metadata = JSON.parse(textDecoder.decode(decrypted)) as Omit<GiftPublicPayload, 'v' | 'gift'>
  const payload = { v: 1 as const, gift, ...metadata }
  validatePayload(payload)
  return payload
}

function memoInstructionText(instruction: unknown): string {
  const maybe = instruction as { data?: string; parsed?: unknown }
  if (typeof maybe.parsed === 'string') return maybe.parsed
  if (!maybe.data) return ''
  try {
    return textDecoder.decode(bs58.decode(maybe.data))
  } catch {
    return ''
  }
}

export async function loadEncryptedGiftPayload(connection: Connection, secretKey: string): Promise<GiftPublicPayload> {
  const seed = encryptionSecretBytes(secretKey)
  const giftBytes = Keypair.fromSeed(seed).publicKey.toBase58()
  const signatures = await connection.getSignaturesForAddress(new PublicKey(giftBytes), { limit: 20 }, 'confirmed')
  const transactions = await Promise.all(signatures.map((item) => connection.getParsedTransaction(item.signature, { maxSupportedTransactionVersion: 1 }).catch(() => null)))
  for (const transaction of transactions) {
    if (!transaction) continue
    const instructions = [
      ...transaction.transaction.message.instructions,
      ...(transaction.meta?.innerInstructions ?? []).flatMap((inner) => inner.instructions),
    ]
    for (const instruction of instructions) {
      const memo = memoInstructionText(instruction)
      if (memo.startsWith(ENCRYPTED_MEMO_PREFIX)) return decryptGiftMetadata(memo, secretKey, giftBytes)
    }
  }
  throw new Error('The gift details were not found on Solana yet.')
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

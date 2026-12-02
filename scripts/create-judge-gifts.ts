import { readFileSync } from 'node:fs'
import { Connection, Keypair, PublicKey, SystemProgram, TransactionMessage, VersionedTransaction } from '@solana/web3.js'
import bs58 from 'bs58'
import { getAsset } from '../src/shared/assets.js'
import type { GiftPublicPayload } from '../src/shared/gift.js'
import { makeGiftUrl } from '../src/shared/gift.js'
import { ESTIMATED_GIFT_SOL_LAMPORTS, executeJupiterSwap, secretFromKeypair } from '../src/shared/solana.js'

const WSOL_MINT = 'So11111111111111111111111111111111111111112'
const connection = new Connection(process.env.SOLANA_RPC_URL ?? 'https://api.mainnet-beta.solana.com', 'confirmed')

function loadFunder(): Keypair {
  if (process.env.JUDGE_FUNDER_SECRET) return Keypair.fromSecretKey(bs58.decode(process.env.JUDGE_FUNDER_SECRET))
  const file = process.env.JUDGE_FUNDER_SECRET_FILE ?? '/home/ubuntu/.tinsel-judge-funder'
  return Keypair.fromSecretKey(bs58.decode(readFileSync(file, 'utf8').trim()))
}

async function sendSol(funder: Keypair, to: PublicKey, lamports: number): Promise<string> {
  const instruction = SystemProgram.transfer({ fromPubkey: funder.publicKey, toPubkey: to, lamports })
  const { blockhash } = await connection.getLatestBlockhash('confirmed')
  const message = new TransactionMessage({ payerKey: funder.publicKey, recentBlockhash: blockhash, instructions: [instruction] }).compileToV0Message()
  const transaction = new VersionedTransaction(message)
  transaction.sign([funder])
  const signature = await connection.sendRawTransaction(transaction.serialize(), { maxRetries: 3 })
  await connection.confirmTransaction(signature, 'confirmed')
  return signature
}

async function main() {
  const baseUrl = (process.env.TINSEL_BASE_URL ?? 'https://tinsel.onrender.com').replace(/\/$/, '')
  const usdPerGift = Number(process.env.JUDGE_GIFT_USD ?? 1)
  const assumedSolPrice = Number(process.env.ASSUMED_SOL_PRICE_USD ?? 140)
  const giftValueLamports = Math.ceil((usdPerGift / assumedSolPrice) * 1e9)
  const fundingLamports = giftValueLamports + ESTIMATED_GIFT_SOL_LAMPORTS + 150_000
  const funder = loadFunder()
  const balance = await connection.getBalance(funder.publicKey)
  const required = fundingLamports * 3

  console.log(`Funder: ${funder.publicKey.toBase58()}`)
  console.log(`Balance: ${balance / 1e9} SOL; needed about ${required / 1e9} SOL`)
  if (balance < required) throw new Error(`Fund this address with at least ${required / 1e9} SOL before creating judge gifts.`)

  const gifts = [
    { asset: 'USDC', note: 'A few digital dollars to get you started.', card: 'evergreen' },
    { asset: 'AAPLx', note: 'A tiny piece of Apple, wrapped for you.', card: 'cranberry' },
    { asset: 'PAXG', note: 'A little gold for the holidays.', card: 'gold' },
  ]

  const output: Record<string, string> = {}
  for (const gift of gifts) {
    const asset = getAsset(gift.asset)
    const giftKeypair = Keypair.generate()
    console.log(`Funding ${gift.asset} gift account ${giftKeypair.publicKey.toBase58()}…`)
    await sendSol(funder, giftKeypair.publicKey, fundingLamports)
    console.log(`Swapping about $${usdPerGift} of SOL into ${gift.asset}…`)
    const signature = await executeJupiterSwap(connection, giftKeypair, WSOL_MINT, asset.mint, BigInt(giftValueLamports))
    const payload: GiftPublicPayload = {
      v: 1,
      gift: giftKeypair.publicKey.toBase58(),
      asset: asset.symbol,
      usd: usdPerGift,
      sentAt: Date.now(),
      note: gift.note,
      card: gift.card,
      sender: funder.publicKey.toBase58(),
    }
    output[asset.symbol] = `${makeGiftUrl(baseUrl, payload, secretFromKeypair(giftKeypair))}  (swap ${signature})`
  }

  console.log('\nJudge gift links:')
  for (const [asset, url] of Object.entries(output)) console.log(`${asset}: ${url}`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})

import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  addExtraAccountMetasForExecute,
  calculateEpochFee,
  createAssociatedTokenAccountInstruction,
  createCloseAccountInstruction,
  createTransferCheckedInstruction,
  createTransferCheckedWithFeeInstruction,
  createTransferInstruction,
  getAssociatedTokenAddressSync,
  getMint,
  getTransferFeeConfig,
  getTransferHook,
} from '@solana/spl-token'
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionMessage,
  VersionedTransaction,
  TransactionInstruction,
} from '@solana/web3.js'
import bs58 from 'bs58'
import type { GiftAsset } from './assets.js'
import { ASSETS, USDC_MINT, assetByMint, assetBySymbol } from './assets.js'


function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

export const TOKEN_PROGRAMS = {
  'spl-token': TOKEN_PROGRAM_ID,
  'token-2022': TOKEN_2022_PROGRAM_ID,
  native: TOKEN_PROGRAM_ID,
} as const

export const ESTIMATED_GIFT_SOL_LAMPORTS = 5_500_000

export function tokenProgramFor(asset: GiftAsset): PublicKey {
  return TOKEN_PROGRAMS[asset.tokenProgram]
}

export function ataFor(mint: PublicKey, owner: PublicKey, programId: PublicKey): PublicKey {
  return getAssociatedTokenAddressSync(mint, owner, false, programId, ASSOCIATED_TOKEN_PROGRAM_ID)
}

export function keypairFromSecret(secretKey: string): Keypair {
  const decoded = bs58.decode(secretKey)
  if (decoded.length === 64) return Keypair.fromSecretKey(decoded)
  if (decoded.length === 32) return Keypair.fromSeed(decoded)
  throw new Error('Gift secret is invalid')
}

export function secretFromKeypair(keypair: Keypair): string {
  return bs58.encode(keypair.secretKey.slice(0, 32))
}

export function uiAmountToBaseUnits(amount: number, decimals: number): bigint {
  return BigInt(Math.round(amount * 10 ** decimals))
}

export function baseUnitsToUi(amount: bigint | number | string, decimals: number): number {
  return Number(amount) / 10 ** decimals
}

export function tokenAccountAmount(data: Uint8Array): bigint {
  let amount = 0n
  for (let index = 0; index < 8; index += 1) amount |= BigInt(data[64 + index] ?? 0) << BigInt(index * 8)
  return amount
}

export function usdToUsdcBaseUnits(usd: number): bigint {
  return uiAmountToBaseUnits(usd, 6)
}

export async function buildFundingTransaction(
  connection: Connection,
  sender: PublicKey,
  gift: PublicKey,
  assetSymbol: string,
  usdAmount: number,
  metadataMemo?: string,
): Promise<Transaction> {
  const usdcMint = new PublicKey(USDC_MINT)
  const senderUsdcAta = ataFor(usdcMint, sender, TOKEN_PROGRAM_ID)
  const giftUsdcAta = ataFor(usdcMint, gift, TOKEN_PROGRAM_ID)
  const instructions: TransactionInstruction[] = [
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 2_000 }),
    SystemProgram.transfer({ fromPubkey: sender, toPubkey: gift, lamports: ESTIMATED_GIFT_SOL_LAMPORTS }),
  ]

  if ((await connection.getAccountInfo(giftUsdcAta)) === null) {
    instructions.push(createAssociatedTokenAccountInstruction(sender, giftUsdcAta, gift, usdcMint, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID))
  }

  instructions.push(createTransferInstruction(senderUsdcAta, giftUsdcAta, sender, usdToUsdcBaseUnits(usdAmount), [], TOKEN_PROGRAM_ID))
  if (metadataMemo) {
    instructions.push(new TransactionInstruction({ keys: [], programId: MEMO_PROGRAM_ID, data: new TextEncoder().encode(metadataMemo) as Buffer }))
  }

  const { blockhash } = await connection.getLatestBlockhash('confirmed')
  const transaction = new Transaction({ feePayer: sender, recentBlockhash: blockhash })
  transaction.add(...instructions)
  return transaction
}

export interface JupiterQuote {
  inputMint: string
  inAmount: string
  outputMint: string
  outAmount: string
  otherAmountThreshold: string
  swapMode: string
  slippageBps: number
  priceImpactPct?: string
  routePlan?: unknown[]
  [key: string]: unknown
}

const JUPITER_API_BASES = ['https://api.jup.ag', 'https://lite-api.jup.ag']

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 12_000): Promise<Response> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timeout)
  }
}

async function fetchJupiter(path: string, init: RequestInit, label: string): Promise<Response> {
  let lastError: unknown = null
  for (let round = 0; round < 2; round += 1) {
    for (const base of JUPITER_API_BASES) {
      try {
        const response = await fetchWithTimeout(`${base}${path}`, init)
        if (response.ok) return response
        lastError = new Error(`Jupiter ${label} failed: ${response.status}`)
      } catch (error) {
        lastError = error
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 350 * (round + 1)))
  }
  throw lastError instanceof Error ? lastError : new Error(`Jupiter ${label} failed`)
}

export async function getJupiterQuote(inputMint: string, outputMint: string, amount: bigint, slippageBps = 100): Promise<JupiterQuote> {
  const params = new URLSearchParams({
    inputMint,
    outputMint,
    amount: amount.toString(),
    slippageBps: String(slippageBps),
    restrictIntermediateTokens: 'true',
  })
  const response = await fetchJupiter(`/swap/v1/quote?${params}`, {}, 'quote')
  return response.json() as Promise<JupiterQuote>
}

export async function getJupiterSwapTransaction(quote: JupiterQuote, userPublicKey: PublicKey): Promise<VersionedTransaction> {
  const response = await fetchJupiter('/swap/v1/swap', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      quoteResponse: quote,
      userPublicKey: userPublicKey.toBase58(),
      wrapAndUnwrapSol: true,
      dynamicComputeUnitLimit: true,
      prioritizationFeeLamports: 'auto',
    }),
  }, 'swap transaction')
  const body = await response.json() as { swapTransaction?: string }
  if (!body.swapTransaction) throw new Error('Jupiter did not return a transaction')
  return VersionedTransaction.deserialize(base64ToBytes(body.swapTransaction))
}

export async function closeEmptyTokenAccountIfNeeded(connection: Connection, keypair: Keypair, mintAddress: string): Promise<string | null> {
  const asset = assetByMint.get(mintAddress)
  if (!asset || asset.tokenProgram === 'native') return null
  const programId = tokenProgramFor(asset)
  const ata = ataFor(new PublicKey(mintAddress), keypair.publicKey, programId)
  const account = await connection.getAccountInfo(ata)
  if (!account) return null
  if (account.data.length < 72 || tokenAccountAmount(account.data) !== 0n) return null
  const instruction = createCloseAccountInstruction(ata, keypair.publicKey, keypair.publicKey, [], programId)
  const { blockhash } = await connection.getLatestBlockhash('confirmed')
  const message = new TransactionMessage({ payerKey: keypair.publicKey, recentBlockhash: blockhash, instructions: [instruction] }).compileToV0Message()
  const transaction = new VersionedTransaction(message)
  transaction.sign([keypair])
  const signature = await connection.sendRawTransaction(transaction.serialize(), { skipPreflight: false, maxRetries: 3 })
  await connection.confirmTransaction(signature, 'confirmed')
  return signature
}

export async function executeJupiterSwap(
  connection: Connection,
  keypair: Keypair,
  inputMint: string,
  outputMint: string,
  amount: bigint,
): Promise<string> {
  const quote = await getJupiterQuote(inputMint, outputMint, amount)
  const transaction = await getJupiterSwapTransaction(quote, keypair.publicKey)
  transaction.sign([keypair])
  const signature = await connection.sendRawTransaction(transaction.serialize(), { skipPreflight: false, maxRetries: 3 })
  await connection.confirmTransaction(signature, 'confirmed')
  await closeEmptyTokenAccountIfNeeded(connection, keypair, inputMint).catch(() => null)
  return signature
}

export interface TokenHolding {
  ata: PublicKey
  amount: bigint
  accountLamports: number
  accountSpace: number
  exists: boolean
}

export async function getTokenHolding(connection: Connection, owner: PublicKey, asset: GiftAsset): Promise<TokenHolding> {
  if (asset.tokenProgram === 'native') {
    return { ata: owner, amount: BigInt(await connection.getBalance(owner)), accountLamports: 0, accountSpace: 0, exists: true }
  }
  const programId = tokenProgramFor(asset)
  const ata = ataFor(new PublicKey(asset.mint), owner, programId)
  const account = await connection.getAccountInfo(ata)
  if (!account) return { ata, amount: 0n, accountLamports: 0, accountSpace: 0, exists: false }
  if (!account.owner.equals(programId) || account.data.length < 72) throw new Error('The token account is malformed.')
  return { ata, amount: tokenAccountAmount(account.data), accountLamports: account.lamports, accountSpace: account.data.length, exists: true }
}

const MEMO_PROGRAM_ID = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr')

async function createSweepTokenTransferInstruction(
  connection: Connection,
  source: PublicKey,
  mint: PublicKey,
  destination: PublicKey,
  owner: PublicKey,
  amount: bigint,
  decimals: number,
  programId: PublicKey,
): Promise<TransactionInstruction> {
  const mintInfo = await getMint(connection, mint, 'confirmed', programId)
  const transferFeeConfig = getTransferFeeConfig(mintInfo)
  let instruction: TransactionInstruction
  if (transferFeeConfig) {
    const { epoch } = await connection.getEpochInfo('confirmed')
    const fee = calculateEpochFee(transferFeeConfig, BigInt(epoch), amount)
    instruction = createTransferCheckedWithFeeInstruction(source, mint, destination, owner, amount, decimals, fee, [], programId)
  } else {
    instruction = createTransferCheckedInstruction(source, mint, destination, owner, amount, decimals, [], programId)
  }

  const transferHook = getTransferHook(mintInfo)
  if (transferHook) await addExtraAccountMetasForExecute(connection, instruction, transferHook.programId, source, mint, destination, owner, amount, 'confirmed')
  return instruction
}


export async function buildOwnerTransferTransaction(
  connection: Connection,
  owner: PublicKey,
  receiver: PublicKey,
  assetSymbol: string,
  amountUi: number,
): Promise<VersionedTransaction> {
  const asset = assetBySymbol.get(assetSymbol)
  if (!asset) throw new Error(`Unsupported asset: ${assetSymbol}`)
  if (!Number.isFinite(amountUi) || amountUi <= 0) throw new Error('Enter an amount above zero')
  const instructions: TransactionInstruction[] = [ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 2_000 })]
  if (asset.tokenProgram === 'native') {
    instructions.push(SystemProgram.transfer({ fromPubkey: owner, toPubkey: receiver, lamports: uiAmountToBaseUnits(amountUi, 9) }))
  } else {
    const programId = tokenProgramFor(asset)
    const mint = new PublicKey(asset.mint)
    const source = await getTokenHolding(connection, owner, asset)
    if (!source.exists || source.amount === 0n) throw new Error(`No ${asset.symbol} is available in this wallet`)
    const amount = uiAmountToBaseUnits(amountUi, asset.decimals)
    if (amount > source.amount) throw new Error(`This wallet does not have enough ${asset.symbol}`)
    const receiverAta = ataFor(mint, receiver, programId)
    if ((await connection.getAccountInfo(receiverAta)) === null) {
      instructions.push(createAssociatedTokenAccountInstruction(owner, receiverAta, receiver, mint, programId, ASSOCIATED_TOKEN_PROGRAM_ID))
    }
    instructions.push(await createSweepTokenTransferInstruction(connection, source.ata, mint, receiverAta, owner, amount, asset.decimals, programId))
    if (amount === source.amount) instructions.push(createCloseAccountInstruction(source.ata, owner, owner, [], programId))
  }
  const { blockhash } = await connection.getLatestBlockhash('confirmed')
  const message = new TransactionMessage({ payerKey: owner, recentBlockhash: blockhash, instructions }).compileToV0Message()
  return new VersionedTransaction(message)
}

export interface EmptyWalletBuildResult {
  transactions: VersionedTransaction[]
  rebuildTransaction: (index: number, recentBlockhash: string) => VersionedTransaction
  sweptSolLamports: number
  movedAssetCount: number
}

export async function buildEmptyWalletTransaction(
  connection: Connection,
  owner: PublicKey,
  receiver: PublicKey,
): Promise<EmptyWalletBuildResult> {
  if (owner.equals(receiver)) throw new Error('Choose a different receiving wallet')

  interface AssetMovePlan {
    instructions: TransactionInstruction[]
    rentCost: number
    recoveredRent: number
    movesAsset: boolean
  }

  const plans: AssetMovePlan[] = []
  for (const asset of ASSETS) {
    if (asset.tokenProgram === 'native') continue
    const programId = tokenProgramFor(asset)
    const mint = new PublicKey(asset.mint)
    const source = await getTokenHolding(connection, owner, asset)
    if (!source.exists) continue
    const receiverAta = ataFor(mint, receiver, programId)
    const instructions: TransactionInstruction[] = []
    let rentCost = 0
    let movesAsset = false
    if (source.amount > 0n) {
      if ((await connection.getAccountInfo(receiverAta)) === null) {
        rentCost = await connection.getMinimumBalanceForRentExemption(source.accountSpace)
        instructions.push(createAssociatedTokenAccountInstruction(owner, receiverAta, receiver, mint, programId, ASSOCIATED_TOKEN_PROGRAM_ID))
      }
      instructions.push(await createSweepTokenTransferInstruction(connection, source.ata, mint, receiverAta, owner, source.amount, asset.decimals, programId))
      movesAsset = true
    }
    instructions.push(createCloseAccountInstruction(source.ata, owner, owner, [], programId))
    plans.push({ instructions, rentCost, recoveredRent: source.accountLamports, movesAsset })
  }

  const { blockhash } = await connection.getLatestBlockhash('confirmed')
  const compile = (instructions: TransactionInstruction[], recentBlockhash = blockhash) => new VersionedTransaction(new TransactionMessage({ payerKey: owner, recentBlockhash, instructions }).compileToV0Message())
  const solPlaceholder = SystemProgram.transfer({ fromPubkey: owner, toPubkey: receiver, lamports: 1 })
  const fitsWithFinalSolTransfer = (instructions: TransactionInstruction[]) => {
    try {
      return compile([...instructions, solPlaceholder]).serialize().length <= 1232
    } catch {
      return false
    }
  }

  const planBatches: AssetMovePlan[][] = []
  let currentPlans: AssetMovePlan[] = []
  let currentInstructions: TransactionInstruction[] = []
  for (const plan of plans) {
    if (!fitsWithFinalSolTransfer(plan.instructions)) throw new Error('One asset is too complex to move in a single Solana transaction')
    if (currentPlans.length > 0 && !fitsWithFinalSolTransfer([...currentInstructions, ...plan.instructions])) {
      planBatches.push(currentPlans)
      currentPlans = []
      currentInstructions = []
    }
    currentPlans.push(plan)
    currentInstructions.push(...plan.instructions)
  }
  if (currentPlans.length > 0) planBatches.push(currentPlans)
  if (planBatches.length === 0) planBatches.push([])

  const batches = planBatches.map((batch) => batch.flatMap((plan) => plan.instructions))
  const draftTransactions = batches.map((instructions, index) => compile(index === batches.length - 1 ? [...instructions, solPlaceholder] : instructions))
  const feeValues = await Promise.all(draftTransactions.map((transaction) => connection.getFeeForMessage(transaction.message, 'confirmed')))
  const fees = feeValues.map((fee) => fee.value ?? 10_000)
  const totalFees = fees.reduce((sum, fee) => sum + fee, 0)
  const receiverRentCost = plans.reduce((sum, plan) => sum + plan.rentCost, 0)
  const recoveredRent = plans.reduce((sum, plan) => sum + plan.recoveredRent, 0)
  const balance = await connection.getBalance(owner)
  const sweptSolLamports = balance + recoveredRent - receiverRentCost - totalFees
  if (sweptSolLamports <= 0) throw new Error('This wallet does not have enough SOL to create the receiving token accounts and pay the network fees')

  let runningBalance = balance
  for (const [batchIndex, batch] of planBatches.entries()) {
    runningBalance -= fees[batchIndex]
    for (const plan of batch) {
      runningBalance -= plan.rentCost
      if (runningBalance < 0) throw new Error('This wallet needs a little more SOL upfront to open the receiving token accounts, even though recovered rent is included in the final sweep')
      runningBalance += plan.recoveredRent
    }
  }

  const rebuildTransaction = (index: number, recentBlockhash = blockhash) => {
    const instructions = batches[index]
    if (!instructions) throw new Error('Unknown movement transaction')
    const finalInstructions = index === batches.length - 1
      ? [...instructions, SystemProgram.transfer({ fromPubkey: owner, toPubkey: receiver, lamports: sweptSolLamports })]
      : instructions
    const transaction = compile(finalInstructions, recentBlockhash)
    if (transaction.serialize().length > 1232) throw new Error('A wallet-emptying transaction is too large')
    return transaction
  }
  const transactions = batches.map((_, index) => rebuildTransaction(index))

  return { transactions, rebuildTransaction, sweptSolLamports, movedAssetCount: plans.filter((plan) => plan.movesAsset).length }
}

export interface SweepBuildResult {
  transaction: VersionedTransaction
  sweptTokenAmount: bigint
  sweptSolLamports: number
}

export async function buildSweepTransaction(
  connection: Connection,
  gift: Keypair,
  receiver: PublicKey,
  assetSymbol: string,
  metadataMemo?: string,
): Promise<SweepBuildResult> {
  const asset = assetBySymbol.get(assetSymbol)
  if (!asset) throw new Error(`Unsupported asset: ${assetSymbol}`)

  const instructions: TransactionInstruction[] = [ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 2_000 })]
  let sweptTokenAmount = 0n
  let receiverRentCost = 0
  if (asset.tokenProgram !== 'native') {
    const programId = tokenProgramFor(asset)
    const mint = new PublicKey(asset.mint)
    const source = await getTokenHolding(connection, gift.publicKey, asset)
    if (!source.exists || source.amount === 0n) throw new Error(`No ${asset.symbol} is sitting in this gift`)
    sweptTokenAmount = source.amount
    const receiverAta = ataFor(mint, receiver, programId)
    const transferInstruction = await createSweepTokenTransferInstruction(connection, source.ata, mint, receiverAta, gift.publicKey, source.amount, asset.decimals, programId)
    if ((await connection.getAccountInfo(receiverAta)) === null) {
      receiverRentCost = await connection.getMinimumBalanceForRentExemption(source.accountSpace)
      instructions.push(createAssociatedTokenAccountInstruction(gift.publicKey, receiverAta, receiver, mint, programId, ASSOCIATED_TOKEN_PROGRAM_ID))
    }
    instructions.push(transferInstruction)
    instructions.push(createCloseAccountInstruction(source.ata, receiver, gift.publicKey, [], programId))
  }

  if (metadataMemo) {
    instructions.push(new TransactionInstruction({ keys: [], programId: MEMO_PROGRAM_ID, data: new TextEncoder().encode(metadataMemo) as Buffer }))
  }

  instructions.push(SystemProgram.transfer({ fromPubkey: gift.publicKey, toPubkey: receiver, lamports: 1 }))
  const { blockhash } = await connection.getLatestBlockhash('confirmed')
  const draftMessage = new TransactionMessage({ payerKey: gift.publicKey, recentBlockhash: blockhash, instructions }).compileToV0Message()
  const fee = (await connection.getFeeForMessage(draftMessage, 'confirmed')).value ?? 10_000
  const balance = await connection.getBalance(gift.publicKey)
  const sweptSolLamports = Math.max(0, balance - receiverRentCost - fee)

  instructions[instructions.length - 1] = SystemProgram.transfer({ fromPubkey: gift.publicKey, toPubkey: receiver, lamports: sweptSolLamports })
  const message = new TransactionMessage({ payerKey: gift.publicKey, recentBlockhash: blockhash, instructions }).compileToV0Message()
  const transaction = new VersionedTransaction(message)
  transaction.sign([gift])
  return { transaction, sweptTokenAmount, sweptSolLamports }
}

export async function sweepGift(
  connection: Connection,
  gift: Keypair,
  receiver: PublicKey,
  assetSymbol: string,
  metadataMemo?: string,
): Promise<{ signature: string; sweptTokenAmount: bigint; sweptSolLamports: number }> {
  const built = await buildSweepTransaction(connection, gift, receiver, assetSymbol, metadataMemo)
  const signature = await connection.sendRawTransaction(built.transaction.serialize(), { skipPreflight: false, maxRetries: 3 })
  await connection.confirmTransaction(signature, 'confirmed')
  return { signature, ...built }
}

export function explorerTxUrl(signature: string): string {
  return `https://solscan.io/tx/${signature}`
}

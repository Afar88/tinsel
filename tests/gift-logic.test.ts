import { MintLayout } from '@solana/spl-token'
import bs58 from 'bs58'
import { Keypair, PublicKey, type Connection } from '@solana/web3.js'
import { clampGiftAmount, estimateTokenAmount, formatTokenAmount, formatUsd } from '../src/shared/format.js'
import { describe, expect, it } from 'vitest'
import { ASSETS, getAsset } from '../src/shared/assets'
import { buildClaimPlan, decideGiftAction, planFallbackSwap, validateSendAmount } from '../src/shared/claim'
import { canReclaim, evaluateCountryClaim, isBlockedForAsset, reclaimAvailableAt } from '../src/shared/compliance'
import { decodePayload, decryptGiftMetadata, encodePayload, encryptGiftMetadata, loadEncryptedGiftPayload, makeGiftUrl, makeShortGiftUrl, parseGiftLocation, parseSecretFragment } from '../src/shared/gift'
import { ataFor, buildEmptyWalletTransaction, buildFundingTransaction, buildOwnerTransferTransaction, buildSweepTransaction, keypairFromSecret, secretFromKeypair, tokenAccountAmount, tokenProgramFor } from '../src/shared/solana'

describe('gift link encoding', () => {
  it('keeps the secret in the URL fragment and round-trips public details', () => {
    const payload = {
      v: 1 as const,
      gift: '5Pz6RiJqQ3fXQME5oDhWU9x7KTrEz8kX1QZuvxvZt7oA',
      asset: 'AAPLx',
      usd: 5,
      sentAt: 1767225600000,
      note: 'Happy holidays',
      card: 'evergreen',
      recipient: 'Ada',
    }
    const encoded = encodePayload(payload)
    expect(decodePayload(encoded)).toEqual(payload)
    const url = makeGiftUrl('https://tinsel.example', payload, 'secret-in-fragment')
    const parsed = new URL(url)
    expect(parsed.pathname.startsWith('/g/')).toBe(true)
    expect(parsed.hash).toBe('#k=secret-in-fragment')
    expect(url.split('#')[0]).not.toContain('secret-in-fragment')
    expect(parseGiftLocation(parsed.pathname, parsed.hash)?.secretKey).toBe('secret-in-fragment')
    expect(parseSecretFragment(parsed.hash)).toBe('secret-in-fragment')
  })

  it('creates short encrypted links while keeping metadata private and recoverable', async () => {
    const giftKeypair = Keypair.generate()
    const secret = secretFromKeypair(giftKeypair)
    expect(secret.length).toBeLessThanOrEqual(44)
    expect(keypairFromSecret(secret).publicKey.equals(giftKeypair.publicKey)).toBe(true)
    const payload = {
      v: 1 as const,
      gift: giftKeypair.publicKey.toBase58(),
      asset: 'AAPLx',
      usd: 12.34,
      sentAt: 1767225600000,
      note: 'Happy holidays',
      card: 'evergreen',
      recipient: 'Ada',
    }
    const memo = await encryptGiftMetadata(payload, secret)
    expect(memo).not.toContain('Happy holidays')
    expect(memo).not.toContain('Ada')
    expect(await decryptGiftMetadata(memo, secret, payload.gift)).toEqual(payload)
    const url = makeShortGiftUrl('https://tinsel.example', secret)
    expect(url).toBe(`https://tinsel.example/g#k=${secret}`)
    expect(url.length).toBeLessThan(100)
    expect(url.split('#')[0]).not.toContain(secret)
  })

  it('loads encrypted short-link metadata from a Solana memo transaction', async () => {
    const giftKeypair = Keypair.generate()
    const secret = secretFromKeypair(giftKeypair)
    const payload = {
      v: 1 as const,
      gift: giftKeypair.publicKey.toBase58(),
      asset: 'USDC',
      usd: 5,
      sentAt: 1767225600000,
      note: 'Private note',
      card: 'confetti',
      recipient: 'Ada',
    }
    const memo = await encryptGiftMetadata(payload, secret)
    const connection = {
      getSignaturesForAddress: async () => [{ signature: 'funding-signature' }],
      getParsedTransaction: async () => ({ transaction: { message: { instructions: [{ parsed: memo }] } }, meta: { innerInstructions: [] } }),
    } as unknown as Connection
    expect(await loadEncryptedGiftPayload(connection, secret)).toEqual(payload)
  })

  it('still accepts legacy 64-byte gift secrets', () => {
    const giftKeypair = Keypair.generate()
    const legacySecret = bs58.encode(giftKeypair.secretKey)
    expect(keypairFromSecret(legacySecret).publicKey.equals(giftKeypair.publicKey)).toBe(true)
  })

  it('keeps encrypted funding memos within transaction size limits even with long notes', async () => {
    const connection = { getLatestBlockhash: async () => ({ blockhash: '11111111111111111111111111111111', lastValidBlockHeight: 1 }), getAccountInfo: async () => null } as unknown as Connection
    const giftKeypair = Keypair.generate()
    const secret = secretFromKeypair(giftKeypair)
    const payload = {
      v: 1 as const,
      gift: giftKeypair.publicKey.toBase58(),
      asset: 'USDC',
      usd: 12.34,
      sentAt: 1767225600000,
      note: 'x'.repeat(160),
      card: 'evergreen',
      sender: Keypair.generate().publicKey.toBase58(),
      recipient: 'A very long recipient name here',
    }
    const memo = await encryptGiftMetadata(payload, secret)
    const transaction = await buildFundingTransaction(connection, Keypair.generate().publicKey, giftKeypair.publicKey, 'USDC', 12.34, memo)
    expect(transaction.instructions.length).toBe(5)
    expect(transaction.serialize({ requireAllSignatures: false, verifySignatures: false }).length).toBeLessThan(1232)
  })

  it('rejects amounts outside the gift range', () => {
    expect(validateSendAmount(0.99).valid).toBe(false)
    expect(validateSendAmount(1).valid).toBe(true)
    expect(validateSendAmount(50).valid).toBe(true)
    expect(validateSendAmount(50.01).valid).toBe(false)
  })
})

describe('country check and USDC fallback', () => {
  it.each(['US', 'GB', 'CA', 'AU'])('blocks direct xStock claims for %s', (country) => {
    const asset = getAsset('TSLAx')
    expect(isBlockedForAsset(asset, country)).toBe(true)
    const decision = evaluateCountryClaim(asset, country)
    expect(decision.directClaimAllowed).toBe(false)
    expect(decision.fallbackToUsdc).toBe(true)
    const plan = buildClaimPlan(asset, country)
    expect(plan.mode).toBe('usdc-fallback')
    expect(plan.claimAssetSymbol).toBe('USDC')
    expect(plan.requiresSwapBeforeSweep).toBe(true)
  })

  it('allows xStocks in non-blocked countries', () => {
    const plan = buildClaimPlan(getAsset('NVDAx'), 'NG')
    expect(plan.mode).toBe('direct')
    expect(plan.claimAssetSymbol).toBe('NVDAx')
  })

  it('requires a country answer before stock or gold claims', () => {
    expect(buildClaimPlan(getAsset('AAPLx'), '').mode).toBe('needs-country')
    expect(buildClaimPlan(getAsset('PAXG'), '').mode).toBe('needs-country')
  })

  it.each(['FR', 'DE', 'ES', 'NL'])('uses USDC fallback for PAXG in EU country %s', (country) => {
    const plan = buildClaimPlan(getAsset('PAXG'), country)
    expect(plan.mode).toBe('usdc-fallback')
    expect(plan.claimAssetSymbol).toBe('USDC')
    expect(planFallbackSwap('PAXG', country)).toEqual({ input: 'PAXG', output: 'USDC' })
  })

  it('does not country-check ordinary crypto', () => {
    const plan = buildClaimPlan(getAsset('BONK'), 'US')
    expect(plan.mode).toBe('direct')
    expect(plan.requiresSwapBeforeSweep).toBe(false)
  })
})

describe('claim and reclaim timing', () => {
  const sentAt = Date.UTC(2025, 11, 1)
  it('allows claims before seven days', () => {
    expect(canReclaim(sentAt, sentAt + 6 * 24 * 60 * 60 * 1000)).toBe(false)
    expect(decideGiftAction({ assetSymbol: 'USDC', sentAtMs: sentAt, claimed: false }, sentAt + 1000)).toBe('claim')
  })

  it('opens sender reclaim exactly after seven days', () => {
    const boundary = reclaimAvailableAt(sentAt)
    expect(boundary).toBe(sentAt + 7 * 24 * 60 * 60 * 1000)
    expect(canReclaim(sentAt, boundary)).toBe(true)
    expect(decideGiftAction({ assetSymbol: 'USDC', sentAtMs: sentAt, claimed: false }, boundary)).toBe('reclaim')
  })

  it('does not reclaim an already empty gift', () => {
    expect(decideGiftAction({ assetSymbol: 'USDC', sentAtMs: sentAt, claimed: true }, reclaimAvailableAt(sentAt))).toBe('empty')
  })
})

describe('gift formatting and amount bounds', () => {
  it('clamps send amounts to the supported range', () => {
    expect(clampGiftAmount(100)).toBe(50)
    expect(clampGiftAmount(0)).toBe(1)
    expect(clampGiftAmount(Number.NaN)).toBe(1)
    expect(clampGiftAmount(25)).toBe(25)
  })


  it('estimates token amounts from USD prices without decimal shifts', () => {
    expect(estimateTokenAmount(5, 352)).toBeCloseTo(0.0142, 4)
    expect(estimateTokenAmount(5, 426)).toBeCloseTo(0.0117, 4)
    expect(estimateTokenAmount(5, 153)).toBeCloseTo(0.0327, 4)
    expect(estimateTokenAmount(5, 3668)).toBeCloseTo(0.00136, 5)
    expect(estimateTokenAmount(5, 0.0000215)).toBeCloseTo(232_558, -3)
    expect(estimateTokenAmount(5, 0)).toBeNull()
  })
  it('formats tiny prices and large token amounts readably', () => {
    expect(formatUsd(0.0000214)).toBe('$0.0000214')
    expect(formatUsd(352.621)).toBe('$352.62')
    expect(formatTokenAmount(46_450_123.19768)).toBe('46.45M')
  })

  it('reads SPL token amounts directly from account data', () => {
    const data = new Uint8Array(165)
    const amount = 1_189_486_170n
    for (let index = 0; index < 8; index += 1) data[64 + index] = Number((amount >> BigInt(index * 8)) & 255n)
    expect(tokenAccountAmount(data)).toBe(amount)
  })
})


describe('transaction construction', () => {
  const blockhash = '11111111111111111111111111111111'
  const baseConnection = {
    getLatestBlockhash: async () => ({ blockhash, lastValidBlockHeight: 1 }),
  }

  it('builds sender funding as a legacy transaction for broad wallet support', async () => {
    const connection = { ...baseConnection, getAccountInfo: async () => null } as unknown as Connection
    const transaction = await buildFundingTransaction(connection, Keypair.generate().publicKey, Keypair.generate().publicKey, 'AAPLx', 2)
    expect(Array.isArray(transaction.instructions)).toBe(true)
    expect(transaction.instructions.length).toBe(4)
    expect(transaction.serialize({ requireAllSignatures: false, verifySignatures: false }).length).toBeLessThan(1232)
  })

  it('builds owner transfer transactions for every supported asset', async () => {
    const tokenAccountData = (amount: bigint) => {
      const data = new Uint8Array(165)
      for (let index = 0; index < 8; index += 1) data[64 + index] = Number((amount >> BigInt(index * 8)) & 255n)
      return data
    }
    for (const asset of ASSETS) {
      const owner = Keypair.generate().publicKey
      const receiver = Keypair.generate().publicKey
      const programId = tokenProgramFor(asset)
      const sourceAta = asset.tokenProgram === 'native' ? null : ataFor(new PublicKey(asset.mint), owner, programId).toBase58()
      const mintData = Buffer.alloc(MintLayout.span)
      MintLayout.encode({ mintAuthorityOption: 0, mintAuthority: owner, supply: 1_000_000n, decimals: asset.decimals, isInitialized: true, freezeAuthorityOption: 0, freezeAuthority: owner }, mintData)
      const connection = {
        ...baseConnection,
        getAccountInfo: async (key: PublicKey) => {
          if (asset.tokenProgram !== 'native' && key.toBase58() === asset.mint) return { owner: programId, lamports: 1_461_600, data: mintData, executable: false, rentEpoch: 0 }
          if (asset.tokenProgram !== 'native' && key.toBase58() === sourceAta) return { owner: programId, lamports: 2_039_280, data: tokenAccountData(1_000_000n), executable: false, rentEpoch: 0 }
          return null
        },
      } as unknown as Connection
      const transaction = await buildOwnerTransferTransaction(connection, owner, receiver, asset.symbol, 1 / 10 ** asset.decimals)
      expect(transaction.serialize().length).toBeLessThan(1232)
    }
  })

  it('uses the exact verified mints for the five additional xStocks', () => {
    expect(Object.fromEntries(['SPYx', 'MSFTx', 'GOOGLx', 'AMZNx', 'METAx'].map((symbol) => [symbol, getAsset(symbol).mint]))).toEqual({
      SPYx: 'XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W',
      MSFTx: 'XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX',
      GOOGLx: 'XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN',
      AMZNx: 'Xs3eBt7uRfJX8QUs4suhyU8p2M6DoUDrJyWBa8LLZsg',
      METAx: 'Xsa62P5mvPszXL1krVUnU5ar38bBSVcWAB6fmPCo5Zu',
    })
    for (const symbol of ['SPYx', 'MSFTx', 'GOOGLx', 'AMZNx', 'METAx']) {
      expect(getAsset(symbol).issuer).toBe('Backed xStocks')
      expect(getAsset(symbol).tokenProgram).toBe('token-2022')
      expect(getAsset(symbol).decimals).toBe(8)
    }
  })

  it('builds an exact empty-wallet sweep with direct rent recovery', async () => {
    const owner = Keypair.generate().publicKey
    const receiver = Keypair.generate().publicKey
    const tokenAccountData = (amount: bigint) => {
      const data = new Uint8Array(165)
      for (let index = 0; index < 8; index += 1) data[64 + index] = Number((amount >> BigInt(index * 8)) & 255n)
      return data
    }
    const tokenAssets = ASSETS.filter((asset) => asset.tokenProgram !== 'native')
    const mintDataByAsset = new Map(tokenAssets.map((asset) => {
      const mintData = Buffer.alloc(MintLayout.span)
      MintLayout.encode({ mintAuthorityOption: 0, mintAuthority: owner, supply: 1_000_000n, decimals: asset.decimals, isInitialized: true, freezeAuthorityOption: 0, freezeAuthority: owner }, mintData)
      return [asset.symbol, mintData]
    }))
    const sourceAtas = new Map(tokenAssets.map((asset) => [asset.symbol, ataFor(new PublicKey(asset.mint), owner, tokenProgramFor(asset)).toBase58()]))
    const connection = {
      ...baseConnection,
      getAccountInfo: async (key: PublicKey) => {
        const asset = tokenAssets.find((item) => item.mint === key.toBase58())
        if (asset) return { owner: tokenProgramFor(asset), lamports: 1_461_600, data: mintDataByAsset.get(asset.symbol), executable: false, rentEpoch: 0 }
        const sourceAsset = tokenAssets.find((item) => sourceAtas.get(item.symbol) === key.toBase58())
        if (sourceAsset) return { owner: tokenProgramFor(sourceAsset), lamports: 2_039_280, data: tokenAccountData(1_000_000n), executable: false, rentEpoch: 0 }
        return null
      },
      getMinimumBalanceForRentExemption: async () => 2_039_280,
      getFeeForMessage: async () => ({ value: 5_000 }),
      getBalance: async () => 30_000_000,
    } as unknown as Connection
    const built = await buildEmptyWalletTransaction(connection, owner, receiver)
    expect(built.movedAssetCount).toBe(tokenAssets.length)
    expect(tokenAssets.length).toBe(12)
    expect(built.transactions.length).toBeGreaterThan(1)
    expect(built.sweptSolLamports).toBe(30_000_000 - built.transactions.length * 5_000)
    for (const transaction of built.transactions) expect(transaction.serialize().length).toBeLessThanOrEqual(1232)
  })

  it('builds claim sweeps for every supported asset within transaction size limits', async () => {
    const tokenAccountData = (amount: bigint) => {
      const data = new Uint8Array(165)
      for (let index = 0; index < 8; index += 1) data[64 + index] = Number((amount >> BigInt(index * 8)) & 255n)
      return data
    }

    for (const asset of ASSETS) {
      const gift = Keypair.generate()
      const receiver = Keypair.generate().publicKey
      const programId = tokenProgramFor(asset)
      const sourceAta = asset.tokenProgram === 'native' ? null : ataFor(new PublicKey(asset.mint), gift.publicKey, programId).toBase58()
      const mintData = Buffer.alloc(MintLayout.span)
      MintLayout.encode({ mintAuthorityOption: 0, mintAuthority: gift.publicKey, supply: 1_000_000n, decimals: asset.decimals, isInitialized: true, freezeAuthorityOption: 0, freezeAuthority: gift.publicKey }, mintData)
      const connection = {
        ...baseConnection,
        getAccountInfo: async (key: PublicKey) => {
          if (asset.tokenProgram !== 'native' && key.toBase58() === asset.mint) {
            return { owner: programId, lamports: 1_461_600, data: mintData, executable: false, rentEpoch: 0 }
          }
          if (asset.tokenProgram !== 'native' && key.toBase58() === sourceAta) {
            return { owner: programId, lamports: 2_039_280, data: tokenAccountData(1_000_000n), executable: false, rentEpoch: 0 }
          }
          return null
        },
        getMinimumBalanceForRentExemption: async () => 2_039_280,
        getFeeForMessage: async () => ({ value: 5_000 }),
        getBalance: async () => 5_500_000,
      } as unknown as Connection
      const built = await buildSweepTransaction(connection, gift, receiver, asset.symbol, JSON.stringify({ tinsel: 1, asset: asset.symbol }))
      if (asset.tokenProgram !== 'native') expect(built.transaction.message.compiledInstructions[2]?.data[0]).toBe(12)
      expect(built.transaction.serialize().length).toBeLessThan(1232)
      expect(built.sweptSolLamports).toBe(asset.tokenProgram === 'native' ? 5_495_000 : 3_455_720)
    }
  })
})

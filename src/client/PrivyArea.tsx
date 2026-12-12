import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLogin, usePrivy } from '@privy-io/react-auth'
import { useCreateWallet, useExportWallet, useSignAndSendTransaction, useWallets } from '@privy-io/react-auth/solana'
import { useConnection } from '@solana/wallet-adapter-react'
import { BottomSheet } from './walletUi'
import { PublicKey } from '@solana/web3.js'
import bs58 from 'bs58'
import { ASSETS, USDC_MINT, getAsset } from '../shared/assets'
import type { AssetInfo, PricePoint } from '../shared/market.js'
import { formatTokenAmount, formatUsd } from '../shared/format'
import { baseUnitsToUi, buildEmptyWalletTransaction, explorerTxUrl, getJupiterQuote, getJupiterSwapTransaction, getTokenHolding, uiAmountToBaseUnits } from '../shared/solana'
import { fetchAssetInfo, fetchHistory, fetchPrices } from './api'
import type { StoredGift } from './privyStorage'
import { CurrencyPicker, useLocalCurrency } from './currency'
import { localMoney } from '../shared/currency'

function usesInAppBrowser() {
  const ua = navigator.userAgent.toLowerCase()
  return ua.includes('whatsapp') || ua.includes('twitter') || ua.includes('x_') || ua.includes('instagram')
}

function embeddedWallet(wallets: ReturnType<typeof useWallets>['wallets']) {
  return wallets.find((wallet) => (wallet.standardWallet as { isPrivyWallet?: boolean }).isPrivyWallet) ?? null
}

export function PrivyClaimControls({ onAddress }: { onAddress: (address: string) => void }) {
  const { ready, authenticated } = usePrivy()
  const { login } = useLogin()
  const { ready: walletsReady, wallets } = useWallets()
  const { createWallet } = useCreateWallet()
  const [creating, setCreating] = useState(false)
  const triedCreate = useRef(false)
  const inApp = useMemo(usesInAppBrowser, [])
  const embedded = embeddedWallet(wallets)

  useEffect(() => {
    if (embedded?.address) onAddress(embedded.address)
  }, [embedded?.address, onAddress])

  useEffect(() => {
    if (!authenticated || !walletsReady || embedded || creating || triedCreate.current) return
    triedCreate.current = true
    setCreating(true)
    createWallet().catch(() => {}).finally(() => setCreating(false))
  }, [authenticated, walletsReady, embedded, creating, createWallet])

  if (!ready) return <p className="plain-english">Loading secure sign-in…</p>

  if (!authenticated) {
    const google = <button type="button" className={inApp ? 'secondary-action' : 'primary-action'} onClick={() => login({ loginMethods: ['google'] })}>Claim with Google</button>
    const email = <button type="button" className={inApp ? 'primary-action' : 'secondary-action'} onClick={() => login({ loginMethods: ['email'] })}>{inApp ? 'Claim with email code' : 'Use my email instead'}</button>
    return (
      <div className="privy-claim-box">
        <p className="plain-english"><strong>No wallet needed.</strong> Sign in and Tinsel will safely create one for this gift.</p>
        {inApp ? <>{email}{google}</> : <>{google}{email}</>}
        {inApp && <p className="small-print">Google sign-in often fails inside WhatsApp and X browsers, so email is recommended here.</p>}
      </div>
    )
  }

  return (
    <div className="privy-claim-box">
      {embedded ? <p className="ok-note">Signed in. Your new Tinsel wallet is ready: {embedded.address.slice(0, 6)}…{embedded.address.slice(-4)}</p> : <p className="plain-english">Creating your wallet…</p>}
    </div>
  )
}

type EmbeddedWallet = NonNullable<ReturnType<typeof embeddedWallet>>

function ReceivedGiftRow({ gift, price, change, embedded, onActivity }: { gift: StoredGift; price?: number; change?: number; embedded: EmbeddedWallet; onActivity: () => void }) {
  const { signAndSendTransaction } = useSignAndSendTransaction()
  const asset = getAsset(gift.asset)
  const [info, setInfo] = useState<AssetInfo | null>(null)
  const [sheet, setSheet] = useState<'convert' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [signature, setSignature] = useState('')
  useEffect(() => { fetchAssetInfo(asset.mint).then(setInfo).catch(() => {}) }, [asset.mint])
  const nowValue = price ? gift.tokenAmount * price : null
  const { currency, usdRate } = useLocalCurrency()
  const nowLocal = nowValue ? localMoney(nowValue, currency, usdRate) : null

  const signAndSend = async (transaction: { serialize: () => Uint8Array }) => {
    const result = await signAndSendTransaction({ transaction: transaction.serialize(), wallet: embedded, chain: 'solana:mainnet', options: { commitment: 'confirmed', optimisticBroadcast: true, uiOptions: { showWalletUIs: false } } })
    setSignature(bs58.encode(result.signature))
  }

  const convertAll = async () => {
    setError('')
    try {
      setBusy(true)
      const amount = gift.baseAmount ? BigInt(gift.baseAmount) : uiAmountToBaseUnits(gift.tokenAmount, asset.decimals)
      const quote = await getJupiterQuote(asset.mint, USDC_MINT, amount)
      const swap = await getJupiterSwapTransaction(quote, new PublicKey(embedded.address))
      await signAndSend(swap)
      window.setTimeout(onActivity, 2000)
      window.setTimeout(onActivity, 8000)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The gift could not be changed to USDC.')
    } finally { setBusy(false) }
  }

  return (
    <article className="my-gift-card">
      {info?.imageUrl && <img src={info.imageUrl} alt="" className="asset-logo" />}
      <div>
        <strong>{formatTokenAmount(gift.tokenAmount)} {asset.symbol}</strong>
        <span>{nowValue ? (nowLocal ? `${nowLocal} (${formatUsd(nowValue)})` : formatUsd(nowValue)) : 'Loading value'} · {change === undefined ? 'change loading' : `${Math.abs(change) < 0.05 ? '+' : change >= 0 ? '+' : ''}${(Math.abs(change) < 0.05 ? 0 : change).toFixed(1)}% since received`}</span>
        <small>From {gift.sender ? `${gift.sender.slice(0, 4)}…${gift.sender.slice(-4)}` : 'a friend'} · {gift.note || 'No note'}</small>
        <div className="gift-action-row">
          {gift.asset !== 'USDC' && <button type="button" className="secondary-action gift-convert-action" onClick={() => { setSheet('convert'); setSignature(''); setError('') }}>Change to USDC</button>}
        </div>
      </div>
      {sheet && <BottomSheet title={`Change ${asset.symbol} to USDC`} onClose={() => setSheet(null)}>
        {signature ? (
          <div className="success-box"><strong>Gift changed to USDC.</strong><a href={explorerTxUrl(signature)} target="_blank" rel="noreferrer">View the Solana transaction</a></div>
        ) : (
          <>
            <p className="plain-english">Change the full gift into digital dollars (USDC). It stays in this Tinsel wallet afterward; use Move everything below when you want to withdraw it.</p>
            <button type="button" className="primary-action" disabled={busy} onClick={convertAll}>{busy ? 'Changing…' : `Change all to USDC`}</button>
          </>
        )}
        {error && <p className="form-error">{error}</p>}
      </BottomSheet>}
    </article>
  )
}

function ReceivedGiftWithMarket({ gift, embedded, onActivity }: { gift: StoredGift; embedded: EmbeddedWallet; onActivity: () => void }) {
  const asset = getAsset(gift.asset)
  const [price, setPrice] = useState<number>()
  const [change, setChange] = useState<number>()
  useEffect(() => {
    let active = true
    Promise.all([fetchPrices([asset.mint]), fetchHistory(asset.mint, gift.sentAt)]).then(([prices, points]) => {
      if (!active) return
      const current = prices.find((item) => item.mint === asset.mint)?.priceUsd
      const first = points.find((point: PricePoint) => point.price > 0)?.price
      setPrice(current ?? undefined)
      if (current && first) setChange(((current - first) / first) * 100)
    }).catch(() => {})
    return () => { active = false }
  }, [asset.mint, gift.sentAt])
  return <ReceivedGiftRow gift={gift} price={price} change={change} embedded={embedded} onActivity={onActivity} />
}

async function waitForSignatureConfirmation(connection: ReturnType<typeof useConnection>['connection'], signature: Uint8Array) {
  const encoded = bs58.encode(signature)
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const result = await connection.getSignatureStatuses([encoded])
    const status = result.value[0]
    if (status?.err) throw new Error('One movement transaction failed on Solana')
    if (status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized') return
    await new Promise((resolve) => window.setTimeout(resolve, 1000))
  }
  throw new Error('Solana is taking too long to confirm one movement transaction')
}

function MoveEverythingControl({ embedded, onActivity, hasBalance }: { embedded: EmbeddedWallet; onActivity: () => void; hasBalance: boolean }) {
  const { connection } = useConnection()
  const { signAndSendTransaction } = useSignAndSendTransaction()
  const [open, setOpen] = useState(false)
  const [destination, setDestination] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [signature, setSignature] = useState('')
  const [progress, setProgress] = useState('')

  const moveEverything = async () => {
    setError('')
    try {
      setBusy(true)
      const receiver = new PublicKey(destination.trim())
      const built = await buildEmptyWalletTransaction(connection, new PublicKey(embedded.address), receiver)
      let lastSignature: Uint8Array | null = null
      for (let index = 0; index < built.transactions.length; index += 1) {
        setProgress(`Moving ${index + 1} of ${built.transactions.length}`)
        const { blockhash } = await connection.getLatestBlockhash('confirmed')
        const transaction = built.rebuildTransaction(index, blockhash)
        const result = await signAndSendTransaction({ transaction: transaction.serialize(), wallet: embedded, chain: 'solana:mainnet', options: { commitment: 'confirmed', optimisticBroadcast: true, uiOptions: { showWalletUIs: false } } })
        lastSignature = result.signature
        if (index < built.transactions.length - 1) await waitForSignatureConfirmation(connection, result.signature)
      }
      if (lastSignature) setSignature(bs58.encode(lastSignature))
      setProgress('')
      window.setTimeout(onActivity, 2000)
      window.setTimeout(onActivity, 8000)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Everything could not be moved.')
    } finally { setProgress(''); setBusy(false) }
  }

  if (!hasBalance && !open) return null

  return (
    <div className="move-everything-box">
      <strong>Move everything to another wallet</strong>
      <p>This sends your gifts, recovered account rent, and remaining SOL. If you want digital dollars, use Change to USDC first; only the tiny network fee is used.</p>
      <button type="button" className="secondary-action move-everything-action" onClick={() => { setOpen(true); setError(''); setSignature('') }}>Move everything</button>
      {open && <BottomSheet title="Move everything" onClose={() => setOpen(false)}>
        {signature ? (
          <div className="success-box"><strong>Everything was moved.</strong><a href={explorerTxUrl(signature)} target="_blank" rel="noreferrer">View the Solana transaction</a></div>
        ) : (
          <>
            <p className="plain-english"><strong>This cannot be undone.</strong> Every supported asset, recovered rent, and remaining SOL in this Tinsel wallet will go to the receiving address.</p>
            <label className="address-label">Receiving Solana address<input value={destination} onChange={(event) => setDestination(event.target.value)} placeholder="Paste a Solana address" /></label>
            <button type="button" className="primary-action" disabled={busy || !destination.trim()} onClick={moveEverything}>{busy ? (progress || 'Moving everything…') : 'Move everything now'}</button>
          </>
        )}
        {error && <p className="form-error">{error}</p>}
      </BottomSheet>}
    </div>
  )
}

type BalanceMap = Partial<Record<string, bigint>>

async function loadSupportedBalances(connection: ReturnType<typeof useConnection>['connection'], address: string): Promise<BalanceMap> {
  const owner = new PublicKey(address)
  const entries = await Promise.all(ASSETS.map(async (asset) => {
    const holding = await getTokenHolding(connection, owner, asset)
    return [asset.symbol, holding.amount] as const
  }))
  return Object.fromEntries(entries)
}

function portfolioGifts(gifts: StoredGift[], balances: BalanceMap | null): StoredGift[] {
  if (!balances) return gifts
  const rows: StoredGift[] = []
  const newestGift = [...gifts].sort((a, b) => b.sentAt - a.sentAt)[0]
  for (const asset of ASSETS) {
    const amount = balances[asset.symbol] ?? 0n
    if (amount <= 0n) continue
    const matching = gifts.filter((gift) => gift.asset === asset.symbol).sort((a, b) => b.sentAt - a.sentAt)[0]
    const inherited = matching ?? (asset.symbol === 'USDC' ? newestGift : undefined)
    rows.push({
      asset: asset.symbol,
      tokenAmount: baseUnitsToUi(amount, asset.decimals),
      baseAmount: amount.toString(),
      usd: inherited?.usd ?? 0,
      sentAt: inherited?.sentAt ?? Date.now(),
      sender: inherited?.sender,
      note: inherited?.note ?? (matching ? undefined : 'Balance currently in this Tinsel wallet'),
    })
  }
  return rows
}

const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'

async function loadOnchainGifts(connection: ReturnType<typeof useConnection>['connection'], address: string): Promise<StoredGift[]> {
  try {
    const owner = new PublicKey(address)
    const signatures = await connection.getSignaturesForAddress(owner, { limit: 25 })
    const transactions = await Promise.all(signatures.map((item) => connection.getParsedTransaction(item.signature, { maxSupportedTransactionVersion: 1 }).catch(() => null)))
    const gifts: StoredGift[] = []
    for (const transaction of transactions) {
      if (!transaction) continue
      const instructions = [
        ...transaction.transaction.message.instructions,
        ...(transaction.meta?.innerInstructions ?? []).flatMap((inner) => inner.instructions),
      ]
      for (const instruction of instructions) {
        const maybe = instruction as { programId?: PublicKey | string; data?: string; parsed?: unknown }
        if (String(maybe.programId ?? '') !== MEMO_PROGRAM) continue
        const memoText = typeof maybe.parsed === 'string' ? maybe.parsed : maybe.data ? new TextDecoder().decode(bs58.decode(maybe.data)) : ''
        if (!memoText) continue
        try {
          const parsed = JSON.parse(memoText) as StoredGift & { tinsel?: number }
          if (parsed.tinsel === 1 && parsed.asset) gifts.push({ asset: parsed.asset, tokenAmount: Number(parsed.tokenAmount), usd: Number(parsed.usd), sentAt: Number(parsed.sentAt), sender: parsed.sender, note: parsed.note })
        } catch {}
      }
    }
    return gifts
  } catch {
    return []
  }
}

function MyGiftsCurrencyPicker() {
  const { currency, setCurrency } = useLocalCurrency()
  return <CurrencyPicker currency={currency} onChange={setCurrency} />
}

export function MyGiftsPrivyPage() {
  const { connection } = useConnection()
  const { ready, authenticated, logout } = usePrivy()
  const { login } = useLogin()
  const { wallets } = useWallets()
  const { exportWallet } = useExportWallet()
  const inApp = useMemo(usesInAppBrowser, [])
  const embedded = embeddedWallet(wallets)
  const [gifts, setGifts] = useState<StoredGift[]>([])
  const [balances, setBalances] = useState<BalanceMap | null>(null)
  const [exportOpen, setExportOpen] = useState(false)

  const refreshBalances = useCallback(() => {
    if (!embedded?.address) return
    void loadSupportedBalances(connection, embedded.address).then(setBalances).catch(() => {})
  }, [connection, embedded?.address])

  useEffect(() => {
    if (!embedded?.address) return
    let active = true
    const load = async () => {
      try {
        const next = await loadSupportedBalances(connection, embedded.address)
        if (active) setBalances(next)
      } catch {}
    }
    void load()
    const interval = window.setInterval(load, 15_000)
    return () => { active = false; window.clearInterval(interval) }
  }, [connection, embedded?.address])

  useEffect(() => {
    if (!embedded?.address) return
    let local: StoredGift[] = []
    try { local = JSON.parse(localStorage.getItem(`tinsel-received:${embedded.address}`) ?? '[]') } catch {}
    setGifts(local)
    loadOnchainGifts(connection, embedded.address).then((onchain) => {
      const merged = [...onchain, ...local]
      const seen = new Set<string>()
      setGifts(merged.filter((gift) => {
        const key = `${gift.asset}:${gift.sentAt}:${gift.usd}`
        if (seen.has(key)) return false
        seen.add(key)
        return true
      }))
    })
  }, [connection, embedded?.address])

  const displayedGifts = useMemo(() => portfolioGifts(gifts, balances), [gifts, balances])

  if (!ready) return <div className="my-gifts-content"><p>Loading secure sign-in…</p></div>
  if (!authenticated) {
    return (
      <div className="my-gifts-content">
        <p className="eyebrow">My gifts</p>
        <h1>Sign in to see your gifts</h1>
        <p className="plain-english">Use the same Google or email sign-in you used when claiming.</p>
        {inApp ? (
          <>
            <button type="button" className="primary-action" onClick={() => login({ loginMethods: ['email'] })}>Sign in with email code</button>
            <button type="button" className="secondary-action" onClick={() => login({ loginMethods: ['google'] })}>Use Google instead</button>
          </>
        ) : (
          <>
            <button type="button" className="primary-action" onClick={() => login({ loginMethods: ['google'] })}>Sign in with Google</button>
            <button type="button" className="secondary-action" onClick={() => login({ loginMethods: ['email'] })}>Use my email instead</button>
          </>
        )}
      </div>
    )
  }

  return (
    <div className="my-gifts-content">
      <p className="eyebrow">My gifts</p>
      <h1>Your received gifts</h1>
      {!embedded && <p className="plain-english">Creating your wallet…</p>}
      {embedded && (
        <>
          <p className="plain-english">Wallet {embedded.address.slice(0, 6)}…{embedded.address.slice(-4)}</p>
          {displayedGifts.length === 0 ? <p className="plain-english">No crypto balance was found in this Tinsel wallet.</p> : displayedGifts.map((gift, index) => <ReceivedGiftWithMarket key={`${gift.asset}-${gift.sentAt}-${index}`} gift={gift} embedded={embedded} onActivity={refreshBalances} />)}
          <MyGiftsCurrencyPicker />
          <p className="attribution">Data by CoinGecko API</p>
          <MoveEverythingControl embedded={embedded} onActivity={refreshBalances} hasBalance={displayedGifts.length > 0} />
          <div className="export-box">
            <strong>You are signed in — your crypto is already here</strong>
            <p>You do not need Phantom or a private key. Use the same Google or email if you sign in again later.</p>
            <button type="button" className="text-button" onClick={() => void logout()}>Sign out</button>
            <button type="button" className="text-button" onClick={() => setExportOpen(true)}>Advanced: export wallet backup</button>
          </div>
          {exportOpen && <BottomSheet title="Advanced wallet backup" onClose={() => setExportOpen(false)}>
            <p className="plain-english"><strong>This shows your private key. Never share it.</strong> Only use this if you already understand wallet backups and want to control the same wallet in Phantom.</p>
            <p className="plain-english"><a href="https://help.phantom.com/articles/import-your-privy-fomo-pump-fun-wallet-into-phantom-41408635409683" target="_blank" rel="noreferrer">Open Phantom’s import guide</a></p>
            <button type="button" className="primary-action" onClick={() => { setExportOpen(false); exportWallet({ address: embedded.address }) }}>I understand, show my key</button>
          </BottomSheet>}
        </>
      )}
    </div>
  )
}

export function hasConfiguredAssets() {
  return ASSETS.length > 0
}

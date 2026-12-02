import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { useConnection, useWallet } from '@solana/wallet-adapter-react'
import { WalletMultiButton } from '@solana/wallet-adapter-react-ui'
import { Keypair, PublicKey } from '@solana/web3.js'
import { ASSETS, USDC_MINT, getAsset, requiresCountryCheck } from '../shared/assets.js'
import { buildClaimPlan, validateSendAmount } from '../shared/claim'
import { canReclaim, reclaimAvailableAt } from '../shared/compliance'
import { makeGiftUrl, parseGiftPath, parseSecretFragment, type GiftPublicPayload } from '../shared/gift.js'
import type { AssetInfo, PricePoint, PriceQuote } from '../shared/market.js'
import {
  ESTIMATED_GIFT_SOL_LAMPORTS,
  baseUnitsToUi,
  buildFundingTransaction,
  executeJupiterSwap,
  explorerTxUrl,
  getTokenHolding,
  keypairFromSecret,
  secretFromKeypair,
  sweepGift,
  usdToUsdcBaseUnits,
} from '../shared/solana'
import { fetchAssetInfo, fetchHistory, fetchPrices } from './api'
import { PriceChart } from './PriceChart'
import './App.css'

const CARD_DESIGNS = [
  { id: 'evergreen', name: 'Evergreen', colors: ['#0c3b2e', '#39d98a'] },
  { id: 'cranberry', name: 'Cranberry', colors: ['#551f2d', '#ff5c7a'] },
  { id: 'gold', name: 'Gold light', colors: ['#4d3511', '#ffd166'] },
  { id: 'midnight', name: 'Midnight', colors: ['#172554', '#8ecbff'] },
]

const COUNTRIES = [
  ['', 'Choose country'],
  ['US', 'United States'], ['GB', 'United Kingdom'], ['CA', 'Canada'], ['AU', 'Australia'],
  ['AT', 'Austria'], ['BE', 'Belgium'], ['BG', 'Bulgaria'], ['HR', 'Croatia'], ['CY', 'Cyprus'], ['CZ', 'Czechia'], ['DK', 'Denmark'], ['EE', 'Estonia'], ['FI', 'Finland'], ['FR', 'France'], ['DE', 'Germany'], ['GR', 'Greece'], ['HU', 'Hungary'], ['IE', 'Ireland'], ['IT', 'Italy'], ['LV', 'Latvia'], ['LT', 'Lithuania'], ['LU', 'Luxembourg'], ['MT', 'Malta'], ['NL', 'Netherlands'], ['PL', 'Poland'], ['PT', 'Portugal'], ['RO', 'Romania'], ['SK', 'Slovakia'], ['SI', 'Slovenia'], ['ES', 'Spain'], ['SE', 'Sweden'],
  ['NG', 'Nigeria'], ['BR', 'Brazil'], ['IN', 'India'], ['SG', 'Singapore'], ['PH', 'Philippines'], ['ZA', 'South Africa'], ['OTHER', 'Somewhere else'],
] as const

function money(value: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: value < 1 ? 4 : 2 }).format(value)
}

function shortAddress(value: string): string {
  return `${value.slice(0, 4)}…${value.slice(-4)}`
}

function useNow(): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])
  return now
}

function TinselFall({ active }: { active: boolean }) {
  const pieces = useMemo(() => Array.from({ length: 42 }, (_, index) => ({
    left: (index * 23) % 100,
    delay: (index % 14) * 0.16,
    duration: 3.5 + (index % 5) * 0.45,
    color: ['#ffd166', '#39d98a', '#ff5c7a', '#8ecbff'][index % 4],
  })), [])
  return (
    <div className={active ? 'tinsel-layer active' : 'tinsel-layer'} aria-hidden="true">
      {pieces.map((piece, index) => (
        <i key={index} style={{ left: `${piece.left}%`, animationDelay: `${piece.delay}s`, animationDuration: `${piece.duration}s`, background: piece.color }} />
      ))}
    </div>
  )
}

function Attribution() {
  return <a className="attribution" href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">Data by CoinGecko API</a>
}

function App() {
  const payload = useMemo(() => parseGiftPath(window.location.pathname), [])
  if (payload) return <GiftPage payload={payload} />
  if (window.location.pathname.startsWith('/g/')) {
    return <main className="page-shell"><nav className="topbar"><a className="brand" href="/"><span className="brand-mark">✦</span>Tinsel</a></nav><section className="panel"><h1>This gift link is incomplete or malformed.</h1><p className="plain-english">Ask the sender to copy and resend the complete link, including everything after #.</p></section></main>
  }
  return <SendPage />
}

function SendPage() {
  const { connection } = useConnection()
  const wallet = useWallet()
  const [amount, setAmount] = useState(5)
  const [assetSymbol, setAssetSymbol] = useState('AAPLx')
  const [card, setCard] = useState(CARD_DESIGNS[0].id)
  const [note, setNote] = useState('')
  const [prices, setPrices] = useState<PriceQuote[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [giftUrl, setGiftUrl] = useState('')
  const [fundingSignature, setFundingSignature] = useState('')
  const [copied, setCopied] = useState(false)

  const asset = getAsset(assetSymbol)
  const validation = validateSendAmount(amount)

  useEffect(() => {
    fetchPrices(ASSETS.map((item) => item.mint)).then(setPrices).catch(() => setPrices([]))
  }, [])

  const price = prices.find((quote) => quote.mint === asset.mint)?.priceUsd ?? null
  const estimatedTokens = price && price > 0 ? amount / price : null

  const createGift = async () => {
    setError('')
    setCopied(false)
    if (!wallet.publicKey) {
      setError('Connect a Solana wallet first.')
      return
    }
    if (!validation.valid) {
      setError(validation.error ?? 'Check the amount.')
      return
    }
    try {
      setBusy('Creating a fresh gift key…')
      const giftKeypair = Keypair.generate()
      setBusy('Ask your wallet to fund the gift…')
      const fundingTransaction = await buildFundingTransaction(connection, wallet.publicKey, giftKeypair.publicKey, asset.symbol, amount)
      const signature = await wallet.sendTransaction(fundingTransaction, connection)
      await connection.confirmTransaction(signature, 'confirmed')
      setFundingSignature(signature)

      if (asset.symbol !== 'USDC') {
        setBusy(`Swapping USDC into ${asset.symbol} with Jupiter…`)
        await executeJupiterSwap(connection, giftKeypair, USDC_MINT, asset.mint, usdToUsdcBaseUnits(amount))
      }

      setBusy('Wrapping your link…')
      const payload: GiftPublicPayload = {
        v: 1,
        gift: giftKeypair.publicKey.toBase58(),
        asset: asset.symbol,
        usd: amount,
        sentAt: Date.now(),
        note: note.trim().slice(0, 160),
        card,
        sender: wallet.publicKey.toBase58(),
      }
      setGiftUrl(makeGiftUrl(window.location.origin, payload, secretFromKeypair(giftKeypair)))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The gift could not be created.')
    } finally {
      setBusy(null)
    }
  }

  const copyLink = async () => {
    await navigator.clipboard.writeText(giftUrl)
    setCopied(true)
  }

  const selectedCard = CARD_DESIGNS.find((item) => item.id === card) ?? CARD_DESIGNS[0]

  return (
    <main className="page-shell">
      <nav className="topbar">
        <a className="brand" href="/"><span className="brand-mark">✦</span>Tinsel</a>
        <WalletMultiButton />
      </nav>

      <section className="hero-grid">
        <div className="hero-copy">
          <p className="eyebrow">Solana gifts for people who have never owned crypto</p>
          <h1>Send a little stock, gold, or crypto like a holiday card.</h1>
          <p className="hero-text">Pay in USDC. Tinsel swaps it with Jupiter, puts it in a one-gift Solana account, and gives you a link to send anywhere.</p>
          <div className="trust-row">
            <span>$1–$50 gifts</span><span>No receiver SOL needed</span><span>Mainnet beta</span>
          </div>
        </div>
        <div className="preview-card" style={{ '--card-a': selectedCard.colors[0], '--card-b': selectedCard.colors[1] } as CSSProperties}>
          <TinselFall active />
          <div className="preview-inner">
            <span className="preview-kicker">A gift for you</span>
            <strong>{money(amount)} of {asset.name}</strong>
            <p>{note || 'A small something to unwrap.'}</p>
          </div>
        </div>
      </section>

      <section className="builder-grid">
        <div className="panel">
          <div className="step-label">1 · Pick the gift</div>
          <div className="amount-row">
            <span>$</span>
            <input type="number" min="1" max="50" value={amount} onChange={(event) => setAmount(Number(event.target.value))} />
            <input type="range" min="1" max="50" value={amount} onChange={(event) => setAmount(Number(event.target.value))} />
          </div>
          {!validation.valid && <p className="form-error">{validation.error}</p>}
          <div className="asset-groups">
            {(['crypto', 'stock', 'gold'] as const).map((kind) => (
              <div key={kind}>
                <h3>{kind === 'crypto' ? 'Crypto' : kind === 'stock' ? 'Tokenized stocks' : 'Tokenized gold'}</h3>
                <div className="asset-list">
                  {ASSETS.filter((item) => item.kind === kind).map((item) => {
                    const itemPrice = prices.find((quote) => quote.mint === item.mint)?.priceUsd
                    return (
                      <button key={item.symbol} type="button" className={item.symbol === assetSymbol ? 'asset-chip selected' : 'asset-chip'} onClick={() => setAssetSymbol(item.symbol)}>
                        <strong>{item.symbol}</strong>
                        <span>{itemPrice ? money(itemPrice) : 'Price loading'}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
          <Attribution />
          {prices.some((quote) => quote.source === 'fallback') && <p className="small-print">CoinGecko key is not configured on this deployment, so prices are a best-effort fallback.</p>}
        </div>

        <div className="panel">
          <div className="step-label">2 · Make it personal</div>
          <div className="card-picker">
            {CARD_DESIGNS.map((design) => (
              <button key={design.id} type="button" className={design.id === card ? 'card-choice selected' : 'card-choice'} onClick={() => setCard(design.id)} style={{ '--card-a': design.colors[0], '--card-b': design.colors[1] } as CSSProperties}>
                {design.name}
              </button>
            ))}
          </div>
          <label className="note-label">Short note
            <textarea maxLength={160} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Happy holidays — your first little piece of Apple." />
          </label>
          <div className="quote-box">
            <span>Estimated gift amount</span>
            <strong>{estimatedTokens ? `${estimatedTokens.toLocaleString(undefined, { maximumFractionDigits: asset.decimals > 6 ? 6 : asset.decimals })} ${asset.symbol}` : 'Loading live price…'}</strong>
            <small>Jupiter swaps the exact USDC amount after your wallet approval. Network fees and token account rent are included in the SOL deposit.</small>
          </div>
          <button className="primary-action" type="button" disabled={Boolean(busy) || !validation.valid} onClick={createGift}>
            {busy ?? (wallet.publicKey ? `Create ${money(amount)} gift` : 'Connect wallet to create')}
          </button>
          {error && <p className="form-error">{error}</p>}
        </div>
      </section>

      {giftUrl && (
        <section className="link-panel">
          <div>
            <p className="eyebrow">Ready to send</p>
            <h2>Your gift link works like cash.</h2>
            <p>Anyone who opens it can claim the money. Send it only to the person you mean to receive it. If it is not claimed after 7 days, you can use the same link to reclaim it.</p>
          </div>
          <div className="copy-row">
            <input readOnly value={giftUrl} onFocus={(event) => event.target.select()} />
            <button type="button" onClick={copyLink}>{copied ? 'Copied' : 'Copy link'}</button>
          </div>
          <div className="share-row">
            <a href={`https://wa.me/?text=${encodeURIComponent(`I sent you a little gift: ${giftUrl}`)}`} target="_blank" rel="noreferrer">WhatsApp</a>
            <a href={`https://x.com/intent/post?text=${encodeURIComponent(`I sent you a little gift: ${giftUrl}`)}`} target="_blank" rel="noreferrer">Post on X</a>
            {fundingSignature && <a href={explorerTxUrl(fundingSignature)} target="_blank" rel="noreferrer">Funding transaction</a>}
          </div>
        </section>
      )}

      <section className="explainer">
        <h2>How it stays simple</h2>
        <div className="explainer-grid">
          <article><strong>No seed phrase for the receiver</strong><span>They open the link, unwrap it, and can use a guided wallet setup.</span></article>
          <article><strong>No secret on our server</strong><span>The gift key lives only after the # in the link, so browsers do not send it to Tinsel.</span></article>
          <article><strong>Plain-English value</strong><span>CoinGecko prices and history show what the gift is and how it moved.</span></article>
        </div>
      </section>
    </main>
  )
}

function GiftPage({ payload }: { payload: GiftPublicPayload }) {
  const { connection } = useConnection()
  const wallet = useWallet()
  const now = useNow()
  const asset = getAsset(payload.asset)
  const secretKey = parseSecretFragment(window.location.hash)
  const [unwrapped, setUnwrapped] = useState(false)
  const [assetInfo, setAssetInfo] = useState<AssetInfo | null>(null)
  const [points, setPoints] = useState<PricePoint[]>([])
  const [tokenAmount, setTokenAmount] = useState(0)
  const [holdingLoaded, setHoldingLoaded] = useState(false)
  const [countryCode, setCountryCode] = useState('')
  const [manualAddress, setManualAddress] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [claimSignature, setClaimSignature] = useState('')
  const [showWalletHelp, setShowWalletHelp] = useState(false)

  const card = CARD_DESIGNS.find((item) => item.id === payload.card) ?? CARD_DESIGNS[0]
  const claimPlan = buildClaimPlan(asset, countryCode)
  const reclaimOpen = canReclaim(payload.sentAt, now)
  const isSender = Boolean(payload.sender && wallet.publicKey?.toBase58() === payload.sender)

  const loadMarket = useCallback(async () => {
    try {
      const [info, history] = await Promise.all([
        fetchAssetInfo(asset.mint),
        fetchHistory(asset.mint, payload.sentAt),
      ])
      setAssetInfo(info)
      setPoints(history)
    } catch {
      setError('Price data is slow right now, but the gift can still be claimed.')
    }
  }, [asset.mint, payload.sentAt])

  const loadHolding = useCallback(async () => {
    try {
      const owner = new PublicKey(payload.gift)
      const holding = await getTokenHolding(connection, owner, asset)
      let amount = baseUnitsToUi(holding.amount, asset.decimals)
      if (asset.tokenProgram === 'native') {
        amount = Math.max(0, baseUnitsToUi(holding.amount, 9) - ESTIMATED_GIFT_SOL_LAMPORTS / 1e9)
      }
      setTokenAmount(amount)
    } catch {
      setTokenAmount(0)
    } finally {
      setHoldingLoaded(true)
    }
  }, [asset, connection, payload.gift])

  useEffect(() => {
    loadMarket()
    loadHolding()
  }, [loadMarket, loadHolding])

  const destination = useMemo(() => {
    if (wallet.publicKey) return wallet.publicKey
    try {
      return manualAddress.trim() ? new PublicKey(manualAddress.trim()) : null
    } catch {
      return null
    }
  }, [manualAddress, wallet.publicKey])

  const unwrap = () => {
    setUnwrapped(true)
  }

  const claim = async () => {
    setError('')
    if (!secretKey) {
      setError('This link is missing its secret key. Ask the sender to resend the complete link.')
      return
    }
    if (!destination) {
      setError('Connect a wallet or paste a Solana receiving address first.')
      return
    }
    if (claimPlan.mode === 'needs-country') {
      setError('Choose your country before claiming this gift.')
      return
    }
    try {
      setBusy('Preparing your claim…')
      const giftKeypair = keypairFromSecret(secretKey)
      let claimAssetSymbol = payload.asset
      if (claimPlan.mode === 'usdc-fallback') {
        setBusy('Swapping the gift into USDC…')
        const holding = await getTokenHolding(connection, giftKeypair.publicKey, asset)
        if (holding.amount === 0n) throw new Error(`No ${asset.symbol} is available to swap.`)
        await executeJupiterSwap(connection, giftKeypair, asset.mint, USDC_MINT, holding.amount)
        claimAssetSymbol = 'USDC'
      }
      setBusy('Moving the gift to your wallet…')
      const result = await sweepGift(connection, giftKeypair, destination, claimAssetSymbol)
      setClaimSignature(result.signature)
      await loadHolding()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The gift could not be claimed.')
    } finally {
      setBusy(null)
    }
  }

  const reclaim = async () => {
    setError('')
    if (!secretKey || !wallet.publicKey) {
      setError('Open the complete link with the sender wallet connected.')
      return
    }
    try {
      setBusy('Reclaiming the unclaimed gift…')
      const giftKeypair = keypairFromSecret(secretKey)
      const result = await sweepGift(connection, giftKeypair, wallet.publicKey, payload.asset)
      setClaimSignature(result.signature)
      await loadHolding()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The gift could not be reclaimed.')
    } finally {
      setBusy(null)
    }
  }

  const lastPrice = points.length > 0 ? points[points.length - 1].price : null
  const giftLooksEmpty = holdingLoaded && tokenAmount === 0
  const currentValue = tokenAmount > 0 && lastPrice ? tokenAmount * lastPrice : giftLooksEmpty ? 0 : payload.usd
  const estimatedChartAmount = tokenAmount > 0 ? tokenAmount : !holdingLoaded && lastPrice ? payload.usd / Math.max(lastPrice, 0.000001) : 0
  const sentDate = new Date(payload.sentAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

  return (
    <main className="gift-page">
      <TinselFall active={!unwrapped} />
      <nav className="topbar transparent">
        <a className="brand" href="/"><span className="brand-mark">✦</span>Tinsel</a>
        <WalletMultiButton />
      </nav>

      {!unwrapped ? (
        <section className="wrap-stage">
          <button type="button" className="gift-card-large" onClick={unwrap} style={{ '--card-a': card.colors[0], '--card-b': card.colors[1] } as CSSProperties}>
            <span className="preview-kicker">A gift for you</span>
            <strong>Tap to unwrap</strong>
            <p>{payload.note || 'Someone sent you a small gift.'}</p>
            <small>Sent {sentDate}</small>
          </button>
          <p className="cash-warning">This link works like cash. Do not share it publicly unless you want someone else to claim it.</p>
        </section>
      ) : (
        <section className="unwrap-grid">
          <div className="panel gift-summary">
            <p className="eyebrow">You received</p>
            <div className="asset-title-row">
              {assetInfo?.imageUrl && <img src={assetInfo.imageUrl} alt="" className="asset-logo" />}
              <h1>{money(payload.usd)} of {assetInfo?.name ?? asset.name}</h1>
            </div>
            <p className="plain-english">{assetInfo?.description ?? asset.plainEnglish}</p>
            <div className="holding-row">
              <span>Current gift balance</span>
              <strong>{holdingLoaded ? `${tokenAmount.toLocaleString(undefined, { maximumFractionDigits: 6 })} ${asset.symbol}` : 'Checking Solana…'}</strong>
              <span>{giftLooksEmpty ? 'Empty or already claimed' : `About ${money(currentValue)}`}</span>
            </div>
            <div className="mint-row">
              <span>Official mint</span>
              <a href={`https://solscan.io/token/${asset.mint}`} target="_blank" rel="noreferrer">{shortAddress(asset.mint)}</a>
            </div>
            <Attribution />
          </div>

          <div className="panel">
            <PriceChart points={points} amount={estimatedChartAmount} />
            <Attribution />
          </div>

          <div className="panel claim-panel">
            <div className="step-label">Claim your gift</div>
            {requiresCountryCheck(asset) && (
              <div className="country-box">
                <label>Where do you live?
                  <select value={countryCode} onChange={(event) => setCountryCode(event.target.value)}>
                    {COUNTRIES.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                  </select>
                </label>
                {countryCode && <p className={claimPlan.mode === 'usdc-fallback' ? 'fallback-note' : 'ok-note'}>{claimPlan.explanation}</p>}
              </div>
            )}

            {!wallet.publicKey && (
              <div className="wallet-choice">
                <WalletMultiButton />
                <button type="button" className="text-button" onClick={() => setShowWalletHelp(!showWalletHelp)}>New to crypto? Get a wallet in 1 minute</button>
              </div>
            )}
            {showWalletHelp && (
              <ol className="wallet-help">
                <li>Install Phantom or Solflare on your phone.</li>
                <li>Create a new wallet and store its recovery phrase somewhere private.</li>
                <li>Return to this link and connect the wallet, or paste its receive address below.</li>
              </ol>
            )}

            <label className="address-label">Receiving Solana address {wallet.publicKey ? '(connected wallet selected)' : ''}
              <input value={wallet.publicKey?.toBase58() ?? manualAddress} disabled={Boolean(wallet.publicKey)} onChange={(event) => setManualAddress(event.target.value)} placeholder="Paste a Solana address" />
            </label>

            <button type="button" className="primary-action" disabled={Boolean(busy) || !destination || claimSignature.length > 0 || giftLooksEmpty} onClick={claim}>
              {busy ?? (claimPlan.mode === 'usdc-fallback' ? 'Claim as USDC instead' : `Claim ${asset.symbol}`)}
            </button>
            {claimSignature && (
              <div className="success-box">
                <strong>Gift claimed.</strong>
                <a href={explorerTxUrl(claimSignature)} target="_blank" rel="noreferrer">View the Solana transaction</a>
              </div>
            )}
            {giftLooksEmpty && <p className="fallback-note">This gift account does not currently hold {asset.symbol}; it may already have been claimed.</p>}
            {error && <p className="form-error">{error}</p>}
            {isSender && !reclaimOpen && <p className="small-print">Sender reclaim opens {new Date(reclaimAvailableAt(payload.sentAt)).toLocaleString()}.</p>}
            {isSender && reclaimOpen && !claimSignature && <button type="button" className="secondary-action" onClick={reclaim}>Reclaim unclaimed gift</button>}
            <p className="cash-warning small">Anyone with this complete link can move the gift. Keep it private.</p>
          </div>
        </section>
      )}
    </main>
  )
}

export default App

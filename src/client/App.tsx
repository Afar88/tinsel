import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useConnection, useWallet } from '@solana/wallet-adapter-react'
import { BaseWalletMultiButton } from '@solana/wallet-adapter-react-ui'
import { Keypair, PublicKey } from '@solana/web3.js'
import { ASSETS, USDC_MINT, getAsset, requiresCountryCheck } from '../shared/assets.js'
import { buildClaimPlan, validateSendAmount } from '../shared/claim'
import { canReclaim, reclaimAvailableAt } from '../shared/compliance'
import { clampGiftAmount, estimateTokenAmount, formatTokenAmount, formatUsd } from '../shared/format.js'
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
import { rememberReceivedGift } from './privyStorage'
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

const PrivyBoundary = lazy(() => import('./PrivyBoundary'))
const PrivyClaimControls = lazy(() => import('./PrivyArea').then((module) => ({ default: module.PrivyClaimControls })))
const MyGiftsPrivyPage = lazy(() => import('./PrivyArea').then((module) => ({ default: module.MyGiftsPrivyPage })))

function LazyPrivyClaimControls({ onAddress }: { onAddress: (address: string) => void }) {
  return (
    <Suspense fallback={<p className="plain-english">Loading secure sign-in…</p>}>
      <PrivyBoundary>
        <PrivyClaimControls onAddress={onAddress} />
      </PrivyBoundary>
    </Suspense>
  )
}

const money = formatUsd
const tokenAmountText = formatTokenAmount

const WALLET_BUTTON_LABELS = {
  'change-wallet': 'Change wallet',
  connecting: 'Connecting…',
  'copy-address': 'Copy address',
  copied: 'Copied',
  disconnect: 'Disconnect',
  'has-wallet': 'Connect wallet',
  'no-wallet': 'Connect wallet',
} as const

function ConnectWalletButton() {
  return <BaseWalletMultiButton labels={WALLET_BUTTON_LABELS} />
}

function friendlyAssetName(asset: { kind: string; name: string; symbol: string }): string {
  if (asset.kind === 'stock') return `${asset.name.replace(' xStock', '')} stock (${asset.symbol})`
  return `${asset.name} (${asset.symbol})`
}

function chipAssetName(asset: { kind: string; name: string; symbol: string }): string {
  if (asset.kind === 'stock') return `${asset.name.replace(' xStock', '')} stock`
  if (asset.kind === 'gold') return asset.name
  return asset.name
}

function InfoTip({ text }: { text: string }) {
  return <span className="info-tip" role="note" tabIndex={0} title={text} aria-label={text}>ⓘ</span>
}

function Sparkline({ points }: { points: PricePoint[] }) {
  if (points.length < 2) return null
  const width = 132
  const height = 42
  const pad = 4
  const prices = points.map((point) => point.price)
  const min = Math.min(...prices)
  const span = Math.max(Math.max(...prices) - min, min * 0.001, 0.000001)
  const path = points.map((point, index) => {
    const x = pad + (index / Math.max(points.length - 1, 1)) * (width - pad * 2)
    const y = height - pad - ((point.price - min) / span) * (height - pad * 2)
    return `${index === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`
  }).join(' ')
  return <svg className="sparkline" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Recent price movement"><path d={path} fill="none" stroke="#39d98a" strokeWidth="3" strokeLinecap="round" /></svg>
}

function useDismissOutside(close: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const listener = (event: MouseEvent | TouchEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) close()
    }
    document.addEventListener('mousedown', listener)
    document.addEventListener('touchstart', listener)
    return () => {
      document.removeEventListener('mousedown', listener)
      document.removeEventListener('touchstart', listener)
    }
  }, [close])
  return ref
}

function AssetDropdown({ value, prices, assetInfos, onChange }: { value: string; prices: PriceQuote[]; assetInfos: Record<string, AssetInfo>; onChange: (symbol: string) => void }) {
  const [open, setOpen] = useState(false)
  const ref = useDismissOutside(useCallback(() => setOpen(false), []))
  const selected = getAsset(value)
  const selectedPrice = prices.find((quote) => quote.mint === selected.mint)?.priceUsd
  return (
    <div className="choice-dropdown" ref={ref}>
      <button type="button" className="dropdown-trigger" aria-expanded={open} onClick={() => setOpen(!open)}>
        {assetInfos[selected.mint]?.imageUrl && <img src={assetInfos[selected.mint].imageUrl ?? ''} alt="" />}
        <span><strong>{chipAssetName(selected)}</strong><small>{selected.symbol} · {selectedPrice ? money(selectedPrice) : 'price loading'}</small></span>
        <b>⌄</b>
      </button>
      {open && (
        <div className="dropdown-menu" role="listbox" aria-label="Choose gift asset">
          {(['crypto', 'stock', 'gold'] as const).map((kind) => (
            <div key={kind} className="dropdown-group">
              <span>{kind === 'crypto' ? 'Crypto' : kind === 'stock' ? 'Tokenized stocks' : 'Tokenized gold'}</span>
              {ASSETS.filter((item) => item.kind === kind).map((item) => {
                const itemPrice = prices.find((quote) => quote.mint === item.mint)?.priceUsd
                return (
                  <button key={item.symbol} type="button" role="option" aria-selected={item.symbol === value} className={item.symbol === value ? 'dropdown-option selected' : 'dropdown-option'} onClick={() => { onChange(item.symbol); setOpen(false) }}>
                    {assetInfos[item.mint]?.imageUrl && <img src={assetInfos[item.mint].imageUrl ?? ''} alt="" />}
                    <span><strong>{chipAssetName(item)}</strong><small>{item.symbol} · {itemPrice ? money(itemPrice) : 'price loading'}</small></span>
                    {item.symbol === value && <b className="checkmark">✓</b>}
                  </button>
                )
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function CardDesignDropdown({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const [open, setOpen] = useState(false)
  const ref = useDismissOutside(useCallback(() => setOpen(false), []))
  const selected = CARD_DESIGNS.find((item) => item.id === value) ?? CARD_DESIGNS[0]
  return (
    <div className="choice-dropdown" ref={ref}>
      <button type="button" className="dropdown-trigger" aria-expanded={open} onClick={() => setOpen(!open)}>
        <i className="swatch" style={{ '--card-a': selected.colors[0], '--card-b': selected.colors[1] } as CSSProperties} />
        <span><strong>{selected.name}</strong><small>Card design</small></span>
        <b>⌄</b>
      </button>
      {open && (
        <div className="dropdown-menu" role="listbox" aria-label="Choose card design">
          {CARD_DESIGNS.map((design) => (
            <button key={design.id} type="button" role="option" aria-selected={design.id === value} className={design.id === value ? 'dropdown-option selected' : 'dropdown-option'} onClick={() => { onChange(design.id); setOpen(false) }}>
              <i className="swatch" style={{ '--card-a': design.colors[0], '--card-b': design.colors[1] } as CSSProperties} />
              <span><strong>{design.name}</strong><small>{design.id === value ? 'Selected' : 'Use this card'}</small></span>
              {design.id === value && <b className="checkmark">✓</b>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function WalletModalHelp() {
  useEffect(() => {
    const addHelp = () => {
      const modal = document.querySelector('.wallet-adapter-modal-wrapper')
      if (!modal || modal.querySelector('.tinsel-wallet-help-box')) return
      const box = document.createElement('div')
      box.className = 'tinsel-wallet-help-box'
      const message = document.createElement('span')
      message.textContent = 'No wallet app found? Install a free wallet, then come back here. On a phone, open this page inside the Phantom app.'
      box.appendChild(message)
      const phantom = document.createElement('a')
      phantom.className = 'tinsel-wallet-help-link'
      phantom.href = 'https://phantom.com/download'
      phantom.target = '_blank'
      phantom.rel = 'noreferrer'
      phantom.textContent = 'Install Phantom'
      box.appendChild(phantom)
      const solflare = document.createElement('a')
      solflare.className = 'tinsel-wallet-help-link'
      solflare.href = 'https://solflare.com/download'
      solflare.target = '_blank'
      solflare.rel = 'noreferrer'
      solflare.textContent = 'Install Solflare'
      box.appendChild(solflare)
      modal.appendChild(box)
    }
    addHelp()
    const observer = new MutationObserver(addHelp)
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [])
  return null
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

function MyGiftsRoute() {
  if (!import.meta.env.VITE_PRIVY_APP_ID) {
    return (
      <main className="page-shell narrow">
        <p className="eyebrow">My gifts</p>
        <h1>Receiver sign-in is not configured yet</h1>
        <p className="plain-english">Tinsel needs the Privy App ID in its hosting settings before Google and email sign-in can work.</p>
        <Footer />
      </main>
    )
  }
  return <><Suspense fallback={<main className="page-shell narrow"><p>Loading secure sign-in…</p></main>}><PrivyBoundary><MyGiftsPrivyPage /></PrivyBoundary></Suspense><Footer /></>
}

function Footer() {
  return <footer className="site-footer">Tinsel is made for first-time crypto owners.</footer>
}

function App() {
  const payload = useMemo(() => parseGiftPath(window.location.pathname), [])
  if (window.location.pathname === '/demo') return <DemoGiftPage />
  if (window.location.pathname === '/me') return <MyGiftsRoute />
  if (payload) return <GiftPage payload={payload} />
  if (window.location.pathname.startsWith('/g/')) {
    return <main className="page-shell"><nav className="topbar"><a className="brand" href="/"><span className="brand-mark">✦</span>Tinsel</a></nav><section className="panel not-found-panel"><p className="eyebrow">Incomplete gift link</p><h1>This gift link is missing its secret half.</h1><p className="plain-english">Ask the sender to copy and resend the complete link, including everything after #.</p><a className="primary-link" href="/demo">Try a sample gift instead</a></section><Footer /></main>
  }
  if (window.location.pathname !== '/') return <NotFoundPage />
  return <SendPage />
}

function NotFoundPage() {
  return (
    <main className="page-shell">
      <nav className="topbar"><a className="brand" href="/"><span className="brand-mark">✦</span>Tinsel</a></nav>
      <section className="panel not-found-panel">
        <p className="eyebrow">Page not found</p>
        <h1>That page slipped under the tree.</h1>
        <p className="plain-english">The link does not match a Tinsel page. You can try the sample gift or start a new gift from the home page.</p>
        <div className="share-row"><a className="primary-link" href="/demo">Try a sample gift</a><a className="primary-link secondary" href="/">Go home</a></div>
      </section>
      <Footer />
    </main>
  )
}

function SendPage() {
  const { connection } = useConnection()
  const wallet = useWallet()
  const [amount, setAmount] = useState<number | null>(null)
  const [amountNotice, setAmountNotice] = useState('')
  const [assetSymbol, setAssetSymbol] = useState('AAPLx')
  const [card, setCard] = useState(CARD_DESIGNS[0].id)
  const [note, setNote] = useState('')
  const [prices, setPrices] = useState<PriceQuote[]>([])
  const [assetInfos, setAssetInfos] = useState<Record<string, AssetInfo>>({})
  const [sparkPoints, setSparkPoints] = useState<PricePoint[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [giftUrl, setGiftUrl] = useState('')
  const [fundingSignature, setFundingSignature] = useState('')
  const [copied, setCopied] = useState(false)

  const asset = getAsset(assetSymbol)
  const validation = amount === null ? { valid: false, error: 'Pick a dollar amount.' } : validateSendAmount(amount)

  useEffect(() => {
    fetchPrices(ASSETS.map((item) => item.mint)).then(setPrices).catch(() => setPrices([]))
    Promise.all(ASSETS.map(async (item) => fetchAssetInfo(item.mint).catch(() => null))).then((infos) => {
      setAssetInfos(Object.fromEntries(infos.filter(Boolean).map((info) => [info!.mint, info!])))
    })
  }, [])

  useEffect(() => {
    let active = true
    fetchHistory(asset.mint, Date.now() - 3 * 24 * 60 * 60 * 1000)
      .then((points) => { if (active) setSparkPoints(points) })
      .catch(() => {})
    return () => { active = false }
  }, [asset.mint])

  const price = prices.find((quote) => quote.mint === asset.mint)?.priceUsd ?? null
  const estimatedTokens = amount === null ? null : estimateTokenAmount(amount, price)

  const updateAmount = (rawValue: string) => {
    if (rawValue === '') {
      setAmount(null)
      setAmountNotice('')
      return
    }
    const nextAmount = Number(rawValue)
    setAmount(clampGiftAmount(nextAmount))
    if (nextAmount > 50) setAmountNotice('The largest gift is $50.')
    else if (nextAmount < 1) setAmountNotice('The smallest gift is $1.')
    else setAmountNotice('')
  }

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
      const giftAmount = amount ?? 0
      setBusy('Preparing your gift…')
      const giftKeypair = Keypair.generate()
      setBusy('Ask your wallet to fund the gift…')
      const fundingTransaction = await buildFundingTransaction(connection, wallet.publicKey, giftKeypair.publicKey, asset.symbol, giftAmount)
      const signature = await wallet.sendTransaction(fundingTransaction, connection)
      await connection.confirmTransaction(signature, 'confirmed')
      setFundingSignature(signature)

      if (asset.symbol !== 'USDC') {
        setBusy(`Exchanging USDC into ${asset.symbol}…`)
        await executeJupiterSwap(connection, giftKeypair, USDC_MINT, asset.mint, usdToUsdcBaseUnits(giftAmount))
      }

      setBusy('Wrapping your link…')
      const payload: GiftPublicPayload = {
        v: 1,
        gift: giftKeypair.publicKey.toBase58(),
        asset: asset.symbol,
        usd: giftAmount,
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
        <span className="topbar-actions"><a className="nav-link" href="/me">My gifts</a><ConnectWalletButton /></span>
      </nav>

      <section className="hero-grid">
        <div className="hero-copy">
          <p className="eyebrow">Solana gifts for people who have never owned crypto</p>
          <h1>Send a little stock, gold, or crypto like a holiday card.</h1>
          <p className="hero-subcopy">Made for people new to crypto. Your friend needs no wallet, no app and no crypto to unwrap a gift.</p>
          <p className="hero-text">Pay a few dollars. Tinsel handles the exchange behind the scenes and gives you a private link to send anywhere.</p>
          <div className="trust-row">
            <span>$1–$50 gifts</span><span>Receivers pay nothing</span><span>Real gifts on Solana</span>
          </div>
          <div className="hero-actions">
            <a className="sample-action" href="/demo">Try a sample gift</a>
            <span>No wallet needed for the demo</span>
          </div>
        </div>
      </section>

      <section className="need-box" aria-label="What you need before sending">
        <strong>To send, you need a Phantom or Solflare wallet with a few USDC. <InfoTip text="A wallet is needed only to pay for and authorize the gift. Your receiver does not need one to unwrap." /></strong>
        <span>Receivers need nothing — no wallet, crypto, or network fees before they unwrap.</span>
        <a href="https://phantom.com/learn/guides/what-is-a-crypto-wallet" target="_blank" rel="noreferrer">What’s a wallet?</a>
      </section>

      <section className="builder-grid">
        <div className="panel">
          <div className="step-label">1 · Pick the gift</div>
          <label className="field-label amount-label">Amount
            <div className="amount-row">
              <span>$</span>
              <input type="number" min="1" max="50" step="0.01" value={amount ?? ''} onChange={(event) => updateAmount(event.target.value)} aria-label="Gift amount in dollars" />
              <input type="range" min="1" max="50" step="0.01" value={amount ?? 5} onChange={(event) => updateAmount(event.target.value)} aria-label="Gift amount in dollars" />
            </div>
          </label>
          <div className="quick-picks" aria-label="Quick gift amounts">
            {[1, 5, 10, 25, 50].map((quickAmount) => <button key={quickAmount} type="button" className={amount === quickAmount ? 'quick-pick selected' : 'quick-pick'} onClick={() => updateAmount(String(quickAmount))}>${quickAmount}</button>)}
          </div>
          {amountNotice && <p className="fallback-note amount-note">{amountNotice}</p>}
          <div className="field-stack">
            <label className="field-label"><span className="label-line">Gift <InfoTip text="A tokenized stock is a digital token designed to follow a company’s share price. It is not the same as a brokerage account share." /></span>
              <AssetDropdown value={assetSymbol} prices={prices} assetInfos={assetInfos} onChange={setAssetSymbol} />
            </label>
          </div>
          <Attribution />
          {prices.some((quote) => quote.source === 'fallback') && <p className="small-print">Live CoinGecko pricing is temporarily unavailable, so these prices are approximate.</p>}
        </div>

        <div className="panel">
          <div className="step-label">2 · Make it personal</div>
          <label className="field-label">Card design
            <CardDesignDropdown value={card} onChange={setCard} />
          </label>
          <label className="note-label"><span className="label-line">Short note <InfoTip text="If the gift is claimed, public claim metadata may include this note so the receiver can see it again in My gifts." /></span>
            <textarea maxLength={160} value={note} onChange={(event) => setNote(event.target.value)} placeholder={`Happy holidays — your first little piece of ${asset.name.replace(' xStock', '')}.`} />
          </label>
          <div className="quote-box">
            <span>Estimated gift amount <InfoTip text="This is an estimate from the live price. The final amount can move slightly when the exchange happens." /></span>
            <div className="quote-main-row">
              <strong>{amount === null ? 'Pick an amount first' : estimatedTokens ? `about ${tokenAmountText(estimatedTokens)} ${asset.symbol}` : 'Loading live price…'}</strong>
              <Sparkline points={sparkPoints} />
            </div>
            <small>We handle the exchange and network costs after approval. <InfoTip text="The receiver pays nothing. Tinsel includes the small Solana network costs needed for them to claim." /></small>
          </div>
          <button className="primary-action" type="button" disabled={Boolean(busy) || !validation.valid} onClick={createGift}>
            {busy ?? (wallet.publicKey ? (amount === null ? 'Pick an amount' : `Create ${money(amount)} gift`) : 'Connect wallet to create')}
          </button>
          {error && <p className="form-error">{error}</p>}

          <div className="form-preview-wrap">
            <h3>Preview: what your friend will see</h3>
            <div className="preview-card form-preview" style={{ '--card-a': selectedCard.colors[0], '--card-b': selectedCard.colors[1] } as CSSProperties}>
              <TinselFall active />
              <div className="preview-inner">
                <span className="preview-kicker">A gift for your friend</span>
                <strong>{amount === null ? 'Pick an amount to preview it' : `${money(amount)} of ${friendlyAssetName(asset)}`}</strong>
                <p>{note || 'A small something to unwrap.'}</p>
              </div>
            </div>
          </div>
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
            {fundingSignature && <a href={explorerTxUrl(fundingSignature)} target="_blank" rel="noreferrer">View payment</a>}
          </div>
        </section>
      )}

      <section className="explainer">
        <h2>How it stays simple</h2>
        <div className="explainer-grid">
          <article><strong>No setup before unwrapping</strong><span>They open the link, tap the card, and learn what they received in plain English.</span></article>
          <article><strong>Private by design</strong><span>The secret part of the gift never reaches Tinsel’s server. Treat the complete link like cash.</span></article>
          <article><strong>Clear value</strong><span>Live market data shows what the gift is worth now and how it changed since it was sent.</span></article>
        </div>
      </section>
      <WalletModalHelp />
      <Footer />
    </main>
  )
}

function DemoGiftPage() {
  const asset = getAsset('AAPLx')
  const card = CARD_DESIGNS[0]
  const sentAt = useMemo(() => Date.now() - 3 * 24 * 60 * 60 * 1000, [])
  const [unwrapped, setUnwrapped] = useState(() => new URLSearchParams(window.location.search).has('unwrapped'))
  const [assetInfo, setAssetInfo] = useState<AssetInfo | null>(null)
  const [points, setPoints] = useState<PricePoint[]>([])
  const [claimMessage, setClaimMessage] = useState('')

  useEffect(() => {
    fetchAssetInfo(asset.mint).then(setAssetInfo).catch(() => setAssetInfo(null))
    fetchHistory(asset.mint, sentAt).then(setPoints).catch(() => setPoints([]))
  }, [asset.mint, sentAt])

  const tokenAmount = useMemo(() => {
    const price = points[0]?.price ?? assetInfo?.priceUsd ?? 0
    return price > 0 ? (estimateTokenAmount(5, price) ?? 0) : 0
  }, [assetInfo?.priceUsd, points])
  const lastPrice = points.length > 0 ? points[points.length - 1].price : assetInfo?.priceUsd ?? null
  const currentValue = tokenAmount > 0 && lastPrice ? tokenAmount * lastPrice : 5
  const sentDate = new Date(sentAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

  return (
    <main className="gift-page">
      <TinselFall active={!unwrapped} />
      <nav className="topbar transparent">
        <a className="brand" href="/"><span className="brand-mark">✦</span>Tinsel</a>
        <span className="demo-pill">Sample gift</span>
      </nav>

      {!unwrapped ? (
        <section className="wrap-stage">
          <button type="button" className="gift-card-large" onClick={() => setUnwrapped(true)} style={{ '--card-a': card.colors[0], '--card-b': card.colors[1] } as CSSProperties}>
            <span className="preview-kicker">Sample gift · nothing to claim</span>
            <strong>Tap to unwrap</strong>
            <p>Happy holidays — here is your first little piece of Apple.</p>
            <small>Sent {sentDate}</small>
          </button>
          <p className="cash-warning">This is a pretend $5 Apple stock gift. No wallet, money, keys, or blockchain transaction are involved.</p>
        </section>
      ) : (
        <section className="unwrap-grid">
          <div className="panel gift-summary">
            <p className="eyebrow">You received</p>
            <div className="asset-title-row">
              {assetInfo?.imageUrl && <img src={assetInfo.imageUrl} alt="" className="asset-logo" />}
              <h1>{money(5)} of {friendlyAssetName(asset)}</h1>
            </div>
            <p className="sent-line">Sample sent {sentDate}</p>
            <p className="plain-english">{assetInfo?.description ?? asset.plainEnglish}</p>
            <div className="holding-row">
              <span>Sample gift amount</span>
              <strong>about {tokenAmountText(tokenAmount)} {asset.symbol}</strong>
              <span>About {money(currentValue)} now</span>
            </div>
            <div className="mint-row">
              <span>Official asset</span>
              <a href={`https://solscan.io/token/${asset.mint}`} target="_blank" rel="noreferrer">{shortAddress(asset.mint)}</a>
            </div>
          </div>

          <div className="panel">
            <PriceChart points={points} amount={tokenAmount} />
            <Attribution />
          </div>

          <div className="panel claim-panel">
            <div className="step-label">Sample claim</div>
            <p className="plain-english">In a real gift, this is where the receiver chooses their country, then claims with Google or an email code. Tinsel creates a wallet for them; an existing-wallet option is also available. This sample never sends anything.</p>
            <button type="button" className="primary-action" onClick={() => setClaimMessage('In a real gift, Tinsel would sign the receiver in with Google or email, create their wallet, and move the asset into it. This sample gift has nothing on-chain to claim.')}>See what claiming does</button>
            {claimMessage && <div className="success-box"><strong>{claimMessage}</strong></div>}
            <p className="cash-warning small">Sample gift, nothing to claim. Ready for the real thing? <a href="/">Create a gift</a>.</p>
          </div>
        </section>
      )}
      <Footer />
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
  const [embeddedAddress, setEmbeddedAddress] = useState('')
  const [showExistingWallet, setShowExistingWallet] = useState(false)
  const handleEmbeddedAddress = useCallback((address: string) => setEmbeddedAddress(address), [])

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
    if (embeddedAddress) return new PublicKey(embeddedAddress)
    if (wallet.publicKey) return wallet.publicKey
    try {
      return manualAddress.trim() ? new PublicKey(manualAddress.trim()) : null
    } catch {
      return null
    }
  }, [embeddedAddress, manualAddress, wallet.publicKey])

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
      setError('Sign in, connect a wallet, or paste a Solana receiving address first.')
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
      let claimedTokenAmount = tokenAmount
      if (claimPlan.mode === 'usdc-fallback') {
        setBusy('Swapping the gift into USDC…')
        const holding = await getTokenHolding(connection, giftKeypair.publicKey, asset)
        if (holding.amount === 0n) throw new Error(`No ${asset.symbol} is available to swap.`)
        await executeJupiterSwap(connection, giftKeypair, asset.mint, USDC_MINT, holding.amount)
        claimAssetSymbol = 'USDC'
        const usdcHolding = await getTokenHolding(connection, giftKeypair.publicKey, getAsset('USDC'))
        claimedTokenAmount = baseUnitsToUi(usdcHolding.amount, 6)
      }
      setBusy('Moving the gift to your wallet…')
      const claimMetadata = JSON.stringify({ tinsel: 1, asset: claimAssetSymbol, tokenAmount: claimedTokenAmount, usd: payload.usd, sentAt: payload.sentAt, sender: payload.sender, note: payload.note })
      const result = await sweepGift(connection, giftKeypair, destination, claimAssetSymbol, claimMetadata)
      setClaimSignature(result.signature)
      rememberReceivedGift(destination.toBase58(), { asset: claimAssetSymbol, tokenAmount: claimedTokenAmount, usd: payload.usd, sentAt: payload.sentAt, sender: payload.sender, note: payload.note })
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
        <span className="topbar-actions"><a className="nav-link" href="/me">My gifts</a><ConnectWalletButton /></span>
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
              <h1>{money(payload.usd)} of {friendlyAssetName(assetInfo ? { ...asset, name: assetInfo.name, symbol: assetInfo.symbol } : asset)}</h1>
            </div>
            <p className="sent-line">Sent {sentDate}</p>
            <p className="plain-english">{assetInfo?.description ?? asset.plainEnglish}</p>
            <div className="holding-row">
              <span>Current gift balance</span>
              <strong>{holdingLoaded ? `${tokenAmountText(tokenAmount)} ${asset.symbol}` : 'Checking Solana…'}</strong>
              <span>{giftLooksEmpty ? 'Empty or already claimed' : `About ${money(currentValue)}`}</span>
            </div>
            <div className="mint-row">
              <span>Official asset <InfoTip text="This is the verified Solana token address Tinsel uses to avoid lookalike assets." /></span>
              <a href={`https://solscan.io/token/${asset.mint}`} target="_blank" rel="noreferrer">{shortAddress(asset.mint)}</a>
            </div>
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

            {import.meta.env.VITE_PRIVY_APP_ID && !embeddedAddress && <LazyPrivyClaimControls onAddress={handleEmbeddedAddress} />}
            {!import.meta.env.VITE_PRIVY_APP_ID && <p className="fallback-note">Easy Google/email claiming is being configured. You can still use an existing Solana wallet below.</p>}

            {!embeddedAddress && (
              <button type="button" className="text-button" onClick={() => setShowExistingWallet(!showExistingWallet)}>I already have a wallet</button>
            )}
            {showExistingWallet && !embeddedAddress && (
              <div className="existing-wallet-box">
                <ConnectWalletButton />
                <button type="button" className="text-button" onClick={() => setShowWalletHelp(!showWalletHelp)}>New to crypto? Get a wallet in 1 minute</button>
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
              </div>
            )}
            {embeddedAddress && <label className="address-label">Receiving Solana address<input value={embeddedAddress} disabled /></label>}

            <button type="button" className="primary-action" disabled={Boolean(busy) || !destination || claimSignature.length > 0 || giftLooksEmpty} onClick={claim}>
              {busy ?? (claimPlan.mode === 'usdc-fallback' ? 'Claim as digital dollars (USDC)' : `Claim ${asset.symbol}`)}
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
      <Footer />
    </main>
  )
}

export default App

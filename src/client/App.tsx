import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useConnection, useWallet } from '@solana/wallet-adapter-react'
import { Keypair, PublicKey } from '@solana/web3.js'
import { ASSETS, USDC_MINT, getAsset, requiresCountryCheck } from '../shared/assets.js'
import { buildClaimPlan, validateSendAmount } from '../shared/claim'
import { canReclaim, reclaimAvailableAt } from '../shared/compliance'
import { clampGiftAmount, estimateTokenAmount, formatTokenAmount, formatUsd } from '../shared/format.js'
import { encryptGiftMetadata, loadEncryptedGiftPayload, makeShortGiftUrl, parseGiftPath, parseSecretFragment, type GiftPublicPayload } from '../shared/gift.js'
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
import { BottomSheet, InfoTip, ToastHost, WalletConnectSheet, WalletPanel, toast } from './walletUi'
import { PriceChart } from './PriceChart'
import './App.css'

const CARD_DESIGNS: { id: string; name: string; colors: [string, string]; light?: boolean }[] = [
  { id: 'evergreen', name: 'Evergreen', colors: ['#0c3b2e', '#39d98a'] },
  { id: 'cranberry', name: 'Cranberry', colors: ['#551f2d', '#ff5c7a'] },
  { id: 'gold', name: 'Gold light', colors: ['#4d3511', '#ffd166'] },
  { id: 'midnight', name: 'Midnight', colors: ['#172554', '#8ecbff'] },
  { id: 'snowfall', name: 'Snowfall', colors: ['#e9f4fb', '#8ecae6'], light: true },
  { id: 'confetti', name: 'Confetti', colors: ['#3b0764', '#fb7185'] },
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

function ConnectWalletButton() {
  const [open, setOpen] = useState(false)
  return <><button type="button" className="secondary-action" onClick={() => setOpen(true)}>Connect wallet</button>{open && <WalletConnectSheet onClose={() => setOpen(false)} />}</>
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
  const wallet = useWallet()
  return (
    <main className="page-shell narrow my-gifts-shell">
      <header className="compact-header">
        <a className="brand" href="/"><span className="brand-mark">✦</span><span><strong>Tinsel</strong><small>Gifts for people new to crypto</small></span></a>
        <span className={wallet.publicKey ? 'status-pill connected' : 'status-pill'}>{wallet.publicKey ? 'Connected' : 'Not connected'}</span>
      </header>
      {!import.meta.env.VITE_PRIVY_APP_ID ? (
        <section className="panel"><p className="eyebrow">My gifts</p><h1>Receiver sign-in is not configured yet</h1><p className="plain-english">Tinsel needs the Privy App ID in its hosting settings before Google and email sign-in can work.</p></section>
      ) : (
        <Suspense fallback={<section className="panel"><p>Loading secure sign-in…</p></section>}><PrivyBoundary><MyGiftsPrivyPage /></PrivyBoundary></Suspense>
      )}
      <Footer />
    </main>
  )
}

function Footer() {
  return <footer className="site-footer">Tinsel is made for first-time crypto owners.</footer>
}

function ShortGiftRoute() {
  const { connection } = useConnection()
  const secretKey = parseSecretFragment(window.location.hash)
  const [payload, setPayload] = useState<GiftPublicPayload | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!secretKey) return
    let active = true
    loadEncryptedGiftPayload(connection, secretKey)
      .then((loaded) => { if (active) setPayload(loaded) })
      .catch(() => { if (active) setError('The gift details are not visible on Solana yet. Check your connection, then refresh this complete link.') })
    return () => { active = false }
  }, [connection, secretKey])

  if (payload) return <GiftPage payload={payload} />

  return (
    <main className="page-shell">
      <nav className="topbar"><a className="brand" href="/"><span className="brand-mark">✦</span>Tinsel</a></nav>
      <section className="panel not-found-panel">
        <p className="eyebrow">Gift link</p>
        <h1>{!secretKey ? 'This gift link is missing its secret half.' : error ? 'This gift is not ready yet.' : 'Opening your gift…'}</h1>
        <p className="plain-english">{!secretKey ? 'Ask the sender to copy and resend the complete link, including everything after #.' : error || 'Tinsel is privately reading the gift details from Solana.'}</p>
        {!secretKey && <a className="primary-link" href="/demo">Try a sample gift instead</a>}
      </section>
      <Footer />
    </main>
  )
}

function App() {
  const payload = useMemo(() => parseGiftPath(window.location.pathname), [])
  if (window.location.pathname === '/demo') return <DemoGiftPage />
  if (window.location.pathname === '/me') return <MyGiftsRoute />
  if (window.location.pathname === '/g' || window.location.pathname === '/g/') return <ShortGiftRoute />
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


type SentGift = { url: string; gift: string; asset: string; usd: number; sentAt: number }

function saveSentGift(gift: SentGift) {
  try {
    const existing = JSON.parse(localStorage.getItem('tinsel-sent') ?? '[]') as SentGift[]
    localStorage.setItem('tinsel-sent', JSON.stringify([gift, ...existing].slice(0, 50)))
  } catch {}
}

function SentPanel() {
  const { connection } = useConnection()
  const [items, setItems] = useState<(SentGift & { status?: string })[]>([])
  const [shareItem, setShareItem] = useState<SentGift | null>(null)
  useEffect(() => {
    let stored: SentGift[] = []
    try { stored = JSON.parse(localStorage.getItem('tinsel-sent') ?? '[]') } catch {}
    setItems(stored)
    Promise.all(stored.map(async (item) => {
      try {
        const holding = await getTokenHolding(connection, new PublicKey(item.gift), getAsset(item.asset))
        const hasGift = item.asset === 'SOL' ? holding.amount > BigInt(ESTIMATED_GIFT_SOL_LAMPORTS) : holding.amount > 0n
        return { ...item, status: hasGift ? 'waiting' : 'claimed' }
      } catch { return { ...item, status: 'waiting' } }
    })).then(setItems)
  }, [connection])
  const copy = async (url: string) => { await navigator.clipboard.writeText(url); toast('Gift link copied.') }
  return (
    <section className="panel">
      <div className="section-heading"><h2>Sent gifts</h2><InfoTip text="These are gifts created in this browser. Other browsers cannot see them." /></div>
      {items.length === 0 ? <p className="plain-english">Gifts you create in this browser will appear here.</p> : (
        <div className="sent-list">{items.map((item) => (
          <article className="sent-row" key={item.gift}>
            <span><strong>{money(item.usd)} · {item.asset}</strong><small>{item.status ?? 'checking'}</small></span>
            <button type="button" className="secondary-action" onClick={() => void copy(item.url)}>Copy link</button>
            <button type="button" className="secondary-action" onClick={() => setShareItem(item)}>Share</button>
          </article>
        ))}</div>
      )}
      {shareItem && <BottomSheet title="Share gift link" onClose={() => setShareItem(null)}>
        <p className="plain-english">This link works like cash. Send it only to the person who should receive the gift.</p>
        <input readOnly value={shareItem.url} onFocus={(event) => event.target.select()} />
        <div className="share-row"><a href={`https://wa.me/?text=${encodeURIComponent(`I sent you a little gift: ${shareItem.url}`)}`} target="_blank" rel="noreferrer">WhatsApp</a><a href={`https://x.com/intent/post?text=${encodeURIComponent(`I sent you a little gift: ${shareItem.url}`)}`} target="_blank" rel="noreferrer">Post on X</a></div>
      </BottomSheet>}
    </section>
  )
}

function MyGiftsInline() {
  if (!import.meta.env.VITE_PRIVY_APP_ID) return <section className="panel"><h2>My gifts</h2><p className="plain-english">Receiver sign-in is not configured yet.</p></section>
  return <section className="panel"><Suspense fallback={<p>Loading secure sign-in…</p>}><PrivyBoundary><MyGiftsPrivyPage /></PrivyBoundary></Suspense></section>
}

function SendPage() {
  const { connection } = useConnection()
  const wallet = useWallet()
  const [amount, setAmount] = useState<number | null>(null)
  const [amountNotice, setAmountNotice] = useState('')
  const [assetSymbol, setAssetSymbol] = useState('AAPLx')
  const [card, setCard] = useState(CARD_DESIGNS[0].id)
  const [recipient, setRecipient] = useState('')
  const [note, setNote] = useState('')
  const [prices, setPrices] = useState<PriceQuote[]>([])
  const [assetInfos, setAssetInfos] = useState<Record<string, AssetInfo>>({})
  const [sparkPoints, setSparkPoints] = useState<PricePoint[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [giftUrl, setGiftUrl] = useState('')
  const [fundingSignature, setFundingSignature] = useState('')
  const [copied, setCopied] = useState(false)
  const [connectSheetOpen, setConnectSheetOpen] = useState(false)
  const [tab, setTab] = useState<'home' | 'send' | 'my' | 'sent'>('home')
  const [progress, setProgress] = useState<{ label: string; state: 'waiting' | 'active' | 'done' | 'stopped' }[] | null>(null)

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

  useEffect(() => { window.scrollTo({ top: 0, behavior: 'smooth' }) }, [tab])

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

    const sender = wallet.publicKey
    const giftAmount = amount ?? 0
    const giftKeypair = Keypair.generate()
    const giftSecret = secretFromKeypair(giftKeypair)
    const payload: GiftPublicPayload = {
      v: 1,
      gift: giftKeypair.publicKey.toBase58(),
      asset: asset.symbol,
      usd: giftAmount,
      sentAt: Date.now(),
      note: note.trim().slice(0, 160),
      card,
      sender: sender.toBase58(),
      ...(recipient.trim() ? { recipient: recipient.trim().slice(0, 32) } : {}),
    }
    const finishGift = () => {
      const url = makeShortGiftUrl(window.location.origin, giftSecret)
      setGiftUrl(url)
      saveSentGift({ url, gift: payload.gift, asset: payload.asset, usd: payload.usd, sentAt: payload.sentAt })
      setProgress((current) => current?.map((step) => ({ ...step, state: 'done' })) ?? null)
      toast('Your gift link is ready.')
    }

    try {
      setProgress([{ label: 'Fund gift', state: 'active' }, { label: 'Swap asset', state: 'waiting' }, { label: 'Link ready', state: 'waiting' }])
      setBusy('Preparing your gift…')
      setBusy('Ask your wallet to fund the gift…')
      const metadataMemo = await encryptGiftMetadata(payload, giftSecret)
      const fundingTransaction = await buildFundingTransaction(connection, sender, giftKeypair.publicKey, asset.symbol, giftAmount, metadataMemo)
      const signature = await wallet.sendTransaction(fundingTransaction, connection)
      await connection.confirmTransaction(signature, 'confirmed')
      setFundingSignature(signature)
      setProgress((current) => current?.map((step, index) => index === 0 ? { ...step, state: 'done' } : index === 1 ? { ...step, state: asset.symbol === 'USDC' ? 'done' : 'active' } : step) ?? null)

      if (asset.symbol !== 'USDC') {
        setBusy(`Exchanging USDC into ${asset.symbol}…`)
        await executeJupiterSwap(connection, giftKeypair, USDC_MINT, asset.mint, usdToUsdcBaseUnits(giftAmount))
        setProgress((current) => current?.map((step, index) => index === 1 ? { ...step, state: 'done' } : index === 2 ? { ...step, state: 'active' } : step) ?? null)
      }

      setBusy('Wrapping your link…')
      finishGift()
    } catch (cause) {
      let recovered = false
      let targetHasFunds = false
      try {
        const targetHolding = await getTokenHolding(connection, giftKeypair.publicKey, asset)
        targetHasFunds = asset.tokenProgram === 'native' ? targetHolding.amount > BigInt(ESTIMATED_GIFT_SOL_LAMPORTS) : targetHolding.amount > 0n
      } catch {}
      if (targetHasFunds) {
        finishGift()
        setError('')
        recovered = true
      } else {
        try {
          const usdcHolding = await getTokenHolding(connection, giftKeypair.publicKey, getAsset('USDC'))
          if (usdcHolding.amount > 0n) {
            setBusy('Returning the unfinished gift funds to your wallet…')
            await sweepGift(connection, giftKeypair, sender, 'USDC')
            setError('The asset exchange did not finish, so the gift funds were returned to your wallet.')
            toast('The gift funds were returned to your wallet.')
            recovered = true
          }
        } catch {}
      }

      if (!recovered) {
        setError(cause instanceof Error ? cause.message : 'The gift could not be created.')
        toast(cause instanceof Error ? cause.message : 'The gift could not be created.', 'error')
      }
      setProgress((current) => current?.map((step) => step.state === 'active' ? { ...step, state: 'stopped' } : step) ?? null)
    } finally {
      setBusy(null)
    }
  }

  const copyLink = async () => {
    await navigator.clipboard.writeText(giftUrl)
    setCopied(true)
  }

  const selectedCard = CARD_DESIGNS.find((item) => item.id === card) ?? CARD_DESIGNS[0]

  const sendDisabled = Boolean(busy) || (wallet.publicKey ? !validation.valid : false)
  const openSend = () => setTab('send')

  return (
    <main className="page-shell pocket-shell">
      <header className="compact-header">
        <a className="brand" href="/"><span className="brand-mark">✦</span><span><strong>Tinsel</strong><small>Gifts for people new to crypto</small></span></a>
        <div className="compact-actions"><span className={wallet.publicKey ? 'status-pill connected' : 'status-pill'}>{wallet.publicKey ? 'Connected' : 'Not connected'}</span>{wallet.publicKey && <button type="button" className="header-disconnect" onClick={() => void wallet.disconnect()}>Disconnect</button>}</div>
      </header>

      {tab === 'home' && <>
        <WalletPanel onSendGift={openSend} />
        {!wallet.publicKey && <section className="panel sample-panel"><div className="section-heading"><h2>Sample</h2><span className="status-pill">Free demo</span></div><p className="plain-english">Unwrap a pretend $5 Apple stock gift with the real price chart. No wallet, money, or keys.</p><a className="primary-action sample-action" href="/demo">Try a sample gift</a></section>}
        <section className="panel how-panel"><div className="section-heading"><h2>How it works</h2></div><div className="how-strip"><article className="how-step"><span>01</span><strong>Pick a gift</strong><small>Choose crypto, stock, or gold.</small></article><article className="how-step"><span>02</span><strong>Share the link</strong><small>Send it in WhatsApp, X, or anywhere.</small></article><article className="how-step"><span>03</span><strong>Friend unwraps and claims</strong><small>No wallet or crypto needed first.</small></article></div></section>
      </>}

      {tab === 'send' && <>
        <section className="builder-grid" id="send-form">
          <div className="panel">
            <div className="step-label">Gift</div>
            <label className="field-label amount-label">Amount
              <div className="amount-row"><span>$</span><input type="number" inputMode="decimal" min="1" max="50" step="0.01" value={amount ?? ''} onChange={(event) => updateAmount(event.target.value)} aria-label="Gift amount in dollars" placeholder="5" /></div>
            </label>
            <div className="quick-picks">{[1,5,10,25,50].map((quickAmount) => <button key={quickAmount} type="button" className={amount === quickAmount ? 'quick-pick selected' : 'quick-pick'} onClick={() => updateAmount(String(quickAmount))}>${quickAmount}</button>)}</div>
            {amountNotice && <p className="fallback-note amount-note">{amountNotice}</p>}
            <label className="field-label"><span className="label-line">Gift <InfoTip text="A tokenized stock is a digital token designed to follow a company’s share price." /></span><AssetDropdown value={assetSymbol} prices={prices} assetInfos={assetInfos} onChange={setAssetSymbol} /></label>
            <Attribution />
          </div>
          <div className="panel">
            <div className="step-label">Make it personal</div>
            <label className="field-label">Card design<CardDesignDropdown value={card} onChange={setCard} /></label>
            <label className="note-label"><span className="label-line">To (optional) <InfoTip text="The name is only in the gift link. It is not written publicly to Solana." /></span><input maxLength={32} value={recipient} onChange={(event) => setRecipient(event.target.value)} placeholder="Your friend's name" /></label>
            <label className="note-label"><span className="label-line">Note <InfoTip text="If the gift is claimed, public claim metadata may include this note." /></span><textarea maxLength={160} value={note} onChange={(event) => setNote(event.target.value)} placeholder={`Happy holidays — your first little piece of ${asset.name.replace(' xStock', '')}.`} /></label>
            <div className="quote-box"><span>Estimated gift amount <InfoTip text="This is an estimate from the live price. The receiver pays nothing." /></span><div className="quote-main-row"><strong>{amount === null ? 'Pick an amount first' : estimatedTokens ? `about ${tokenAmountText(estimatedTokens)} ${asset.symbol}` : 'Loading live price…'}</strong><Sparkline points={sparkPoints} /></div></div>
            <button className="primary-action" type="button" disabled={sendDisabled} onClick={() => wallet.publicKey ? void createGift() : setConnectSheetOpen(true)}>{busy ?? (wallet.publicKey ? (amount === null ? 'Pick an amount' : `Create ${money(amount)} gift`) : 'Connect wallet')}</button>
            {!wallet.publicKey && <p className="small-print">Connect a wallet to create this gift.</p>}
            {error && <p className="form-error">{error}</p>}
            <div className="form-preview-wrap"><h3>Preview: what your friend will see</h3><div className={`preview-card form-preview${selectedCard.light ? ' light-card' : ''}`} style={{ '--card-a': selectedCard.colors[0], '--card-b': selectedCard.colors[1] } as CSSProperties}><TinselFall active /><div className="preview-inner"><span className="preview-kicker">A gift for {recipient.trim() || 'your friend'}</span><strong>{amount === null ? 'Pick an amount to preview it' : `${money(amount)} of ${friendlyAssetName(asset)}`}</strong><p>{note || 'A small something to unwrap.'}</p></div></div></div>
          </div>
        </section>
      </>}

      {tab === 'my' && <MyGiftsInline />}
      {tab === 'sent' && <SentPanel />}

      {giftUrl && <BottomSheet title="Share gift link" onClose={() => setGiftUrl('')}>
        <p className="plain-english">Your gift link works like cash. Anyone who opens it can claim the money.</p>
        <input readOnly value={giftUrl} onFocus={(event) => event.target.select()} />
        <div className="share-row"><button type="button" onClick={copyLink}>{copied ? 'Copied' : 'Copy link'}</button><a href={`https://wa.me/?text=${encodeURIComponent(`I sent you a little gift: ${giftUrl}`)}`} target="_blank" rel="noreferrer">WhatsApp</a><a href={`https://x.com/intent/post?text=${encodeURIComponent(`I sent you a little gift: ${giftUrl}`)}`} target="_blank" rel="noreferrer">Post on X</a>{fundingSignature && <a href={explorerTxUrl(fundingSignature)} target="_blank" rel="noreferrer">View payment</a>}</div>
      </BottomSheet>}
      {progress && <section className="panel progress-sheet"><div className="sheet-head"><h2>Creating gift</h2><button type="button" className="sheet-close" onClick={() => setProgress(null)}>×</button></div>{progress.map((step, index) => <div className={`progress-step ${step.state}`} key={step.label}><span>{step.state === 'done' ? '✓' : index + 1}</span><strong>{step.label}</strong><small>{step.state === 'active' ? 'Working' : step.state}</small></div>)}</section>}
      {connectSheetOpen && <WalletConnectSheet onClose={() => setConnectSheetOpen(false)} />}
      <ToastHost />
      <nav className="tabbar" aria-label="Tinsel sections">{([['home','⌂','Home'],['send','✦','Send'],['my','♡','My gifts'],['sent','↗','Sent']] as const).map(([id,icon,label]) => <button key={id} type="button" className={tab === id ? 'tab active' : 'tab'} onClick={() => setTab(id)}><span className="tab-icon">{icon}</span>{label}</button>)}</nav>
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
  const [sampleClaimOpen, setSampleClaimOpen] = useState(false)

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
          <button type="button" className={`gift-card-large${card.light ? ' light-card' : ''}`} onClick={() => setUnwrapped(true)} style={{ '--card-a': card.colors[0], '--card-b': card.colors[1] } as CSSProperties}>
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
            <button type="button" className="primary-action" onClick={() => setSampleClaimOpen(true)}>See what claiming does</button>
            {claimMessage && <div className="success-box"><strong>{claimMessage}</strong></div>}
            <p className="cash-warning small">Sample gift, nothing to claim. Ready for the real thing? <a href="/">Create a gift</a>.</p>
          </div>
        </section>
      )}
      {sampleClaimOpen && (
        <BottomSheet title="Claim this gift" sample onClose={() => setSampleClaimOpen(false)}>
          <p className="plain-english">In a real gift, one of these buttons signs the receiver in, creates their wallet, and moves the asset into it. This sample sends nothing.</p>
          <button type="button" className="primary-action" onClick={() => setClaimMessage('In a real gift, Google sign-in would create the receiver wallet and move the gift into it. This sample sends nothing.')}>Claim with Google</button>
          <button type="button" className="secondary-action" onClick={() => setClaimMessage('In a real gift, an email code would create the receiver wallet and move the gift into it. This sample sends nothing.')}>Use my email instead</button>
          {claimMessage && <div className="success-box"><strong>{claimMessage}</strong></div>}
        </BottomSheet>
      )}
      <Footer />
    </main>
  )
}

function readClaimUiState(gift: string): { unwrapped: boolean; countryCode: string; manualAddress: string; showExistingWallet: boolean } {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(`tinsel-claim-ui:${gift}`) ?? '{}') as Partial<{ unwrapped: boolean; countryCode: string; manualAddress: string; showExistingWallet: boolean }>
    return { unwrapped: parsed.unwrapped === true, countryCode: parsed.countryCode ?? '', manualAddress: parsed.manualAddress ?? '', showExistingWallet: parsed.showExistingWallet === true }
  } catch {
    return { unwrapped: false, countryCode: '', manualAddress: '', showExistingWallet: false }
  }
}

function GiftPage({ payload }: { payload: GiftPublicPayload }) {
  const { connection } = useConnection()
  const wallet = useWallet()
  const now = useNow()
  const asset = getAsset(payload.asset)
  const secretKey = parseSecretFragment(window.location.hash)
  const initialClaimUi = useMemo(() => readClaimUiState(payload.gift), [payload.gift])
  const [unwrapped, setUnwrapped] = useState(initialClaimUi.unwrapped)
  const [assetInfo, setAssetInfo] = useState<AssetInfo | null>(null)
  const [points, setPoints] = useState<PricePoint[]>([])
  const [tokenAmount, setTokenAmount] = useState(0)
  const [holdingLoaded, setHoldingLoaded] = useState(false)
  const [holdingError, setHoldingError] = useState(false)
  const [countryCode, setCountryCode] = useState(initialClaimUi.countryCode)
  const [manualAddress, setManualAddress] = useState(initialClaimUi.manualAddress)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [claimSignature, setClaimSignature] = useState('')
  const [showWalletHelp, setShowWalletHelp] = useState(false)
  const [embeddedAddress, setEmbeddedAddress] = useState('')
  const [showExistingWallet, setShowExistingWallet] = useState(initialClaimUi.showExistingWallet)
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
      setHoldingError(false)
    } catch {
      setHoldingError(true)
    } finally {
      setHoldingLoaded(true)
    }
  }, [asset, connection, payload.gift])

  useEffect(() => {
    loadMarket()
    loadHolding()
  }, [loadMarket, loadHolding])

  const destination = useMemo(() => {
    try {
      if (embeddedAddress) return new PublicKey(embeddedAddress)
      if (wallet.publicKey) return wallet.publicKey
      return manualAddress.trim() ? new PublicKey(manualAddress.trim()) : null
    } catch {
      return null
    }
  }, [embeddedAddress, manualAddress, wallet.publicKey])

  useEffect(() => {
    sessionStorage.setItem(`tinsel-claim-ui:${payload.gift}`, JSON.stringify({ unwrapped, countryCode, manualAddress, showExistingWallet }))
  }, [unwrapped, countryCode, manualAddress, showExistingWallet, payload.gift])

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
      if (claimPlan.mode !== 'usdc-fallback') {
        const holding = await getTokenHolding(connection, giftKeypair.publicKey, asset)
        if (asset.tokenProgram === 'native' ? holding.amount <= BigInt(ESTIMATED_GIFT_SOL_LAMPORTS) : holding.amount === 0n) throw new Error(`No ${asset.symbol} is currently sitting in this gift.`)
        claimedTokenAmount = baseUnitsToUi(holding.amount, asset.decimals)
        if (asset.tokenProgram === 'native') claimedTokenAmount = Math.max(0, baseUnitsToUi(holding.amount, 9) - ESTIMATED_GIFT_SOL_LAMPORTS / 1e9)
      }
      if (claimPlan.mode === 'usdc-fallback') {
        setBusy('Swapping the gift into USDC…')
        const holding = await getTokenHolding(connection, giftKeypair.publicKey, asset)
        if (holding.amount > 0n) await executeJupiterSwap(connection, giftKeypair, asset.mint, USDC_MINT, holding.amount)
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
  const giftLooksEmpty = holdingLoaded && !holdingError && tokenAmount === 0
  const currentValue = tokenAmount > 0 && lastPrice ? tokenAmount * lastPrice : giftLooksEmpty ? 0 : payload.usd
  const estimatedChartAmount = tokenAmount > 0 ? tokenAmount : !holdingLoaded && lastPrice ? payload.usd / Math.max(lastPrice, 0.000001) : 0
  const sentDate = new Date(payload.sentAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

  return (
    <main className="gift-page">
      <TinselFall active={!unwrapped} />
      <nav className="topbar transparent">
        <a className="brand" href="/"><span className="brand-mark">✦</span>Tinsel</a>
        <span className={wallet.publicKey ? 'status-pill connected' : 'status-pill'}>{wallet.publicKey ? 'Connected' : 'Not connected'}</span>
      </nav>

      {!unwrapped ? (
        <section className="wrap-stage">
          <button type="button" className={`gift-card-large${card.light ? ' light-card' : ''}`} onClick={unwrap} style={{ '--card-a': card.colors[0], '--card-b': card.colors[1] } as CSSProperties}>
            <span className="preview-kicker">A gift for {payload.recipient || 'you'}</span>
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
            <p className="small-print claim-my-gifts-line">Already claimed with Google or email? <a href="/me">Open My gifts</a></p>

            <button type="button" className="primary-action" disabled={Boolean(busy) || !destination || claimSignature.length > 0 || giftLooksEmpty} onClick={claim}>
              {busy ?? (claimPlan.mode === 'usdc-fallback' ? 'Claim as digital dollars (USDC)' : `Claim ${asset.symbol}`)}
            </button>
            {claimSignature && (
              <div className="success-box">
                <strong>Gift claimed.</strong>
                <a href={explorerTxUrl(claimSignature)} target="_blank" rel="noreferrer">View the Solana transaction</a>
                <div className="success-actions">
                  <a className="primary-action" href="/me">Open My gifts</a>
                  <a className="secondary-action" href="/">Back to Tinsel</a>
                </div>
              </div>
            )}
            {giftLooksEmpty && <p className="fallback-note">This gift account does not currently hold {asset.symbol}; it may already have been claimed.</p>}
            {holdingError && !claimSignature && <p className="fallback-note">Solana balance checking is unreliable right now. You can still try to claim, or refresh this page.</p>}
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

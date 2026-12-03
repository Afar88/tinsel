import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useConnection, useWallet } from '@solana/wallet-adapter-react'
import { WalletReadyState } from '@solana/wallet-adapter-base'
import { Connection, PublicKey } from '@solana/web3.js'
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from '@solana/spl-token'
import { getAsset } from '../shared/assets.js'
import { formatTokenAmount } from '../shared/format.js'
import { tokenAccountAmount } from '../shared/solana'

export function toast(message: string, kind: 'success' | 'error' = 'success') {
  window.dispatchEvent(new CustomEvent('tinsel-toast', { detail: { message, kind } }))
}

export function ToastHost() {
  const [items, setItems] = useState<{ id: number; message: string; kind: string }[]>([])
  useEffect(() => {
    const listener = (event: Event) => {
      const detail = (event as CustomEvent).detail as { message: string; kind: string }
      const id = Date.now() + Math.random()
      setItems((current) => [...current, { id, ...detail }])
      window.setTimeout(() => setItems((current) => current.filter((item) => item.id !== id)), 5000)
    }
    window.addEventListener('tinsel-toast', listener)
    return () => window.removeEventListener('tinsel-toast', listener)
  }, [])
  return <div className="toast-stack" aria-live="polite">{items.map((item) => <div key={item.id} className={`toast toast-${item.kind}`}><span>{item.message}</span><button type="button" className="toast-close" onClick={() => setItems((current) => current.filter((x) => x.id !== item.id))}>×</button></div>)}</div>
}

export function BottomSheet({ title, onClose, children, sample }: { title: string; onClose: () => void; children: ReactNode; sample?: boolean }) {
  return createPortal(
    <div className="sheet-backdrop" onClick={onClose}>
      <section className="panel sheet" onClick={(event) => event.stopPropagation()}>
        <div className="sheet-head"><h2>{title}</h2>{sample && <span className="status-pill">Sample</span>}<button type="button" className="sheet-close" aria-label="Close" onClick={onClose}>×</button></div>
        {children}
      </section>
    </div>,
    document.body,
  )
}


let nextInfoTipId = 1

export function InfoTip({ text }: { text: string }) {
  const [id] = useState(() => nextInfoTipId++)
  const [open, setOpen] = useState(false)
  const [pinned, setPinned] = useState(false)
  const [position, setPosition] = useState({ left: 12, top: 12, width: 260 })
  const buttonRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)

  const close = useCallback(() => {
    setOpen(false)
    setPinned(false)
  }, [])

  const updatePosition = useCallback(() => {
    const button = buttonRef.current
    if (!button) return
    const rect = button.getBoundingClientRect()
    const width = Math.min(260, window.innerWidth - 24)
    const left = Math.min(Math.max(rect.left + rect.width / 2 - width / 2, 12), window.innerWidth - width - 12)
    const popoverHeight = popoverRef.current?.offsetHeight ?? 96
    const tabbar = document.querySelector('.tabbar')
    const bottomReserved = (tabbar?.getBoundingClientRect().height ?? 0) + 16
    const belowTop = rect.bottom + 8
    const aboveTop = rect.top - popoverHeight - 8
    const fitsBelow = belowTop + popoverHeight <= window.innerHeight - bottomReserved
    const top = !fitsBelow && aboveTop >= 8 ? aboveTop : Math.min(belowTop, Math.max(8, window.innerHeight - bottomReserved - popoverHeight))
    setPosition({ left, top, width })
  }, [])

  const show = useCallback((pin: boolean) => {
    window.dispatchEvent(new CustomEvent('tinsel-infotip-open', { detail: id }))
    setPinned(pin)
    setOpen(true)
  }, [id])

  useEffect(() => {
    const closeOther = (event: Event) => {
      if ((event as CustomEvent).detail !== id) close()
    }
    window.addEventListener('tinsel-infotip-open', closeOther)
    return () => window.removeEventListener('tinsel-infotip-open', closeOther)
  }, [close, id])

  useEffect(() => {
    if (!open) return undefined
    const keyListener = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    const pointerListener = (event: PointerEvent) => {
      const target = event.target as Node
      if (!buttonRef.current?.contains(target) && !popoverRef.current?.contains(target)) close()
    }
    const closeOnMove = () => close()
    document.addEventListener('keydown', keyListener)
    document.addEventListener('pointerdown', pointerListener)
    document.addEventListener('click', pointerListener)
    window.addEventListener('resize', closeOnMove)
    window.addEventListener('scroll', closeOnMove, true)
    return () => {
      document.removeEventListener('keydown', keyListener)
      document.removeEventListener('pointerdown', pointerListener)
      document.removeEventListener('click', pointerListener)
      window.removeEventListener('resize', closeOnMove)
      window.removeEventListener('scroll', closeOnMove, true)
    }
  }, [close, open])

  useLayoutEffect(() => {
    if (open) updatePosition()
  }, [open, text, updatePosition])

  const hoverCapable = () => window.matchMedia('(hover: hover)').matches

  return (
    <span className="info-tip-wrap">
      <button
        ref={buttonRef}
        type="button"
        className="info-tip"
        aria-label={text}
        aria-expanded={open}
        onClick={(event) => {
          event.stopPropagation()
          if (open && pinned) close()
          else show(true)
        }}
        onMouseEnter={() => { if (hoverCapable()) show(false) }}
        onMouseLeave={() => { if (!pinned) close() }}
      >
        <svg viewBox="0 0 18 18" aria-hidden="true" focusable="false">
          <circle cx="9" cy="9" r="9" fill="#ffd166" />
          <circle cx="9" cy="5" r="1.15" fill="#102016" />
          <path d="M9 7.35c.62 0 1.05.43 1.05 1v4.35c0 .57-.43 1-1.05 1s-1.05-.43-1.05-1V8.35c0-.57.43-1 1.05-1Z" fill="#102016" />
        </svg>
      </button>
      {open && createPortal(
        <div
          ref={popoverRef}
          className="info-popover"
          role="tooltip"
          style={{ left: position.left, top: position.top, width: position.width }}
          onMouseEnter={() => { if (hoverCapable()) setOpen(true) }}
          onMouseLeave={() => { if (!pinned) close() }}
        >
          {text}
        </div>,
        document.body,
      )}
    </span>
  )
}

export function phantomBrowseUrl() {
  const url = encodeURIComponent(window.location.href)
  const ref = encodeURIComponent(window.location.origin)
  return `https://phantom.com/ul/browse/${url}?ref=${ref}`
}

export function WalletConnectSheet({ onClose }: { onClose: () => void }) {
  const wallet = useWallet()
  const [connecting, setConnecting] = useState('')
  const [requested, setRequested] = useState('')
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const uniqueWallets = wallet.wallets.filter((item, index, all) => all.findIndex((other) => other.adapter.name === item.adapter.name) === index)
  const detectedWallets = uniqueWallets.filter((item) => item.readyState === WalletReadyState.Installed)
  const rows = (detectedWallets.length > 0 ? detectedWallets : uniqueWallets)
    .sort((a, b) => Number(b.readyState === WalletReadyState.Installed) - Number(a.readyState === WalletReadyState.Installed) || a.adapter.name.localeCompare(b.adapter.name))
  const anyDetected = detectedWallets.length > 0

  useEffect(() => {
    if (!requested || wallet.wallet?.adapter.name !== requested) return
    let cancelled = false
    setConnecting(requested)
    wallet.connect()
      .then(() => { if (!cancelled) { toast(`${requested} connected.`); closeRef.current() } })
      .catch(() => { if (!cancelled) toast('Wallet connection was not completed.', 'error') })
      .finally(() => { if (!cancelled) { setConnecting(''); setRequested('') } })
    return () => { cancelled = true }
  }, [requested, wallet.wallet?.adapter.name, wallet.connect])

  const connect = (name: string) => {
    const item = rows.find((row) => row?.adapter.name === name)
    if (!item) return
    wallet.select(item.adapter.name)
    setRequested(name)
  }

  return (
    <BottomSheet title="Connect a wallet" onClose={onClose}>
      <div className="wallet-sheet-list">
        {rows.map((item) => {
          const detected = item.readyState === WalletReadyState.Installed
          const install = item.adapter.name === 'Phantom' ? 'https://phantom.com/download' : item.adapter.name === 'Solflare' ? 'https://solflare.com/download' : ''
          return (
            <div className="wallet-sheet-row" key={item.adapter.name}>
              <img src={item.adapter.icon} alt="" />
              <span><strong>{item.adapter.name}</strong><small>{detected ? 'Detected' : 'Install'}</small></span>
              {detected ? <button type="button" className="secondary-action" disabled={Boolean(connecting)} onClick={() => connect(item.adapter.name)}>{connecting === item.adapter.name ? 'Connecting…' : 'Connect'}</button> : install ? <a className="secondary-action" href={install} target="_blank" rel="noreferrer">Install</a> : null}
            </div>
          )
        })}
      </div>
      {rows.length > 0 && <p className="small-print wallet-standard-note">Detected Solana wallets appear here automatically.</p>}
      {!anyDetected && <div className="sheet-note"><strong>No wallet app found.</strong><p>Install any Solana wallet that supports Wallet Standard, such as Phantom or Solflare, then come back here. On a phone, open this page inside your wallet app.</p><a className="primary-action" href={phantomBrowseUrl()}>Open in Phantom</a></div>}
    </BottomSheet>
  )
}

const BALANCE_FALLBACK_RPCS = ['https://solana-rpc.publicnode.com', 'https://solana.api.onfinality.io/public']

async function withBalanceRpc<T>(connection: Connection, read: (rpc: Connection) => Promise<T>): Promise<T> {
  const endpoints = [connection.rpcEndpoint, ...BALANCE_FALLBACK_RPCS].filter((endpoint, index, all) => all.indexOf(endpoint) === index)
  let lastError: unknown = null
  for (const endpoint of endpoints) {
    try {
      const rpc = endpoint === connection.rpcEndpoint ? connection : new Connection(endpoint, 'confirmed')
      return await Promise.race([
        read(rpc),
        new Promise<T>((_, reject) => window.setTimeout(() => reject(new Error('Balance service timed out')), 6000)),
      ])
    } catch (error) {
      lastError = error
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Balance service unavailable')
}

async function readUsdcBalance(connection: Connection, owner: PublicKey): Promise<number> {
  const usdcMint = new PublicKey(getAsset('USDC').mint)
  const ata = getAssociatedTokenAddressSync(usdcMint, owner, false, TOKEN_PROGRAM_ID)
  const account = await connection.getAccountInfo(ata, 'confirmed')
  if (!account) return 0
  if (!account.owner.equals(TOKEN_PROGRAM_ID) || account.data.length < 72) throw new Error('The USDC account is malformed.')
  return Number(tokenAccountAmount(account.data)) / 1_000_000
}

async function readServerBalances(owner: PublicKey): Promise<{ sol: number; usdc: number }> {
  const result = await Promise.race([
    fetch(`/api/wallet-balance/${owner.toBase58()}`),
    new Promise<Response>((_, reject) => window.setTimeout(() => reject(new Error('Balance service timed out')), 7000)),
  ])
  if (!result.ok) throw new Error('Balance service unavailable')
  return result.json()
}

export function WalletPanel({ onSendGift }: { onSendGift: () => void }) {
  const { connection } = useConnection()
  const wallet = useWallet()
  const [sheetOpen, setSheetOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const [sol, setSol] = useState<number | null>(null)
  const [usdc, setUsdc] = useState<number | null>(null)
  const [balanceNote, setBalanceNote] = useState('')
  const address = wallet.publicKey?.toBase58() ?? ''

  const refresh = useCallback(async (notify = false) => {
    if (!wallet.publicKey) return
    const owner = wallet.publicKey
    try {
      const serverBalances = await readServerBalances(owner)
      setSol(serverBalances.sol)
      setUsdc(serverBalances.usdc)
      setBalanceNote('')
      return
    } catch {}

    const [solResult, usdcResult] = await Promise.allSettled([
      withBalanceRpc(connection, (rpc) => rpc.getBalance(owner, 'confirmed')),
      withBalanceRpc(connection, (rpc) => readUsdcBalance(rpc, owner)),
    ])
    let failures = 0
    if (solResult.status === 'fulfilled') setSol(solResult.value / 1e9)
    else failures += 1
    if (usdcResult.status === 'fulfilled') setUsdc(usdcResult.value)
    else failures += 1

    if (failures === 0) setBalanceNote('')
    else if (failures === 1) setBalanceNote('One balance is still refreshing. Try Refresh again.')
    else {
      setBalanceNote('Balances are slow right now. Try Refresh again.')
      if (notify) toast('Balances could not be refreshed.', 'error')
    }
  }, [connection, wallet.publicKey])

  useEffect(() => { setSol(null); setUsdc(null); setBalanceNote(''); if (wallet.publicKey) void refresh(false) }, [wallet.publicKey, refresh])

  const copy = async () => {
    await navigator.clipboard.writeText(address)
    setCopied(true)
    toast('Wallet address copied.')
  }

  return (
    <section className="panel wallet-card">
      <div className="section-heading"><h2>Your wallet</h2><InfoTip text="Connect only to send a gift. Receivers do not need a wallet." /></div>
      {!wallet.publicKey ? (
        <>
          <p className="plain-english">Connect to send a gift. Your friend needs nothing.</p>
          <button type="button" className="primary-action" onClick={() => setSheetOpen(true)}>Connect wallet</button>
        </>
      ) : (
        <>
          <div className="balance-grid">
            <div className="balance-tile"><span>USDC</span><strong>{usdc === null ? '—' : formatTokenAmount(usdc)}</strong></div>
            <div className="balance-tile"><span>SOL <InfoTip text="A tiny bit of SOL pays network fees." /></span><strong>{sol === null ? '—' : formatTokenAmount(sol)}</strong></div>
          </div>
          {usdc === 0 && <p className="fallback-note">Add a few USDC to send a gift.</p>}
          {sol === 0 && <p className="fallback-note">Add a tiny bit of SOL for network fees.</p>}
          {balanceNote && <p className="small-print">{balanceNote}</p>}
          <p className="wallet-line"><code>{address.slice(0, 4)}…{address.slice(-4)}</code><button type="button" className="copy-chip" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button></p>
          <div className="action-row">
            <button type="button" className="primary-action" onClick={onSendGift}>Send a gift</button>
            <button type="button" className="secondary-action" onClick={() => void refresh(true)}>Refresh</button>
          </div>
          <button type="button" className="text-button disconnect-link" onClick={() => void wallet.disconnect()}>Disconnect wallet</button>
        </>
      )}
      {sheetOpen && <WalletConnectSheet onClose={() => setSheetOpen(false)} />}
    </section>
  )
}

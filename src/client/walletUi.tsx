import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useConnection, useWallet } from '@solana/wallet-adapter-react'
import { WalletReadyState } from '@solana/wallet-adapter-base'
import { Connection, PublicKey } from '@solana/web3.js'
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from '@solana/spl-token'
import { getAsset } from '../shared/assets.js'
import { formatTokenAmount } from '../shared/format.js'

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

function readTokenAmount(data: Uint8Array): bigint {
  let amount = 0n
  for (let index = 0; index < 8; index += 1) amount |= BigInt(data[64 + index] ?? 0) << BigInt(index * 8)
  return amount
}

async function readUsdcBalance(connection: Connection, owner: PublicKey): Promise<number> {
  const usdcMint = new PublicKey(getAsset('USDC').mint)
  const ata = getAssociatedTokenAddressSync(usdcMint, owner, false, TOKEN_PROGRAM_ID)
  const account = await connection.getAccountInfo(ata, 'confirmed')
  if (!account) return 0
  if (!account.owner.equals(TOKEN_PROGRAM_ID) || account.data.length < 72) throw new Error('The USDC account is malformed.')
  return Number(readTokenAmount(account.data)) / 1_000_000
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
      <div className="section-heading"><h2>Your wallet</h2><span className="info-tip" title="Connect only to send a gift. Receivers do not need a wallet." tabIndex={0}>ⓘ</span></div>
      {!wallet.publicKey ? (
        <>
          <p className="plain-english">Connect to send a gift. Your friend needs nothing.</p>
          <button type="button" className="primary-action" onClick={() => setSheetOpen(true)}>Connect wallet</button>
        </>
      ) : (
        <>
          <div className="balance-grid">
            <div className="balance-tile"><span>USDC</span><strong>{usdc === null ? '—' : formatTokenAmount(usdc)}</strong></div>
            <div className="balance-tile"><span>SOL <span className="info-tip" title="A tiny bit of SOL pays network fees" tabIndex={0}>ⓘ</span></span><strong>{sol === null ? '—' : formatTokenAmount(sol)}</strong></div>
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

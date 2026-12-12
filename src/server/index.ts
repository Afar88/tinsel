import compression from 'compression'
import express from 'express'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Connection, PublicKey, clusterApiUrl } from '@solana/web3.js'
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from '@solana/spl-token'
import { ASSETS, getAsset } from '../shared/assets.js'
import { decodePayload } from '../shared/gift.js'
import { tokenAccountAmount } from '../shared/solana.js'
import { CoinGeckoService } from './coingecko.js'
import { isSupportedCurrency } from '../shared/currency.js'

const app = express()
const port = Number(process.env.PORT ?? 8787)
const coingecko = new CoinGeckoService()
const dirname = path.dirname(fileURLToPath(import.meta.url))
const clientDist = path.resolve(dirname, '../../dist')

app.disable('x-powered-by')
app.set('trust proxy', 1)
app.use(compression())
app.use(express.json({ limit: '64kb' }))

const actionHeaders = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
  'access-control-allow-headers': 'content-type,authorization,content-encoding,accept-encoding',
}

app.options('/api/actions/*', (_request, response) => {
  response.set(actionHeaders).status(204).end()
})

app.get('/actions.json', (_request, response) => {
  response.set(actionHeaders).json({
    rules: [
      { pathPattern: '/g/*', apiPath: '/api/actions/gift/*' },
    ],
  })
})

app.get('/api/health', (_request, response) => {
  response.json({ ok: true, network: 'solana-mainnet', coingeckoKeyConfigured: Boolean(process.env.COINGECKO_API_KEY) })
})

app.get('/api/config', (_request, response) => {
  response.json({
    network: 'mainnet-beta',
    assets: ASSETS,
    attribution: 'Data by CoinGecko API',
  })
})

const BALANCE_RPCS = [
  process.env.SOLANA_RPC_URL,
  'https://solana-rpc.publicnode.com',
  clusterApiUrl('mainnet-beta'),
  'https://solana.api.onfinality.io/public',
].filter((endpoint): endpoint is string => Boolean(endpoint))
const balanceCache = new Map<string, { expiresAt: number; value: { sol: number; usdc: number } }>()

async function readWithRpcFallback<T>(read: (connection: Connection) => Promise<T>): Promise<T> {
  let lastError: unknown = null
  for (const endpoint of BALANCE_RPCS) {
    try {
      const connection = new Connection(endpoint, 'confirmed')
      return await Promise.race([
        read(connection),
        new Promise<T>((_resolve, reject) => setTimeout(() => reject(new Error('Solana RPC timed out')), 6000)),
      ])
    } catch (error) {
      lastError = error
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Solana RPC unavailable')
}

async function readUsdcBalance(owner: PublicKey): Promise<number> {
  const usdcMint = new PublicKey(getAsset('USDC').mint)
  const ata = getAssociatedTokenAddressSync(usdcMint, owner, false, TOKEN_PROGRAM_ID)
  const account = await readWithRpcFallback((connection) => connection.getAccountInfo(ata, 'confirmed'))
  if (!account) return 0
  if (!account.owner.equals(TOKEN_PROGRAM_ID) || account.data.length < 72) throw new Error('The USDC account is malformed.')
  return Number(tokenAccountAmount(account.data)) / 1_000_000
}

app.get('/api/wallet-balance/:address', async (request, response) => {
  let owner: PublicKey
  try {
    owner = new PublicKey(request.params.address)
  } catch {
    response.status(400).json({ error: 'Enter a valid Solana address.' })
    return
  }

  try {
    const cacheKey = owner.toBase58()
    const cached = balanceCache.get(cacheKey)
    if (cached && cached.expiresAt > Date.now()) {
      response.json({ ...cached.value, cached: true })
      return
    }
    const [solLamports, usdc] = await Promise.all([
      readWithRpcFallback((connection) => connection.getBalance(owner, 'confirmed')),
      readUsdcBalance(owner),
    ])
    const value = { sol: solLamports / 1e9, usdc }
    if (balanceCache.size >= 1000) balanceCache.delete(balanceCache.keys().next().value ?? cacheKey)
    balanceCache.set(cacheKey, { expiresAt: Date.now() + 10_000, value })
    response.json({ ...value, cached: false })
  } catch {
    response.status(503).json({ error: 'Balances are unavailable right now.' })
  }
})

app.get('/api/prices', async (request, response) => {
  const mints = String(request.query.mints ?? '').split(',').map((mint) => mint.trim()).filter(Boolean)
  if (mints.length === 0 || mints.length > 25 || mints.some((mint) => !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint))) {
    response.status(400).json({ error: 'Pass one to 25 valid Solana mints.' })
    return
  }
  response.json({ prices: await coingecko.prices(mints), attribution: 'Data by CoinGecko API' })
})

app.get('/api/fx', async (request, response) => {
  const currency = String(request.query.currency ?? '').toUpperCase()
  if (!isSupportedCurrency(currency)) {
    response.status(400).json({ error: 'Unsupported currency' })
    return
  }
  response.json({ fx: await coingecko.fx(currency), attribution: 'Data by CoinGecko API' })
})

app.get('/api/assets/:mint', async (request, response) => {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(request.params.mint)) {
    response.status(400).json({ error: 'Pass a valid Solana mint.' })
    return
  }
  response.json({ asset: await coingecko.assetInfo(request.params.mint), attribution: 'Data by CoinGecko API' })
})

app.get('/api/history/:mint', async (request, response) => {
  const since = Number(request.query.since ?? Math.floor(Date.now() / 1000) - 24 * 60 * 60)
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(request.params.mint) || !Number.isFinite(since) || since < 0) {
    response.status(400).json({ error: 'Pass a valid mint and send time.' })
    return
  }
  response.json({ points: await coingecko.history(request.params.mint, since), attribution: 'Data by CoinGecko API' })
})

app.get('/api/actions/gift/:payload', (request, response) => {
  try {
    const payload = decodePayload(request.params.payload)
    const origin = `${request.protocol}://${request.get('host')}`
    const openUrl = `${origin}/g/${request.params.payload}`
    response.set(actionHeaders).json({
      icon: `${origin}/tinsel-card.svg`,
      title: `Unwrap a $${payload.usd} ${payload.asset} gift`,
      description: payload.note ? `“${payload.note}” This preview is a Solana Action; use the original complete Tinsel link to unwrap and claim securely.` : 'This preview is a Solana Action; use the original complete Tinsel link to unwrap and claim securely.',
      label: 'Unwrap gift',
      links: {
        actions: [
          { type: 'external-link', label: 'Open the original gift link to unwrap', href: openUrl },
        ],
      },
    })
  } catch {
    response.set(actionHeaders).status(400).json({ message: 'This Tinsel gift link is malformed.' })
  }
})

app.post('/api/actions/gift/:payload', (_request, response) => {
  response.set(actionHeaders).status(400).json({
    message: 'For safety, the gift key never reaches this server. Open the full Tinsel link in a browser to unwrap and claim it.',
  })
})

app.use(express.static(clientDist, { maxAge: '1h', index: false }))

function renderIndex(origin: string): string {
  return fs.readFileSync(path.join(clientDist, 'index.html'), 'utf8')
    .replace('content="/tinsel-card.svg"', `content="${origin}/tinsel-card.svg"`)
}

app.get('*', (request, response, next) => {
  if (request.path.startsWith('/api/')) {
    next()
    return
  }
  const origin = `${request.protocol}://${request.get('host')}`
  const html = renderIndex(origin)
  const giftMatch = request.path.match(/^\/g\/([A-Za-z0-9_-]+)\/?$/)
  if (!giftMatch) {
    const appPage = request.path === '/' || request.path === '/demo' || request.path === '/me' || /^\/g\/?$/.test(request.path)
    response.status(appPage ? 200 : 404).type('html').send(html)
    return
  }
  try {
    const payload = decodePayload(giftMatch[1])
    response.type('html').send(html
      .replaceAll('Tinsel — crypto gifts anyone can unwrap', `You received a $${payload.usd} ${payload.asset} gift — Tinsel`)
      .replaceAll('Send a small gift of crypto, tokenized stock, or tokenized gold as a link on Solana.', `Tap to unwrap a $${payload.usd} ${payload.asset} gift on Solana.`))
  } catch {
    response.type('html').send(html)
  }
})

app.use((_request, response) => {
  response.status(404).json({ error: 'Not found' })
})

app.listen(port, () => {
  console.log(`Tinsel listening on http://localhost:${port}`)
})

# Tinsel

Send a small gift of crypto, a tokenized stock, or tokenized gold as a link. The receiver opens the link, taps to unwrap it, learns what they received in plain English, sees how its value moved since it was sent, and claims it on Solana mainnet.

Built for the Long Tail hackathon: CoinGecko API × Superteam, Consumer Apps track.

## How to test in 2 minutes

Live site: **deployment link is added here once the first production deploy is live**

Judge test gifts (mainnet, pre-funded; each link works like cash, so please claim only once):

- Crypto judge gift: **added after the first funded deploy**
- Tokenized stock judge gift: **added after the first funded deploy**
- Tokenized gold judge gift: **added after the first funded deploy**

What to click:

1. Open one judge gift link.
2. Tap the card to unwrap it.
3. Read the “You received” card and the price-history chart.
4. For a stock or gold gift, choose a country. Try a blocked country to see the USDC fallback path.
5. Paste a Solana receiving address or connect Phantom/Solflare, then claim. The receiver does not need SOL because the gift account pays the transaction fee and token account rent.
6. Open the Solscan transaction link shown after the claim.

To test sending instead:

1. Open the live site and connect Phantom or Solflare on Solana mainnet.
2. Pick $1–$50 and choose USDC, SOL, BONK, JUP, TSLAx, AAPLx, NVDAx, or PAXG.
3. Approve the USDC funding transaction. Tinsel uses Jupiter to swap into the chosen asset when needed.
4. Copy the generated link and open it in a fresh browser/profile.

## What Tinsel does

Tinsel makes a first crypto gift feel like opening a normal holiday card:

- no seed phrase needed before unwrapping;
- plain-English explanations, not crypto jargon;
- a festive tap-to-unwrap card with falling tinsel;
- live prices and a “since this gift was sent” chart;
- tokenized stocks and gold with a country eligibility check;
- automatic USDC fallback when the receiver is in a blocked country;
- a one-minute wallet guide for first-time receivers;
- a sender reclaim path after seven days.

## How CoinGecko API is used

CoinGecko is core to the product, not a decorative integration:

1. **Send-time prices** — the server proxies CoinGecko’s onchain token-price endpoint for Solana token mints so the sender can see live prices and an estimated token amount before funding a gift.
2. **Unwrap-time prices** — the same endpoint is used when a receiver opens a gift, so the “current value” is fresh.
3. **Price history** — the server uses CoinGecko’s Solana onchain OHLCV endpoint to build the “how its value moved since it was sent” chart.
4. **Asset information and logos** — the server uses CoinGecko’s token-data endpoint for token name, symbol, decimals, price, and image metadata where available.
5. **Attribution** — every price surface includes “Data by CoinGecko API”.

The browser never calls CoinGecko directly. It calls Tinsel’s server endpoints:

- `GET /api/prices?mints=...`
- `GET /api/assets/:mint`
- `GET /api/history/:mint?since=...`

The server reads `COINGECKO_API_KEY` from environment variables and sends it in the correct CoinGecko authentication header. The key is never shipped to the browser. Without a key, local development falls back to a small static price table so tests and offline development still run; production should always configure the real key.

## How Solana is used

Tinsel is a real Solana mainnet app:

- **Wallet connection and signing** use the Solana wallet adapter with Wallet Standard wallets such as Phantom and Solflare.
- **USDC payment** — the sender signs a mainnet transaction that funds a new one-gift account with USDC and enough SOL for network fees/rent.
- **Jupiter swap** — for non-USDC gifts, Tinsel uses Jupiter Swap API v1 to swap the gifted USDC into the chosen asset. The temporary gift key signs the swap locally in the browser.
- **SPL and Token-2022 transfers** — USDC, BONK, and JUP use the SPL Token program; xStocks and Solana PAXG use Token-2022. Claims create the receiver’s associated token account when needed and sweep the full token balance.
- **SOL gifts** — SOL is priced and swapped through wrapped SOL, with Jupiter’s SOL wrapping/unwrapping support.
- **Receiver pays nothing** — the gift keypair is the fee payer and funds the receiver token account rent.
- **Secret stays client-side** — each gift has its own new keypair. The secret key is encoded only in the URL fragment after `#`. Fragments are not sent in normal HTTP requests, so the Tinsel server never receives or stores the key.
- **Claiming** — the browser uses the fragment key locally to sign a sweep transaction to the receiver’s wallet or pasted address.
- **Reclaiming** — the sender can open the complete link with the sender wallet connected and reclaim an unclaimed gift after seven days.
- **Blink** — `/actions.json` maps `/g/*` gift pages to `/api/actions/gift/*`. The Action returns unwrap metadata and a safe deep link. It deliberately does not ask the server to sign a claim transaction, because the gift key must remain only in the receiver’s URL fragment.

### Official asset mints

Tinsel uses issuer/official mint addresses only:

| Asset | Mint | Program |
| --- | --- | --- |
| USDC | `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` | SPL Token |
| SOL/wSOL | `So11111111111111111111111111111111111111112` | native/wrapped |
| BONK | `DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263` | SPL Token |
| JUP | `JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN` | SPL Token |
| TSLAx | `XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB` | Token-2022 |
| AAPLx | `XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp` | Token-2022 |
| NVDAx | `Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh` | Token-2022 |
| PAXG | `5GgRAEmv8ZxF2PR5hY72Qs5x1bnQ6UK2RbTPoqJ3wSwW` | Token-2022 |

## Country check and USDC fallback

Before claiming a stock or gold gift, the receiver chooses their country.

- xStocks are not offered to people in the US, UK, Canada, or Australia.
- PAXG gifts are not offered to EU residents.

If the receiver is in a blocked country, Tinsel uses Jupiter to swap the gift back into USDC before sweeping it. The receiver gets the same gift value in USDC rather than the restricted asset. This logic is pure and unit-tested in `tests/gift-logic.test.ts`.

This is a lightweight hackathon compliance control, not legal advice or a complete sanctions/KYC system.

## Setup

Requirements: Node.js 22+ and npm.

```bash
npm install
cp .env.example .env
# optionally edit .env for local development
npm test
npm run build
npm start
```

Open `http://localhost:8787`.

For development with hot reload:

```bash
npm run dev
```

The Vite client runs on port 5173 and proxies `/api` to the Express server on port 8787.

`npm install`, `npm test`, and `npm run build` work on a fresh clone without secrets. `COINGECKO_API_KEY` is required for real production market data.

## Environment variables

See `.env.example`. Never commit real API keys, wallet keys, or secret key material. The only intentional exception in normal operation is a gift’s single-use key inside a share URL fragment; even that is treated like cash and is never sent to the server.

## Render deployment

`render.yaml` defines a Node web service:

- build: `npm install && npm run build`
- start: `npm start`
- health check: `/api/health`

Set `COINGECKO_API_KEY` in the Render dashboard. For paid CoinGecko Pro keys, set `COINGECKO_API_BASE=https://pro-api.coingecko.com/api/v3`; for demo keys, use the default demo base URL.

## Tests

```bash
npm test
```

The test suite covers:

- gift-link encoding and keeping the secret in the fragment;
- send amount validation;
- stock country blocking for the US, UK, Canada, and Australia;
- PAXG EU blocking;
- the USDC fallback decision;
- claim timing;
- seven-day reclaim timing;
- no reclaim for an already empty/claimed gift.

## Screenshots

![Send flow](docs/screenshots/send-flow.jpg)
![Tap to unwrap](docs/screenshots/tap-to-unwrap.jpg)
![Claim flow](docs/screenshots/claim-flow.jpg)

## Security notes

- A complete Tinsel link works like cash. Anyone with it can move the gift.
- The secret key is never sent as a normal HTTP request parameter because it is in the URL fragment.
- Do not paste a complete gift link into public channels unless you intend the public to claim it.
- xStock mint addresses are hard-coded from issuer/public registry sources to avoid lookalike tickers.
- The app does not custody sender or receiver wallet keys.
- The server has no database of gift secrets.

## Hackathon scope and known v1 limits

- The Blink intentionally deep-links to secure unwrapping rather than asking the server to sign claims; putting the key server-side would break the security model.
- Country eligibility is self-confirmed by the receiver.
- Group gifts and thank-you replies are deliberately left for v2.
- Jupiter routing depends on live mainnet liquidity for the selected asset.

# Tinsel

**Made for people new to crypto.**

Send a small gift of crypto, a tokenized stock, or tokenized gold as a link. The receiver opens the link, taps to unwrap it, learns what they received in plain English, sees how its value moved since it was sent, and claims it on Solana mainnet.

Built for the Long Tail hackathon: CoinGecko API × Superteam, Consumer Apps track.

## How to test in 2 minutes

Live site: https://tinsel.onrender.com  
**Start here — no wallet or money needed:** https://tinsel.onrender.com/demo
Demo video (2:31): https://youtube.com/shorts/wRRUTNiz-XM  
Real mainnet gift, proof on Solscan: a $2 Apple stock (AAPLx) gift claimed and moved to the receiver's own wallet on 2026-12-04, https://solscan.io/tx/2XZmUzP4hGeVyJC2zZhhvBzrUGibqDnBf17367hiCiLtFtdsQ9jEs48TCND11HzUcQdu1momMAuuXtdp9c7AxZJ9

What to click:

1. Open the sample gift link above.
2. Tap the card to unwrap the pretend $5 Apple stock gift.
3. Read the “You received” card and the real CoinGecko price-history chart.
4. Click “See what claiming does”; it shows the Google/email receiver flow without touching a wallet, keys, funds, or the blockchain.

To test a real send after the demo:

1. Open the live home page. In **Home**, tap **Connect wallet** and choose any detected Solana wallet from the bottom sheet. You need a few USDC; receivers need nothing before unwrapping.
2. Open the **Send** tab, pick $1–$50, and choose USDC, SOL, BONK, JUP, TSLAx, AAPLx, NVDAx, or PAXG from the grouped gift dropdown.
3. Choose a card design, optional recipient name, and note, then tap **Create $X gift**. Approve the funding transaction; the progress sheet shows funding, swapping, and link-ready states.
4. Copy or share the generated link from the bottom sheet, then open it in a fresh browser/profile.
5. Tap the card to unwrap it, choose a country for stock/gold, then claim with Google or an email code. Tinsel creates a Solana embedded wallet through Privy and covers the network costs. “I already have a wallet” remains available for Phantom, Solflare, or a pasted address.
6. Open the **My gifts** tab (or `/me`) with the same Google/email sign-in to see received gifts, current values, and movement since receipt.
7. Open the **Sent** tab in the sending browser to copy or share links again and check whether they are waiting or claimed.
8. Optional: use “Move to Phantom” to export the embedded wallet key into Phantom.

## What Tinsel does

Tinsel makes a first crypto gift feel like opening a normal holiday card:

- no crypto setup needed before unwrapping;
- plain-English explanations, not crypto jargon;
- a festive tap-to-unwrap card with falling tinsel;
- live prices and a “since this gift was sent” chart;
- tokenized stocks and gold with a country eligibility check;
- automatic USDC fallback when the receiver is in a blocked country;
- receiver sign-in with Google or email and automatic Solana embedded wallets through Privy;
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

The server reads `COINGECKO_API_KEY` from environment variables and sends it in the correct CoinGecko authentication header. The key is never shipped to the browser. Without a key, local development uses a best-effort Jupiter-priced fallback so tests and offline development still run; production should always configure the real CoinGecko key.

## How Solana is used

Tinsel is a real Solana mainnet app:

- **Sender wallet connection and signing** use the Solana wallet adapter with any detected Wallet Standard wallet, including wallets such as Phantom and Solflare.
- **Receiver embedded wallets** are created by Privy after Google or email sign-in with `createOnLogin: users-without-wallets`. Receivers do not need a wallet app, SOL, or crypto before claiming.
- **Claim metadata** is written in a Solana memo instruction (public, non-secret gift details only) so `/me` can find gifts received by the embedded wallet and show asset, note, sender, value now, and movement since received.
- **USDC payment** — the sender signs a mainnet transaction that funds a new one-gift account with USDC and enough SOL for network fees/rent.
- **Jupiter swap** — for non-USDC gifts, Tinsel uses Jupiter Swap API v1 to swap the gifted USDC into the chosen asset. The temporary gift key signs the swap locally in the browser.
- **SPL and Token-2022 transfers** — USDC, BONK, and JUP use the SPL Token program; xStocks and Solana PAXG use Token-2022. Claims create the receiver’s associated token account when needed and sweep the full token balance.
- **SOL gifts** — SOL is priced and swapped through wrapped SOL, with Jupiter’s SOL wrapping/unwrapping support.
- **Receiver pays nothing** — the gift keypair is the fee payer and funds the receiver token account rent.
- **Short private links** — each gift has its own new keypair. The gift details are encrypted with that key and stored in a Solana memo, so the shared link can stay short. The secret key is encoded only in the URL fragment after `#`; fragments are not sent in normal HTTP requests, so the Tinsel server never receives or stores the key.
- **Claiming** — the browser uses the fragment key locally to sign a sweep transaction to the receiver’s Privy embedded wallet, connected wallet, or pasted address.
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

`npm install`, `npm test`, and `npm run build` work on a fresh clone without secrets. `COINGECKO_API_KEY` is required for real production market data; `VITE_PRIVY_APP_ID` enables receiver sign-in/embedded wallets but is client-safe rather than secret.

## Environment variables

See `.env.example`. Never commit real API keys, wallet keys, or secret key material. The only intentional exception in normal operation is a gift’s single-use key inside a share URL fragment; even that is treated like cash and is never sent to the server.

## Render deployment

`render.yaml` defines a Node web service:

- build: `npm install --include=dev && npm run build`
- start: `npm start`
- health check: `/api/health`

Set `COINGECKO_API_KEY` and `VITE_PRIVY_APP_ID` in the Render dashboard. In the Privy dashboard, enable Google and email login plus Solana embedded wallets, then add the Render site URL (and `http://localhost:8787` for local testing) to the allowed origins. This deployment uses `COINGECKO_API_BASE=https://pro-api.coingecko.com/api/v3` for an Analyst/Pro key; the server can also retry Pro keys automatically if the demo base is configured.

## Tests

```bash
npm test
```

The test suite covers:

- legacy and short gift-link encoding, encrypted metadata round-trips, and keeping the secret in the fragment;
- send amount validation;
- stock country blocking for the US, UK, Canada, and Australia;
- PAXG EU blocking;
- the USDC fallback decision;
- claim timing;
- seven-day reclaim timing;
- no reclaim for an already empty/claimed gift.

## Screenshots

![Mobile Home tab with wallet panel](docs/screenshots/home-phone.jpg)
![Opened sample gift with real CoinGecko chart](docs/screenshots/demo-open-phone.jpg)
![Sample claim choices in a bottom sheet](docs/screenshots/claim-phone.jpg)
![My gifts sign-in on a phone](docs/screenshots/my-gifts-phone.jpg)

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
- Group gifts and thank-you replies are deliberately left for a later version.
- Jupiter routing depends on live mainnet liquidity for the selected asset.

# Tinsel

**Made for people new to crypto.**

Send a small gift of crypto, a tokenized stock, or tokenized gold as a link. The receiver opens the link, taps to unwrap it, learns what they received in plain English, sees how its value moved since it was sent, and claims it on Solana mainnet.

Built for the Long Tail hackathon: CoinGecko API × Superteam, Consumer Apps track.

## How to test in 2 minutes

- **Live site:** https://tinsel.onrender.com
- **Demo video (2:31):** https://youtube.com/shorts/wRRUTNiz-XM
- **Real mainnet gift, on Solscan:** a $2 Apple stock (AAPLx) gift, claimed and moved to the receiver's own wallet on 2026-12-04: https://solscan.io/tx/2XZmUzP4hGeVyJC2zZhhvBzrUGibqDnBf17367hiCiLtFtdsQ9jEs48TCND11HzUcQdu1momMAuuXtdp9c7AxZJ9

**Send a gift** (needs a Solana wallet with a few USDC):

1. Open the live site, tap **Connect wallet** and pick Phantom, Solflare, or any detected Solana wallet.
2. In **Send**, choose $1 to $50 and an asset: USDC, SOL, BONK, JUP, eight xStocks (TSLAx, AAPLx, NVDAx, SPYx, MSFTx, GOOGLx, AMZNx, METAx), or PAXG. The picker groups them as Crypto, Stocks, and Gold.
3. Pick a card, add a name and a note, tap **Create gift**, and approve. Tinsel funds the gift, swaps into the asset, and gives you one link.

**Receive it** (needs nothing):

4. Open the link in another browser and tap the card to unwrap it.
5. For stock or gold, choose your country. Then **Claim with Google** or an email code. Tinsel creates a Solana wallet for you and pays the network fees. Already have a wallet? Use **I already have a wallet**.
6. Open **My gifts** (`/me`) to see what you hold and its value now. **Move everything** sends it all to any Solana address. If the wallet holds many assets, Tinsel safely batches the withdrawal into several size-limited Solana transactions and shows progress such as “Moving 1 of 3”; the exact remaining SOL sweep is in the final transaction.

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
5. **Local currency** — the server reads CoinGecko’s `/exchange_rates` (cached 5 minutes) so a receiver sees their gift in their own money, such as naira, with the dollar value underneath. The starting currency comes from the phone’s time zone and language; the receiver can change it under the chart.
6. **Attribution** — every price surface includes “Data by CoinGecko API”.

The browser never calls CoinGecko directly. It calls Tinsel’s server endpoints:

- `GET /api/prices?mints=...`
- `GET /api/assets/:mint`
- `GET /api/history/:mint?since=...`
- `GET /api/fx?currency=NGN`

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
| SPYx | `XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W` | Token-2022 |
| MSFTx | `XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX` | Token-2022 |
| GOOGLx | `XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN` | Token-2022 |
| AMZNx | `Xs3eBt7uRfJX8QUs4suhyU8p2M6DoUDrJyWBa8LLZsg` | Token-2022 |
| METAx | `Xsa62P5mvPszXL1krVUnU5ar38bBSVcWAB6fmPCo5Zu` | Token-2022 |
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

Set `COINGECKO_API_KEY` and `VITE_PRIVY_APP_ID` in the Render dashboard. In the Privy dashboard, enable Google and email login plus Solana embedded wallets, then add the Render site URL (and `http://localhost:8787` for local testing) to the allowed origins. This deployment uses `COINGECKO_API_BASE=https://pro-api.coingecko.com/api/v3` for an Analyst/Pro key; the server also retries Pro keys automatically if the free base URL is configured.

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

![Send form on a phone](docs/screenshots/send-form-phone.jpg)
![A real gift, wrapped](docs/screenshots/gift-wrapped-phone.jpg)
![A real gift, unwrapped: $2 of Apple stock](docs/screenshots/gift-received-phone.jpg)
![My gifts on a phone](docs/screenshots/my-gifts-phone.jpg)
![The sample gift shown in naira, with the dollar value underneath](docs/screenshots/gift-sample-naira.jpg)

## Security notes

- A complete Tinsel link works like cash. Anyone with it can move the gift.
- The secret key is never sent as a normal HTTP request parameter because it is in the URL fragment.
- Do not paste a complete gift link into public channels unless you intend the public to claim it.
- xStock mint addresses are hard-coded from issuer/public registry sources to avoid lookalike tickers.
- The app does not custody sender or receiver wallet keys.
- The server has no database of gift secrets.
- Dependency audit (2026-12-07): `npm audit` shows 0 critical and 0 high. `package.json` overrides pin patched versions: `ws` 8.23.1+, `zod` 4.6.7+, and `bigint-buffer` replaced by the patched `@trufflesuite/bigint-buffer` 1.1.10. Test runner upgraded to Vitest 5. Remaining moderate items are inside wallet SDKs.

## Hackathon scope and known v1 limits

- Added 2026-12-12: gift values in the receiver’s own currency (USD, NGN, EUR, GBP, CAD, AUD, INR, PHP, MYR, ZAR) from CoinGecko exchange rates, on the unwrap page, the sample gift, the price chart, and My gifts. If the rate can’t be loaded, Tinsel shows dollars.

- The Blink intentionally deep-links to secure unwrapping rather than asking the server to sign claims; putting the key server-side would break the security model.
- Country eligibility is self-confirmed by the receiver.
- Group gifts and thank-you replies are deliberately left for a later version.
- Jupiter routing depends on live mainnet liquidity for the selected asset.

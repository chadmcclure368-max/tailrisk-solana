# TailRisk Pro — Solana Long-Tail Execution Router, CLMM LP Planner & Wallet VaR Desk

> **Live App (Zero API Key Required — 100% Real-Time Solana + CoinGecko Data):**  
> **https://chadmcclure368-max.github.io/tailrisk-solana/**
>
> Built from scratch during **December 1–15, 2026** for **Long Tail: A CoinGecko API Hackathon on Solana** (**Track: Trading & Financial Markets with CoinGecko Data**).  
> **Data powered by [CoinGecko API](https://www.coingecko.com/en/api) & [GeckoTerminal](https://www.geckoterminal.com/).**

---

## Why TailRisk Pro Exists

Trading and providing liquidity in Solana's **long-tail DEX ecosystem** (thousands of tokens fragmented across Raydium, Raydium CLMM, Orca Whirlpool, Meteora DLMM, and PumpSwap) breaks every assumption of standard spot price charts:

1. **Fragmented Liquidity & Hidden Slippage:** Sending a `$15,000` order into a single pool can cost `350+ bps` in price impact and invite Solana sandwich extraction — whereas KKT depth-weighted splitting across 5 live venues cuts execution cost by `100–200 bps`.
2. **Concentrated LP Traps:** High headline APRs on Raydium CLMM / Orca / Meteora hide rapid out-of-range exits and asymmetric Impermanent Loss when long-tail annualized volatility exceeds `100%+`.
3. **Opaque Wallet & Token Hazard:** Traders rarely verify on-chain Solana `mintAuthority` / `freezeAuthority`, top-10 concentration, or portfolio liquidation slippage before sizing up.

**TailRisk Pro** puts all four quantitative risk desks in one live Solana terminal — **every number mathematically verified, zero mocked prices, zero hardcoded pools.**

---

## Live Screenshots (1440×900 Verified Production Capture)

### 1. Long-Tail Multi-Pool Execution Router, Live OHLCV & Solana On-Chain Rug Audit
![Execution & Rug-Risk Router](docs/screenshots/01-execution-desk.png)

### 2. Solana CLMM Concentrated Liquidity Planner & Real 72h Historical OHLCV Replay
![Solana CLMM LP Planner](docs/screenshots/02-clmm-planner.png)

### 3. Live Solana Mainnet Wallet Portfolio, Daily 95% VaR/CVaR & Market Crash Stress Desk
![Live Solana Wallet VaR Desk](docs/screenshots/03-wallet-var-desk.png)

### 4. Deterministic Zero-Lookahead Long-Tail Strategy Backtester & Underwater Drawdown Tear Sheet
![Long-Tail OHLCV Backtest Lab](docs/screenshots/04-backtest-lab.png)

---

## How CoinGecko API Is Used

CoinGecko API & CoinGecko Onchain DEX API (GeckoTerminal v2) drive **every single module** in TailRisk Pro (with built-in TTL caching and an optional in-memory **Demo / Analyst / Pro API Key** drawer supporting `x-cg-demo-api-key` and `x-cg-pro-api-key` on `pro-api.coingecko.com`):

| Module | CoinGecko / GeckoTerminal Endpoint | Role in Product |
|---|---|---|
| Ecosystem Ribbon | `GET /api/v3/coins/markets?vs_currency=usd&category=solana-ecosystem&sparkline=true` | Live Solana sector momentum (`1h`, `24h`, `7d`) & market caps |
| Long-Tail Screener | `GET /api/v2/networks/solana/{trending_pools, new_pools, pools?sort=h24_volume_usd_desc}` | Real-time pool discovery across Raydium, Orca, Meteora & PumpSwap |
| Multi-Venue Router | `GET /api/v2/networks/solana/tokens/{mint}/pools?include=base_token,dex` | Discovers all active DEX pools for ANY pasted Solana mint to compute KKT optimal multi-pool split & bps savings |
| Candlestick & Backtest | `GET /api/v2/networks/solana/pools/{pool}/ohlcv/hour?aggregate=1&limit=120` | Feeds real hourly OHLCV into Candlestick + 14-EMA charts, realized volatility $\sigma$, 72h CLMM LP replay & deterministic backtester |
| Live Swap Tape | `GET /api/v2/networks/solana/pools/{pool}/trades` | Streams recent on-chain Solana swaps with Solscan TX links |
| Wallet VaR Desk | `GET /api/v2/networks/solana/tokens/multi/{mints}` | Batch-prices every SPL token held in a live Solana wallet with DEX reserve depth for liquidation slippage |
| Wallet risk history | CoinGecko `/coins/markets` 7-day hourly sparkline | Estimates daily volatility and SOL beta from paired hourly log returns when a mapped asset and SOL history are available; otherwise labels the existing tracked proxy. VaR remains parametric and volatile-token correlation remains a conservative fixed assumption. |

---

## How Solana Is Used

1. **Direct Solana Mainnet RPC (`@solana/web3.js` + `@solana/spl-token`):**
   - `getSlot` — live Mainnet slot telemetry in the top bar.
   - `getParsedAccountInfo(mint)` — verifies live on-chain `mintAuthority`, `freezeAuthority`, `decimals`, and `supply` for any audited token.
   - `getBalanceAndContext` + `getMultipleParsedAccounts` on deterministic Associated Token Account (ATA) PDAs (`getAssociatedTokenAddressSync`) — reads real Mainnet SOL + 16 major Solana SPL assets + arbitrary custom mints for ANY wallet address.
2. **Browser Wallet Connect & Safe Execution:**
   - Supports one-click **Phantom / Solflare** connection (`window.solana` / `window.solflare`) or pasting any Solana Mainnet address.
   - Generates slippage-capped **Jupiter Swap** execution links (`https://jup.ag/swap/USDC-{mint}`) calibrated directly from the Multi-Venue Slippage Router.
3. **Zero-Dependency CLI / Agent Bridge (`mcp/tailrisk-mcp-bridge.mjs`):**
   - Lets AI agents or trading bots run live multi-pool slippage + Solana RPC authority audits from any terminal:
     ```bash
     node mcp/tailrisk-mcp-bridge.mjs JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN 25000
     ```

---

## Mathematical Verification ("Are the numbers right, and is the risk handled?")

All core quantitative formulas in [`src/lib/riskMath.ts`](src/lib/riskMath.ts) are verified by deterministic unit tests (`npm test`):
- **Multi-Pool KKT Optimal Split:** Equalizes marginal price impact across Raydium, Orca, Meteora & PumpSwap pools; proven strictly lower cost than single-pool execution.
- **Exact CLMM Concentrated Liquidity Math:** Closed-form Uniswap v3 / Raydium CLMM valuation $V_{\text{LP}}(P)$ inside and outside $[P_a, P_b]$, exact capital efficiency multiplier $M = L / L_{\text{full}}$, and Brownian reflection-principle barrier exit probability $P(\text{exit } [P_a, P_b] \text{ within } T)$.
- **Zero-Lookahead Backtester:** Causal signal evaluation at bar $t$ close, intrabar stop-loss enforcement on `bar.low`, realistic DEX fee + slippage bps per side, annualized Sharpe/Sortino, Profit Factor, and underwater drawdown.
- **Portfolio Risk Engine:** Parametric daily 95%/99% VaR, Gaussian CVaR (Expected Shortfall), Herfindahl-Hirschman Index (HHI), pool-depth exit slippage, and beta-adjusted SOL crash stress simulator.

---

## Local Setup

```bash
git clone https://github.com/chadmcclure368-max/tailrisk-solana.git
cd tailrisk-solana
cp .env.example .env          # Optional: add VITE_COINGECKO_API_KEY (works without any key!)
npm install --legacy-peer-deps
npm test                      # Verify all 5 quantitative risk & CLMM invariants
npm run build                 # Strict TypeScript check + Vite production bundle
npm run dev                   # Launch local dev server
```

## Attribution & License

Market data and Solana on-chain DEX analytics are powered by **CoinGecko API** and **GeckoTerminal**. Released under the MIT License.

# TailRisk Pro — CoinGecko "Long Tail" Hackathon Submission Packet

**Track:** `Long Tail: Trading & Financial Markets with Coingecko Data`  
**Submission URL:** https://superteam.fun/earn/listing/long-tail-trading-and-financial-markets-with-coingecko-data  
**Prize Pool:** `$6,250 USDC` (1st `$3,000`, 2nd `$2,000`, 3rd `$1,250`) + `$21,060` in CoinGecko API Plans  
**Deadline:** December 15, 2026 · 23:59 UTC (Winners Announced Dec 22, 2026)  
**Direct Solana USDC Payout Wallet:** `DPNfcsBGb9T8GYZ3VQ66W5gQHnb5REGdTKzyXj5Uycwq`

---

## Copy-Paste Fields for Superteam Earn Submission

- **Project Name:** `TailRisk Pro — Solana Long-Tail Execution, CLMM LP Planner & Wallet VaR Desk`
- **Live Demo URL:** `https://chadmcclure368-max.github.io/tailrisk-solana/`
- **Public GitHub Repo:** `https://github.com/chadmcclure368-max/tailrisk-solana`
- **Demo Video:** Upload `tailrisk_demo.webm` (auto-recorded 1440×900 HD walkthrough artifact from GitHub Actions) to Loom or YouTube Unlisted and paste the public link.

### Short Pitch (Copy-Paste Ready)
> **TailRisk Pro** is an institutional-grade Solana long-tail execution, CLMM LP planning, wallet VaR stress-testing, and zero-lookahead OHLCV backtesting terminal powered by **CoinGecko API & GeckoTerminal Onchain DEX Data** + live **Solana Mainnet RPC**.
>
> Built directly for the Trading & Financial Markets lens (*"are the numbers right, and is the risk handled?"*):
> 1. **Multi-Venue Slippage & Optimal Split Router:** Pulls all live Raydium, Orca, Meteora & PumpSwap pools for any Solana SPL mint, computes exact KKT depth-weighted splitting (e.g., saving `140+ bps` on a `$25K` JUP order vs single-pool routing), recommends MEV-safe max slippage, and verifies live Solana Mainnet `mintAuthority`/`freezeAuthority` + GoPlus/RugCheck concentration before routing safely to Jupiter.
> 2. **Solana CLMM LP Planner:** Exact concentrated liquidity math (capital efficiency, concentrated Impermanent Loss curve, Brownian barrier out-of-range probability) + **real 72-hour historical OHLCV LP replay** showing actual fees earned net of realized IL vs HODL.
> 3. **Live Solana Mainnet Wallet VaR & Crash Stress Desk:** Connect Phantom/Solflare or paste ANY Solana address -> live Solana RPC balances priced via CoinGecko multi-token API -> Daily 95% VaR & CVaR, HHI concentration, instant exit slippage, and interactive SOL crash stress simulator.
> 4. **Zero-Lookahead OHLCV Backtest Lab:** Deterministic replay on 120h real CoinGecko candles across 3 causal strategies with intrabar stop-loss, realistic DEX fee/slippage drag, Sharpe/Sortino/MaxDD tear sheet, plus a zero-dep CLI/MCP bridge (`mcp/tailrisk-mcp-bridge.mjs`).

---

## 2-Minute Demo Video Voiceover Script (Optional Narration for Loom/YouTube)

- **0:00–0:25 (Execution & Rug-Risk Router):** Open `https://chadmcclure368-max.github.io/tailrisk-solana/`. Show live Solana Mainnet slot + CoinGecko Solana Ecosystem ribbon. Click `JUP` (or paste any Solana mint). Point out the live 72h GeckoTerminal Candlestick + 14-EMA chart, then drag the Order Size slider to `$25,000` — show how KKT Multi-Pool Optimal Splitting across Meteora & Orca cuts execution cost by `140+ bps` vs single-pool routing, alongside live Solana RPC `mintAuthority = null` / `freezeAuthority = null` verification and live on-chain swap tape.
- **0:25–0:55 (Solana CLMM LP Planner):** Click Tab 2. Adjust the Price Range slider (`±18%` → `±10%`). Show Capital Efficiency jumping, the Brownian barrier out-of-range probability rising, the exact Concentrated IL curve, and the **Live 72h Historical OHLCV Replay** comparing LP + Fees vs HODL on real pool candles.
- **0:55–1:25 (Live Solana Wallet VaR & Stress Desk):** Click Tab 3. Show a live Solana Mainnet wallet scanned directly via Solana RPC + priced via CoinGecko multi-token API — displaying Live NAV, Daily 95% VaR & CVaR, HHI Concentration, Instant Exit Slippage, and drag the **SOL Crash Stress Slider** from `-20%` to `-50%` to see per-asset beta-adjusted drawdown live.
- **1:25–1:55 (Zero-Lookahead Backtest Lab & Attribution):** Click Tab 4. Switch strategies (`7/21 EMA Trend` / `Bollinger Mean-Reversion`), adjust stop-loss & DEX slippage bps, inspect the Equity + Underwater Drawdown chart and executed Trade Ledger. Close on the CoinGecko API attribution footer & optional Pro/Demo API Key switcher.

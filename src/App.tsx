import React, { useCallback, useEffect, useState } from "react";
import type { OhlcvCandle } from "./lib/riskMath";
import {
  fetchPoolOhlcv,
  fetchSolanaEcosystemCoins,
  fetchSolanaPools,
  fetchTokenPools,
  getApiCallStats,
  getCoinGeckoConfig,
  setCoinGeckoConfig,
  type CgApiTier,
  type PoolFeedMode,
  type SolanaEcoCoin,
  type SolanaPoolItem,
} from "./lib/coingecko";
import { fetchSolanaSlot } from "./lib/solanaRpc";
import { ExecutionDesk, type PaperOrder } from "./components/ExecutionDesk";
import { ClmmPlanner } from "./components/ClmmPlanner";
import { WalletRiskDesk } from "./components/WalletRiskDesk";
import { BacktestLab } from "./components/BacktestLab";

type TabId = "execution" | "clmm" | "wallet" | "backtest";

export default function App() {
  const [tab, setTab] = useState<TabId>("execution");
  const [feedMode, setFeedMode] = useState<PoolFeedMode>("trending");
  const [pools, setPools] = useState<SolanaPoolItem[]>([]);
  const [selectedPool, setSelectedPool] = useState<SolanaPoolItem | null>(null);
  const [candles, setCandles] = useState<OhlcvCandle[]>([]);
  const [candlesLoading, setCandlesLoading] = useState<boolean>(false);
  const [ecoCoins, setEcoCoins] = useState<SolanaEcoCoin[]>([]);
  const [solanaSlot, setSolanaSlot] = useState<number | null>(null);
  const [paperOrders, setPaperOrders] = useState<PaperOrder[]>([]);
  const [showApiModal, setShowApiModal] = useState<boolean>(false);
  const [apiKeyInput, setApiKeyInput] = useState<string>(getCoinGeckoConfig().apiKey);
  const [apiTierInput, setApiTierInput] = useState<CgApiTier>(getCoinGeckoConfig().tier);

  // 1. Live Solana Mainnet Slot + CoinGecko Solana Ecosystem Ribbon
  useEffect(() => {
    fetchSolanaSlot().then(setSolanaSlot);
    fetchSolanaEcosystemCoins()
      .then(setEcoCoins)
      .catch(() => setEcoCoins([]));
  }, []);

  // 2. Load Solana DEX Pools (Trending / Top Vol / New Launches) from CoinGecko Onchain API
  const loadPools = useCallback(async (mode: PoolFeedMode) => {
    try {
      const list = await fetchSolanaPools(mode);
      setPools(list);
      setSelectedPool((prev) => {
        if (prev && list.some((p) => p.poolAddress === prev.poolAddress)) return prev;
        // Prefer deepest pool with >$15k liquidity as initial selection
        const good = list.find((p) => p.reserveUsd >= 15_000) || list[0] || null;
        return good;
      });
    } catch (e) {
      console.error("CoinGecko Onchain pool fetch failed:", e);
    }
  }, []);

  useEffect(() => {
    loadPools(feedMode);
  }, [feedMode, loadPools]);

  // 3. Load 100h OHLCV candles whenever selectedPool changes (with CoinGecko v3 OHLC fallback)
  useEffect(() => {
    if (!selectedPool) return;
    let cancelled = false;
    setCandlesLoading(true);
    fetchPoolOhlcv(selectedPool.poolAddress, 100, selectedPool.coingeckoCoinId)
      .then((c) => {
        if (!cancelled) setCandles(c);
      })
      .catch(() => {
        if (!cancelled) setCandles([]);
      })
      .finally(() => {
        if (!cancelled) setCandlesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedPool?.poolAddress, selectedPool?.coingeckoCoinId]);

  const handleLookupMint = async (mint: string) => {
    const { pools: found } = await fetchTokenPools(mint);
    if (found.length === 0) {
      throw new Error("No active Solana DEX pools found on CoinGecko Onchain API for that mint.");
    }
    const best = found.sort((a, b) => b.reserveUsd - a.reserveUsd)[0];
    setSelectedPool(best);
    setPools((prev) => [best, ...prev.filter((p) => p.poolAddress !== best.poolAddress)].slice(0, 25));
  };

  const applyApiSettings = () => {
    setCoinGeckoConfig({ apiKey: apiKeyInput, tier: apiTierInput });
    setShowApiModal(false);
    fetchSolanaEcosystemCoins().then(setEcoCoins).catch(() => {});
  };

  const stats = getApiCallStats();

  return (
    <div className="shell">
      {/* Top Bar */}
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">TR</div>
          <div>
            <h1>TailRisk Pro · Solana Long-Tail Execution &amp; Risk Desk</h1>
            <div className="brand-sub">
              Multi-Venue Slippage Router · Raydium/Orca/Meteora CLMM LP Planner · Live Solana Wallet VaR &amp; OHLCV Backtester
            </div>
          </div>
        </div>

        <div className="status-bar">
          <div className="pill">
            <span className="dot" />
            <span className="mono">
              Solana Mainnet {solanaSlot ? `Slot ${solanaSlot.toLocaleString()}` : "Live"}
            </span>
          </div>
          <div className="pill">
            <span className="dot gecko" />
            <span className="mono">
              CoinGecko API ({getCoinGeckoConfig().tier.toUpperCase()})
            </span>
          </div>
          <button className="btn sm" onClick={() => setShowApiModal((v) => !v)}>
            API Key Settings
          </button>
        </div>
      </header>

      {/* Optional CoinGecko Demo/Pro API Key Drawer (In-Memory Only) */}
      {showApiModal && (
        <div className="card" style={{ marginBottom: 14, borderColor: "rgba(141,198,71,0.45)" }}>
          <div className="card-header" style={{ marginBottom: 8 }}>
            <div>
              <div className="card-title">CoinGecko API Tier Configuration (Optional — Session Memory Only)</div>
              <div className="card-sub">
                Works live with zero key via Public v3 + GeckoTerminal Onchain v2. Paste a Demo or Analyst/Pro key for 500 RPM throughput. Keys never leave your browser.
              </div>
            </div>
            <button className="btn sm" onClick={() => setShowApiModal(false)}>Close</button>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "180px 1fr auto", gap: 10, alignItems: "end" }}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label>Plan Tier</label>
              <select className="select" value={apiTierInput} onChange={(e) => setApiTierInput(e.target.value as CgApiTier)}>
                <option value="public">Public (No Key)</option>
                <option value="demo">Demo Key (x-cg-demo-api-key)</option>
                <option value="pro">Analyst / Pro (pro-api.coingecko.com)</option>
              </select>
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label>API Key (Never stored to disk)</label>
              <input
                className="input"
                type="password"
                placeholder="CG-..."
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
              />
            </div>
            <button className="btn primary" onClick={applyApiSettings}>Apply</button>
          </div>
        </div>
      )}

      {/* Live CoinGecko Solana Ecosystem Market Ribbon */}
      {ecoCoins.length > 0 && (
        <section className="eco-strip">
          {ecoCoins.slice(0, 12).map((c) => (
            <div className="eco-chip" key={c.id}>
              <strong>{c.symbol}</strong>
              <span className="mono">${c.priceUsd >= 1 ? c.priceUsd.toFixed(2) : c.priceUsd.toPrecision(3)}</span>
              <span className={`mono ${c.change24hPct >= 0 ? "pos" : "neg"}`}>
                {c.change24hPct >= 0 ? "+" : ""}
                {c.change24hPct.toFixed(1)}%
              </span>
            </div>
          ))}
        </section>
      )}

      {/* Navigation Tabs */}
      <nav className="tabs">
        <button className={`tab-btn ${tab === "execution" ? "active" : ""}`} onClick={() => setTab("execution")}>
          1. Execution &amp; Rug-Risk Router
        </button>
        <button className={`tab-btn ${tab === "clmm" ? "active" : ""}`} onClick={() => setTab("clmm")}>
          2. Solana CLMM LP Planner
        </button>
        <button className={`tab-btn ${tab === "wallet" ? "active" : ""}`} onClick={() => setTab("wallet")}>
          3. Live Solana Wallet VaR &amp; Stress Desk
        </button>
        <button className={`tab-btn ${tab === "backtest" ? "active" : ""}`} onClick={() => setTab("backtest")}>
          4. Long-Tail OHLCV Backtest Lab
        </button>
      </nav>

      {/* Active Workspace */}
      {tab === "execution" && (
        <ExecutionDesk
          pools={pools}
          feedMode={feedMode}
          onChangeFeedMode={setFeedMode}
          selectedPool={selectedPool}
          onSelectPool={setSelectedPool}
          candles={candles}
          candlesLoading={candlesLoading}
          onLookupMint={handleLookupMint}
          onRecordPaperTrade={(o) => setPaperOrders((prev) => [o, ...prev].slice(0, 20))}
          paperOrders={paperOrders}
        />
      )}

      {tab === "clmm" && <ClmmPlanner pool={selectedPool} candles={candles} />}

      {tab === "wallet" && <WalletRiskDesk />}

      {tab === "backtest" && <BacktestLab pool={selectedPool} candles={candles} />}

      {/* Official CoinGecko API Attribution Footer */}
      <footer className="footer">
        <div>
          <span className="badge gecko" style={{ marginRight: 8 }}>Data powered by CoinGecko API</span>
          Market data &amp; Solana Onchain DEX liquidity powered by{" "}
          <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">
            CoinGecko API
          </a>{" "}
          &amp;{" "}
          <a href="https://www.geckoterminal.com/" target="_blank" rel="noreferrer">
            GeckoTerminal
          </a>
          . On-chain authority &amp; wallet balances verified directly on Solana Mainnet RPC.
        </div>
        <div className="mono">
          Live API Calls: {stats.total} (Cache hits: {stats.cached}) ·{" "}
          <a href="https://github.com/chadmcclure368-max/tailrisk-solana" target="_blank" rel="noreferrer">
            GitHub Repo ↗
          </a>
        </div>
      </footer>
    </div>
  );
}

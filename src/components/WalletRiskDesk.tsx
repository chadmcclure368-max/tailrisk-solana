import React, { useCallback, useEffect, useMemo, useState } from "react";
import { computeHourlyRiskMetrics, computePortfolioRisk, type PortfolioHolding } from "../lib/riskMath";
import { fetchMultiTokenPrices, fetchSolanaEcosystemCoins, getCoinGeckoIdForMint } from "../lib/coingecko";
import { connectInjectedSolanaWallet, fetchSolanaWalletBalances } from "../lib/solanaRpc";

const PRESET_WALLETS = [
  { label: "Solana Whale / Hot Wallet", addr: "5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9" },
  { label: "Jupiter Treasury", addr: "2AQdpHJ2JpcEgPiATUXjQxA8QmafFegfQwSLWSprPicm" },
  { label: "Builder Wallet", addr: "DPNfcsBGb9T8GYZ3VQ66W5gQHnb5REGdTKzyXj5Uycwq" },
];

export const WalletRiskDesk: React.FC = () => {
  const [walletAddr, setWalletAddr] = useState<string>(PRESET_WALLETS[0].addr);
  const [customMint, setCustomMint] = useState<string>("");
  const [extraMints, setExtraMints] = useState<string[]>([]);
  const [holdings, setHoldings] = useState<PortfolioHolding[]>([]);
  const [rpcSlot, setRpcSlot] = useState<number | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [err, setErr] = useState<string | null>(null);
  const [solShockPct, setSolShockPct] = useState<number>(-35);

  const scanWallet = useCallback(async (addr: string, extras: string[]) => {
    const clean = addr.trim();
    if (!clean) return;
    setLoading(true);
    setErr(null);
    try {
      const { slot, balances } = await fetchSolanaWalletBalances(clean, extras);
      setRpcSlot(slot);
      if (balances.length === 0) {
        setHoldings([]);
        setLoading(false);
        return;
      }
      const mints = balances.map((b) => b.mint);
      const prices = await fetchMultiTokenPrices(mints);
      const history = await fetchSolanaEcosystemCoins().catch(() => []);
      const historyById = new Map(history.map((coin) => [coin.id, coin.sparkline7d]));
      const solHistory = historyById.get("solana") ?? [];

      const enriched: PortfolioHolding[] = balances
        .map((b) => {
          const info = prices.get(b.mint);
          const priceUsd = info?.priceUsd ?? (b.isStable ? 1.0 : 0);
          const valueUsd = b.balance * priceUsd;
          const observed = historyById.get(getCoinGeckoIdForMint(b.mint) ?? "");
          const metrics = observed?.length && solHistory.length ? computeHourlyRiskMetrics(observed, solHistory) : null;
          const riskSource: PortfolioHolding["riskSource"] = metrics ? "CoinGecko 7d hourly" : "Tracked proxy";
          return {
            symbol: info?.symbol || b.symbol,
            mint: b.mint,
            balance: b.balance,
            priceUsd,
            valueUsd,
            reserveUsd: info?.reserveUsd ?? (b.isStable ? 100_000_000 : 1_000_000),
            dailyVol: metrics?.dailyVol ?? b.defaultDailyVol,
            betaToSol: metrics?.betaToSol ?? b.betaToSol,
            riskSource,
            isStable: b.isStable,
          };
        })
        .filter((h) => h.valueUsd >= 0.01)
        .sort((a, b) => b.valueUsd - a.valueUsd);

      setHoldings(enriched);
    } catch (e) {
      setErr(String((e as Error)?.message ?? e));
      setHoldings([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    scanWallet(walletAddr, extraMints);
  }, []);

  const risk = useMemo(() => computePortfolioRisk(holdings, solShockPct), [holdings, solShockPct]);

  const handleConnectPhantom = async () => {
    try {
      const pk = await connectInjectedSolanaWallet();
      if (pk) {
        setWalletAddr(pk);
        scanWallet(pk, extraMints);
      } else {
        setErr("No browser wallet detected (Phantom/Solflare). Paste any Solana Mainnet address above to inspect live.");
      }
    } catch (e) {
      setErr(String((e as Error)?.message ?? e));
    }
  };

  const addCustomMint = () => {
    const c = customMint.trim();
    if (!c) return;
    const next = Array.from(new Set([...extraMints, c]));
    setExtraMints(next);
    setCustomMint("");
    scanWallet(walletAddr, next);
  };

  const hhiGrade =
    risk.hhiScore > 5000 ? "HIGHLY CONCENTRATED" : risk.hhiScore > 2500 ? "MODERATE CONCENTRATION" : "DIVERSIFIED";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="card">
        <div className="card-header">
          <div>
            <div className="card-title">Live Solana Mainnet Wallet Portfolio, VaR &amp; Crash Stress Desk</div>
            <div className="card-sub">
              Direct Solana Mainnet RPC (<span className="mono">getBalance</span> + deterministic SPL ATA batch) priced live via CoinGecko Onchain Multi-Token API
              {rpcSlot ? ` · Slot ${rpcSlot.toLocaleString()}` : ""}
            </div>
          </div>
          <button className="btn violet" onClick={handleConnectPhantom}>
            Connect Phantom / Solflare
          </button>
        </div>

        {/* Address Bar + Presets */}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
          <input
            className="input"
            style={{ flex: "1 1 360px" }}
            placeholder="Paste ANY Solana Mainnet wallet address..."
            value={walletAddr}
            onChange={(e) => setWalletAddr(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && scanWallet(walletAddr, extraMints)}
          />
          <button className="btn primary" disabled={loading} onClick={() => scanWallet(walletAddr, extraMints)}>
            {loading ? "Scanning Solana RPC..." : "Scan Live Wallet"}
          </button>
        </div>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
          <span className="card-sub">Live Mainnet Presets:</span>
          {PRESET_WALLETS.map((pw) => (
            <button
              key={pw.addr}
              className={`btn sm ${walletAddr === pw.addr ? "violet" : ""}`}
              onClick={() => {
                setWalletAddr(pw.addr);
                scanWallet(pw.addr, extraMints);
              }}
            >
              {pw.label}
            </button>
          ))}
          <div style={{ display: "flex", gap: 5, marginLeft: "auto" }}>
            <input
              className="input"
              style={{ width: 210, padding: "5px 8px", fontSize: 11.5 }}
              placeholder="+ Track custom SPL mint..."
              value={customMint}
              onChange={(e) => setCustomMint(e.target.value)}
            />
            <button className="btn sm" onClick={addCustomMint}>
              + Mint
            </button>
          </div>
        </div>

        {err && <div className="card-sub neg" style={{ marginBottom: 10 }}>{err}</div>}

        {/* Portfolio Risk KPIs */}
        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-label">Live Solana NAV</div>
            <div className="kpi-val pos">${risk.totalNavUsd.toLocaleString(undefined, { maximumFractionDigits: 2 })}</div>
            <div className="card-sub">{holdings.length} priced assets on-chain</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Daily 95% VaR / CVaR</div>
            <div className="kpi-val neg">-${risk.var95DailyUsd.toLocaleString()}</div>
            <div className="card-sub mono">CVaR₉₅: -${risk.cvar95DailyUsd.toLocaleString()}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Concentration (HHI)</div>
            <div className={`kpi-val ${risk.hhiScore > 5000 ? "neg" : risk.hhiScore > 2500 ? "warn" : "pos"}`}>
              {risk.hhiScore.toLocaleString()}
            </div>
            <div className="card-sub">{hhiGrade}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Instant Exit Slippage</div>
            <div className="kpi-val warn">{risk.liquidationSlippageBps} bps</div>
            <div className="card-sub mono">-${risk.liquidationSlippageUsd.toLocaleString()} impact</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Stress Test ({solShockPct}% SOL)</div>
            <div className="kpi-val neg">-${risk.stressedLossUsd.toLocaleString()}</div>
            <div className="card-sub mono">Post-shock: ${risk.stressedNavUsd.toLocaleString()}</div>
          </div>
        </div>

        {/* Interactive Crash Stress Slider */}
        <div style={{ background: "#080d17", border: "1px solid #1c2940", borderRadius: 10, padding: "10px 14px", marginBottom: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <label style={{ fontSize: 12.5 }}>
              Interactive Market Crash Stress Scenario — <strong>SOL Spot Shock: <span className="mono neg">{solShockPct}%</span></strong>{" "}
              <span className="muted">(Long-tail SPL assets shock at 1.3×–1.9× Beta; Stables = 0%)</span>
            </label>
            <input
              type="range"
              min={-65}
              max={-5}
              step={5}
              value={solShockPct}
              onChange={(e) => setSolShockPct(Number(e.target.value))}
              style={{ width: 220 }}
            />
          </div>
        </div>

        {/* Holdings Table */}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Asset</th>
                <th>On-Chain Balance</th>
                <th>CoinGecko Price</th>
                <th>USD Value</th>
                <th>Portfolio Weight</th>
                <th>SOL Beta</th>
                <th>Risk Data</th>
                <th>Shocked PnL ({solShockPct}% SOL)</th>
              </tr>
            </thead>
            <tbody>
              {holdings.map((h) => {
                const wt = risk.totalNavUsd > 0 ? (h.valueUsd / risk.totalNavUsd) * 100 : 0;
                const shockPct = h.isStable ? 0 : Math.max(-95, solShockPct * h.betaToSol);
                const shockUsd = (shockPct / 100) * h.valueUsd;
                return (
                  <tr key={h.mint}>
                    <td>
                      <strong>{h.symbol}</strong>{" "}
                      <a
                        className="mono muted"
                        style={{ fontSize: 11 }}
                        href={`https://solscan.io/token/${h.mint}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {h.mint.slice(0, 5)}.. ↗
                      </a>
                    </td>
                    <td className="mono">{h.balance.toLocaleString(undefined, { maximumFractionDigits: 4 })}</td>
                    <td className="mono">${h.priceUsd.toLocaleString(undefined, { maximumFractionDigits: 5 })}</td>
                    <td className="mono pos">${h.valueUsd.toLocaleString(undefined, { maximumFractionDigits: 2 })}</td>
                    <td style={{ minWidth: 130 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <div className="bar-track" style={{ flex: 1 }}>
                          <div className="bar-fill" style={{ width: `${Math.min(100, wt)}%` }} />
                        </div>
                        <span className="mono" style={{ width: 44, textAlign: "right" }}>{wt.toFixed(1)}%</span>
                      </div>
                    </td>
                    <td className="mono">{h.isStable ? "0.00×" : `${h.betaToSol.toFixed(2)}×`}</td>
                    <td className="muted">{h.riskSource}</td>
                    <td className={`mono ${shockUsd < 0 ? "neg" : "muted"}`}>
                      {shockUsd < 0 ? `-$${Math.abs(shockUsd).toLocaleString(undefined, { maximumFractionDigits: 2 })} (${shockPct.toFixed(0)}%)` : "$0.00"}
                    </td>
                  </tr>
                );
              })}
              {holdings.length === 0 && !loading && (
                <tr>
                  <td colSpan={8} className="muted">
                    No tracked SPL balances &gt;= $0.01 found for this address. Try a preset wallet or add a custom SPL mint above.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

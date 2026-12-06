import React, { useEffect, useMemo, useState } from "react";
import type { OhlcvCandle, VenuePoolInput } from "../lib/riskMath";
import { computeExecutionRiskAudit, computeOptimalMultiPoolRoute, inferDexMicrostructure } from "../lib/riskMath";
import {
  fetchPoolTrades,
  fetchTokenPools,
  type PoolFeedMode,
  type SolanaPoolItem,
  type SolanaTradeItem,
} from "../lib/coingecko";
import { auditSolanaTokenOnChain, type OnChainMintSecurity } from "../lib/solanaRpc";
import { CandlestickChart } from "./CandlestickChart";

export interface PaperOrder {
  id: string;
  symbol: string;
  mint: string;
  sizeUsd: number;
  entryPriceUsd: number;
  costBps: number;
  riskScore: number;
  ts: string;
}

interface Props {
  pools: SolanaPoolItem[];
  feedMode: PoolFeedMode;
  onChangeFeedMode: (m: PoolFeedMode) => void;
  selectedPool: SolanaPoolItem | null;
  onSelectPool: (p: SolanaPoolItem) => void;
  candles: OhlcvCandle[];
  candlesLoading: boolean;
  onLookupMint: (mint: string) => Promise<void>;
  onRecordPaperTrade: (order: PaperOrder) => void;
  paperOrders: PaperOrder[];
}

const PRESET_MINTS = [
  { label: "JUP", mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN" },
  { label: "RAY", mint: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R" },
  { label: "BONK", mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" },
  { label: "WIF", mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm" },
  { label: "PYTH", mint: "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3" },
];

function fmtUsd(n: number): string {
  if (n >= 1_000_000_000) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

function fmtPrice(p: number): string {
  if (p >= 100) return `$${p.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
  if (p >= 1) return `$${p.toFixed(4)}`;
  if (p >= 0.001) return `$${p.toFixed(6)}`;
  return `$${p.toExponential(2)}`;
}

export const ExecutionDesk: React.FC<Props> = ({
  pools,
  feedMode,
  onChangeFeedMode,
  selectedPool,
  onSelectPool,
  candles,
  candlesLoading,
  onLookupMint,
  onRecordPaperTrade,
  paperOrders,
}) => {
  const [mintQuery, setMintQuery] = useState("");
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupErr, setLookupErr] = useState<string | null>(null);
  const [tradeSizeUsd, setTradeSizeUsd] = useState<number>(15000);
  const [tokenVenues, setTokenVenues] = useState<VenuePoolInput[]>([]);
  const [trades, setTrades] = useState<SolanaTradeItem[]>([]);
  const [secAudit, setSecAudit] = useState<OnChainMintSecurity | null>(null);
  const [auditBusy, setAuditBusy] = useState(false);

  // Load multi-venue pools + live swap tape + live Solana RPC security audit whenever selectedPool changes
  useEffect(() => {
    if (!selectedPool) return;
    let cancelled = false;
    setAuditBusy(true);
    setSecAudit(null);
    setTrades([]);

    const fallbackVenue: VenuePoolInput = {
      poolAddress: selectedPool.poolAddress,
      dexId: selectedPool.dexId,
      pairName: selectedPool.name,
      reserveUsd: selectedPool.reserveUsd,
      volume24hUsd: selectedPool.volume24hUsd,
      ...inferDexMicrostructure(selectedPool.dexId),
    };
    setTokenVenues([fallbackVenue]);

    Promise.allSettled([
      selectedPool.baseMint ? fetchTokenPools(selectedPool.baseMint) : Promise.resolve({ pools: [], venues: [] }),
      new Promise((r) => setTimeout(r, 600)).then(() => fetchPoolTrades(selectedPool.poolAddress)),
      selectedPool.baseMint ? auditSolanaTokenOnChain(selectedPool.baseMint) : Promise.resolve(null),
    ]).then(([vRes, tRes, sRes]) => {
      if (cancelled) return;
      if (vRes.status === "fulfilled" && vRes.value.venues.length > 0) {
        setTokenVenues(vRes.value.venues);
      }
      if (tRes.status === "fulfilled") {
        setTrades(tRes.value);
      }
      if (sRes.status === "fulfilled" && sRes.value) {
        setSecAudit(sRes.value);
      }
      setAuditBusy(false);
    });

    return () => {
      cancelled = true;
    };
  }, [selectedPool?.poolAddress, selectedPool?.baseMint]);

  const route = useMemo(
    () => computeOptimalMultiPoolRoute(tradeSizeUsd, tokenVenues),
    [tradeSizeUsd, tokenVenues],
  );

  const riskAudit = useMemo(() => {
    if (!selectedPool) return null;
    return computeExecutionRiskAudit({
      reserveUsd: selectedPool.reserveUsd,
      fdvUsd: selectedPool.fdvUsd,
      volume24hUsd: selectedPool.volume24hUsd,
      buys24h: selectedPool.buys24h,
      sells24h: selectedPool.sells24h,
      poolAgeHours: selectedPool.poolAgeHours,
      mintAuthorityActive: secAudit?.mintAuthorityActive ?? null,
      freezeAuthorityActive: secAudit?.freezeAuthorityActive ?? null,
      top10HolderPct: secAudit?.top10HolderPct ?? null,
      lpLockedPct: secAudit?.lpLockedPct ?? null,
      rugCheckScore: secAudit?.rugCheckScore ?? null,
    });
  }, [selectedPool, secAudit]);

  const handleMintSearch = async (mint: string) => {
    const clean = mint.trim();
    if (!clean) return;
    setLookupBusy(true);
    setLookupErr(null);
    try {
      await onLookupMint(clean);
      setMintQuery(clean);
    } catch (e) {
      setLookupErr(String((e as Error)?.message ?? e));
    } finally {
      setLookupBusy(false);
    }
  };

  const handlePaperBuy = () => {
    if (!selectedPool || !riskAudit) return;
    onRecordPaperTrade({
      id: `${Date.now()}`,
      symbol: selectedPool.baseSymbol,
      mint: selectedPool.baseMint,
      sizeUsd: tradeSizeUsd,
      entryPriceUsd: selectedPool.basePriceUsd * (1 + route.optimalSplitCostBps / 10_000),
      costBps: route.optimalSplitCostBps,
      riskScore: riskAudit.score,
      ts: new Date().toLocaleTimeString(),
    });
  };

  return (
    <div className="grid-desk">
      {/* LEFT RAIL: Long-Tail Solana Pool Screener + Any-Mint Lookup */}
      <div className="card">
        <div className="card-header" style={{ marginBottom: 8 }}>
          <div>
            <div className="card-title">Solana Long-Tail Pool Screener</div>
            <div className="card-sub">Live CoinGecko Onchain DEX feed</div>
          </div>
          <span className="badge gecko">{pools.length} pools</span>
        </div>

        {/* Mint Search */}
        <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
          <input
            className="input"
            placeholder="Paste ANY Solana SPL mint address..."
            value={mintQuery}
            onChange={(e) => setMintQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleMintSearch(mintQuery)}
          />
          <button className="btn primary sm" disabled={lookupBusy} onClick={() => handleMintSearch(mintQuery)}>
            {lookupBusy ? "..." : "Audit"}
          </button>
        </div>

        <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginBottom: 10 }}>
          {PRESET_MINTS.map((pm) => (
            <button key={pm.label} className="btn sm" onClick={() => handleMintSearch(pm.mint)}>
              {pm.label}
            </button>
          ))}
        </div>

        {lookupErr && <div className="card-sub neg" style={{ marginBottom: 8 }}>{lookupErr}</div>}

        {/* Feed Mode Selector */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 5, marginBottom: 10 }}>
          {(
            [
              ["trending", "Trending"],
              ["top_volume", "Top Vol"],
              ["new_pools", "New Pools"],
            ] as [PoolFeedMode, string][]
          ).map(([mode, lbl]) => (
            <button
              key={mode}
              className={`btn sm ${feedMode === mode ? "violet" : ""}`}
              onClick={() => onChangeFeedMode(mode)}
            >
              {lbl}
            </button>
          ))}
        </div>

        <div className="pool-list">
          {pools.map((p) => {
            const active = selectedPool?.poolAddress === p.poolAddress;
            return (
              <div
                key={p.poolAddress}
                className={`pool-item ${active ? "active" : ""}`}
                onClick={() => onSelectPool(p)}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                  <strong style={{ fontSize: 13 }}>{p.name}</strong>
                  <span className={`mono ${p.priceChange24hPct >= 0 ? "pos" : "neg"}`} style={{ fontSize: 12 }}>
                    {p.priceChange24hPct >= 0 ? "+" : ""}
                    {p.priceChange24hPct.toFixed(1)}%
                  </span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", marginTop: 4, fontSize: 11.5 }} className="mono muted">
                  <span>{fmtPrice(p.basePriceUsd)}</span>
                  <span>Liq {fmtUsd(p.reserveUsd)}</span>
                  <span>Vol {fmtUsd(p.volume24hUsd)}</span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", marginTop: 4, fontSize: 10.5 }}>
                  <span className="badge muted">{p.dexId}</span>
                  <span className="mono muted">
                    B:{p.buys24h} / S:{p.sells24h}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* RIGHT WORKSPACE: Chart + Multi-Pool Router + Solana RPC Audit + Live Tape */}
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {selectedPool && (
          <>
            {/* Asset Header + Live Candlestick Chart */}
            <div className="card">
              <div className="card-header">
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span className="card-title" style={{ fontSize: 17 }}>{selectedPool.name}</span>
                    <span className="badge violet">{selectedPool.dexId}</span>
                    {riskAudit && (
                      <span
                        className={`badge ${
                          riskAudit.verdict === "INSTITUTIONAL_GRADE"
                            ? "green"
                            : riskAudit.verdict === "TRADEABLE_CAUTION"
                            ? "amber"
                            : "rose"
                        }`}
                      >
                        Risk {riskAudit.score}/100 · {riskAudit.verdict.replace(/_/g, " ")}
                      </span>
                    )}
                  </div>
                  <div className="card-sub mono" style={{ marginTop: 3 }}>
                    Mint:{" "}
                    <a href={`https://solscan.io/token/${selectedPool.baseMint}`} target="_blank" rel="noreferrer">
                      {selectedPool.baseMint.slice(0, 8)}...{selectedPool.baseMint.slice(-6)} ↗
                    </a>{" "}
                    · Pool Age: {selectedPool.poolAgeHours !== null ? `${selectedPool.poolAgeHours}h` : "Mature"}
                  </div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div className="mono" style={{ fontSize: 20, fontWeight: 700 }}>{fmtPrice(selectedPool.basePriceUsd)}</div>
                  <div className={`mono ${selectedPool.priceChange24hPct >= 0 ? "pos" : "neg"}`} style={{ fontSize: 12 }}>
                    1h {selectedPool.priceChange1hPct >= 0 ? "+" : ""}
                    {selectedPool.priceChange1hPct.toFixed(2)}% · 24h {selectedPool.priceChange24hPct >= 0 ? "+" : ""}
                    {selectedPool.priceChange24hPct.toFixed(2)}%
                  </div>
                </div>
              </div>

              <div className="kpi-grid">
                <div className="kpi-card">
                  <div className="kpi-label">Primary Pool Liquidity</div>
                  <div className="kpi-val pos">{fmtUsd(selectedPool.reserveUsd)}</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">24h DEX Volume</div>
                  <div className="kpi-val">{fmtUsd(selectedPool.volume24hUsd)}</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">Aggregated Token Depth</div>
                  <div className="kpi-val">{fmtUsd(route.totalLiquidityUsd)}</div>
                  <div className="card-sub">{tokenVenues.length} live Solana pools</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">24h Orderflow Skew</div>
                  <div className="kpi-val">
                    {selectedPool.buys24h + selectedPool.sells24h > 0
                      ? `${Math.round((selectedPool.buys24h / (selectedPool.buys24h + selectedPool.sells24h)) * 100)}% Buys`
                      : "—"}
                  </div>
                  <div className="card-sub mono">
                    {selectedPool.buys24h}B / {selectedPool.sells24h}S
                  </div>
                </div>
              </div>

              <CandlestickChart
                candles={candles}
                title={`${selectedPool.name} (${selectedPool.dexId})`}
                loading={candlesLoading}
              />
            </div>

            {/* Multi-Pool Optimal Split Slippage Router + On-Chain Solana Security Audit */}
            <div className="grid-2">
              {/* Multi-Pool Router */}
              <div className="card">
                <div className="card-header">
                  <div>
                    <div className="card-title">Multi-Venue Slippage &amp; Optimal Split Router</div>
                    <div className="card-sub">KKT depth-weighted routing across live Solana DEX pools</div>
                  </div>
                  <span className={`badge ${route.mevSandwichRisk === "LOW" ? "green" : route.mevSandwichRisk === "MODERATE" ? "amber" : "rose"}`}>
                    MEV: {route.mevSandwichRisk}
                  </span>
                </div>

                <div className="field">
                  <label>
                    Order Size: <strong className="mono">${tradeSizeUsd.toLocaleString()} USD</strong>
                  </label>
                  <input
                    type="range"
                    min={500}
                    max={150000}
                    step={500}
                    value={tradeSizeUsd}
                    onChange={(e) => setTradeSizeUsd(Number(e.target.value))}
                  />
                  <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
                    {[1000, 5000, 15000, 50000, 100000].map((v) => (
                      <button key={v} className="btn sm" style={{ flex: 1 }} onClick={() => setTradeSizeUsd(v)}>
                        ${v >= 1000 ? `${v / 1000}K` : v}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="kpi-grid" style={{ gridTemplateColumns: "repeat(3, 1fr)" }}>
                  <div className="kpi-card">
                    <div className="kpi-label">Single-Pool Cost</div>
                    <div className="kpi-val neg" style={{ fontSize: 15 }}>{route.bestSinglePoolCostBps} bps</div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">Optimal Split Cost</div>
                    <div className="kpi-val pos" style={{ fontSize: 15 }}>{route.optimalSplitCostBps} bps</div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">Routing Savings</div>
                    <div className="kpi-val pos" style={{ fontSize: 15 }}>
                      +{route.savingsBps} bps
                    </div>
                    <div className="card-sub mono">${route.savingsUsd} saved</div>
                  </div>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 7, marginBottom: 12 }}>
                  {route.legs.map((leg) => (
                    <div key={leg.poolAddress} style={{ background: "#080d17", border: "1px solid #1c2940", borderRadius: 8, padding: "8px 10px" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 4 }}>
                        <span>
                          <strong>{leg.dexId}</strong> <span className="muted">({leg.pairName})</span>
                        </span>
                        <span className="mono pos">
                          {leg.sharePct}% · ${leg.allocatedUsd.toLocaleString()}
                        </span>
                      </div>
                      <div className="bar-track">
                        <div className="bar-fill" style={{ width: `${leg.sharePct}%` }} />
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between", marginTop: 4, fontSize: 11 }} className="mono muted">
                        <span>Reserve {fmtUsd(leg.reserveUsd)}</span>
                        <span>Impact {leg.impactBps} bps + Fee {leg.feeBps} bps</span>
                      </div>
                    </div>
                  ))}
                </div>

                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <a
                    className="btn primary"
                    style={{ flex: 1 }}
                    href={`https://jup.ag/swap/USDC-${selectedPool.baseMint}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Execute Safe Swap on Jupiter (Max Slip {(route.recommendedMaxSlippageBps / 100).toFixed(2)}%) ↗
                  </a>
                  <button className="btn violet" onClick={handlePaperBuy}>
                    Log Paper Trade
                  </button>
                </div>

                {paperOrders.length > 0 && (
                  <div style={{ marginTop: 10 }}>
                    <div className="card-sub" style={{ marginBottom: 4 }}>
                      Paper Risk Desk Log ({paperOrders.length} fills)
                    </div>
                    {paperOrders.slice(0, 3).map((po) => (
                      <div key={po.id} className="flag-row" style={{ justifyContent: "space-between" }}>
                        <span className="mono">
                          BUY <strong>{po.symbol}</strong> ${po.sizeUsd.toLocaleString()} @ {fmtPrice(po.entryPriceUsd)}
                        </span>
                        <span className="mono muted">-{po.costBps} bps · {po.ts}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Live Solana On-Chain Security Audit + Live Trade Tape */}
              <div className="card">
                <div className="card-header">
                  <div>
                    <div className="card-title">Solana Mainnet On-Chain Authority &amp; Rug Audit</div>
                    <div className="card-sub">
                      Live RPC <span className="mono">getAccountInfo</span> + GoPlus + RugCheck
                      {secAudit?.rpcSlot ? ` · Slot ${secAudit.rpcSlot.toLocaleString()}` : ""}
                    </div>
                  </div>
                  {auditBusy && <span className="badge muted">Auditing...</span>}
                </div>

                <div className="kpi-grid" style={{ gridTemplateColumns: "repeat(2, 1fr)" }}>
                  <div className="kpi-card">
                    <div className="kpi-label">Mint Authority (Solana RPC)</div>
                    <div className={`kpi-val ${secAudit?.mintAuthorityActive === false ? "pos" : secAudit?.mintAuthorityActive === true ? "neg" : "muted"}`} style={{ fontSize: 14 }}>
                      {secAudit?.mintAuthorityActive === false
                        ? "REVOKED (Safe)"
                        : secAudit?.mintAuthorityActive === true
                        ? "ACTIVE (Hazard)"
                        : "Checking..."}
                    </div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">Freeze Authority (Solana RPC)</div>
                    <div className={`kpi-val ${secAudit?.freezeAuthorityActive === false ? "pos" : secAudit?.freezeAuthorityActive === true ? "neg" : "muted"}`} style={{ fontSize: 14 }}>
                      {secAudit?.freezeAuthorityActive === false
                        ? "REVOKED (Safe)"
                        : secAudit?.freezeAuthorityActive === true
                        ? "ACTIVE (Honeypot)"
                        : "Checking..."}
                    </div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">Top-10 Concentration</div>
                    <div className="kpi-val" style={{ fontSize: 15 }}>
                      {secAudit?.top10HolderPct !== null && secAudit?.top10HolderPct !== undefined
                        ? `${secAudit.top10HolderPct.toFixed(1)}%`
                        : "N/A"}
                    </div>
                    <div className="card-sub">
                      {secAudit?.holderCount ? `${secAudit.holderCount.toLocaleString()} holders` : "GoPlus Solana"}
                    </div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">RugCheck / LP Lock</div>
                    <div className="kpi-val" style={{ fontSize: 15 }}>
                      {secAudit?.rugCheckScore !== null && secAudit?.rugCheckScore !== undefined
                        ? `Score ${secAudit.rugCheckScore}`
                        : "—"}
                    </div>
                    <div className="card-sub">
                      {secAudit?.lpLockedPct !== null && secAudit?.lpLockedPct !== undefined
                        ? `LP Locked ${secAudit.lpLockedPct.toFixed(1)}%`
                        : "RugCheck v1"}
                    </div>
                  </div>
                </div>

                {riskAudit && (
                  <div style={{ marginBottom: 12 }}>
                    {riskAudit.flags.slice(0, 5).map((f) => (
                      <div className="flag-row" key={f.code}>
                        <span className={`badge ${f.severity === "OK" ? "green" : f.severity === "MED" ? "amber" : "rose"}`}>
                          {f.severity}
                        </span>
                        <span>{f.detail}</span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="card-title" style={{ fontSize: 13, marginBottom: 6 }}>
                  Live On-Chain DEX Swap Tape (GeckoTerminal)
                </div>
                <div className="table-wrap" style={{ maxHeight: 190, overflowY: "auto" }}>
                  <table>
                    <thead>
                      <tr>
                        <th>Side</th>
                        <th>USD Size</th>
                        <th>Price</th>
                        <th>Solscan TX</th>
                      </tr>
                    </thead>
                    <tbody>
                      {trades.slice(0, 8).map((t) => (
                        <tr key={t.txHash + t.volumeUsd}>
                          <td>
                            <span className={`badge ${t.kind === "buy" ? "green" : "rose"}`}>{t.kind.toUpperCase()}</span>
                          </td>
                          <td className="mono">${t.volumeUsd.toLocaleString(undefined, { maximumFractionDigits: 1 })}</td>
                          <td className="mono">{fmtPrice(t.priceUsd)}</td>
                          <td>
                            <a className="mono" href={`https://solscan.io/tx/${t.txHash}`} target="_blank" rel="noreferrer">
                              {t.txHash.slice(0, 9)}... ↗
                            </a>
                          </td>
                        </tr>
                      ))}
                      {trades.length === 0 && (
                        <tr>
                          <td colSpan={4} className="muted">Loading recent Solana DEX swaps...</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

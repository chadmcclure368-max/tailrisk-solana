import React, { useMemo, useState } from "react";
import type { OhlcvCandle, StrategyId } from "../lib/riskMath";
import { runDeterministicBacktest } from "../lib/riskMath";
import type { SolanaPoolItem } from "../lib/coingecko";

interface Props {
  pool: SolanaPoolItem | null;
  candles: OhlcvCandle[];
}

export const BacktestLab: React.FC<Props> = ({ pool, candles }) => {
  const [strategy, setStrategy] = useState<StrategyId>("bollinger_reversion");
  const [capital, setCapital] = useState<number>(10000);
  const [posSizePct, setPosSizePct] = useState<number>(75);
  const [stopLossPct, setStopLossPct] = useState<number>(7);
  const [slippageBps, setSlippageBps] = useState<number>(45);

  const res = useMemo(
    () =>
      runDeterministicBacktest(candles, {
        strategy,
        initialCapitalUsd: capital,
        positionSizePct: posSizePct,
        stopLossPct,
        feeAndSlippageBps: slippageBps,
      }),
    [candles, strategy, capital, posSizePct, stopLossPct, slippageBps],
  );

  if (!pool) {
    return (
      <div className="card">
        <div className="card-sub">Select a live Solana DEX pool in Tab 1 first.</div>
      </div>
    );
  }

  // Dual-panel Equity + Underwater Drawdown SVG Chart
  const eq = res.equityCurve;
  const W = 900;
  const H = 260;
  const padL = 62;
  const padR = 16;
  const padT = 16;
  const ddH = 54;
  const eqH = H - padT - ddH - 30;
  const pW = W - padL - padR;

  const minEq = eq.length ? Math.min(...eq.map((p) => Math.min(p.strategyUsd, p.holdUsd))) * 0.99 : capital * 0.9;
  const maxEq = eq.length ? Math.max(...eq.map((p) => Math.max(p.strategyUsd, p.holdUsd))) * 1.01 : capital * 1.1;
  const spanEq = Math.max(maxEq - minEq, 1);
  const minDd = eq.length ? Math.min(-2, ...eq.map((p) => p.drawdownPct)) : -10;

  const toX = (i: number) => padL + (i / Math.max(1, eq.length - 1)) * pW;
  const toYEq = (v: number) => padT + eqH - ((v - minEq) / spanEq) * eqH;
  const toYDd = (dd: number) => padT + eqH + 14 + (Math.abs(dd) / Math.max(Math.abs(minDd), 2)) * ddH;

  const stratPath = eq.map((p, i) => `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toYEq(p.strategyUsd).toFixed(1)}`).join(" ");
  const holdPath = eq.map((p, i) => `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toYEq(p.holdUsd).toFixed(1)}`).join(" ");
  const ddPath = eq.length
    ? `M${toX(0).toFixed(1)},${(padT + eqH + 14).toFixed(1)} ` +
      eq.map((p, i) => `L${toX(i).toFixed(1)},${toYDd(p.drawdownPct).toFixed(1)}`).join(" ") +
      ` L${toX(eq.length - 1).toFixed(1)},${(padT + eqH + 14).toFixed(1)} Z`
    : "";

  const spanHours =
    candles.length >= 2 ? Math.max(1, Math.round((candles[candles.length - 1].ts - candles[0].ts) / 3600)) : candles.length;
  const spanLabel = spanHours >= 48 ? `${Math.round(spanHours / 24)}d (${candles.length} bars)` : `${spanHours}h`;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="card">
        <div className="card-header">
          <div>
            <div className="card-title">Zero-Lookahead Long-Tail Strategy Backtester — {pool.name}</div>
            <div className="card-sub">
              Deterministic causal replay on {candles.length} live CoinGecko OHLCV candles ({spanLabel}) with intrabar stop-loss &amp; realistic DEX slippage drag
            </div>
          </div>
          <span className={`badge ${res.alphaPct >= 0 ? "green" : "amber"}`}>
            Alpha vs HODL: {res.alphaPct >= 0 ? "+" : ""}
            {res.alphaPct}%
          </span>
        </div>

        {/* Strategy Parameters */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))", gap: 12, marginBottom: 14 }}>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>Causal Signal Model</label>
            <select className="select" value={strategy} onChange={(e) => setStrategy(e.target.value as StrategyId)}>
              <option value="ema_trend_atr">7/21 EMA Trend + Stop-Loss</option>
              <option value="bollinger_reversion">Bollinger Oversold Mean-Reversion</option>
              <option value="breakout_gated">12h Channel Breakout</option>
            </select>
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>Initial Capital ($)</label>
            <input className="input" type="number" min={1000} step={1000} value={capital} onChange={(e) => setCapital(Math.max(500, Number(e.target.value) || 10000))} />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>Position Size: <strong className="mono">{posSizePct}%</strong></label>
            <input type="range" min={15} max={100} step={5} value={posSizePct} onChange={(e) => setPosSizePct(Number(e.target.value))} />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>Hard Stop-Loss: <strong className="mono">-{stopLossPct}%</strong></label>
            <input type="range" min={2} max={25} step={1} value={stopLossPct} onChange={(e) => setStopLossPct(Number(e.target.value))} />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>DEX Fee + Slippage: <strong className="mono">{slippageBps} bps</strong></label>
            <input type="range" min={15} max={250} step={5} value={slippageBps} onChange={(e) => setSlippageBps(Number(e.target.value))} />
          </div>
        </div>

        {/* Institutional Tear Sheet KPIs */}
        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-label">Strategy Net Return</div>
            <div className={`kpi-val ${res.netReturnPct >= 0 ? "pos" : "neg"}`}>
              {res.netReturnPct >= 0 ? "+" : ""}
              {res.netReturnPct}%
            </div>
            <div className="card-sub mono">End: ${res.endingEquityUsd.toLocaleString()}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Buy &amp; Hold Return</div>
            <div className={`kpi-val ${res.buyAndHoldPct >= 0 ? "pos" : "neg"}`}>
              {res.buyAndHoldPct >= 0 ? "+" : ""}
              {res.buyAndHoldPct}%
            </div>
            <div className="card-sub">Same {spanLabel} window</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Max Drawdown</div>
            <div className="kpi-val neg">-{res.maxDrawdownPct}%</div>
            <div className="card-sub">Intrabar stop enforced</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Sharpe / Sortino (Ann.)</div>
            <div className="kpi-val mono">
              {res.sharpeAnnualized} / {res.sortinoAnnualized}
            </div>
            <div className="card-sub">Bar-interval annualized</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Win Rate / Profit Factor</div>
            <div className="kpi-val mono">
              {res.winRatePct}% · {res.profitFactor}×
            </div>
            <div className="card-sub">{res.totalTrades} closed trades</div>
          </div>
        </div>

        {/* Equity + Underwater Drawdown Chart */}
        {eq.length >= 6 ? (
          <div>
            <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "center", marginBottom: 6, fontSize: 11.5 }} className="mono">
              <span className="pos">━ Strategy Equity</span>
              <span className="muted">╌ Buy &amp; Hold Benchmark</span>
              <span className="neg">■ Underwater Drawdown</span>
            </div>
            <svg
              width="100%"
              height="260"
              viewBox={`0 0 ${W} ${H}`}
              style={{ width: "100%", height: 260, display: "block", background: "#080d17", borderRadius: 10, border: "1px solid #1c2940" }}
            >
              {[0, 0.5, 1].map((f) => {
                const val = minEq + f * spanEq;
                const y = toYEq(val);
                return (
                  <g key={f}>
                    <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#172236" strokeDasharray="3 3" />
                    <text x={padL - 7} y={y + 3.5} textAnchor="end" fill="#8b9cb6" fontSize="9.5" fontFamily="JetBrains Mono">
                      ${Math.round(val).toLocaleString()}
                    </text>
                  </g>
                );
              })}
              <path d={holdPath} fill="none" stroke="#8b9cb6" strokeWidth="1.7" strokeDasharray="5 3" />
              <path d={stratPath} fill="none" stroke="#14f195" strokeWidth="2.5" />

              {/* Drawdown underwater strip */}
              <line x1={padL} y1={padT + eqH + 14} x2={W - padR} y2={padT + eqH + 14} stroke="#1c2940" />
              <path d={ddPath} fill="rgba(244,63,94,0.28)" stroke="#f43f5e" strokeWidth="1.2" />
              <text x={padL - 7} y={padT + eqH + 24} textAnchor="end" fill="#f43f5e" fontSize="9" fontFamily="JetBrains Mono">
                DD 0%
              </text>
              <text x={padL - 7} y={H - 12} textAnchor="end" fill="#f43f5e" fontSize="9" fontFamily="JetBrains Mono">
                {minDd.toFixed(0)}%
              </text>
            </svg>
          </div>
        ) : (
          <div className="card-sub" style={{ padding: 20 }}>Need at least 16 live OHLCV candles to run backtest.</div>
        )}
      </div>

      {/* Trade Ledger */}
      <div className="card">
        <div className="card-header" style={{ marginBottom: 8 }}>
          <div className="card-title">Executed Backtest Trade Ledger ({res.trades.length})</div>
          <span className="badge muted">Includes {slippageBps} bps/side fee + slippage</span>
        </div>
        <div className="table-wrap" style={{ maxHeight: 240, overflowY: "auto" }}>
          <table>
            <thead>
              <tr>
                <th>Entry (UTC)</th>
                <th>Exit (UTC)</th>
                <th>Entry Fill</th>
                <th>Exit Fill</th>
                <th>Return</th>
                <th>PnL (USD)</th>
                <th>Exit Reason</th>
              </tr>
            </thead>
            <tbody>
              {res.trades.map((t, idx) => (
                <tr key={idx}>
                  <td className="mono muted">{new Date(t.entryTs * 1000).toISOString().slice(5, 16).replace("T", " ")}</td>
                  <td className="mono muted">{new Date(t.exitTs * 1000).toISOString().slice(5, 16).replace("T", " ")}</td>
                  <td className="mono">${t.entryPrice.toPrecision(5)}</td>
                  <td className="mono">${t.exitPrice.toPrecision(5)}</td>
                  <td className={`mono ${t.returnPct >= 0 ? "pos" : "neg"}`}>
                    {t.returnPct >= 0 ? "+" : ""}
                    {t.returnPct}%
                  </td>
                  <td className={`mono ${t.pnlUsd >= 0 ? "pos" : "neg"}`}>
                    {t.pnlUsd >= 0 ? "+" : ""}${t.pnlUsd}
                  </td>
                  <td>
                    <span className={`badge ${t.exitReason === "STOP_LOSS" ? "rose" : "muted"}`}>{t.exitReason}</span>
                  </td>
                </tr>
              ))}
              {res.trades.length === 0 && (
                <tr>
                  <td colSpan={7} className="muted">No trades triggered on this parameter set (flat cash preservation).</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

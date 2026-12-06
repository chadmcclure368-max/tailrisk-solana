import React, { useMemo, useState } from "react";
import type { OhlcvCandle } from "../lib/riskMath";
import { computeClmmPlan, computeRealizedAnnualVol } from "../lib/riskMath";
import type { SolanaPoolItem } from "../lib/coingecko";

interface Props {
  pool: SolanaPoolItem | null;
  candles: OhlcvCandle[];
}

export const ClmmPlanner: React.FC<Props> = ({ pool, candles }) => {
  const [rangePct, setRangePct] = useState<number>(18);
  const [depositUsd, setDepositUsd] = useState<number>(10000);
  const [feeTierBps, setFeeTierBps] = useState<number>(25);
  const [horizonDays, setHorizonDays] = useState<number>(7);

  const annVol = useMemo(() => computeRealizedAnnualVol(candles), [candles]);

  const plan = useMemo(() => {
    if (!pool || pool.basePriceUsd <= 0) return null;
    const p0 = pool.basePriceUsd;
    return computeClmmPlan(
      {
        currentPrice: p0,
        lowerPrice: p0 * (1 - rangePct / 100),
        upperPrice: p0 * (1 + rangePct / 100),
        depositUsd,
        poolReserveUsd: Math.max(pool.reserveUsd, 5000),
        poolVolume24hUsd: pool.volume24hUsd,
        feeTierBps,
        horizonDays,
        annualVol: annVol,
      },
      candles.slice(-72),
    );
  }, [pool, rangePct, depositUsd, feeTierBps, horizonDays, annVol, candles]);

  if (!pool || !plan) {
    return (
      <div className="card">
        <div className="card-sub">Select a live Solana DEX pool in Tab 1 first.</div>
      </div>
    );
  }

  // SVG Chart 1: Concentrated IL vs Price Ratio
  const W = 560;
  const H = 220;
  const padL = 48;
  const padR = 14;
  const padT = 16;
  const padB = 30;
  const pW = W - padL - padR;
  const pH = H - padT - padB;

  const minIl = Math.min(-2, ...plan.curve.map((c) => c.ilPct));
  const ilX = (ratio: number) => padL + ((ratio - 0.45) / 1.3) * pW;
  const ilY = (il: number) => padT + ((0 - il) / Math.max(Math.abs(minIl), 2)) * pH;
  const ilPath = plan.curve.map((c, i) => `${i === 0 ? "M" : "L"}${ilX(c.priceRatio).toFixed(1)},${ilY(c.ilPct).toFixed(1)}`).join(" ");
  const bandX1 = ilX(Math.max(0.45, 1 - rangePct / 100));
  const bandX2 = ilX(Math.min(1.75, 1 + rangePct / 100));

  // SVG Chart 2: Real 72h OHLCV Historical Replay (LP Net vs HODL)
  const rData = plan.replay;
  const rMin = rData.length ? Math.min(...rData.map((r) => Math.min(r.lpNetUsd, r.hodlUsd))) * 0.995 : depositUsd * 0.9;
  const rMax = rData.length ? Math.max(...rData.map((r) => Math.max(r.lpNetUsd, r.hodlUsd))) * 1.005 : depositUsd * 1.1;
  const rSpan = Math.max(rMax - rMin, 1);
  const rx = (i: number) => padL + (i / Math.max(1, rData.length - 1)) * pW;
  const ry = (v: number) => padT + pH - ((v - rMin) / rSpan) * pH;
  const lpPath = rData.map((r, i) => `${i === 0 ? "M" : "L"}${rx(i).toFixed(1)},${ry(r.lpNetUsd).toFixed(1)}`).join(" ");
  const hodlPath = rData.map((r, i) => `${i === 0 ? "M" : "L"}${rx(i).toFixed(1)},${ry(r.hodlUsd).toFixed(1)}`).join(" ");

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="card">
        <div className="card-header">
          <div>
            <div className="card-title">Solana CLMM Concentrated Liquidity Planner — {pool.name} ({pool.dexId})</div>
            <div className="card-sub">
              Exact Raydium CLMM / Orca Whirlpool / Meteora DLMM math calibrated to live CoinGecko volume, reserve depth &amp; {(annVol * 100).toFixed(0)}% realized vol
            </div>
          </div>
          <span className="badge green">Capital Efficiency: {plan.capitalEfficiency}×</span>
        </div>

        {/* Interactive Controls */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 14, marginBottom: 14 }}>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>
              Price Range (±%): <strong className="mono">±{rangePct}%</strong>
            </label>
            <input type="range" min={5} max={50} step={1} value={rangePct} onChange={(e) => setRangePct(Number(e.target.value))} />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>LP Deposit (USD)</label>
            <input className="input" type="number" min={500} step={500} value={depositUsd} onChange={(e) => setDepositUsd(Math.max(100, Number(e.target.value) || 1000))} />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>Pool Fee Tier</label>
            <select className="select" value={feeTierBps} onChange={(e) => setFeeTierBps(Number(e.target.value))}>
              <option value={4}>0.04% (Stable / Tight)</option>
              <option value={20}>0.20% (Meteora DLMM)</option>
              <option value={25}>0.25% (Raydium CLMM / Orca)</option>
              <option value={100}>1.00% (Long-Tail Exotic)</option>
            </select>
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>
              Horizon: <strong className="mono">{horizonDays} days</strong>
            </label>
            <input type="range" min={1} max={30} step={1} value={horizonDays} onChange={(e) => setHorizonDays(Number(e.target.value))} />
          </div>
        </div>

        {/* 5 Institutional LP KPIs */}
        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-label">Est. In-Range Fee APR</div>
            <div className="kpi-val pos">{plan.estFeeAprPct}%</div>
            <div className="card-sub mono">${plan.estDailyFeesUsd}/day gross fees</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Out-of-Range Prob ({horizonDays}d)</div>
            <div className={`kpi-val ${plan.outOfRangeProbPct > 65 ? "neg" : plan.outOfRangeProbPct > 35 ? "warn" : "pos"}`}>
              {plan.outOfRangeProbPct}%
            </div>
            <div className="card-sub">Brownian barrier hit bound</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Expected 1σ IL ({horizonDays}d)</div>
            <div className="kpi-val neg">{plan.expectedHorizonIlPct}%</div>
            <div className="card-sub">
              Split {plan.initialBasePct}% {pool.baseSymbol} / {plan.initialQuotePct}% Quote
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">72h Real Replay In-Range</div>
            <div className="kpi-val">{plan.replayTimeInRangePct}%</div>
            <div className="card-sub">Actual GeckoTerminal candles</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">72h Replay LP vs HODL</div>
            <div className={`kpi-val ${plan.replayNetVsHodlUsd >= 0 ? "pos" : "neg"}`}>
              {plan.replayNetVsHodlUsd >= 0 ? "+" : ""}${plan.replayNetVsHodlUsd}
            </div>
            <div className="card-sub">Fees net of realized IL</div>
          </div>
        </div>
      </div>

      {/* Dual Quant Charts */}
      <div className="grid-2">
        {/* Chart 1: Concentrated Impermanent Loss Curve */}
        <div className="card">
          <div className="card-header">
            <div>
              <div className="card-title">Concentrated Impermanent Loss Curve (±{rangePct}% Range)</div>
              <div className="card-sub">Shaded emerald zone = active fee-earning tick range [Pa, Pb]</div>
            </div>
          </div>
          <svg
            width="100%"
            height="220"
            viewBox={`0 0 ${W} ${H}`}
            style={{ width: "100%", height: 220, display: "block", background: "#080d17", borderRadius: 10, border: "1px solid #1c2940" }}
          >
            <rect x={bandX1} y={padT} width={Math.max(4, bandX2 - bandX1)} height={pH} fill="rgba(20,241,149,0.10)" />
            {[0, 0.33, 0.66, 1].map((f) => {
              const ilVal = minIl * f;
              const y = ilY(ilVal);
              return (
                <g key={f}>
                  <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#172236" strokeDasharray="3 3" />
                  <text x={padL - 6} y={y + 3.5} textAnchor="end" fill="#8b9cb6" fontSize="9.5" fontFamily="JetBrains Mono">
                    {ilVal.toFixed(1)}%
                  </text>
                </g>
              );
            })}
            <line x1={ilX(1)} y1={padT} x2={ilX(1)} y2={padT + pH} stroke="#38bdf8" strokeDasharray="3 3" />
            <path d={ilPath} fill="none" stroke="#f43f5e" strokeWidth="2.4" />
            {[0.5, 0.75, 1.0, 1.25, 1.5, 1.75].map((r) => (
              <text key={r} x={ilX(r)} y={H - 8} textAnchor="middle" fill="#8b9cb6" fontSize="9.5" fontFamily="JetBrains Mono">
                {r.toFixed(2)}×
              </text>
            ))}
          </svg>
        </div>

        {/* Chart 2: Real 72-Hour Historical OHLCV LP Replay */}
        <div className="card">
          <div className="card-header">
            <div>
              <div className="card-title">Live 72h Historical OHLCV LP Replay (LP + Fees vs HODL)</div>
              <div className="card-sub">Emerald = Concentrated LP (incl. fees) · Slate dashed = HODL</div>
            </div>
          </div>
          {rData.length >= 4 ? (
            <svg
              width="100%"
              height="220"
              viewBox={`0 0 ${W} ${H}`}
              style={{ width: "100%", height: 220, display: "block", background: "#080d17", borderRadius: 10, border: "1px solid #1c2940" }}
            >
              {[0, 0.5, 1].map((f) => {
                const v = rMin + f * rSpan;
                const y = ry(v);
                return (
                  <g key={f}>
                    <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#172236" strokeDasharray="3 3" />
                    <text x={padL - 6} y={y + 3.5} textAnchor="end" fill="#8b9cb6" fontSize="9.5" fontFamily="JetBrains Mono">
                      ${Math.round(v).toLocaleString()}
                    </text>
                  </g>
                );
              })}
              <path d={hodlPath} fill="none" stroke="#8b9cb6" strokeWidth="1.8" strokeDasharray="5 3" />
              <path d={lpPath} fill="none" stroke="#14f195" strokeWidth="2.5" />
              <text x={padL + 10} y={padT + 14} fill="#14f195" fontSize="10" fontFamily="JetBrains Mono">
                LP Final: ${rData[rData.length - 1].lpNetUsd.toLocaleString()} (Fees: +${rData[rData.length - 1].cumFeesUsd})
              </text>
              <text x={padL + 10} y={padT + 28} fill="#8b9cb6" fontSize="10" fontFamily="JetBrains Mono">
                HODL Final: ${rData[rData.length - 1].hodlUsd.toLocaleString()}
              </text>
            </svg>
          ) : (
            <div className="card-sub" style={{ padding: 24 }}>Waiting for historical candles to replay...</div>
          )}
        </div>
      </div>
    </div>
  );
};

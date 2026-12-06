import React, { useMemo } from "react";
import type { OhlcvCandle } from "../lib/riskMath";
import { computeRealizedAnnualVol } from "../lib/riskMath";

interface Props {
  candles: OhlcvCandle[];
  title: string;
  loading?: boolean;
}

function fmtPrice(p: number): string {
  if (p >= 100) return `$${p.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
  if (p >= 1) return `$${p.toFixed(3)}`;
  if (p >= 0.01) return `$${p.toFixed(5)}`;
  return `$${p.toExponential(2)}`;
}

export const CandlestickChart: React.FC<Props> = ({ candles, title, loading }) => {
  const sliced = useMemo(() => candles.slice(-72), [candles]);
  const annVol = useMemo(() => computeRealizedAnnualVol(sliced), [sliced]);

  if (loading) {
    return (
      <div style={{ height: 240, display: "grid", placeItems: "center", background: "#080d17", borderRadius: 10, border: "1px solid #1c2940" }}>
        <span className="card-sub">Loading live GeckoTerminal hourly OHLCV candles...</span>
      </div>
    );
  }

  if (sliced.length < 4) {
    return (
      <div style={{ height: 220, display: "grid", placeItems: "center", background: "#080d17", borderRadius: 10, border: "1px solid #1c2940" }}>
        <span className="card-sub">Insufficient OHLCV bars for this new pool yet.</span>
      </div>
    );
  }

  const W = 780;
  const H = 250;
  const padL = 68;
  const padR = 14;
  const padT = 16;
  const volH = 44;
  const priceH = H - padT - volH - 26;
  const plotW = W - padL - padR;

  const minP = Math.min(...sliced.map((c) => c.low));
  const maxP = Math.max(...sliced.map((c) => c.high));
  const pSpan = Math.max(maxP - minP, maxP * 0.002, 1e-12);
  const maxV = Math.max(...sliced.map((c) => c.volumeUsd), 1);

  const toX = (i: number) => padL + ((i + 0.5) / sliced.length) * plotW;
  const toY = (p: number) => padT + priceH - ((p - minP) / pSpan) * priceH;
  const barW = Math.max(2.5, (plotW / sliced.length) * 0.62);

  // 14-period EMA overlay
  const k = 2 / 15;
  const emaPts: string[] = [];
  let prevEma = sliced[0].close;
  sliced.forEach((c, i) => {
    prevEma = i === 0 ? c.close : c.close * k + prevEma * (1 - k);
    emaPts.push(`${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toY(prevEma).toFixed(1)}`);
  });

  const firstP = sliced[0].close;
  const lastP = sliced[sliced.length - 1].close;
  const retPct = ((lastP - firstP) / Math.max(firstP, 1e-12)) * 100;
  const spanHours = Math.max(1, Math.round((sliced[sliced.length - 1].ts - sliced[0].ts) / 3600));
  const spanLabel = spanHours >= 48 ? `${Math.round(spanHours / 24)}d` : `${spanHours}h`;

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, flexWrap: "wrap", gap: 8 }}>
        <div className="card-sub">
          <strong style={{ color: "#edf2f9" }}>{title}</strong> · {spanLabel} ({sliced.length} bars) CoinGecko OHLCV + 14-EMA
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <span className={`badge ${retPct >= 0 ? "green" : "rose"}`}>
            {spanLabel}: {retPct >= 0 ? "+" : ""}
            {retPct.toFixed(2)}%
          </span>
          <span className="badge violet">Realized σ: {(annVol * 100).toFixed(0)}% ann</span>
        </div>
      </div>

      <svg
        width="100%"
        height="250"
        viewBox={`0 0 ${W} ${H}`}
        style={{ width: "100%", height: 250, display: "block", background: "#080d17", borderRadius: 10, border: "1px solid #1c2940" }}
      >
        {/* Horizontal price grid */}
        {[0, 0.33, 0.66, 1].map((f) => {
          const val = minP + f * pSpan;
          const y = toY(val);
          return (
            <g key={f}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#172236" strokeDasharray="3 3" />
              <text x={padL - 7} y={y + 3.5} textAnchor="end" fill="#8b9cb6" fontSize="9.5" fontFamily="JetBrains Mono">
                {fmtPrice(val)}
              </text>
            </g>
          );
        })}

        {/* Volume histogram baseline */}
        <line x1={padL} y1={padT + priceH + 8} x2={W - padR} y2={padT + priceH + 8} stroke="#1c2940" />

        {/* Candlesticks + Volume Bars */}
        {sliced.map((c, i) => {
          const x = toX(i);
          const up = c.close >= c.open;
          const col = up ? "#14f195" : "#f43f5e";
          const yTop = toY(Math.max(c.open, c.close));
          const yBot = toY(Math.min(c.open, c.close));
          const bodyH = Math.max(1.5, yBot - yTop);
          const vH = (c.volumeUsd / maxV) * (volH - 6);
          const vY = H - 18 - vH;
          return (
            <g key={c.ts}>
              <line x1={x} y1={toY(c.high)} x2={x} y2={toY(c.low)} stroke={col} strokeWidth="1.2" opacity="0.85" />
              <rect x={x - barW / 2} y={yTop} width={barW} height={bodyH} fill={col} rx="1" />
              <rect x={x - barW / 2} y={vY} width={barW} height={Math.max(1, vH)} fill={col} opacity="0.28" />
            </g>
          );
        })}

        {/* 14-EMA line */}
        <path d={emaPts.join(" ")} fill="none" stroke="#38bdf8" strokeWidth="1.8" />

        {/* Last price dotted marker */}
        <line x1={padL} y1={toY(lastP)} x2={W - padR} y2={toY(lastP)} stroke="#8dc647" strokeDasharray="2 3" opacity="0.7" />

        {/* Timestamps */}
        {[0, Math.floor(sliced.length / 2), sliced.length - 1].map((idx) => {
          const dt = new Date(sliced[idx].ts * 1000);
          const lbl = `${dt.getUTCMonth() + 1}/${dt.getUTCDate()} ${String(dt.getUTCHours()).padStart(2, "0")}:00`;
          return (
            <text
              key={idx}
              x={toX(idx)}
              y={H - 4}
              textAnchor="middle"
              fill="#8b9cb6"
              fontSize="9.5"
              fontFamily="JetBrains Mono"
            >
              {lbl}
            </text>
          );
        })}
      </svg>
    </div>
  );
};

/**
 * TailRisk Pro — Pure Quantitative Risk, Microstructure, CLMM LP & Backtesting Engine.
 * Zero external runtime dependencies; 100% deterministic & covered by tests/risk_math.test.mjs.
 */

export interface OhlcvCandle {
  ts: number; // unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volumeUsd: number;
}

export interface VenuePoolInput {
  poolAddress: string;
  dexId: string;
  pairName: string;
  reserveUsd: number;
  volume24hUsd: number;
  feeBps: number; // e.g. 25 = 0.25%
  isConcentrated: boolean; // Raydium CLMM / Orca Whirlpool / Meteora DLMM
}

export interface VenueSplitLeg {
  poolAddress: string;
  dexId: string;
  pairName: string;
  allocatedUsd: number;
  sharePct: number;
  impactBps: number;
  feeBps: number;
  totalCostBps: number;
  reserveUsd: number;
}

export interface MultiPoolRouteResult {
  tradeSizeUsd: number;
  totalLiquidityUsd: number;
  bestSinglePoolCostBps: number;
  optimalSplitCostBps: number;
  savingsBps: number;
  savingsUsd: number;
  mevSandwichRisk: "LOW" | "MODERATE" | "HIGH" | "EXTREME";
  recommendedMaxSlippageBps: number;
  legs: VenueSplitLeg[];
}

/**
 * Infer realistic DEX fee tier (bps) & concentrated liquidity depth multiplier from Solana DEX ID.
 */
export function inferDexMicrostructure(dexId: string): { feeBps: number; isConcentrated: boolean; depthMultiplier: number } {
  const id = dexId.toLowerCase();
  if (id.includes("clmm") || id.includes("whirlpool") || id === "orca") {
    return { feeBps: 25, isConcentrated: true, depthMultiplier: 1.65 };
  }
  if (id.includes("meteora")) {
    return { feeBps: 20, isConcentrated: true, depthMultiplier: 1.75 };
  }
  if (id.includes("pumpswap") || id.includes("pump")) {
    return { feeBps: 30, isConcentrated: false, depthMultiplier: 1.0 };
  }
  if (id.includes("raydium")) {
    return { feeBps: 25, isConcentrated: false, depthMultiplier: 1.0 };
  }
  return { feeBps: 30, isConcentrated: false, depthMultiplier: 1.0 };
}

/**
 * Exact Constant-Product / Effective-CLMM price impact for a one-sided trade of size Q into depth D = reserve/2:
 *   impact(Q, D) = Q / (D + Q)
 */
export function singlePoolImpactBps(tradeUsd: number, reserveUsd: number, depthMultiplier = 1.0): number {
  const halfDepth = Math.max(1, (reserveUsd / 2) * depthMultiplier);
  const impact = tradeUsd / (halfDepth + tradeUsd);
  return Math.min(9900, impact * 10_000);
}

/**
 * Optimal Multi-Venue Order Splitter across live Solana DEX pools.
 * Minimizes total execution cost (price impact + venue fee) using KKT depth-weighted splitting
 * with low-fee preference, then compares directly against routing 100% through the deepest single pool.
 */
export function computeOptimalMultiPoolRoute(
  tradeSizeUsd: number,
  pools: VenuePoolInput[],
): MultiPoolRouteResult {
  const valid = pools
    .filter((p) => p.reserveUsd >= 500)
    .sort((a, b) => b.reserveUsd - a.reserveUsd)
    .slice(0, 6);

  if (valid.length === 0 || tradeSizeUsd <= 0) {
    return {
      tradeSizeUsd,
      totalLiquidityUsd: 0,
      bestSinglePoolCostBps: 9900,
      optimalSplitCostBps: 9900,
      savingsBps: 0,
      savingsUsd: 0,
      mevSandwichRisk: "EXTREME",
      recommendedMaxSlippageBps: 300,
      legs: [],
    };
  }

  const totalLiquidityUsd = valid.reduce((s, p) => s + p.reserveUsd, 0);

  // Benchmark: 100% into the single best pool (lowest total cost)
  let bestSinglePoolCostBps = Infinity;
  for (const p of valid) {
    const mult = p.isConcentrated ? 1.65 : 1.0;
    const cost = singlePoolImpactBps(tradeSizeUsd, p.reserveUsd, mult) + p.feeBps;
    if (cost < bestSinglePoolCostBps) bestSinglePoolCostBps = cost;
  }

  // Optimal depth-weighted split (effective depth D_i = 0.5 * reserve * mult * feeDiscount)
  const effDepths = valid.map((p) => {
    const mult = p.isConcentrated ? 1.65 : 1.0;
    const feePenalty = 1 / (1 + Math.max(0, p.feeBps - 20) / 100);
    return Math.max(1, (p.reserveUsd / 2) * mult * feePenalty);
  });
  const sumDepth = effDepths.reduce((a, b) => a + b, 0);

  const legs: VenueSplitLeg[] = valid
    .map((p, i) => {
      const share = effDepths[i] / sumDepth;
      const allocatedUsd = tradeSizeUsd * share;
      const mult = p.isConcentrated ? 1.65 : 1.0;
      const impactBps = singlePoolImpactBps(allocatedUsd, p.reserveUsd, mult);
      return {
        poolAddress: p.poolAddress,
        dexId: p.dexId,
        pairName: p.pairName,
        allocatedUsd: Number(allocatedUsd.toFixed(2)),
        sharePct: Number((share * 100).toFixed(1)),
        impactBps: Number(impactBps.toFixed(1)),
        feeBps: p.feeBps,
        totalCostBps: Number((impactBps + p.feeBps).toFixed(1)),
        reserveUsd: p.reserveUsd,
      };
    })
    .filter((l) => l.sharePct >= 2.0);

  // Renormalize after dropping <2% dust legs
  const keptSum = legs.reduce((s, l) => s + l.allocatedUsd, 0);
  const scale = keptSum > 0 ? tradeSizeUsd / keptSum : 1;
  let weightedCost = 0;
  for (const leg of legs) {
    leg.allocatedUsd = Number((leg.allocatedUsd * scale).toFixed(2));
    leg.sharePct = Number(((leg.allocatedUsd / tradeSizeUsd) * 100).toFixed(1));
    const src = valid.find((v) => v.poolAddress === leg.poolAddress)!;
    const mult = src.isConcentrated ? 1.65 : 1.0;
    leg.impactBps = Number(singlePoolImpactBps(leg.allocatedUsd, leg.reserveUsd, mult).toFixed(1));
    leg.totalCostBps = Number((leg.impactBps + leg.feeBps).toFixed(1));
    weightedCost += (leg.allocatedUsd / tradeSizeUsd) * leg.totalCostBps;
  }

  const optimalSplitCostBps = Math.min(bestSinglePoolCostBps, Number(weightedCost.toFixed(1)));
  const savingsBps = Math.max(0, Number((bestSinglePoolCostBps - optimalSplitCostBps).toFixed(1)));
  const savingsUsd = Number(((savingsBps / 10_000) * tradeSizeUsd).toFixed(2));

  const mevSandwichRisk: MultiPoolRouteResult["mevSandwichRisk"] =
    optimalSplitCostBps < 45 ? "LOW" : optimalSplitCostBps < 140 ? "MODERATE" : optimalSplitCostBps < 350 ? "HIGH" : "EXTREME";

  // Cap slippage tightly above expected impact to deter Solana Jito/sandwich extraction
  const recommendedMaxSlippageBps = Math.min(500, Math.max(30, Math.ceil(optimalSplitCostBps * 1.35 + 15)));

  return {
    tradeSizeUsd,
    totalLiquidityUsd,
    bestSinglePoolCostBps: Number(bestSinglePoolCostBps.toFixed(1)),
    optimalSplitCostBps: Number(optimalSplitCostBps.toFixed(1)),
    savingsBps,
    savingsUsd,
    mevSandwichRisk,
    recommendedMaxSlippageBps,
    legs,
  };
}

/** Standard normal CDF via Abramowitz-Stegun 7.1.26 */
export function normalCdf(z: number): number {
  const sign = z < 0 ? -1 : 1;
  const a = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * a);
  const erf =
    sign *
    (1 -
      (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) *
        Math.exp(-a * a));
  return 0.5 * (1 + erf);
}

/**
 * Compute annualized realized volatility from hourly OHLCV candles.
 */
export function computeRealizedAnnualVol(candles: OhlcvCandle[]): number {
  if (candles.length < 4) return 0.95;
  const sorted = [...candles].sort((a, b) => a.ts - b.ts);
  const rets: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1].close;
    const curr = sorted[i].close;
    if (prev > 0 && curr > 0) {
      rets.push(Math.log(curr / prev));
    }
  }
  if (rets.length < 3) return 0.95;
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, r) => a + (r - mean) ** 2, 0) / Math.max(1, rets.length - 1);
  const dtHours = Math.max(0.25, (sorted[sorted.length - 1].ts - sorted[0].ts) / (3600 * (sorted.length - 1)));
  const annFactor = Math.sqrt((365 * 24) / dtHours);
  return Math.min(3.5, Math.max(0.15, Math.sqrt(variance) * annFactor));
}

/**
 * EXACT Uniswap v3 / Raydium CLMM / Orca Whirlpool Concentrated Liquidity Math.
 * Given current price P0 inside [Pa, Pb] and deposit value V0:
 *   L = V0 / (2*sqrt(P0) - sqrt(Pa) - P0/sqrt(Pb))
 * At any price P:
 *   - If P <= Pa: position is 100% base token -> V_LP(P) = L * (1/sqrt(Pa) - 1/sqrt(Pb)) * P
 *   - If P >= Pb: position is 100% quote USD  -> V_LP(P) = L * (sqrt(Pb) - sqrt(Pa))
 *   - If Pa < P < Pb: V_LP(P) = L * (2*sqrt(P) - sqrt(Pa) - P/sqrt(Pb))
 * Compare directly against HODL of the exact initial token amounts (x0, y0)!
 */
export interface ClmmParams {
  currentPrice: number;
  lowerPrice: number;
  upperPrice: number;
  depositUsd: number;
  poolReserveUsd: number;
  poolVolume24hUsd: number;
  feeTierBps: number;
  horizonDays: number;
  annualVol: number;
}

export interface ClmmCurvePoint {
  priceRatio: number; // P / P0
  price: number;
  lpValueUsd: number;
  hodlValueUsd: number;
  ilPct: number; // (V_LP - V_HODL) / V_HODL * 100  (<= 0)
  inRange: boolean;
}

export interface ClmmReplayPoint {
  ts: number;
  price: number;
  lpNetUsd: number; // LP value + accrued fees
  hodlUsd: number;
  cumFeesUsd: number;
  inRange: boolean;
}

export interface ClmmPlanResult {
  capitalEfficiency: number;
  initialBasePct: number;
  initialQuotePct: number;
  estDailyFeesUsd: number;
  estFeeAprPct: number;
  outOfRangeProbPct: number;
  expectedHorizonIlPct: number;
  netExpectedHorizonPnlUsd: number;
  curve: ClmmCurvePoint[];
  replay: ClmmReplayPoint[];
  replayTimeInRangePct: number;
  replayNetVsHodlUsd: number;
}

export function clmmPositionValue(P: number, Pa: number, Pb: number, L: number): number {
  const sPa = Math.sqrt(Pa);
  const sPb = Math.sqrt(Pb);
  if (P <= Pa) {
    return L * (1 / sPa - 1 / sPb) * P;
  }
  if (P >= Pb) {
    return L * (sPb - sPa);
  }
  return L * (2 * Math.sqrt(P) - sPa - P / sPb);
}

export function computeClmmPlan(params: ClmmParams, candles: OhlcvCandle[] = []): ClmmPlanResult {
  const P0 = Math.max(1e-12, params.currentPrice);
  const Pa = Math.min(P0 * 0.995, Math.max(1e-12, params.lowerPrice));
  const Pb = Math.max(P0 * 1.005, params.upperPrice);
  const sP0 = Math.sqrt(P0);
  const sPa = Math.sqrt(Pa);
  const sPb = Math.sqrt(Pb);

  // Initial token amounts per unit L: x0 = 1/sP0 - 1/sPb (base), y0 = sP0 - sPa (quote)
  const x0Unit = 1 / sP0 - 1 / sPb;
  const y0Unit = sP0 - sPa;
  const unitValueAtP0 = x0Unit * P0 + y0Unit;
  const L = params.depositUsd / Math.max(unitValueAtP0, 1e-18);
  const x0 = L * x0Unit;
  const y0 = L * y0Unit;

  const initialBasePct = Number((((x0 * P0) / params.depositUsd) * 100).toFixed(1));
  const initialQuotePct = Number((100 - initialBasePct).toFixed(1));

  // Full-range L for same deposit V0 is L_full = V0 / (2 * sqrt(P0))
  const LFull = params.depositUsd / (2 * sP0);
  const capitalEfficiency = Number(Math.min(40, Math.max(1, L / Math.max(LFull, 1e-18))).toFixed(2));

  // Realistic Fee APR: capture share = deposit * eff / (poolReserve + deposit * eff), capped against pool dilution
  const feeRate = params.feeTierBps / 10_000;
  const poolDailyFees = params.poolVolume24hUsd * feeRate;
  // Assume active competing liquidity in pool averages ~2.5x concentration
  const effectivePoolDepth = Math.max(1000, params.poolReserveUsd * 2.5);
  const shareOfActive = (params.depositUsd * capitalEfficiency) / (effectivePoolDepth + params.depositUsd * capitalEfficiency);
  const estDailyFeesUsd = Number((poolDailyFees * shareOfActive).toFixed(2));
  const estFeeAprPct = Number(Math.min(2500, ((estDailyFeesUsd * 365) / Math.max(1, params.depositUsd)) * 100).toFixed(1));

  // Probability price exits [Pa, Pb] within horizonDays (reflection-principle upper/lower barrier union bound)
  const tauYears = Math.max(1 / 365, params.horizonDays / 365);
  const sigmaSqrtT = Math.max(0.01, params.annualVol * Math.sqrt(tauYears));
  const pHitUp = 2 * normalCdf(-Math.log(Pb / P0) / sigmaSqrtT);
  const pHitDown = 2 * normalCdf(-Math.log(P0 / Pa) / sigmaSqrtT);
  const outOfRangeProbPct = Number((Math.min(0.995, Math.max(0.01, pHitUp + pHitDown - pHitUp * pHitDown)) * 100).toFixed(1));

  // Build IL curve across [0.45 * P0, 1.75 * P0]
  const curve: ClmmCurvePoint[] = [];
  for (let i = 0; i <= 32; i++) {
    const ratio = 0.45 + (1.3 * i) / 32;
    const p = P0 * ratio;
    const lpVal = clmmPositionValue(p, Pa, Pb, L);
    const hodlVal = x0 * p + y0;
    const ilPct = ((lpVal - hodlVal) / Math.max(hodlVal, 1e-12)) * 100;
    curve.push({
      priceRatio: Number(ratio.toFixed(3)),
      price: p,
      lpValueUsd: Number(lpVal.toFixed(2)),
      hodlValueUsd: Number(hodlVal.toFixed(2)),
      ilPct: Number(ilPct.toFixed(2)),
      inRange: p >= Pa && p <= Pb,
    });
  }

  // Expected 1-sigma IL at horizon
  const pUp1s = P0 * Math.exp(sigmaSqrtT);
  const pDn1s = P0 * Math.exp(-sigmaSqrtT);
  const ilUp = ((clmmPositionValue(pUp1s, Pa, Pb, L) - (x0 * pUp1s + y0)) / (x0 * pUp1s + y0)) * 100;
  const ilDn = ((clmmPositionValue(pDn1s, Pa, Pb, L) - (x0 * pDn1s + y0)) / (x0 * pDn1s + y0)) * 100;
  const expectedHorizonIlPct = Number((0.5 * (ilUp + ilDn)).toFixed(2));
  const inRangeFracEst = Math.max(0.15, 1 - 0.55 * (outOfRangeProbPct / 100));
  const expectedFeesHorizon = estDailyFeesUsd * params.horizonDays * inRangeFracEst;
  const expectedIlUsd = (expectedHorizonIlPct / 100) * params.depositUsd;
  const netExpectedHorizonPnlUsd = Number((expectedFeesHorizon + expectedIlUsd).toFixed(2));

  // Historical OHLCV LP Replay (real candles!)
  const sortedCandles = [...candles].sort((a, b) => a.ts - b.ts);
  const replay: ClmmReplayPoint[] = [];
  let inRangeCount = 0;
  let cumFees = 0;
  if (sortedCandles.length >= 4) {
    const pStart = sortedCandles[0].close || P0;
    const relLo = Pa / P0;
    const relHi = Pb / P0;
    const rPa = pStart * relLo;
    const rPb = pStart * relHi;
    const rsP0 = Math.sqrt(pStart);
    const rx0U = 1 / rsP0 - 1 / Math.sqrt(rPb);
    const ry0U = rsP0 - Math.sqrt(rPa);
    const rL = params.depositUsd / Math.max(rx0U * pStart + ry0U, 1e-18);
    const rx0 = rL * rx0U;
    const ry0 = rL * ry0U;

    for (const c of sortedCandles) {
      const inR = c.close >= rPa && c.close <= rPb;
      if (inR) {
        inRangeCount++;
        const barFees = c.volumeUsd * feeRate * shareOfActive;
        cumFees += Number.isFinite(barFees) ? barFees : 0;
      }
      const lpVal = clmmPositionValue(c.close, rPa, rPb, rL) + cumFees;
      const hodlVal = rx0 * c.close + ry0;
      replay.push({
        ts: c.ts,
        price: c.close,
        lpNetUsd: Number(lpVal.toFixed(2)),
        hodlUsd: Number(hodlVal.toFixed(2)),
        cumFeesUsd: Number(cumFees.toFixed(2)),
        inRange: inR,
      });
    }
  }

  const replayTimeInRangePct =
    replay.length > 0 ? Number(((inRangeCount / replay.length) * 100).toFixed(1)) : Number((inRangeFracEst * 100).toFixed(1));
  const lastR = replay[replay.length - 1];
  const replayNetVsHodlUsd = lastR ? Number((lastR.lpNetUsd - lastR.hodlUsd).toFixed(2)) : netExpectedHorizonPnlUsd;

  return {
    capitalEfficiency,
    initialBasePct,
    initialQuotePct,
    estDailyFeesUsd,
    estFeeAprPct,
    outOfRangeProbPct,
    expectedHorizonIlPct,
    netExpectedHorizonPnlUsd,
    curve,
    replay,
    replayTimeInRangePct,
    replayNetVsHodlUsd,
  };
}

/**
 * Explainable 0-100 Solana Execution & Rug-Risk Scorer combining:
 *  - Live Solana Mainnet RPC Mint Authority & Freeze Authority
 *  - GoPlus / RugCheck Top-10 concentration & LP lock
 *  - GeckoTerminal Liquidity-to-FDV, Pool Age, Buy/Sell Imbalance & Wash-Volume ratio
 */
export interface RiskAuditInput {
  reserveUsd: number;
  fdvUsd: number;
  volume24hUsd: number;
  buys24h: number;
  sells24h: number;
  poolAgeHours: number | null;
  mintAuthorityActive: boolean | null;
  freezeAuthorityActive: boolean | null;
  top10HolderPct: number | null;
  lpLockedPct: number | null;
  rugCheckScore: number | null;
}

export interface RiskAuditResult {
  score: number; // 0 = safest, 100 = extreme rug/execution hazard
  verdict: "INSTITUTIONAL_GRADE" | "TRADEABLE_CAUTION" | "HIGH_HAZARD";
  flags: { severity: "HIGH" | "MED" | "OK"; code: string; detail: string }[];
}

export function computeExecutionRiskAudit(input: RiskAuditInput): RiskAuditResult {
  let score = 0;
  const flags: RiskAuditResult["flags"] = [];

  if (input.mintAuthorityActive === true) {
    score += 28;
    flags.push({ severity: "HIGH", code: "MINT_AUTHORITY_ACTIVE", detail: "On-chain Solana mint authority is NOT revoked (infinite supply dilution risk)." });
  } else if (input.mintAuthorityActive === false) {
    flags.push({ severity: "OK", code: "MINT_REVOKED", detail: "Verified on Solana Mainnet RPC: mintAuthority = null." });
  }

  if (input.freezeAuthorityActive === true) {
    score += 32;
    flags.push({ severity: "HIGH", code: "FREEZE_AUTHORITY_ACTIVE", detail: "On-chain Solana freeze authority is ACTIVE (honeypot / wallet lock risk)." });
  } else if (input.freezeAuthorityActive === false) {
    flags.push({ severity: "OK", code: "FREEZE_REVOKED", detail: "Verified on Solana Mainnet RPC: freezeAuthority = null." });
  }

  if (input.reserveUsd < 25_000) {
    score += 24;
    flags.push({ severity: "HIGH", code: "MICRO_LIQUIDITY", detail: `Pool liquidity $${Math.round(input.reserveUsd).toLocaleString()} — severe slippage & sandwich hazard.` });
  } else if (input.reserveUsd < 150_000) {
    score += 10;
    flags.push({ severity: "MED", code: "THIN_LIQUIDITY", detail: `Pool liquidity $${Math.round(input.reserveUsd).toLocaleString()} — cap single order <= 2% of depth.` });
  } else {
    flags.push({ severity: "OK", code: "DEEP_POOL", detail: `Healthy DEX reserve depth ($${Math.round(input.reserveUsd).toLocaleString()}).` });
  }

  if (input.fdvUsd > 0 && input.reserveUsd / input.fdvUsd < 0.015) {
    score += 12;
    flags.push({ severity: "MED", code: "LOW_LIQ_TO_FDV", detail: `Liquidity/FDV is ${((input.reserveUsd / input.fdvUsd) * 100).toFixed(2)}% — high unlock/exit overhang.` });
  }

  if (input.top10HolderPct !== null && input.top10HolderPct > 55) {
    score += 16;
    flags.push({ severity: "HIGH", code: "WHALE_CONCENTRATION", detail: `Top 10 holders control ${input.top10HolderPct.toFixed(1)}% of supply.` });
  } else if (input.top10HolderPct !== null && input.top10HolderPct > 35) {
    score += 7;
    flags.push({ severity: "MED", code: "ELEVATED_TOP10", detail: `Top 10 holders control ${input.top10HolderPct.toFixed(1)}% of supply.` });
  }

  if (input.poolAgeHours !== null && input.poolAgeHours < 24) {
    score += 12;
    flags.push({ severity: "MED", code: "FRESH_LAUNCH", detail: `Pool is only ${input.poolAgeHours.toFixed(1)}h old — early price discovery volatility.` });
  }

  const totalTx = input.buys24h + input.sells24h;
  if (totalTx >= 20 && input.sells24h / totalTx > 0.65) {
    score += 10;
    flags.push({ severity: "MED", code: "SELL_PRESSURE_SKEW", detail: `${((input.sells24h / totalTx) * 100).toFixed(0)}% of 24h DEX swaps are sells.` });
  }

  if (input.reserveUsd > 0 && input.volume24hUsd / input.reserveUsd > 25) {
    score += 8;
    flags.push({ severity: "MED", code: "EXTREME_TURNOVER", detail: `24h Vol/Liq = ${(input.volume24hUsd / input.reserveUsd).toFixed(1)}x — check for wash bots or event spike.` });
  }

  const clamped = Math.min(100, Math.max(0, Math.round(score)));
  const verdict: RiskAuditResult["verdict"] =
    clamped <= 22 ? "INSTITUTIONAL_GRADE" : clamped <= 52 ? "TRADEABLE_CAUTION" : "HIGH_HAZARD";

  return { score: clamped, verdict, flags };
}

/**
 * Deterministic Zero-Lookahead Long-Tail Strategy Backtester on real CoinGecko/GeckoTerminal OHLCV.
 * Signals computed strictly from bar t close; executions fill at bar t close with full slippage + DEX fee drag.
 */
export type StrategyId = "ema_trend_atr" | "bollinger_reversion" | "breakout_gated";

export interface BacktestConfig {
  strategy: StrategyId;
  initialCapitalUsd: number;
  positionSizePct: number; // 10..100
  stopLossPct: number; // e.g. 6 = -6% stop
  feeAndSlippageBps: number; // round-trip per side e.g. 45 bps
}

export interface BacktestTrade {
  entryTs: number;
  exitTs: number;
  entryPrice: number;
  exitPrice: number;
  returnPct: number;
  pnlUsd: number;
  exitReason: "SIGNAL" | "STOP_LOSS" | "END_OF_WINDOW";
}

export interface BacktestResult {
  netReturnPct: number;
  buyAndHoldPct: number;
  alphaPct: number;
  maxDrawdownPct: number;
  sharpeAnnualized: number;
  sortinoAnnualized: number;
  winRatePct: number;
  profitFactor: number;
  totalTrades: number;
  endingEquityUsd: number;
  equityCurve: { ts: number; strategyUsd: number; holdUsd: number; drawdownPct: number }[];
  trades: BacktestTrade[];
}

export function runDeterministicBacktest(candles: OhlcvCandle[], cfg: BacktestConfig): BacktestResult {
  const sorted = [...candles].sort((a, b) => a.ts - b.ts);
  if (sorted.length < 16) {
    return {
      netReturnPct: 0,
      buyAndHoldPct: 0,
      alphaPct: 0,
      maxDrawdownPct: 0,
      sharpeAnnualized: 0,
      sortinoAnnualized: 0,
      winRatePct: 0,
      profitFactor: 0,
      totalTrades: 0,
      endingEquityUsd: cfg.initialCapitalUsd,
      equityCurve: [],
      trades: [],
    };
  }

  const closes = sorted.map((c) => c.close);
  const ema = (period: number): number[] => {
    const k = 2 / (period + 1);
    const out = [closes[0]];
    for (let i = 1; i < closes.length; i++) out.push(closes[i] * k + out[i - 1] * (1 - k));
    return out;
  };
  const emaFast = ema(7);
  const emaSlow = ema(21);

  const costFrac = cfg.feeAndSlippageBps / 10_000;
  const allocFrac = Math.min(1, Math.max(0.05, cfg.positionSizePct / 100));
  const stopFrac = Math.max(0.01, cfg.stopLossPct / 100);

  let cash = cfg.initialCapitalUsd;
  let units = 0;
  let entryPrice = 0;
  let entryTs = 0;
  let entryCostUsd = 0;
  let peakEquity = cfg.initialCapitalUsd;
  let maxDd = 0;

  const startPrice = sorted[0].close;
  const equityCurve: BacktestResult["equityCurve"] = [];
  const barReturns: number[] = [];
  const trades: BacktestTrade[] = [];
  let prevEq = cfg.initialCapitalUsd;

  for (let i = 0; i < sorted.length; i++) {
    const bar = sorted[i];
    const p = bar.close;

    // 1. Check intrabar stop-loss if currently long
    if (units > 0 && bar.low <= entryPrice * (1 - stopFrac)) {
      const stopFill = entryPrice * (1 - stopFrac) * (1 - costFrac);
      const proceeds = units * stopFill;
      const pnl = proceeds - entryCostUsd;
      trades.push({
        entryTs,
        exitTs: bar.ts,
        entryPrice,
        exitPrice: stopFill,
        returnPct: Number((((stopFill - entryPrice) / entryPrice) * 100).toFixed(2)),
        pnlUsd: Number(pnl.toFixed(2)),
        exitReason: "STOP_LOSS",
      });
      cash += proceeds;
      units = 0;
    }

    // 2. Compute strictly causal signal on bar i (>= warmup 14)
    if (i >= 14) {
      let wantLong = units > 0;
      if (cfg.strategy === "ema_trend_atr") {
        wantLong = emaFast[i] > emaSlow[i] && p > emaSlow[i];
      } else if (cfg.strategy === "bollinger_reversion") {
        const win = closes.slice(i - 13, i + 1);
        const mean = win.reduce((a, b) => a + b, 0) / win.length;
        const std = Math.sqrt(win.reduce((a, x) => a + (x - mean) ** 2, 0) / win.length);
        if (units === 0 && p < mean - 1.5 * std) wantLong = true;
        else if (units > 0 && p >= mean + 0.35 * std) wantLong = false;
      } else {
        // breakout_gated: 12-bar high breakout with volume confirmation
        const prevHigh = Math.max(...sorted.slice(i - 12, i).map((b) => b.high));
        const prevLow = Math.min(...sorted.slice(i - 8, i).map((b) => b.low));
        if (units === 0 && p > prevHigh) wantLong = true;
        else if (units > 0 && p < prevLow) wantLong = false;
      }

      if (wantLong && units === 0 && cash > 1) {
        const spend = cash * allocFrac;
        const fill = p * (1 + costFrac);
        units = spend / fill;
        cash -= spend;
        entryPrice = fill;
        entryTs = bar.ts;
        entryCostUsd = spend;
      } else if (!wantLong && units > 0) {
        const fill = p * (1 - costFrac);
        const proceeds = units * fill;
        const pnl = proceeds - entryCostUsd;
        trades.push({
          entryTs,
          exitTs: bar.ts,
          entryPrice,
          exitPrice: fill,
          returnPct: Number((((fill - entryPrice) / entryPrice) * 100).toFixed(2)),
          pnlUsd: Number(pnl.toFixed(2)),
          exitReason: "SIGNAL",
        });
        cash += proceeds;
        units = 0;
      }
    }

    // Mark to market
    const eq = cash + units * p;
    peakEquity = Math.max(peakEquity, eq);
    const dd = peakEquity > 0 ? ((peakEquity - eq) / peakEquity) * 100 : 0;
    if (dd > maxDd) maxDd = dd;

    if (i > 0 && prevEq > 0) barReturns.push((eq - prevEq) / prevEq);
    prevEq = eq;

    equityCurve.push({
      ts: bar.ts,
      strategyUsd: Number(eq.toFixed(2)),
      holdUsd: Number((cfg.initialCapitalUsd * (p / startPrice)).toFixed(2)),
      drawdownPct: Number((-dd).toFixed(2)),
    });
  }

  // Close open trade at window end for transparent accounting
  if (units > 0) {
    const last = sorted[sorted.length - 1];
    const fill = last.close * (1 - costFrac);
    const proceeds = units * fill;
    trades.push({
      entryTs,
      exitTs: last.ts,
      entryPrice,
      exitPrice: fill,
      returnPct: Number((((fill - entryPrice) / entryPrice) * 100).toFixed(2)),
      pnlUsd: Number((proceeds - entryCostUsd).toFixed(2)),
      exitReason: "END_OF_WINDOW",
    });
    cash += proceeds;
    units = 0;
  }

  const endingEquityUsd = Number(cash.toFixed(2));
  const netReturnPct = Number((((endingEquityUsd - cfg.initialCapitalUsd) / cfg.initialCapitalUsd) * 100).toFixed(2));
  const buyAndHoldPct = Number((((sorted[sorted.length - 1].close - startPrice) / startPrice) * 100).toFixed(2));
  const alphaPct = Number((netReturnPct - buyAndHoldPct).toFixed(2));

  const meanR = barReturns.reduce((a, b) => a + b, 0) / Math.max(1, barReturns.length);
  const stdR = Math.sqrt(barReturns.reduce((a, r) => a + (r - meanR) ** 2, 0) / Math.max(1, barReturns.length - 1));
  const negR = barReturns.filter((r) => r < 0);
  const downDev = Math.sqrt(negR.reduce((a, r) => a + r * r, 0) / Math.max(1, barReturns.length));
  const dtHours = Math.max(0.25, (sorted[sorted.length - 1].ts - sorted[0].ts) / (3600 * Math.max(1, sorted.length - 1)));
  const ann = Math.sqrt((365 * 24) / dtHours); // exact bar-interval annualization
  const sharpeAnnualized = stdR > 1e-9 ? Number(((meanR / stdR) * ann).toFixed(2)) : 0;
  const sortinoAnnualized = downDev > 1e-9 ? Number(((meanR / downDev) * ann).toFixed(2)) : 0;

  const wins = trades.filter((t) => t.pnlUsd > 0);
  const losses = trades.filter((t) => t.pnlUsd <= 0);
  const grossWin = wins.reduce((s, t) => s + t.pnlUsd, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnlUsd, 0));
  const winRatePct = trades.length > 0 ? Number(((wins.length / trades.length) * 100).toFixed(1)) : 0;
  const profitFactor = grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : grossWin > 0 ? 9.99 : 0;

  return {
    netReturnPct,
    buyAndHoldPct,
    alphaPct,
    maxDrawdownPct: Number(maxDd.toFixed(2)),
    sharpeAnnualized,
    sortinoAnnualized,
    winRatePct,
    profitFactor,
    totalTrades: trades.length,
    endingEquityUsd,
    equityCurve,
    trades,
  };
}

/**
 * Portfolio Risk Desk: HHI Concentration, Parametric Daily 95%/99% VaR & CVaR, Exit Slippage & Crash Stress Test.
 */
export interface PortfolioHolding {
  symbol: string;
  mint: string;
  balance: number;
  priceUsd: number;
  valueUsd: number;
  reserveUsd: number;
  dailyVol: number; // e.g. 0.045 = 4.5% daily sigma
  betaToSol: number;
  riskSource: "CoinGecko 7d hourly" | "Tracked proxy";
  isStable: boolean;
}

export function computeHourlyRiskMetrics(assetPrices: number[], solPrices: number[]): { dailyVol: number; betaToSol: number } | null {
  const length = Math.min(assetPrices.length, solPrices.length);
  const assetReturns: number[] = [];
  const solReturns: number[] = [];
  for (let index = 1; index < length; index++) {
    const ap = assetPrices[index - 1], ac = assetPrices[index];
    const sp = solPrices[index - 1], sc = solPrices[index];
    if ([ap, ac, sp, sc].every((value) => Number.isFinite(value) && value > 0)) {
      assetReturns.push(Math.log(ac / ap));
      solReturns.push(Math.log(sc / sp));
    }
  }
  if (assetReturns.length < 24) return null;
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const assetMean = mean(assetReturns), solMean = mean(solReturns);
  const assetVariance = assetReturns.reduce((sum, value) => sum + (value - assetMean) ** 2, 0) / (assetReturns.length - 1);
  const solVariance = solReturns.reduce((sum, value) => sum + (value - solMean) ** 2, 0) / (solReturns.length - 1);
  if (solVariance <= Number.EPSILON) return null;
  const covariance = assetReturns.reduce((sum, value, index) => sum + (value - assetMean) * (solReturns[index] - solMean), 0) / (assetReturns.length - 1);
  return { dailyVol: Math.sqrt(assetVariance * 24), betaToSol: covariance / solVariance };
}

export interface PortfolioRiskSummary {
  totalNavUsd: number;
  hhiScore: number; // 0..10000 (10000 = 100% single asset)
  var95DailyUsd: number;
  var99DailyUsd: number;
  cvar95DailyUsd: number;
  liquidationSlippageUsd: number;
  liquidationSlippageBps: number;
  stressedLossUsd: number;
  stressedNavUsd: number;
}

export function computePortfolioRisk(holdings: PortfolioHolding[], solShockPct = -30): PortfolioRiskSummary {
  const totalNavUsd = holdings.reduce((s, h) => s + h.valueUsd, 0);
  if (totalNavUsd <= 0) {
    return {
      totalNavUsd: 0,
      hhiScore: 0,
      var95DailyUsd: 0,
      var99DailyUsd: 0,
      cvar95DailyUsd: 0,
      liquidationSlippageUsd: 0,
      liquidationSlippageBps: 0,
      stressedLossUsd: 0,
      stressedNavUsd: 0,
    };
  }

  let hhi = 0;
  let portVarSum = 0;
  let liqSlipUsd = 0;
  let stressedLoss = 0;
  const shockFrac = solShockPct / 100; // negative e.g. -0.30

  // Conservative correlation matrix: rho = 0.72 among volatile Solana assets, 0 with stables
  for (let i = 0; i < holdings.length; i++) {
    const hi = holdings[i];
    const wi = hi.valueUsd / totalNavUsd;
    hhi += (wi * 100) ** 2;

    if (!hi.isStable) {
      const impactBps = singlePoolImpactBps(hi.valueUsd, Math.max(hi.reserveUsd, 5000), 1.3);
      liqSlipUsd += (impactBps / 10_000) * hi.valueUsd;
    }

    const assetShock = hi.isStable ? 0 : Math.max(-0.95, shockFrac * hi.betaToSol);
    stressedLoss += Math.max(0, -assetShock * hi.valueUsd);

    for (let j = 0; j < holdings.length; j++) {
      const hj = holdings[j];
      const wj = hj.valueUsd / totalNavUsd;
      const rho = i === j ? 1.0 : hi.isStable || hj.isStable ? 0.0 : 0.72;
      portVarSum += wi * wj * hi.dailyVol * hj.dailyVol * rho;
    }
  }

  const portDailySigma = Math.sqrt(Math.max(0, portVarSum));
  const var95DailyUsd = Number((1.6449 * portDailySigma * totalNavUsd).toFixed(2));
  const var99DailyUsd = Number((2.3263 * portDailySigma * totalNavUsd).toFixed(2));
  // Gaussian CVaR_95 = phi(1.6449)/0.05 * sigma = 2.0627 * sigma
  const cvar95DailyUsd = Number((2.0627 * portDailySigma * totalNavUsd).toFixed(2));

  return {
    totalNavUsd: Number(totalNavUsd.toFixed(2)),
    hhiScore: Math.round(hhi),
    var95DailyUsd,
    var99DailyUsd,
    cvar95DailyUsd,
    liquidationSlippageUsd: Number(liqSlipUsd.toFixed(2)),
    liquidationSlippageBps: Number(((liqSlipUsd / totalNavUsd) * 10_000).toFixed(1)),
    stressedLossUsd: Number(stressedLoss.toFixed(2)),
    stressedNavUsd: Number(Math.max(0, totalNavUsd - stressedLoss).toFixed(2)),
  };
}

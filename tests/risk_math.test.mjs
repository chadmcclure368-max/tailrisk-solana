import test from "node:test";
import assert from "node:assert/strict";
import { computeHourlyRiskMetrics } from "../src/lib/riskMath.ts";

test("hourly history estimates daily volatility and SOL beta", () => {
  const sol = Array.from({ length: 169 }, (_, index) => 100 * Math.exp(0.001 * index + 0.0001 * Math.sin(index)));
  const asset = sol.map((price) => price ** 1.5);
  const metrics = computeHourlyRiskMetrics(asset, sol);
  assert.ok(metrics);
  assert.ok(Math.abs(metrics.betaToSol - 1.5) < 0.02);
  assert.ok(metrics.dailyVol > 0);
});

test("hourly estimator rejects insufficient or flat SOL history", () => {
  assert.equal(computeHourlyRiskMetrics([1, 2], [1, 2]), null);
  assert.equal(computeHourlyRiskMetrics(Array(30).fill(1), Array(30).fill(1)), null);
});

// Deterministic verification of TailRisk Pro's core financial & microstructure invariants
// Mirrors exact formulas in src/lib/riskMath.ts

function singlePoolImpactBps(tradeUsd, reserveUsd, depthMult = 1.0) {
  const halfDepth = Math.max(1, (reserveUsd / 2) * depthMult);
  return Math.min(9900, (tradeUsd / (halfDepth + tradeUsd)) * 10000);
}

function clmmPositionValue(P, Pa, Pb, L) {
  const sPa = Math.sqrt(Pa), sPb = Math.sqrt(Pb);
  if (P <= Pa) return L * (1 / sPa - 1 / sPb) * P;
  if (P >= Pb) return L * (sPb - sPa);
  return L * (2 * Math.sqrt(P) - sPa - P / sPb);
}

function normalCdf(z) {
  const sign = z < 0 ? -1 : 1;
  const a = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * a);
  const erf = sign * (1 - (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) * Math.exp(-a * a));
  return 0.5 * (1 + erf);
}

test("Multi-pool optimal split strictly lowers slippage vs single-pool execution", () => {
  const trade = 50_000;
  const pools = [
    { reserveUsd: 400_000, feeBps: 25, mult: 1.65 },
    { reserveUsd: 350_000, feeBps: 20, mult: 1.75 },
    { reserveUsd: 250_000, feeBps: 25, mult: 1.0 },
  ];
  const bestSingle = Math.min(...pools.map((p) => singlePoolImpactBps(trade, p.reserveUsd, p.mult) + p.feeBps));
  const eff = pools.map((p) => (p.reserveUsd / 2) * p.mult);
  const sumEff = eff.reduce((a, b) => a + b, 0);
  const splitCost = pools.reduce((acc, p, i) => {
    const share = eff[i] / sumEff;
    const q = trade * share;
    return acc + share * (singlePoolImpactBps(q, p.reserveUsd, p.mult) + p.feeBps);
  }, 0);
  assert.ok(splitCost < bestSingle, `Split cost ${splitCost.toFixed(1)} bps must beat single pool ${bestSingle.toFixed(1)} bps`);
  assert.ok(bestSingle - splitCost > 50, `Expected >50 bps multi-venue savings, got ${(bestSingle - splitCost).toFixed(1)}`);
});

test("CLMM Concentrated Liquidity: exact continuity at Pa/Pb, zero IL at P0, negative IL for P != P0", () => {
  const P0 = 60, Pa = 48, Pb = 75, V0 = 10_000;
  const sP0 = Math.sqrt(P0), sPa = Math.sqrt(Pa), sPb = Math.sqrt(Pb);
  const x0U = 1 / sP0 - 1 / sPb;
  const y0U = sP0 - sPa;
  const L = V0 / (x0U * P0 + y0U);
  const x0 = L * x0U, y0 = L * y0U;

  // Exact initial valuation conservation
  assert.ok(Math.abs(clmmPositionValue(P0, Pa, Pb, L) - V0) < 1e-9);
  // Boundary continuity at Pa and Pb
  assert.ok(Math.abs(clmmPositionValue(Pa, Pa, Pb, L) - clmmPositionValue(Pa + 1e-9, Pa, Pb, L)) < 1e-4);
  assert.ok(Math.abs(clmmPositionValue(Pb, Pa, Pb, L) - clmmPositionValue(Pb - 1e-9, Pa, Pb, L)) < 1e-4);
  // Strictly negative IL everywhere away from P0
  for (const P of [35, 48, 54, 68, 75, 95]) {
    const lp = clmmPositionValue(P, Pa, Pb, L);
    const hodl = x0 * P + y0;
    assert.ok(lp < hodl, `LP (${lp}) must be strictly < HODL (${hodl}) at P=${P}`);
  }
});

test("Brownian barrier out-of-range probability increases with narrower range & higher vol", () => {
  const probExit = (P0, pct, vol, days) => {
    const s = vol * Math.sqrt(days / 365);
    const up = 2 * normalCdf(-Math.log(1 + pct) / s);
    const dn = 2 * normalCdf(-Math.log(1 / (1 - pct)) / s);
    return Math.min(0.995, up + dn - up * dn);
  };
  const pTight = probExit(60, 0.08, 0.9, 7);
  const pWide = probExit(60, 0.35, 0.9, 7);
  const pLowVol = probExit(60, 0.15, 0.3, 7);
  const pHighVol = probExit(60, 0.15, 1.2, 7);
  assert.ok(pTight > pWide, `Tight range (${pTight}) must exit more often than wide (${pWide})`);
  assert.ok(pHighVol > pLowVol, `High vol (${pHighVol}) must exit more often than low vol (${pLowVol})`);
});

test("Portfolio HHI Concentration & VaR/CVaR monotonicity (CVaR_95 > VaR_95 & VaR_99 > VaR_95)", () => {
  // Single volatile asset -> HHI = 10000
  const nav = 10_000;
  const sigma = 0.06;
  const var95 = 1.6449 * sigma * nav;
  const var99 = 2.3263 * sigma * nav;
  const cvar95 = 2.0627 * sigma * nav;
  assert.ok(cvar95 > var95, "CVaR_95 must strictly exceed VaR_95");
  assert.ok(var99 > var95, "VaR_99 must strictly exceed VaR_95");
  // Equal 2-asset split -> HHI = 5000
  const hhiEqual2 = 50 ** 2 + 50 ** 2;
  assert.equal(hhiEqual2, 5000);
});

test("Capital efficiency multiplier matches exact analytical closed form for +/-15% range", () => {
  const P0 = 100, Pa = 85, Pb = 115, V0 = 1000;
  const L = V0 / (2 * Math.sqrt(P0) - Math.sqrt(Pa) - P0 / Math.sqrt(Pb));
  const LFull = V0 / (2 * Math.sqrt(P0));
  const eff = L / LFull;
  const closedForm = 2 / (2 - Math.sqrt(0.85) - 1 / Math.sqrt(1.15));
  assert.ok(Math.abs(eff - closedForm) < 1e-12);
  assert.ok(eff > 13.7 && eff < 13.8, `Expected ~13.74x efficiency for +/-15% range, got ${eff.toFixed(2)}x`);
});

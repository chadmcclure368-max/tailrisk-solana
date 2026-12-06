/**
 * Unified CoinGecko Market API v3 + CoinGecko Onchain DEX API (GeckoTerminal v2) client.
 * - Works 100% live out-of-the-box with ZERO API key.
 * - Supports optional CoinGecko Demo (`x-cg-demo-api-key`) or Pro (`x-cg-pro-api-key`) key
 *   stored only in browser session memory (never persisted to disk or git).
 */
import type { OhlcvCandle, VenuePoolInput } from "./riskMath";
import { inferDexMicrostructure } from "./riskMath";

export type CgApiTier = "public" | "demo" | "pro";

export interface CgApiConfig {
  apiKey: string;
  tier: CgApiTier;
}

export interface SolanaPoolItem {
  poolAddress: string;
  name: string;
  dexId: string;
  baseMint: string;
  quoteMint: string;
  baseSymbol: string;
  basePriceUsd: number;
  fdvUsd: number;
  marketCapUsd: number;
  reserveUsd: number;
  volume24hUsd: number;
  priceChange1hPct: number;
  priceChange24hPct: number;
  buys24h: number;
  sells24h: number;
  poolCreatedAt: string | null;
  poolAgeHours: number | null;
  coingeckoCoinId: string | null;
}

export interface SolanaTradeItem {
  txHash: string;
  blockNumber: number;
  timestamp: string;
  kind: "buy" | "sell";
  volumeUsd: number;
  priceUsd: number;
  fromTokenAmt: number;
  toTokenAmt: number;
}

export interface SolanaEcoCoin {
  id: string;
  symbol: string;
  name: string;
  image: string;
  priceUsd: number;
  marketCapUsd: number;
  volume24hUsd: number;
  change1hPct: number;
  change24hPct: number;
  change7dPct: number;
  sparkline7d: number[];
}

export interface MultiTokenInfo {
  mint: string;
  symbol: string;
  name: string;
  priceUsd: number;
  reserveUsd: number;
  volume24hUsd: number;
}

const GT_BASE = "https://api.geckoterminal.com/api/v2";

let activeCfg: CgApiConfig = {
  apiKey: (import.meta.env?.VITE_COINGECKO_API_KEY as string) || "",
  tier: ((import.meta.env?.VITE_COINGECKO_API_TIER as CgApiTier) || "public"),
};

let apiCallStats = { total: 0, cached: 0, endpoints: new Set<string>() };

export function setCoinGeckoConfig(cfg: CgApiConfig): void {
  activeCfg = { apiKey: cfg.apiKey.trim(), tier: cfg.apiKey.trim() ? cfg.tier : "public" };
}

export function getCoinGeckoConfig(): CgApiConfig {
  return { ...activeCfg };
}

export function getApiCallStats() {
  return {
    total: apiCallStats.total,
    cached: apiCallStats.cached,
    endpoints: Array.from(apiCallStats.endpoints),
  };
}

const cache = new Map<string, { exp: number; data: unknown }>();

async function fetchJsonCached<T>(url: string, ttlMs: number, headers: Record<string, string> = {}): Promise<T> {
  const now = Date.now();
  const hit = cache.get(url);
  if (hit && hit.exp > now) {
    apiCallStats.cached++;
    return hit.data as T;
  }
  const cleanPath = url.replace(/^https?:\/\/[^/]+/, "").split("?")[0];
  let lastErr: Error | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 14_000);
    try {
      apiCallStats.total++;
      apiCallStats.endpoints.add(cleanPath);
      const res = await fetch(url, {
        headers: { Accept: "application/json", ...headers },
        signal: ctrl.signal,
      });
      if (res.status === 429 || res.status >= 500) {
        clearTimeout(timer);
        await new Promise((r) => setTimeout(r, 1200 * (attempt + 1) + Math.floor(Math.random() * 400)));
        lastErr = new Error(`HTTP ${res.status} on ${cleanPath}`);
        continue;
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} on ${cleanPath}`);
      }
      const data = (await res.json()) as T;
      cache.set(url, { exp: Date.now() + ttlMs, data });
      return data;
    } catch (e) {
      clearTimeout(timer);
      lastErr = e instanceof Error ? e : new Error(String(e));
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 900 * (attempt + 1)));
      }
    }
  }
  throw lastErr ?? new Error(`Failed to fetch ${cleanPath}`);
}

function cgHeaders(): { base: string; headers: Record<string, string> } {
  if (activeCfg.apiKey && activeCfg.tier === "pro") {
    return {
      base: "https://pro-api.coingecko.com/api/v3",
      headers: { "x-cg-pro-api-key": activeCfg.apiKey },
    };
  }
  if (activeCfg.apiKey && activeCfg.tier === "demo") {
    return {
      base: "https://api.coingecko.com/api/v3",
      headers: { "x-cg-demo-api-key": activeCfg.apiKey },
    };
  }
  return { base: "https://api.coingecko.com/api/v3", headers: {} };
}

function num(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function parsePoolResponse(raw: {
  data?: Array<{
    id: string;
    attributes: Record<string, unknown>;
    relationships?: Record<string, { data?: { id?: string } }>;
  }>;
  included?: Array<{ id: string; type: string; attributes?: Record<string, unknown> }>;
}): SolanaPoolItem[] {
  const tokenMap = new Map<string, { symbol?: string; coingecko_coin_id?: string | null }>();
  for (const inc of raw.included || []) {
    if (inc.type === "token" && inc.attributes) {
      tokenMap.set(inc.id, {
        symbol: String(inc.attributes.symbol || ""),
        coingecko_coin_id: (inc.attributes.coingecko_coin_id as string | null) ?? null,
      });
    }
  }

  const nowMs = Date.now();
  return (raw.data || []).map((item) => {
    const a = item.attributes || {};
    const baseRelId = item.relationships?.base_token?.data?.id || "";
    const quoteRelId = item.relationships?.quote_token?.data?.id || "";
    const dexId = item.relationships?.dex?.data?.id || "raydium";
    const baseMint = baseRelId.replace(/^solana_/, "");
    const quoteMint = quoteRelId.replace(/^solana_/, "");
    const tok = tokenMap.get(baseRelId);
    const name = String(a.name || "UNKNOWN / SOL");
    const baseSymbol = tok?.symbol || name.split("/")[0]?.trim() || "TOKEN";
    const pc = (a.price_change_percentage as Record<string, unknown>) || {};
    const vol = (a.volume_usd as Record<string, unknown>) || {};
    const txs = ((a.transactions as Record<string, Record<string, unknown>>) || {}).h24 || {};
    const createdStr = (a.pool_created_at as string | null) || null;
    const poolAgeHours = createdStr ? Math.max(0.1, (nowMs - Date.parse(createdStr)) / 3_600_000) : null;

    return {
      poolAddress: String(a.address || ""),
      name,
      dexId,
      baseMint,
      quoteMint,
      baseSymbol,
      basePriceUsd: num(a.base_token_price_usd),
      fdvUsd: num(a.fdv_usd),
      marketCapUsd: num(a.market_cap_usd),
      reserveUsd: num(a.reserve_in_usd),
      volume24hUsd: num(vol.h24),
      priceChange1hPct: num(pc.h1),
      priceChange24hPct: num(pc.h24),
      buys24h: num(txs.buys),
      sells24h: num(txs.sells),
      poolCreatedAt: createdStr,
      poolAgeHours: poolAgeHours !== null && Number.isFinite(poolAgeHours) ? Number(poolAgeHours.toFixed(1)) : null,
      coingeckoCoinId: tok?.coingecko_coin_id ?? null,
    };
  });
}

export type PoolFeedMode = "trending" | "top_volume" | "new_pools";

export async function fetchSolanaPools(mode: PoolFeedMode): Promise<SolanaPoolItem[]> {
  const path =
    mode === "trending"
      ? `${GT_BASE}/networks/solana/trending_pools?page=1&include=base_token,dex`
      : mode === "new_pools"
      ? `${GT_BASE}/networks/solana/new_pools?page=1&include=base_token,dex`
      : `${GT_BASE}/networks/solana/pools?page=1&sort=h24_volume_usd_desc&include=base_token,dex`;

  const raw = await fetchJsonCached<Parameters<typeof parsePoolResponse>[0]>(path, 35_000);
  return parsePoolResponse(raw);
}

/** Fetch ALL active DEX pools for a specific Solana token mint (for Multi-Pool Optimal Splitting!) */
export async function fetchTokenPools(mintAddress: string): Promise<{ pools: SolanaPoolItem[]; venues: VenuePoolInput[] }> {
  const clean = mintAddress.trim();
  const url = `${GT_BASE}/networks/solana/tokens/${encodeURIComponent(clean)}/pools?page=1&include=base_token,dex`;
  const raw = await fetchJsonCached<Parameters<typeof parsePoolResponse>[0]>(url, 35_000);
  const pools = parsePoolResponse(raw);
  const venues: VenuePoolInput[] = pools.map((p) => {
    const m = inferDexMicrostructure(p.dexId);
    return {
      poolAddress: p.poolAddress,
      dexId: p.dexId,
      pairName: p.name,
      reserveUsd: p.reserveUsd,
      volume24hUsd: p.volume24hUsd,
      feeBps: m.feeBps,
      isConcentrated: m.isConcentrated,
    };
  });
  return { pools, venues };
}

/** Fetch up to 120 hourly OHLCV candles for any Solana DEX pool, with CoinGecko v3 OHLC fallback */
export async function fetchPoolOhlcv(
  poolAddress: string,
  limit = 100,
  coingeckoCoinId?: string | null,
): Promise<OhlcvCandle[]> {
  try {
    const url = `${GT_BASE}/networks/solana/pools/${encodeURIComponent(poolAddress)}/ohlcv/hour?aggregate=1&limit=${limit}`;
    const raw = await fetchJsonCached<{ data?: { attributes?: { ohlcv_list?: number[][] } } }>(url, 90_000);
    const list = raw?.data?.attributes?.ohlcv_list || [];
    const parsed = list
      .map((row) => ({
        ts: Number(row[0]),
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        volumeUsd: Number(row[5]),
      }))
      .filter((c) => c.close > 0 && Number.isFinite(c.close))
      .sort((a, b) => a.ts - b.ts);
    if (parsed.length >= 6) return parsed;
  } catch {
    // Fall through to CoinGecko v3 OHLC if coin ID is available
  }

  if (coingeckoCoinId) {
    try {
      const { base, headers } = cgHeaders();
      const url = `${base}/coins/${encodeURIComponent(coingeckoCoinId)}/ohlc?vs_currency=usd&days=7`;
      const rows = await fetchJsonCached<number[][]>(url, 120_000, headers);
      return (rows || [])
        .map((r) => ({
          ts: Math.floor(Number(r[0]) / 1000),
          open: Number(r[1]),
          high: Number(r[2]),
          low: Number(r[3]),
          close: Number(r[4]),
          volumeUsd: 50_000,
        }))
        .filter((c) => c.close > 0 && Number.isFinite(c.close))
        .sort((a, b) => a.ts - b.ts);
    } catch {
      return [];
    }
  }
  return [];
}

/** Fetch live on-chain swap tape for a Solana pool */
export async function fetchPoolTrades(poolAddress: string): Promise<SolanaTradeItem[]> {
  const url = `${GT_BASE}/networks/solana/pools/${encodeURIComponent(poolAddress)}/trades`;
  const raw = await fetchJsonCached<{
    data?: Array<{ attributes?: Record<string, unknown> }>;
  }>(url, 25_000);

  return (raw.data || []).slice(0, 20).map((item) => {
    const a = item.attributes || {};
    const kind = String(a.kind || "buy").toLowerCase() === "sell" ? "sell" : "buy";
    return {
      txHash: String(a.tx_hash || ""),
      blockNumber: num(a.block_number),
      timestamp: String(a.block_timestamp || ""),
      kind,
      volumeUsd: num(a.volume_in_usd),
      priceUsd: kind === "buy" ? num(a.price_to_in_usd) || num(a.price_from_in_usd) : num(a.price_from_in_usd) || num(a.price_to_in_usd),
      fromTokenAmt: num(a.from_token_amount),
      toTokenAmt: num(a.to_token_amount),
    };
  });
}

/** Batch lookup live prices + DEX liquidity for up to 30 Solana SPL token mints */
export async function fetchMultiTokenPrices(mints: string[]): Promise<Map<string, MultiTokenInfo>> {
  const unique = Array.from(new Set(mints.filter(Boolean))).slice(0, 30);
  const out = new Map<string, MultiTokenInfo>();
  if (unique.length === 0) return out;
  const url = `${GT_BASE}/networks/solana/tokens/multi/${unique.join(",")}`;
  const raw = await fetchJsonCached<{ data?: Array<{ attributes?: Record<string, unknown> }> }>(url, 30_000);
  for (const item of raw.data || []) {
    const a = item.attributes || {};
    const addr = String(a.address || "");
    if (!addr) continue;
    const vol = (a.volume_usd as Record<string, unknown>) || {};
    out.set(addr, {
      mint: addr,
      symbol: String(a.symbol || addr.slice(0, 4)),
      name: String(a.name || "SPL Token"),
      priceUsd: num(a.price_usd),
      reserveUsd: num(a.total_reserve_in_usd),
      volume24hUsd: num(vol.h24),
    });
  }
  return out;
}

/** CoinGecko v3 Solana Ecosystem Coins (with 7d sparklines + 1h/24h/7d momentum) */
export async function fetchSolanaEcosystemCoins(): Promise<SolanaEcoCoin[]> {
  const { base, headers } = cgHeaders();
  const url = `${base}/coins/markets?vs_currency=usd&category=solana-ecosystem&order=volume_desc&per_page=18&page=1&sparkline=true&price_change_percentage=1h,24h,7d`;
  const raw = await fetchJsonCached<Array<Record<string, unknown>>>(url, 90_000, headers);
  return (raw || []).map((c) => ({
    id: String(c.id || ""),
    symbol: String(c.symbol || "").toUpperCase(),
    name: String(c.name || ""),
    image: String(c.image || ""),
    priceUsd: num(c.current_price),
    marketCapUsd: num(c.market_cap),
    volume24hUsd: num(c.total_volume),
    change1hPct: num(c.price_change_percentage_1h_in_currency),
    change24hPct: num(c.price_change_percentage_24h_in_currency),
    change7dPct: num(c.price_change_percentage_7d_in_currency),
    sparkline7d: (((c.sparkline_in_7d as { price?: number[] }) || {}).price || []).filter((x) => Number.isFinite(x)),
  }));
}

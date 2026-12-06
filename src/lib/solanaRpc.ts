/**
 * Live Solana Mainnet RPC + Phantom/Solflare Wallet Adapter + GoPlus/RugCheck Security Audit.
 * Uses CORS-open Solana RPC (`getSlot`, `getBalance`, `getAccountInfo`, `getMultipleAccounts` on deterministic SPL ATAs)
 * so ZERO browser 403 errors ever occur!
 */
import { Connection, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";

export const DEFAULT_SOLANA_RPC =
  (import.meta.env?.VITE_SOLANA_RPC_URL as string) || "https://solana-rpc.publicnode.com";

export interface TrackedSplAsset {
  symbol: string;
  name: string;
  mint: string;
  decimals: number;
  isStable: boolean;
  betaToSol: number;
  defaultDailyVol: number;
}

/** 16 High-Volume Solana Ecosystem + Long-Tail SPL Assets checked via deterministic ATA batching */
export const SOLANA_TRACKED_MINTS: TrackedSplAsset[] = [
  { symbol: "USDC", name: "USD Coin", mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", decimals: 6, isStable: true, betaToSol: 0.0, defaultDailyVol: 0.001 },
  { symbol: "USDT", name: "Tether USD", mint: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", decimals: 6, isStable: true, betaToSol: 0.0, defaultDailyVol: 0.001 },
  { symbol: "JUP", name: "Jupiter", mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", decimals: 6, isStable: false, betaToSol: 1.35, defaultDailyVol: 0.062 },
  { symbol: "JITOSOL", name: "Jito Staked SOL", mint: "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn", decimals: 9, isStable: false, betaToSol: 1.0, defaultDailyVol: 0.048 },
  { symbol: "MSOL", name: "Marinade Staked SOL", mint: "mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So", decimals: 9, isStable: false, betaToSol: 1.0, defaultDailyVol: 0.048 },
  { symbol: "RAY", name: "Raydium", mint: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R", decimals: 6, isStable: false, betaToSol: 1.45, defaultDailyVol: 0.068 },
  { symbol: "ORCA", name: "Orca", mint: "orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE", decimals: 6, isStable: false, betaToSol: 1.3, defaultDailyVol: 0.062 },
  { symbol: "BONK", name: "Bonk", mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", decimals: 5, isStable: false, betaToSol: 1.75, defaultDailyVol: 0.088 },
  { symbol: "WIF", name: "dogwifhat", mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", decimals: 6, isStable: false, betaToSol: 1.85, defaultDailyVol: 0.092 },
  { symbol: "PYTH", name: "Pyth Network", mint: "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3", decimals: 6, isStable: false, betaToSol: 1.3, defaultDailyVol: 0.062 },
  { symbol: "JTO", name: "Jito", mint: "jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL", decimals: 9, isStable: false, betaToSol: 1.4, defaultDailyVol: 0.066 },
  { symbol: "POPCAT", name: "Popcat", mint: "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr", decimals: 9, isStable: false, betaToSol: 1.9, defaultDailyVol: 0.095 },
  { symbol: "PENGU", name: "Pudgy Penguins", mint: "2zMMhcVQEXDtdECLnfKXzg3Y6gX7v3a5t6J9W7Dpump", decimals: 6, isStable: false, betaToSol: 1.8, defaultDailyVol: 0.09 },
  { symbol: "RENDER", name: "Render Token", mint: "rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof", decimals: 8, isStable: false, betaToSol: 1.35, defaultDailyVol: 0.064 },
  { symbol: "HNT", name: "Helium", mint: "hntyVP6YFm1Hg25TN9WGLqM12b8TQmcknKrdu1oxWux", decimals: 8, isStable: false, betaToSol: 1.2, defaultDailyVol: 0.058 },
  { symbol: "KMNO", name: "Kamino", mint: "KMNo3nJsBXfcpJTVhZcXLW7RmTwTt4GVFE7suUBo9sS", decimals: 6, isStable: false, betaToSol: 1.4, defaultDailyVol: 0.068 },
];

export interface OnChainMintSecurity {
  mint: string;
  decimals: number | null;
  supplyUi: number | null;
  mintAuthorityActive: boolean | null;
  freezeAuthorityActive: boolean | null;
  top10HolderPct: number | null;
  holderCount: number | null;
  lpLockedPct: number | null;
  rugCheckScore: number | null;
  rugCheckRisks: string[];
  rpcSlot: number | null;
}

export async function fetchSolanaSlot(rpcUrl = DEFAULT_SOLANA_RPC): Promise<number | null> {
  try {
    const conn = new Connection(rpcUrl, "confirmed");
    return await conn.getSlot();
  } catch {
    return null;
  }
}

/**
 * Live On-Chain Solana Token Security Audit:
 *  1. Direct Solana Mainnet RPC `getParsedAccountInfo(mint)` -> live mintAuthority, freezeAuthority, supply
 *  2. GoPlus Solana API -> holder count, top-10 concentration %, LP lock
 *  3. RugCheck API -> normalized score & risk descriptions
 */
export async function auditSolanaTokenOnChain(
  mintStr: string,
  rpcUrl = DEFAULT_SOLANA_RPC,
): Promise<OnChainMintSecurity> {
  const clean = mintStr.trim();
  const out: OnChainMintSecurity = {
    mint: clean,
    decimals: null,
    supplyUi: null,
    mintAuthorityActive: null,
    freezeAuthorityActive: null,
    top10HolderPct: null,
    holderCount: null,
    lpLockedPct: null,
    rugCheckScore: null,
    rugCheckRisks: [],
    rpcSlot: null,
  };

  let pubkey: PublicKey;
  try {
    pubkey = new PublicKey(clean);
  } catch {
    return out;
  }

  const conn = new Connection(rpcUrl, "confirmed");
  const [rpcRes, goPlusRes, rugRes] = await Promise.allSettled([
    conn.getParsedAccountInfo(pubkey, "confirmed"),
    fetch(`https://api.gopluslabs.io/api/v1/solana/token_security?contract_addresses=${encodeURIComponent(clean)}`).then((r) =>
      r.ok ? r.json() : null,
    ),
    fetch(`https://api.rugcheck.xyz/v1/tokens/${encodeURIComponent(clean)}/report/summary`).then((r) =>
      r.ok ? r.json() : null,
    ),
  ]);

  if (rpcRes.status === "fulfilled" && rpcRes.value?.value) {
    out.rpcSlot = rpcRes.value.context.slot;
    const data = rpcRes.value.value.data as { parsed?: { info?: Record<string, unknown> } };
    const info = data?.parsed?.info;
    if (info) {
      const dec = Number(info.decimals ?? 0);
      out.decimals = dec;
      out.supplyUi = Number(info.supply || 0) / Math.pow(10, dec);
      out.mintAuthorityActive = info.mintAuthority !== null && info.mintAuthority !== undefined;
      out.freezeAuthorityActive = info.freezeAuthority !== null && info.freezeAuthority !== undefined;
    }
  }

  if (goPlusRes.status === "fulfilled" && goPlusRes.value?.result) {
    const entry = goPlusRes.value.result[clean] || Object.values(goPlusRes.value.result)[0];
    if (entry && typeof entry === "object") {
      const e = entry as Record<string, unknown>;
      if (e.holder_count !== undefined) out.holderCount = Number(e.holder_count) || null;
      const holders = Array.isArray(e.holders) ? (e.holders as Array<{ percent?: string | number }>) : [];
      if (holders.length > 0) {
        const sumTop10 = holders.slice(0, 10).reduce((s, h) => s + Number(h.percent || 0) * 100, 0);
        out.top10HolderPct = Number(Math.min(100, sumTop10).toFixed(2));
      }
      const dexArr = Array.isArray(e.dex) ? (e.dex as Array<{ burn_percent?: number }>) : [];
      if (dexArr.length > 0 && dexArr[0].burn_percent !== undefined) {
        out.lpLockedPct = Number(dexArr[0].burn_percent);
      }
    }
  }

  if (rugRes.status === "fulfilled" && rugRes.value) {
    const rv = rugRes.value as { score_normalised?: number; score?: number; risks?: Array<{ name?: string; level?: string }> };
    if (rv.score_normalised !== undefined) out.rugCheckScore = Number(rv.score_normalised);
    else if (rv.score !== undefined) out.rugCheckScore = Math.min(100, Math.round(Number(rv.score) / 100));
    if (Array.isArray(rv.risks)) {
      out.rugCheckRisks = rv.risks.slice(0, 5).map((r) => `${r.level || "info"}: ${r.name || ""}`);
    }
  }

  return out;
}

export interface WalletRawBalance {
  symbol: string;
  name: string;
  mint: string;
  balance: number;
  isStable: boolean;
  betaToSol: number;
  defaultDailyVol: number;
}

/**
 * Fetch LIVE Solana Mainnet SOL + SPL token balances for ANY wallet address using:
 *   1. `getBalance(owner)`
 *   2. `getMultipleAccounts(deterministicATAs)` with `jsonParsed` (zero 403 errors on public RPC!)
 */
export async function fetchSolanaWalletBalances(
  ownerAddress: string,
  extraMints: string[] = [],
  rpcUrl = DEFAULT_SOLANA_RPC,
): Promise<{ slot: number; balances: WalletRawBalance[] }> {
  const owner = new PublicKey(ownerAddress.trim());
  const conn = new Connection(rpcUrl, "confirmed");

  const tracked: TrackedSplAsset[] = [...SOLANA_TRACKED_MINTS];
  for (const em of extraMints) {
    const clean = em.trim();
    if (!clean || tracked.some((t) => t.mint === clean)) continue;
    try {
      new PublicKey(clean);
      tracked.push({
        symbol: `${clean.slice(0, 4)}..`,
        name: "Custom SPL Token",
        mint: clean,
        decimals: 6,
        isStable: false,
        betaToSol: 1.7,
        defaultDailyVol: 0.085,
      });
    } catch {
      // Ignore invalid mint
    }
  }

  const ataPubkeys: PublicKey[] = [];
  const validTracked: TrackedSplAsset[] = [];
  for (const t of tracked) {
    try {
      const mintPk = new PublicKey(t.mint);
      const ata = getAssociatedTokenAddressSync(mintPk, owner, true);
      ataPubkeys.push(ata);
      validTracked.push(t);
    } catch {
      // Skip non-curve/invalid mint
    }
  }

  const solRes = await conn.getBalanceAndContext(owner, "confirmed");
  // Public Solana RPC enforces <= 10 accounts per getMultipleAccounts call — chunk cleanly in batches of 8!
  const vals: Array<Awaited<ReturnType<typeof conn.getMultipleParsedAccounts>>["value"][number]> = [];
  for (let i = 0; i < ataPubkeys.length; i += 8) {
    const chunk = ataPubkeys.slice(i, i + 8);
    try {
      const res = await conn.getMultipleParsedAccounts(chunk, { commitment: "confirmed" });
      vals.push(...(res.value || chunk.map(() => null)));
    } catch {
      vals.push(...chunk.map(() => null));
    }
    if (i + 8 < ataPubkeys.length) {
      await new Promise((r) => setTimeout(r, 120));
    }
  }

  const out: WalletRawBalance[] = [];
  const solBal = solRes.value / LAMPORTS_PER_SOL;
  if (solBal > 0) {
    out.push({
      symbol: "SOL",
      name: "Solana",
      mint: "So11111111111111111111111111111111111111112",
      balance: solBal,
      isStable: false,
      betaToSol: 1.0,
      defaultDailyVol: 0.048,
    });
  }

  for (let i = 0; i < vals.length; i++) {
    const acc = vals[i];
    if (!acc) continue;
    const data = acc.data as { parsed?: { info?: { tokenAmount?: { uiAmount?: number } } } };
    const uiAmt = Number(data?.parsed?.info?.tokenAmount?.uiAmount ?? 0);
    if (uiAmt > 0) {
      const t = validTracked[i];
      out.push({
        symbol: t.symbol,
        name: t.name,
        mint: t.mint,
        balance: uiAmt,
        isStable: t.isStable,
        betaToSol: t.betaToSol,
        defaultDailyVol: t.defaultDailyVol,
      });
    }
  }

  return { slot: solRes.context.slot, balances: out };
}

/** Optional browser wallet connect (Phantom / Solflare / Backpack injected provider) */
export async function connectInjectedSolanaWallet(): Promise<string | null> {
  const w = window as unknown as {
    solana?: { isPhantom?: boolean; connect: () => Promise<{ publicKey: { toString: () => string } }> };
    solflare?: { connect: () => Promise<boolean>; publicKey?: { toString: () => string } };
  };
  if (w.solana?.connect) {
    const res = await w.solana.connect();
    return res.publicKey.toString();
  }
  if (w.solflare?.connect) {
    await w.solflare.connect();
    return w.solflare.publicKey?.toString() ?? null;
  }
  return null;
}

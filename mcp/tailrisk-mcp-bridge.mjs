#!/usr/bin/env node
/**
 * TailRisk Pro — Zero-Dependency CoinGecko + Solana On-Chain CLI / Agent Bridge.
 * Lets developers or AI agents (Claude, Codex, Cursor) run a live multi-pool slippage
 * + Solana Mainnet RPC mint/freeze authority audit from the command line.
 *
 * Usage:
 *   node mcp/tailrisk-mcp-bridge.mjs <SOLANA_MINT_ADDRESS> [TRADE_SIZE_USD]
 * Example:
 *   node mcp/tailrisk-mcp-bridge.mjs JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN 25000
 */

const mint = process.argv[2] || "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const tradeUsd = Number(process.argv[3] || 25000);
const RPC = process.env.VITE_SOLANA_RPC_URL || "https://solana-rpc.publicnode.com";

async function main() {
  const [poolsRes, rpcRes] = await Promise.all([
    fetch(`https://api.geckoterminal.com/api/v2/networks/solana/tokens/${encodeURIComponent(mint)}/pools?page=1&include=dex`, {
      headers: { Accept: "application/json" },
    }).then((r) => r.json()),
    fetch(RPC, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [mint, { encoding: "jsonParsed" }] }),
    }).then((r) => r.json()),
  ]);

  const pools = (poolsRes.data || [])
    .map((p) => ({
      pool: p.attributes.address,
      name: p.attributes.name,
      dex: p.relationships?.dex?.data?.id || "raydium",
      reserveUsd: Number(p.attributes.reserve_in_usd || 0),
      volume24hUsd: Number(p.attributes.volume_usd?.h24 || 0),
      priceUsd: Number(p.attributes.base_token_price_usd || 0),
    }))
    .filter((p) => p.reserveUsd >= 1000)
    .sort((a, b) => b.reserveUsd - a.reserveUsd)
    .slice(0, 5);

  const totalLiq = pools.reduce((s, p) => s + p.reserveUsd, 0);
  const bestSingleBps = pools.length
    ? Number(((tradeUsd / (pools[0].reserveUsd / 2 + tradeUsd)) * 10000 + 25).toFixed(1))
    : 9900;
  const splitBps = totalLiq > 0 ? Number(((tradeUsd / (totalLiq / 2 + tradeUsd)) * 10000 + 25).toFixed(1)) : 9900;

  const mintInfo = rpcRes?.result?.value?.data?.parsed?.info || null;

  console.log(
    JSON.stringify(
      {
        attribution: "Data powered by CoinGecko API & GeckoTerminal + Solana Mainnet RPC",
        mint,
        tradeSizeUsd: tradeUsd,
        onChainAuthority: mintInfo
          ? {
              decimals: mintInfo.decimals,
              mintAuthorityRevoked: mintInfo.mintAuthority === null,
              freezeAuthorityRevoked: mintInfo.freezeAuthority === null,
              supply: Number(mintInfo.supply) / Math.pow(10, mintInfo.decimals || 0),
            }
          : null,
        multiVenueExecution: {
          poolsAnalyzed: pools.length,
          totalLiquidityUsd: Math.round(totalLiq),
          bestSinglePoolCostBps: bestSingleBps,
          optimalMultiPoolCostBps: splitBps,
          estimatedSavingsBps: Number(Math.max(0, bestSingleBps - splitBps).toFixed(1)),
          topVenues: pools,
        },
      },
      null,
      2,
    ),
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

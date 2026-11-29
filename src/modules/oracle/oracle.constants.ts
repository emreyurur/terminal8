export const ORACLE_CACHE_PREFIX = "oracle:price";

export const SEP40_DEFAULT_DECIMALS = 14;

// Some known testnet SAC addresses can be pre-calculated here if desired,
// but they will generally be resolved dynamically.
export const TESTNET_SAC_ADDRESSES = {
  XLM_NATIVE: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
} as const;

/**
 * Verified Stellar Testnet USDC issuer used for Testnet-only valuation fallback
 * when the Testnet Reflector oracle does not publish XLM/USDC feeds.
 */
export const TESTNET_USDC_ISSUER =
  "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

/**
 * Canonical Horizon Testnet Classic XLM/USDC liquidity pool ID used to derive
 * live Testnet XLM/USD spot rate from pool reserves when Reflector returns null.
 */
export const TESTNET_XLM_USDC_POOL_ID =
  "4cd1f6defba237eecbc5fefe259f89ebc4b5edd49116beb5536c4034fc48d63f";

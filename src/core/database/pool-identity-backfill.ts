const MAINNET_PASSPHRASE = "Public Global Stellar Network ; September 2015";
const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";

const MAINNET_USDC_ISSUER =
  "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const TESTNET_USDC_ISSUER =
  "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

export const POOL_NETWORKS = {
  TESTNET: "testnet",
  MAINNET: "mainnet",
} as const;

export const POOL_PROTOCOLS = {
  CLASSIC: "classic",
  AQUARIUS: "aquarius",
  SOROSWAP: "soroswap",
} as const;

export type PoolNetwork = (typeof POOL_NETWORKS)[keyof typeof POOL_NETWORKS];
export type PoolProtocol = (typeof POOL_PROTOCOLS)[keyof typeof POOL_PROTOCOLS];

export interface PoolIssuerRow {
  readonly assetAIssuer: string | null;
  readonly assetBIssuer: string | null;
}

/**
 * Resolves the deployment network from NETWORK_PASSPHRASE and aborts if ambiguous.
 */
export function resolveDeploymentNetwork(
  networkPassphrase?: string,
): PoolNetwork {
  if (networkPassphrase === MAINNET_PASSPHRASE) {
    return POOL_NETWORKS.MAINNET;
  }

  if (networkPassphrase === TESTNET_PASSPHRASE) {
    return POOL_NETWORKS.TESTNET;
  }

  throw new Error(
    "Cannot backfill existing liquidity_pools rows: NETWORK_PASSPHRASE is missing or ambiguous.",
  );
}

/**
 * Verifies that existing pool issuers do not conflict with the target deployment network.
 */
export function assertExistingPoolsMatchNetwork(
  rows: readonly PoolIssuerRow[],
  network: PoolNetwork,
): void {
  const forbiddenIssuer =
    network === POOL_NETWORKS.TESTNET
      ? MAINNET_USDC_ISSUER
      : TESTNET_USDC_ISSUER;

  for (const row of rows) {
    if (
      row.assetAIssuer === forbiddenIssuer ||
      row.assetBIssuer === forbiddenIssuer
    ) {
      throw new Error(
        `Cannot backfill liquidity_pools as ${network}: found asset issuer ${forbiddenIssuer} belonging to another Stellar network.`,
      );
    }
  }
}

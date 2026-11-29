import {
  POOL_NETWORKS,
  POOL_PROTOCOLS,
  PoolNetwork,
} from "../core/database/pool-identity-backfill";

export interface PoolCapabilityInput {
  readonly network?: string | null;
  readonly protocol?: string | null;
  readonly type?: string | null;
  readonly assetCount?: number | null;
  readonly sourcePoolId?: string | null;
  readonly assetAContractId?: string | null;
  readonly assetBContractId?: string | null;
  readonly reserveA?: string | number | null;
  readonly reserveB?: string | number | null;
  readonly isActive?: boolean;
}

export interface PoolCapabilities {
  readonly depositSupported: boolean;
  readonly singleAssetDepositSupported: boolean;
  readonly withdrawSupported: boolean;
}

const AQUARIUS_SUPPORTED_DEPOSIT_TYPES = new Set<string>([
  "constant_product",
  "stable",
]);

/**
 * Computes verified transaction capabilities for a catalog pool on the active network.
 * Shared across Scout responses, DEL 3 recommendations, and Orchestrator validation.
 */
export function getPoolCapabilities(
  pool: PoolCapabilityInput,
  activeNetwork: PoolNetwork,
): PoolCapabilities {
  if (pool.isActive === false) {
    return {
      depositSupported: false,
      singleAssetDepositSupported: false,
      withdrawSupported: false,
    };
  }

  const poolNetwork = pool.network ?? POOL_NETWORKS.TESTNET;
  if (poolNetwork !== activeNetwork) {
    return {
      depositSupported: false,
      singleAssetDepositSupported: false,
      withdrawSupported: false,
    };
  }

  const reserveA = Number(pool.reserveA ?? 0);
  const reserveB = Number(pool.reserveB ?? 0);
  const hasPositiveReserves =
    Number.isFinite(reserveA) &&
    reserveA > 0 &&
    Number.isFinite(reserveB) &&
    reserveB > 0;

  if (!hasPositiveReserves) {
    return {
      depositSupported: false,
      singleAssetDepositSupported: false,
      withdrawSupported: false,
    };
  }

  const protocol = pool.protocol ?? POOL_PROTOCOLS.CLASSIC;
  const poolType = pool.type ?? "constant_product";

  if (protocol === POOL_PROTOCOLS.CLASSIC) {
    const isClassicConstantProduct = poolType === "constant_product";
    return {
      depositSupported: isClassicConstantProduct,
      singleAssetDepositSupported: isClassicConstantProduct,
      withdrawSupported: isClassicConstantProduct,
    };
  }

  const hasSorobanIds = Boolean(
    pool.sourcePoolId && pool.assetAContractId && pool.assetBContractId,
  );
  if (activeNetwork !== POOL_NETWORKS.TESTNET || !hasSorobanIds) {
    return {
      depositSupported: false,
      singleAssetDepositSupported: false,
      withdrawSupported: false,
    };
  }

  if (protocol === POOL_PROTOCOLS.AQUARIUS) {
    return {
      depositSupported:
        pool.assetCount === 2 && AQUARIUS_SUPPORTED_DEPOSIT_TYPES.has(poolType),
      singleAssetDepositSupported: false,
      withdrawSupported: false,
    };
  }

  if (protocol === POOL_PROTOCOLS.SOROSWAP) {
    return {
      depositSupported: poolType === "constant_product",
      singleAssetDepositSupported: false,
      withdrawSupported: false,
    };
  }

  return {
    depositSupported: false,
    singleAssetDepositSupported: false,
    withdrawSupported: false,
  };
}

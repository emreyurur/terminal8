import {
  PoolNetwork,
  PoolProtocol,
} from "../../../core/database/pool-identity-backfill";

export type DataFreshnessStatus = "fresh" | "stale";

export type VolumeObservationStatus =
  | "verified"
  | "verified_zero"
  | "incomplete"
  | "missing_price";

export interface CatalogAsset {
  readonly code: string;
  readonly issuer: string | null;
  readonly contractId: string | null;
  readonly decimals: number;
  readonly assetKey: string;
}

export interface NormalizedPoolRecord {
  readonly id: string;
  readonly network: PoolNetwork;
  readonly protocol: PoolProtocol;
  readonly sourcePoolId: string;
  readonly type: string;
  readonly assetCount?: number | null;
  readonly feeBp: number;
  readonly totalShares: string;
  readonly assetA: CatalogAsset;
  readonly assetB: CatalogAsset;
  readonly reserveA: string;
  readonly reserveB: string;
  readonly totalTrustlines: number | null;
  readonly observedAt: Date;
  readonly source: string;
}

export interface PoolVolumeObservation {
  readonly volume24hUsd: number | null;
  readonly status: VolumeObservationStatus;
  readonly observationWindowSeconds: number;
  readonly observedFrom: Date;
  readonly observedTo: Date;
  readonly swapCount: number | null;
  readonly lpFeeShare?: number | null;
}

export interface ProviderSyncResult {
  readonly protocol: PoolProtocol;
  readonly syncedCount: number;
  readonly failedCount: number;
  readonly skippedCount: number;
  readonly isCompleteScan: boolean;
  readonly observedAt: Date;
  readonly error?: string;
}

export interface PoolProvider {
  readonly protocol: PoolProtocol;
  fetchPools(
    network: PoolNetwork,
    cursor?: string | null,
  ): Promise<{
    pools: NormalizedPoolRecord[];
    isCompleteScan: boolean;
    nextCursor?: string | null;
  }>;
  fetch24hVolume(
    pool: NormalizedPoolRecord,
    priceAUsd: number | null,
    priceBUsd: number | null,
  ): Promise<PoolVolumeObservation>;
}

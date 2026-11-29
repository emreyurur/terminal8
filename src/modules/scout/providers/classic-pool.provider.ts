import { Injectable, Inject } from "@nestjs/common";
import { ConfigType } from "@nestjs/config";
import { appConfig } from "../../../config/app.config";
import {
  POOL_PROTOCOLS,
  PoolNetwork,
} from "../../../core/database/pool-identity-backfill";
import { HorizonClient } from "../horizon/horizon.client";
import { HorizonPoolResponse } from "../horizon/horizon.types";
import {
  CatalogAsset,
  NormalizedPoolRecord,
  PoolProvider,
  PoolVolumeObservation,
} from "./pool-provider.types";

const CLASSIC_DECIMALS = 7;
const HOURS_24 = 24;
const SECONDS_24H = 86_400;

@Injectable()
export class ClassicPoolProvider implements PoolProvider {
  readonly protocol = POOL_PROTOCOLS.CLASSIC;

  constructor(
    private readonly horizonClient: HorizonClient,
    @Inject(appConfig.KEY)
    private readonly config: ConfigType<typeof appConfig>,
  ) {}

  async fetchPools(network: PoolNetwork): Promise<{
    pools: NormalizedPoolRecord[];
    isCompleteScan: boolean;
  }> {
    const allPools = await this.horizonClient.fetchAllPools();
    const officialUsdcIssuer = this.config.network.usdc.issuer;

    const validPools = allPools.filter((pool) => {
      if (!pool.reserves || pool.reserves.length < 2) {
        return false;
      }
      for (const reserve of pool.reserves) {
        if (reserve.asset !== "native" && reserve.asset.startsWith("USDC:")) {
          const [, issuer] = reserve.asset.split(":");
          if (issuer !== officialUsdcIssuer) {
            return false;
          }
        }
      }
      return true;
    });

    const observedAt = new Date();
    const normalized = validPools.map((pool) =>
      this.normalizePool(pool, network, observedAt),
    );

    return { pools: normalized, isCompleteScan: true };
  }

  normalizePool(
    data: HorizonPoolResponse,
    network: PoolNetwork,
    observedAt: Date,
  ): NormalizedPoolRecord {
    const assetA = this.parseClassicAsset(data.reserves[0].asset);
    const assetB = this.parseClassicAsset(data.reserves[1].asset);

    return {
      id: data.id,
      network,
      protocol: POOL_PROTOCOLS.CLASSIC,
      sourcePoolId: data.id,
      type: data.type || "constant_product",
      feeBp: data.fee_bp,
      totalShares: data.total_shares,
      assetA,
      assetB,
      reserveA: data.reserves[0].amount,
      reserveB: data.reserves[1].amount,
      totalTrustlines:
        typeof data.total_trustlines === "number"
          ? data.total_trustlines
          : parseInt(String(data.total_trustlines ?? 0), 10) || 0,
      observedAt,
      source: "horizon",
    };
  }

  async fetch24hVolume(
    pool: NormalizedPoolRecord,
    priceAUsd: number | null,
    priceBUsd: number | null,
  ): Promise<PoolVolumeObservation> {
    const observedTo = new Date();
    const observedFrom = new Date(observedTo.getTime() - SECONDS_24H * 1000);

    if (priceAUsd === null && priceBUsd === null) {
      return {
        volume24hUsd: null,
        status: "missing_price",
        observationWindowSeconds: SECONDS_24H,
        observedFrom,
        observedTo,
        swapCount: null,
      };
    }

    try {
      const trades = await this.horizonClient.fetchPoolTrades(
        pool.sourcePoolId,
        HOURS_24,
      );

      if (trades.length === 0) {
        return {
          volume24hUsd: 0,
          status: "verified_zero",
          observationWindowSeconds: SECONDS_24H,
          observedFrom,
          observedTo,
          swapCount: 0,
        };
      }

      // Single-sided swap volume: value one side of each trade (preferring the side with a verified USD price).
      let volumeUsd = 0;
      for (const trade of trades) {
        const baseKey =
          trade.base_asset_type === "native"
            ? "native"
            : `${trade.base_asset_code}:${trade.base_asset_issuer}`;
        const isBaseAssetA = baseKey === pool.assetA.assetKey;

        const baseAmount = parseFloat(trade.base_amount);
        const counterAmount = parseFloat(trade.counter_amount);

        if (isBaseAssetA) {
          if (priceAUsd !== null) {
            volumeUsd += baseAmount * priceAUsd;
          } else if (priceBUsd !== null) {
            volumeUsd += counterAmount * priceBUsd;
          }
        } else if (priceBUsd !== null) {
          volumeUsd += baseAmount * priceBUsd;
        } else if (priceAUsd !== null) {
          volumeUsd += counterAmount * priceAUsd;
        }
      }

      return {
        volume24hUsd: volumeUsd,
        status: "verified",
        observationWindowSeconds: SECONDS_24H,
        observedFrom,
        observedTo,
        swapCount: trades.length,
      };
    } catch {
      return {
        volume24hUsd: null,
        status: "incomplete",
        observationWindowSeconds: SECONDS_24H,
        observedFrom,
        observedTo,
        swapCount: null,
      };
    }
  }

  private parseClassicAsset(assetString: string): CatalogAsset {
    if (assetString === "native") {
      return {
        code: "XLM",
        issuer: null,
        contractId: null,
        decimals: CLASSIC_DECIMALS,
        assetKey: "native",
      };
    }

    const [code, issuer] = assetString.split(":");
    return {
      code,
      issuer: issuer ?? null,
      contractId: null,
      decimals: CLASSIC_DECIMALS,
      assetKey: assetString,
    };
  }
}

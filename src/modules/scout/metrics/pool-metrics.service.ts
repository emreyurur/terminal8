import { Injectable, Inject } from "@nestjs/common";
import { ConfigType } from "@nestjs/config";
import { appConfig } from "../../../config/app.config";
import { ApyCalculator } from "../../risk/scorers/apy.calculator";
import {
  DataFreshnessStatus,
  PoolVolumeObservation,
} from "../providers/pool-provider.types";
import { parsePositiveDecimal } from "../providers/decimal-amount.util";

export type MetricDataStatus =
  | DataFreshnessStatus
  | "missing_price"
  | "incomplete";

export interface UnifiedPoolMetrics {
  readonly tvlUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly estimatedApy: number | null;
  readonly apr: number | null;
  readonly rewardApy: number | null;
  readonly dataStatus: MetricDataStatus;
  readonly observedAt: Date;
}

@Injectable()
export class PoolMetricsService {
  constructor(
    @Inject(appConfig.KEY)
    private readonly config: ConfigType<typeof appConfig>,
    private readonly apyCalculator: ApyCalculator,
  ) {}

  computeTvlUsd(
    reserveA: string,
    reserveB: string,
    priceAUsd: number | null,
    priceBUsd: number | null,
  ): number | null {
    if (priceAUsd === null || priceBUsd === null) {
      return null;
    }

    const resA = parsePositiveDecimal(reserveA);
    const resB = parsePositiveDecimal(reserveB);
    if (resA === null || resB === null) {
      return null;
    }

    return resA * priceAUsd + resB * priceBUsd;
  }

  computeFreshnessStatus(
    observedAt: Date | null,
    now = new Date(),
  ): DataFreshnessStatus {
    if (!observedAt) {
      return "stale";
    }
    const ageSeconds = (now.getTime() - observedAt.getTime()) / 1000;
    return ageSeconds <= this.config.oracleStalenessLimit ? "fresh" : "stale";
  }

  computeYieldFromSnapshot(
    tvlUsd: number | null,
    volume24hUsd: number | null,
    feeBp: number,
    lpFeeShare: number | null = 1,
  ): { apy: number | null; apr: number | null } {
    if (
      lpFeeShare === null ||
      !Number.isFinite(lpFeeShare) ||
      lpFeeShare < 0 ||
      lpFeeShare > 1
    ) {
      return { apy: null, apr: null };
    }

    const effectiveVolume =
      volume24hUsd !== null ? volume24hUsd * lpFeeShare : null;
    const { apy, apr } = this.apyCalculator.calculate(
      effectiveVolume,
      tvlUsd,
      feeBp,
    );
    return { apy, apr };
  }

  computeMetrics(params: {
    reserveA: string;
    reserveB: string;
    priceAUsd: number | null;
    priceBUsd: number | null;
    volumeObservation: PoolVolumeObservation;
    feeBp: number;
    lastSyncedAt: Date;
    now?: Date;
  }): UnifiedPoolMetrics {
    const tvlUsd = this.computeTvlUsd(
      params.reserveA,
      params.reserveB,
      params.priceAUsd,
      params.priceBUsd,
    );

    const volume24hUsd =
      tvlUsd === null ? null : params.volumeObservation.volume24hUsd;

    const { apy, apr } = this.computeYieldFromSnapshot(
      tvlUsd,
      volume24hUsd,
      params.feeBp,
      params.volumeObservation.lpFeeShare === undefined
        ? 1
        : params.volumeObservation.lpFeeShare,
    );

    let dataStatus: MetricDataStatus = this.computeFreshnessStatus(
      params.volumeObservation.observedTo ?? params.lastSyncedAt,
      params.now,
    );
    if (tvlUsd === null) {
      dataStatus = "missing_price";
    } else if (
      params.volumeObservation.status === "incomplete" ||
      params.volumeObservation.lpFeeShare === null
    ) {
      dataStatus = "incomplete";
    }

    return {
      tvlUsd,
      volume24hUsd,
      estimatedApy: apy,
      apr,
      rewardApy: null,
      dataStatus,
      observedAt: params.volumeObservation.observedTo,
    };
  }
}

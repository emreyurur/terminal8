import { Injectable } from "@nestjs/common";

export const MIN_APY_TVL_USD = 100;
export const MAX_ANNUALIZED_APY = 10; // 1000% cap to prevent extreme ratio distortion

export interface ApyCalculationResult {
  readonly apy: number | null;
  readonly apr: number | null;
  readonly score: number;
}

/**
 * Computes realized LP fee yield using a 24h observation window and daily compounding:
 *   dailyYield = (volume24hUsd * feeRate) / tvlUsd
 *   APR = dailyYield * 365
 *   APY = (1 + dailyYield)^365 - 1
 */
@Injectable()
export class ApyCalculator {
  calculate(
    volume24hUsd: number | null,
    tvlUsd: number | null,
    feeBp = 30,
  ): ApyCalculationResult {
    if (
      volume24hUsd === null ||
      tvlUsd === null ||
      !Number.isFinite(volume24hUsd) ||
      !Number.isFinite(tvlUsd) ||
      volume24hUsd < 0 ||
      tvlUsd < MIN_APY_TVL_USD
    ) {
      return { apy: null, apr: null, score: 0 };
    }

    if (volume24hUsd === 0) {
      return { apy: 0, apr: 0, score: 0 };
    }

    const feeDecimal = feeBp / 10_000;
    const dailyFeeIncome = volume24hUsd * feeDecimal;
    const dailyYield = dailyFeeIncome / tvlUsd;

    const apr = dailyYield * 365;
    let apy = Math.pow(1 + dailyYield, 365) - 1;
    if (!Number.isFinite(apy) || apy > MAX_ANNUALIZED_APY) {
      apy = MAX_ANNUALIZED_APY;
    }

    let score = 25;
    if (apy >= 0.2) score = 100;
    else if (apy >= 0.1) score = 75;
    else if (apy >= 0.05) score = 50;

    return { apy, apr, score };
  }
}

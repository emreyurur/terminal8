import { Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { MoreThanOrEqual, Repository } from "typeorm";
import { PoolSnapshot } from "../../scout/entities/pool-snapshot.entity";

export type VolatilityDataStatus = "measured" | "insufficient_history";

const DAY_MS = 86_400_000;

@Injectable()
export class VolatilityScorer {
  constructor(
    @InjectRepository(PoolSnapshot)
    private readonly snapshotRepository: Repository<PoolSnapshot>,
  ) {}

  async score(
    poolId: string,
  ): Promise<{ score: number; dataStatus: VolatilityDataStatus }> {
    const today = Math.floor(Date.now() / DAY_MS);
    const snapshots = await this.snapshotRepository.find({
      where: {
        poolId,
        snapshotAt: MoreThanOrEqual(new Date((today - 6) * DAY_MS)),
      },
      order: { snapshotAt: "DESC", id: "DESC" },
      select: { snapshotAt: true, priceAUsd: true, priceBUsd: true },
    });

    const dailyPrices = new Map<number, number>();
    for (const snapshot of snapshots) {
      const day = Math.floor(snapshot.snapshotAt.getTime() / DAY_MS);
      const priceA = Number(snapshot.priceAUsd);
      const priceB = Number(snapshot.priceBUsd);
      if (
        day > today ||
        dailyPrices.has(day) ||
        !Number.isFinite(priceA) ||
        priceA <= 0 ||
        !Number.isFinite(priceB) ||
        priceB <= 0
      ) {
        continue;
      }
      dailyPrices.set(day, priceB / priceA);
    }
    if (dailyPrices.size < 3) {
      return { score: 50, dataStatus: "insufficient_history" };
    }

    const prices = [...dailyPrices.entries()];
    const returns = prices
      .slice(1)
      .map(([previousDay, previousPrice], index) => {
        const [day, price] = prices[index];
        return Math.pow(price / previousPrice, 1 / (day - previousDay)) - 1;
      });

    const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
    const variance =
      returns.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / returns.length;
    const stdDev = Math.sqrt(variance);

    let score = 15;
    if (stdDev < 0.01) score = 95;
    else if (stdDev < 0.03) score = 70;
    else if (stdDev < 0.07) score = 45;

    return { score, dataStatus: "measured" };
  }

  // Not directly used for scoring here, but part of the IL concept
  calculateImpermanentLoss(priceRatio: number): number {
    if (priceRatio <= 0) return 0;
    return (2 * Math.sqrt(priceRatio)) / (1 + priceRatio) - 1;
  }
}

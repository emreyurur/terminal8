import { Injectable, Inject, Logger, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { In, Repository } from "typeorm";
import { ConfigType } from "@nestjs/config";
import { appConfig } from "../../config/app.config";
import { RiskScore } from "./entities/risk-score.entity";
import { TrustScorer } from "./scorers/trust.scorer";
import { TvlScorer } from "./scorers/tvl.scorer";
import { VolatilityScorer } from "./scorers/volatility.scorer";
import { ApyCalculator } from "./scorers/apy.calculator";
import { ScoutService } from "../scout/scout.service";
import { PoolSnapshot } from "../scout/entities/pool-snapshot.entity";
import { RISK_LEVELS } from "../../shared/constants";
import { OracleService } from "../oracle/oracle.service";

@Injectable()
export class RiskService {
  private readonly logger = new Logger(RiskService.name);

  constructor(
    @InjectRepository(RiskScore)
    private readonly riskRepository: Repository<RiskScore>,
    @InjectRepository(PoolSnapshot)
    private readonly snapshotRepository: Repository<PoolSnapshot>,
    @Inject(appConfig.KEY) private config: ConfigType<typeof appConfig>,
    private readonly scoutService: ScoutService,
    private readonly trustScorer: TrustScorer,
    private readonly tvlScorer: TvlScorer,
    private readonly volatilityScorer: VolatilityScorer,
    private readonly apyCalculator: ApyCalculator,
    private readonly oracleService: OracleService,
  ) {}

  async calculatePoolRisk(poolId: string): Promise<RiskScore> {
    const pool = await this.scoutService.getPool(poolId);
    if (!pool) {
      throw new NotFoundException(`Pool ${poolId} not found`);
    }

    // Veritabanından en son snapshot'ı doğrudan çek
    const latestSnapshot = await this.snapshotRepository.findOne({
      where: { poolId },
      order: { snapshotAt: "DESC" },
    });

    // Eğer snapshot yoksa, pool reserve'lerinden anlık TVL tahmini yap
    // (Dummy fiyat: henüz gerçek oracle yok, ama en azından 0'dan büyük bir değer üretir)
    let tvlUsd: number | null = null;
    let volume24hUsd: number | null = null;

    if (
      latestSnapshot?.tvlUsd !== null &&
      latestSnapshot?.tvlUsd !== undefined
    ) {
      tvlUsd = parseFloat(latestSnapshot.tvlUsd);
      volume24hUsd =
        latestSnapshot.volume24hUsd !== null &&
        latestSnapshot.volume24hUsd !== undefined
          ? parseFloat(latestSnapshot.volume24hUsd)
          : null;
    } else if (pool.tvlUsd !== null && pool.tvlUsd !== undefined) {
      tvlUsd = parseFloat(pool.tvlUsd);
      volume24hUsd =
        pool.volume24hUsd !== null && pool.volume24hUsd !== undefined
          ? parseFloat(pool.volume24hUsd)
          : null;
    } else {
      const reserveA = parseFloat(pool.reserveA) || 0;
      const reserveB = parseFloat(pool.reserveB) || 0;

      const priceA = await this.oracleService.getUsdPrice(
        pool.assetACode,
        pool.assetAIssuer,
        pool.assetAContractId,
      );
      const priceB = await this.oracleService.getUsdPrice(
        pool.assetBCode,
        pool.assetBIssuer,
        pool.assetBContractId,
      );

      if (priceA !== null && priceB !== null) {
        tvlUsd = reserveA * priceA + reserveB * priceB;
      }
      volume24hUsd = null;
    }

    const trustScore = await this.trustScorer.score(pool);
    const tvlScore = tvlUsd !== null ? this.tvlScorer.score(tvlUsd) : 0;
    const { score: volatilityScore, dataStatus: volatilityDataStatus } =
      await this.volatilityScorer.score(poolId);
    const { apy, score: apyScore } = this.apyCalculator.calculate(
      volume24hUsd,
      tvlUsd,
      pool.feeBp,
    );

    const weights = this.config.riskWeights;
    const rawCompositeScore =
      trustScore * weights.trust +
      tvlScore * weights.tvl +
      volatilityScore * weights.volatility +
      apyScore * weights.apy;

    // High estimated APY alone cannot raise health/composite score when TVL is missing or too low.
    let compositeScore = rawCompositeScore;
    if (tvlUsd === null || tvlScore <= 10) {
      compositeScore = Math.min(compositeScore, 33);
    }
    if (volatilityDataStatus === "insufficient_history") {
      compositeScore = Math.min(compositeScore, 66);
    }

    let riskLevel = RISK_LEVELS.MEDIUM;
    if (compositeScore >= 67) riskLevel = RISK_LEVELS.LOW;
    else if (compositeScore <= 33 || tvlScore <= 10)
      riskLevel = RISK_LEVELS.HIGH;

    let riskRecord = await this.riskRepository.findOne({ where: { poolId } });
    if (!riskRecord) {
      riskRecord = this.riskRepository.create({ poolId, pool });
    }

    riskRecord.trustScore = trustScore;
    riskRecord.tvlScore = tvlScore;
    riskRecord.volatilityScore = volatilityScore;
    riskRecord.volatilityDataStatus = volatilityDataStatus;
    riskRecord.apyScore = apyScore;
    riskRecord.compositeScore = compositeScore;
    riskRecord.riskLevel = riskLevel;
    riskRecord.estimatedApy = apy;
    riskRecord.calculatedAt = new Date();

    const saved = await this.riskRepository.save(riskRecord);
    if (typeof this.scoutService.updateHealthScore === "function") {
      await this.scoutService.updateHealthScore(poolId, compositeScore);
    }
    return saved;
  }

  async getRiskByPoolId(poolId: string): Promise<RiskScore | null> {
    return this.riskRepository.findOne({ where: { poolId } });
  }

  async getRiskByPoolIds(poolIds: string[]): Promise<Map<string, RiskScore>> {
    const map = new Map<string, RiskScore>();
    if (poolIds.length === 0) {
      return map;
    }

    const records = await this.riskRepository.find({
      where: { poolId: In(poolIds) },
    });
    for (const record of records) {
      map.set(record.poolId, record);
    }
    return map;
  }

  async getPoolsByRiskLevel(
    level: string,
    page: number = 1,
    limit: number = 50,
  ) {
    const skip = (page - 1) * limit;
    const [data, total] = await this.riskRepository.findAndCount({
      where: { riskLevel: level.toUpperCase() },
      relations: ["pool"],
      skip,
      take: limit,
      order: { compositeScore: "DESC" }, // En güvenliden en riskliye doğru
    });

    return {
      data,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }
}

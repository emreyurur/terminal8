import { Injectable, Logger, Inject, Optional } from "@nestjs/common";
import { createHash } from "crypto";
import { InjectRepository } from "@nestjs/typeorm";
import { InjectQueue } from "@nestjs/bullmq";
import { Queue } from "bullmq";
import { ConfigType } from "@nestjs/config";
import { appConfig } from "../../config/app.config";
import { Repository } from "typeorm";
import { LiquidityPool } from "./entities/liquidity-pool.entity";
import { PoolSnapshot } from "./entities/pool-snapshot.entity";
import { HorizonClient } from "./horizon/horizon.client";
import { HorizonPoolResponse } from "./horizon/horizon.types";
import { RedisService } from "../../core/redis/redis.service";
import { OracleService } from "../oracle/oracle.service";
import { CACHE_KEYS } from "../../shared/constants";
import {
  POOL_NETWORKS,
  POOL_PROTOCOLS,
  PoolProtocol,
} from "../../core/database/pool-identity-backfill";
import { AquariusPoolProvider } from "./providers/aquarius-pool.provider";
import { ClassicPoolProvider } from "./providers/classic-pool.provider";
import { SoroswapPoolProvider } from "./providers/soroswap-pool.provider";
import {
  NormalizedPoolRecord,
  PoolProvider,
  ProviderSyncResult,
} from "./providers/pool-provider.types";
import { PoolMetricsService } from "./metrics/pool-metrics.service";
import { getPoolCapabilities } from "../../shared/pool-capabilities";
import { ListPoolsQueryDto } from "./dto/list-pools-query.dto";
import { PoolResponseDto } from "./dto/pool-response.dto";

const SOURCE_STATUS_KEY_PREFIX = "scout:source-status:";
const SOURCE_CURSOR_KEY_PREFIX = "scout:source-cursor:";
const OBSERVATION_WINDOW_24H_SECONDS = 86_400;

export function buildInternalPoolId(
  network: string,
  protocol: string,
  sourcePoolId: string,
): string {
  if (
    protocol === POOL_PROTOCOLS.CLASSIC &&
    network === POOL_NETWORKS.TESTNET
  ) {
    return sourcePoolId;
  }
  return createHash("sha256")
    .update(`${network}:${protocol}:${sourcePoolId}`)
    .digest("hex");
}

@Injectable()
export class ScoutService {
  private readonly logger = new Logger(ScoutService.name);

  constructor(
    @InjectRepository(LiquidityPool)
    private readonly poolRepository: Repository<LiquidityPool>,
    @InjectRepository(PoolSnapshot)
    private readonly snapshotRepository: Repository<PoolSnapshot>,
    private readonly horizonClient: HorizonClient,
    private readonly redisService: RedisService,
    private readonly oracleService: OracleService,
    private readonly classicProvider: ClassicPoolProvider,
    private readonly aquariusProvider: AquariusPoolProvider,
    private readonly soroswapProvider: SoroswapPoolProvider,
    private readonly poolMetricsService: PoolMetricsService,
    @Inject(appConfig.KEY) private config: ConfigType<typeof appConfig>,
    @Optional() @InjectQueue("scout") private readonly scoutQueue?: Queue,
  ) {}

  async syncLiquidityPools(): Promise<ProviderSyncResult[]> {
    const protocols: PoolProtocol[] = [
      POOL_PROTOCOLS.CLASSIC,
      POOL_PROTOCOLS.AQUARIUS,
      POOL_PROTOCOLS.SOROSWAP,
    ];

    const settled = await Promise.allSettled(
      protocols.map((protocol) => this.syncProtocolPools(protocol)),
    );

    return settled.map((result, idx) =>
      result.status === "fulfilled"
        ? result.value
        : {
            protocol: protocols[idx],
            syncedCount: 0,
            failedCount: 0,
            skippedCount: 0,
            isCompleteScan: false,
            observedAt: new Date(),
            error:
              result.reason instanceof Error
                ? result.reason.message
                : String(result.reason),
          },
    );
  }

  async syncProtocolPools(protocol: PoolProtocol): Promise<ProviderSyncResult> {
    const provider = this.getProvider(protocol);
    const network = this.config.isMainnet
      ? POOL_NETWORKS.MAINNET
      : POOL_NETWORKS.TESTNET;
    const statusKey = `${SOURCE_STATUS_KEY_PREFIX}${protocol}`;
    const cursorKey = `${SOURCE_CURSOR_KEY_PREFIX}${protocol}`;
    const prevStatus = await this.redisService.get<{
      lastSuccessAt?: string;
    }>(statusKey);
    const cursorState = await this.redisService.get<{
      cursor?: string | null;
    }>(cursorKey);

    try {
      const { pools, isCompleteScan, nextCursor } = await provider.fetchPools(
        network,
        cursorState?.cursor ?? null,
      );
      const selected =
        protocol === POOL_PROTOCOLS.CLASSIC
          ? this.prioritizeClassicPools(pools).slice(0, 30)
          : pools;
      const skippedCount = pools.length - selected.length;

      let syncedCount = 0;
      let failedCount = 0;
      for (const record of selected) {
        try {
          await this.upsertNormalizedPool(record);
          syncedCount++;
        } catch (poolErr) {
          failedCount++;
          this.logger.warn(
            `Skipping failed ${protocol} pool ${record.sourcePoolId}: ${(poolErr as Error).message}`,
          );
        }
      }

      if (nextCursor !== undefined) {
        await this.redisService.set(cursorKey, { cursor: nextCursor }, 86_400);
      }

      const effectiveComplete =
        isCompleteScan && failedCount === 0 && skippedCount === 0;
      const status =
        failedCount > 0 && syncedCount > 0
          ? "partial"
          : failedCount > 0 && syncedCount === 0
            ? "error"
            : "ok";
      const observedAt = new Date();

      await this.redisService.set(
        statusKey,
        {
          protocol,
          status,
          lastSuccessAt:
            syncedCount > 0
              ? observedAt.toISOString()
              : (prevStatus?.lastSuccessAt ?? null),
          lastAttemptAt: observedAt.toISOString(),
          syncedCount,
          failedCount,
          skippedCount,
          isCompleteScan: effectiveComplete,
          error:
            failedCount > 0
              ? `${failedCount} pool(s) failed during upsert`
              : null,
        },
        86_400,
      );

      this.logger.log(
        `Synced ${syncedCount} ${protocol} pools (failed=${failedCount}, skipped=${skippedCount}, complete=${effectiveComplete}).`,
      );

      return {
        protocol,
        syncedCount,
        failedCount,
        skippedCount,
        isCompleteScan: effectiveComplete,
        observedAt,
      };
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      const observedAt = new Date();
      this.logger.error(
        `Provider ${protocol} sync failed (keeping last known pools active): ${errorMessage}`,
      );

      await this.redisService.set(
        statusKey,
        {
          protocol,
          status: "error",
          lastSuccessAt: prevStatus?.lastSuccessAt ?? null,
          lastAttemptAt: observedAt.toISOString(),
          syncedCount: 0,
          failedCount: 0,
          skippedCount: 0,
          isCompleteScan: false,
          error: errorMessage,
        },
        86_400,
      );

      return {
        protocol,
        syncedCount: 0,
        failedCount: 0,
        skippedCount: 0,
        isCompleteScan: false,
        observedAt,
        error: errorMessage,
      };
    }
  }

  async upsertNormalizedPool(
    record: NormalizedPoolRecord,
  ): Promise<LiquidityPool> {
    const internalId = buildInternalPoolId(
      record.network,
      record.protocol,
      record.sourcePoolId,
    );

    let pool = await this.poolRepository.findOne({
      where: {
        network: record.network,
        protocol: record.protocol,
        sourcePoolId: record.sourcePoolId,
      },
    });

    // Legacy fallback ONLY for pre-migration Classic rows whose protocol/network may be null
    if (!pool && record.protocol === POOL_PROTOCOLS.CLASSIC) {
      const byId = await this.poolRepository.findOne({
        where: { id: record.sourcePoolId },
      });
      if (
        byId &&
        (byId.protocol === null || byId.protocol === POOL_PROTOCOLS.CLASSIC) &&
        (byId.network === null || byId.network === record.network)
      ) {
        pool = byId;
      }
    }

    if (!pool) {
      pool = this.poolRepository.create({
        id: internalId,
        network: record.network,
        protocol: record.protocol,
        sourcePoolId: record.sourcePoolId,
      });
    }

    pool.network = record.network;
    pool.protocol = record.protocol;
    pool.sourcePoolId = record.sourcePoolId;
    pool.feeBp = record.feeBp;
    pool.type = record.type;
    pool.assetCount = record.assetCount ?? null;
    pool.totalShares = record.totalShares;
    pool.assetACode = record.assetA.code;
    pool.assetAIssuer = record.assetA.issuer;
    pool.assetAContractId = record.assetA.contractId;
    pool.assetADecimals = record.assetA.decimals;
    pool.reserveA = record.reserveA;
    pool.assetBCode = record.assetB.code;
    pool.assetBIssuer = record.assetB.issuer;
    pool.assetBContractId = record.assetB.contractId;
    pool.assetBDecimals = record.assetB.decimals;
    pool.reserveB = record.reserveB;
    pool.totalTrustlines = record.totalTrustlines;
    pool.lastSyncedAt = record.observedAt;
    // Do NOT overwrite metricsObservedAt on reserve-only syncs so stale APY is never masked as fresh
    pool.metricsSource = record.source;
    pool.isActive = true;

    const [priceAUsd, priceBUsd] = await Promise.all([
      this.oracleService.getUsdPrice(
        record.assetA.code,
        record.assetA.issuer,
        record.assetA.contractId,
      ),
      this.oracleService.getUsdPrice(
        record.assetB.code,
        record.assetB.issuer,
        record.assetB.contractId,
      ),
    ]);

    const tvlUsd = this.poolMetricsService.computeTvlUsd(
      record.reserveA,
      record.reserveB,
      priceAUsd,
      priceBUsd,
    );
    pool.tvlUsd = tvlUsd !== null ? tvlUsd.toFixed(2) : null;
    // Preserve APY/metric freshness from metricsObservedAt (do not mark stale APY fresh on reserve sync)
    if (tvlUsd === null) {
      pool.dataStatus = "missing_price";
    } else if (!pool.metricsObservedAt) {
      pool.dataStatus = "incomplete";
    } else {
      pool.dataStatus = this.poolMetricsService.computeFreshnessStatus(
        pool.metricsObservedAt,
      );
    }

    let saved: LiquidityPool;
    if (typeof this.poolRepository.createQueryBuilder === "function") {
      await this.poolRepository
        .createQueryBuilder()
        .insert()
        .into(LiquidityPool)
        .values(pool)
        .orUpdate(
          [
            "network",
            "protocol",
            "sourcePoolId",
            "feeBp",
            "type",
            "assetCount",
            "totalShares",
            "assetACode",
            "assetAIssuer",
            "assetAContractId",
            "assetADecimals",
            "reserveA",
            "assetBCode",
            "assetBIssuer",
            "assetBContractId",
            "assetBDecimals",
            "reserveB",
            "totalTrustlines",
            "lastSyncedAt",
            "metricsSource",
            "isActive",
            "tvlUsd",
            "dataStatus",
          ],
          ["id"],
        )
        .execute();
      saved = pool;
    } else {
      saved = await this.poolRepository.save(pool);
    }

    await this.redisService.set(
      `${CACHE_KEYS.POOL_PREFIX}${saved.id}`,
      saved,
      300,
    );
    return saved;
  }

  private async upsertPool(data: HorizonPoolResponse): Promise<LiquidityPool> {
    const network = this.config.isMainnet
      ? POOL_NETWORKS.MAINNET
      : POOL_NETWORKS.TESTNET;
    const record = this.classicProvider.normalizePool(
      data,
      network,
      new Date(),
    );
    return this.upsertNormalizedPool(record);
  }

  async fetchClassicDepositReserves(poolId: string) {
    const pool = await this.horizonClient.fetchPool(poolId);
    if (!pool) return null;

    return {
      reserveA: pool.reserves[0].amount,
      reserveB: pool.reserves[1].amount,
    };
  }

  async forceFetchPool(poolId: string): Promise<LiquidityPool | null> {
    const existing = await this.getPool(poolId);
    if (existing && existing.protocol !== POOL_PROTOCOLS.CLASSIC) {
      return existing;
    }

    const horizonData = await this.horizonClient.fetchPool(poolId);
    if (!horizonData) return null;
    await this.upsertPool(horizonData);
    return this.getPool(poolId);
  }

  async enqueueDailySnapshot(): Promise<{
    queued: boolean;
    status: "queued" | "already_running";
    jobId: string;
  }> {
    const jobId = "manual-daily-snapshot";
    if (!this.scoutQueue) {
      await this.takeDailySnapshots();
      return { queued: true, status: "queued", jobId };
    }

    const existing = await this.scoutQueue.getJob(jobId);
    if (existing) {
      const state = await existing.getState();
      if (state === "active" || state === "waiting" || state === "delayed") {
        return { queued: false, status: "already_running", jobId };
      }
      await existing.remove().catch(() => {});
    }

    await this.scoutQueue.add(
      "daily-snapshot",
      {},
      { jobId, removeOnComplete: true, removeOnFail: true },
    );

    return { queued: true, status: "queued", jobId };
  }

  async takeDailySnapshots(): Promise<void> {
    this.logger.log("Starting daily snapshots...");
    const activePools = await this.poolRepository.find({
      where: { isActive: true },
    });

    for (const pool of activePools) {
      try {
        const provider = this.getProvider(
          (pool.protocol as PoolProtocol) ?? POOL_PROTOCOLS.CLASSIC,
        );
        const normalized = this.entityToNormalizedRecord(pool);

        const [priceAUsd, priceBUsd] = await Promise.all([
          this.oracleService.getUsdPrice(
            pool.assetACode,
            pool.assetAIssuer,
            pool.assetAContractId,
          ),
          this.oracleService.getUsdPrice(
            pool.assetBCode,
            pool.assetBIssuer,
            pool.assetBContractId,
          ),
        ]);

        const volumeObservation = await provider.fetch24hVolume(
          normalized,
          priceAUsd,
          priceBUsd,
        );

        const metrics = this.poolMetricsService.computeMetrics({
          reserveA: pool.reserveA,
          reserveB: pool.reserveB,
          priceAUsd,
          priceBUsd,
          volumeObservation,
          feeBp: pool.feeBp,
          lastSyncedAt: pool.lastSyncedAt,
        });

        const snapshot = this.snapshotRepository.create({
          pool,
          poolId: pool.id,
          reserveA: pool.reserveA,
          reserveB: pool.reserveB,
          totalShares: pool.totalShares,
          priceAUsd: priceAUsd !== null ? priceAUsd.toString() : null,
          priceBUsd: priceBUsd !== null ? priceBUsd.toString() : null,
          tvlUsd: metrics.tvlUsd !== null ? metrics.tvlUsd.toFixed(2) : null,
          volume24hUsd:
            metrics.volume24hUsd !== null
              ? metrics.volume24hUsd.toFixed(2)
              : null,
          snapshotAt: new Date(),
        });
        await this.snapshotRepository.save(snapshot);

        pool.tvlUsd = snapshot.tvlUsd;
        pool.volume24hUsd = snapshot.volume24hUsd;
        pool.estimatedApy = metrics.estimatedApy;
        pool.rewardApy = metrics.rewardApy;
        pool.dataStatus = metrics.dataStatus;
        pool.metricsObservedAt = metrics.observedAt;
        await this.poolRepository.save(pool);

        await new Promise((resolve) => setTimeout(resolve, 1000));
      } catch (e) {
        this.logger.error(
          `Error taking snapshot for pool ${pool.id}: ${(e as Error).message}`,
        );
      }
    }
    this.logger.log("Daily snapshots completed.");
  }

  async getSourceStatuses() {
    const protocols: PoolProtocol[] = [
      POOL_PROTOCOLS.CLASSIC,
      POOL_PROTOCOLS.AQUARIUS,
      POOL_PROTOCOLS.SOROSWAP,
    ];

    const entries = await Promise.all(
      protocols.map(async (protocol) => {
        const raw = await this.redisService.get<Record<string, unknown>>(
          `${SOURCE_STATUS_KEY_PREFIX}${protocol}`,
        );
        return (
          raw ?? {
            protocol,
            status: "pending",
            lastSuccessAt: null,
            lastAttemptAt: null,
            syncedCount: 0,
            isCompleteScan: false,
            error: null,
          }
        );
      }),
    );

    return { sources: entries };
  }

  async updateHealthScore(poolId: string, healthScore: number): Promise<void> {
    await this.poolRepository.update({ id: poolId }, { healthScore });
  }

  toPoolResponseDto(pool: LiquidityPool): PoolResponseDto {
    const reserveStatus = this.poolMetricsService.computeFreshnessStatus(
      pool.lastSyncedAt,
    );
    const metricsFreshness = pool.metricsObservedAt
      ? this.poolMetricsService.computeFreshnessStatus(pool.metricsObservedAt)
      : "incomplete";
    const dataStatus =
      pool.tvlUsd === null || pool.tvlUsd === undefined
        ? "missing_price"
        : pool.dataStatus === "incomplete" || !pool.metricsObservedAt
          ? "incomplete"
          : metricsFreshness;

    const activeNetwork = this.config.isMainnet
      ? POOL_NETWORKS.MAINNET
      : POOL_NETWORKS.TESTNET;
    const capabilities = getPoolCapabilities(pool, activeNetwork);

    return {
      id: pool.id,
      protocol: pool.protocol ?? POOL_PROTOCOLS.CLASSIC,
      network: pool.network ?? activeNetwork,
      sourcePoolId: pool.sourcePoolId ?? pool.id,
      feeBp: pool.feeBp,
      type: pool.type,
      totalShares: pool.totalShares,
      assetACode: pool.assetACode,
      assetAIssuer: pool.assetAIssuer,
      assetAContractId: pool.assetAContractId ?? null,
      assetADecimals: pool.assetADecimals ?? 7,
      reserveA: pool.reserveA,
      assetBCode: pool.assetBCode,
      assetBIssuer: pool.assetBIssuer,
      assetBContractId: pool.assetBContractId ?? null,
      assetBDecimals: pool.assetBDecimals ?? 7,
      reserveB: pool.reserveB,
      totalTrustlines: pool.totalTrustlines ?? null,
      tvlUsd:
        pool.tvlUsd !== null && pool.tvlUsd !== undefined
          ? Number(pool.tvlUsd).toFixed(2)
          : null,
      volume24hUsd:
        pool.volume24hUsd !== null && pool.volume24hUsd !== undefined
          ? Number(pool.volume24hUsd).toFixed(2)
          : null,
      estimatedApy: pool.estimatedApy ?? null,
      rewardApy: pool.rewardApy ?? null,
      healthScore: pool.healthScore ?? null,
      dataStatus,
      reserveDataStatus: reserveStatus,
      metricsSource: pool.metricsSource ?? null,
      metricsObservedAt: pool.metricsObservedAt ?? null,
      observationWindowSeconds: OBSERVATION_WINDOW_24H_SECONDS,
      lastSyncedAt: pool.lastSyncedAt,
      isActive: pool.isActive,
      depositSupported: capabilities.depositSupported,
      singleAssetDepositSupported: capabilities.singleAssetDepositSupported,
      withdrawSupported: capabilities.withdrawSupported,
    };
  }

  async getPools(
    queryOrPage: ListPoolsQueryDto | number = {},
    legacyLimit: number = 50,
  ) {
    const query: ListPoolsQueryDto =
      typeof queryOrPage === "number"
        ? { page: queryOrPage, limit: legacyLimit }
        : queryOrPage;

    const page = query.page ?? 1;
    const limit = query.limit ?? 50;
    const skip = (page - 1) * limit;

    const qb = this.poolRepository
      .createQueryBuilder("pool")
      .where("pool.isActive = :isActive", { isActive: true });

    if (typeof queryOrPage !== "number") {
      qb.andWhere(
        `pool.id IN (
        WITH ranked_pools AS (
          SELECT candidate.id, candidate."tvlUsd", quota.slots,
            ROW_NUMBER() OVER (
              PARTITION BY quota.protocol
              ORDER BY candidate."tvlUsd" DESC NULLS LAST, candidate.id ASC
            ) AS protocol_rank
          FROM liquidity_pools candidate
          JOIN (VALUES ('classic', 20), ('soroswap', 15), ('aquarius', 15))
            AS quota(protocol, slots)
            ON quota.protocol = COALESCE(candidate.protocol, 'classic')
          WHERE candidate."isActive" = true
            AND (candidate.network = :discoveryNetwork OR candidate.network IS NULL)
        )
        SELECT id FROM ranked_pools
        ORDER BY (protocol_rank <= slots) DESC, "tvlUsd" DESC NULLS LAST, id ASC
        LIMIT 50
      )`,
        {
          discoveryNetwork: this.config.isMainnet
            ? POOL_NETWORKS.MAINNET
            : POOL_NETWORKS.TESTNET,
        },
      );
    }

    if (query.protocol) {
      qb.andWhere("COALESCE(pool.protocol, 'classic') = :protocol", {
        protocol: query.protocol,
      });
    }
    if (query.search?.trim()) {
      const pattern = `%${query.search.trim()}%`;
      qb.andWhere(
        '(pool."assetACode" ILIKE :pattern OR pool."assetBCode" ILIKE :pattern)',
        { pattern },
      );
    }
    if (query.minTvlUsd !== undefined) {
      qb.andWhere('pool."tvlUsd" >= :minTvlUsd', {
        minTvlUsd: query.minTvlUsd,
      });
    }
    if (query.maxTvlUsd !== undefined) {
      qb.andWhere('pool."tvlUsd" <= :maxTvlUsd', {
        maxTvlUsd: query.maxTvlUsd,
      });
    }
    if (query.minApy !== undefined) {
      qb.andWhere('pool."estimatedApy" >= :minApy', { minApy: query.minApy });
    }
    if (query.maxApy !== undefined) {
      qb.andWhere('pool."estimatedApy" <= :maxApy', { maxApy: query.maxApy });
    }
    if (query.minHealthScore !== undefined) {
      qb.andWhere('pool."healthScore" >= :minHealthScore', {
        minHealthScore: query.minHealthScore,
      });
    }
    if (query.maxHealthScore !== undefined) {
      qb.andWhere('pool."healthScore" <= :maxHealthScore', {
        maxHealthScore: query.maxHealthScore,
      });
    }

    if (query.sortBy) {
      const direction = query.sortOrder === "asc" ? "ASC" : "DESC";
      const columnMap: Record<
        NonNullable<ListPoolsQueryDto["sortBy"]>,
        string
      > = {
        tvlUsd: '"pool"."tvlUsd"',
        estimatedApy: '"pool"."estimatedApy"',
        healthScore: '"pool"."healthScore"',
        feeBp: '"pool"."feeBp"',
        lastSyncedAt: '"pool"."lastSyncedAt"',
      };
      const sortExpr = columnMap[query.sortBy];
      qb.orderBy(sortExpr, direction, "NULLS LAST").addOrderBy(
        "pool.id",
        "ASC",
      );
    } else {
      qb.addSelect(
        `CASE WHEN ("pool"."assetACode" = 'USDC' AND "pool"."assetBCode" = 'XLM') OR ("pool"."assetACode" = 'XLM' AND "pool"."assetBCode" = 'USDC') THEN 1 ELSE 0 END`,
        "isUsdcXlm",
      )
        .orderBy('"isUsdcXlm"', "DESC")
        .addOrderBy('"pool"."totalTrustlines"', "DESC", "NULLS LAST")
        .addOrderBy("pool.id", "ASC");
    }

    const [rows, total] = await qb.skip(skip).take(limit).getManyAndCount();

    return {
      data: rows.map((row) => this.toPoolResponseDto(row)),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async getRecommendedPools(
    pubkey: string,
    page: number = 1,
    limit: number = 50,
  ) {
    const skip = (page - 1) * limit;
    const account = await this.horizonClient.fetchAccount(pubkey);

    if (!account || !account.balances || account.balances.length === 0) {
      return this.getPools(page, limit);
    }

    const userAssets = account.balances
      .filter((b) => b.asset_type !== "liquidity_pool_shares")
      .map((b) => {
        if (b.asset_type === "native") return "XLM:null";
        return `${b.asset_code}:${b.asset_issuer}`;
      });

    const queryBuilder = this.poolRepository
      .createQueryBuilder("pool")
      .where("pool.isActive = :isActive", { isActive: true });

    if (userAssets.length > 0) {
      queryBuilder
        .addSelect(
          `(
          CASE WHEN CONCAT("pool"."assetACode", ':', COALESCE("pool"."assetAIssuer", 'null')) IN (:...userAssets) THEN 1 ELSE 0 END
          +
          CASE WHEN CONCAT("pool"."assetBCode", ':', COALESCE("pool"."assetBIssuer", 'null')) IN (:...userAssets) THEN 1 ELSE 0 END
        )`,
          "matchScore",
        )
        .addSelect(
          `CASE WHEN ("pool"."assetACode" = 'USDC' AND "pool"."assetBCode" = 'XLM') OR ("pool"."assetACode" = 'XLM' AND "pool"."assetBCode" = 'USDC') THEN 1 ELSE 0 END`,
          "isUsdcXlm",
        )
        .setParameter("userAssets", userAssets)
        .orderBy('"isUsdcXlm"', "DESC")
        .addOrderBy('"matchScore"', "DESC")
        .addOrderBy("pool.totalTrustlines", "DESC");
    } else {
      queryBuilder
        .addSelect(
          `CASE WHEN ("pool"."assetACode" = 'USDC' AND "pool"."assetBCode" = 'XLM') OR ("pool"."assetACode" = 'XLM' AND "pool"."assetBCode" = 'USDC') THEN 1 ELSE 0 END`,
          "isUsdcXlm",
        )
        .orderBy('"isUsdcXlm"', "DESC")
        .addOrderBy("pool.totalTrustlines", "DESC");
    }

    queryBuilder.skip(skip).take(limit);
    const [data, total] = await queryBuilder.getManyAndCount();

    return {
      data,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async getPool(id: string) {
    return this.poolRepository.findOne({ where: { id } });
  }

  async getPoolSnapshots(poolId: string, limit?: number) {
    if (limit) {
      const records = await this.snapshotRepository.find({
        where: { poolId },
        order: { snapshotAt: "DESC" },
        take: limit,
      });
      return records.reverse();
    }

    return this.snapshotRepository
      .createQueryBuilder("snapshot")
      .where("snapshot.poolId = :poolId", { poolId })
      .orderBy("snapshot.snapshotAt", "ASC")
      .getMany();
  }

  async getPoolDashboard(poolId: string) {
    const pool = await this.getPool(poolId);
    if (!pool) return null;

    const snapshots = await this.snapshotRepository.find({
      where: { poolId },
      order: { snapshotAt: "ASC" },
      take: 90,
    });

    let profile = "Balanced";
    try {
      const riskScore = await this.poolRepository.manager.query(
        `SELECT "riskLevel" FROM risk_scores WHERE "poolId" = $1 ORDER BY "calculatedAt" DESC LIMIT 1`,
        [poolId],
      );
      if (riskScore && riskScore.length > 0) {
        profile = riskScore[0].riskLevel;
      }
    } catch {
      // Ignore if table doesn't exist or query fails
    }

    const [priceAUsd, priceBUsd] = await Promise.all([
      this.oracleService.getUsdPrice(
        pool.assetACode,
        pool.assetAIssuer,
        pool.assetAContractId,
      ),
      this.oracleService.getUsdPrice(
        pool.assetBCode,
        pool.assetBIssuer,
        pool.assetBContractId,
      ),
    ]);

    const provider = this.getProvider(
      (pool.protocol as PoolProtocol) ?? POOL_PROTOCOLS.CLASSIC,
    );
    const normalized = this.entityToNormalizedRecord(pool);
    const volumeObservation = await provider.fetch24hVolume(
      normalized,
      priceAUsd,
      priceBUsd,
    );

    const metrics = this.poolMetricsService.computeMetrics({
      reserveA: pool.reserveA,
      reserveB: pool.reserveB,
      priceAUsd,
      priceBUsd,
      volumeObservation,
      feeBp: pool.feeBp,
      lastSyncedAt: pool.lastSyncedAt,
    });

    const totalSupplied = metrics.tvlUsd;
    const vol24h = metrics.volume24hUsd;
    const utilization =
      totalSupplied && totalSupplied > 0 && vol24h !== null
        ? (vol24h / totalSupplied) * 100
        : null;
    const supplyApy =
      metrics.estimatedApy !== null ? metrics.estimatedApy * 100 : null;
    const supplyApr = metrics.apr !== null ? metrics.apr * 100 : null;

    const chartData = [];
    let sumApy = 0;
    let apyCount = 0;
    for (const s of snapshots) {
      const t =
        s.tvlUsd !== null && s.tvlUsd !== undefined
          ? parseFloat(s.tvlUsd)
          : null;
      const v =
        s.volume24hUsd !== null && s.volume24hUsd !== undefined
          ? parseFloat(s.volume24hUsd)
          : null;
      const { apy: rawApy, apr: rawApr } =
        this.poolMetricsService.computeYieldFromSnapshot(t, v, pool.feeBp);
      const apy = rawApy !== null ? rawApy * 100 : null;
      const apr = rawApr !== null ? rawApr * 100 : null;
      if (apy !== null) {
        sumApy += apy;
        apyCount++;
      }

      chartData.push({
        timestamp: s.snapshotAt,
        supplyApy: apy,
        supplyApr: apr,
        totalSupply: t,
      });
    }
    const avg90dApy = apyCount > 0 ? sumApy / apyCount : null;

    const assetName = `${pool.assetACode}-${pool.assetBCode} Prime`;

    return {
      vaultOverview: {
        totalSupplied,
        totalBorrowed: 0,
        utilization,
        supplyApy,
        supplyApr,
        estimatedApy: metrics.estimatedApy,
        apr: metrics.apr,
        supplyApy90dAvg: avg90dApy,
        rewardApy: metrics.rewardApy,
        dataStatus: metrics.dataStatus,
        source: pool.metricsSource ?? normalized.source,
        observedAt: metrics.observedAt,
        lastSyncedAt: pool.lastSyncedAt,
      },
      strategyOverview: {
        name: assetName,
        profile,
        description: `${assetName} is a liquidity provisioning strategy designed to enable superior risk-adjusted yields via allocation into highly liquid Stellar AMM markets.`,
      },
      chartData,
    };
  }

  private getProvider(protocol: PoolProtocol): PoolProvider {
    switch (protocol) {
      case POOL_PROTOCOLS.AQUARIUS:
        return this.aquariusProvider;
      case POOL_PROTOCOLS.SOROSWAP:
        return this.soroswapProvider;
      case POOL_PROTOCOLS.CLASSIC:
      default:
        return this.classicProvider;
    }
  }

  private prioritizeClassicPools(
    pools: NormalizedPoolRecord[],
  ): NormalizedPoolRecord[] {
    const scorePool = (p: NormalizedPoolRecord): number => {
      let tvl = 0;
      let hasNative = false;
      let hasUsdc = false;

      for (const [code, res] of [
        [p.assetA.code, parseFloat(p.reserveA)],
        [p.assetB.code, parseFloat(p.reserveB)],
      ] as const) {
        if (code === "XLM") {
          tvl += res * 0.1;
          hasNative = true;
        } else if (code === "USDC") {
          tvl += res;
          hasUsdc = true;
        } else if (code === "AQUA") {
          tvl += res * 0.0005;
        } else if (code === "yXLM") {
          tvl += res * 0.1;
        }
      }

      if (hasNative && hasUsdc) tvl += 1_000_000_000;
      return tvl;
    };

    return [...pools].sort((a, b) => scorePool(b) - scorePool(a));
  }

  private entityToNormalizedRecord(pool: LiquidityPool): NormalizedPoolRecord {
    return {
      id: pool.id,
      network: (pool.network as "testnet" | "mainnet") ?? POOL_NETWORKS.TESTNET,
      protocol: (pool.protocol as PoolProtocol) ?? POOL_PROTOCOLS.CLASSIC,
      sourcePoolId: pool.sourcePoolId ?? pool.id,
      type: pool.type,
      feeBp: pool.feeBp,
      totalShares: pool.totalShares,
      assetA: {
        code: pool.assetACode,
        issuer: pool.assetAIssuer,
        contractId: pool.assetAContractId,
        decimals: pool.assetADecimals ?? 7,
        assetKey:
          pool.assetAContractId ??
          (pool.assetAIssuer
            ? `${pool.assetACode}:${pool.assetAIssuer}`
            : "native"),
      },
      assetB: {
        code: pool.assetBCode,
        issuer: pool.assetBIssuer,
        contractId: pool.assetBContractId,
        decimals: pool.assetBDecimals ?? 7,
        assetKey:
          pool.assetBContractId ??
          (pool.assetBIssuer
            ? `${pool.assetBCode}:${pool.assetBIssuer}`
            : "native"),
      },
      reserveA: pool.reserveA,
      reserveB: pool.reserveB,
      totalTrustlines: pool.totalTrustlines,
      observedAt: pool.lastSyncedAt,
      source: pool.metricsSource ?? "catalog",
    };
  }
}

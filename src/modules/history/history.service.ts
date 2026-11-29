import { Injectable, Logger, Inject } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { InjectQueue } from "@nestjs/bullmq";
import { Queue } from "bullmq";
import { Repository, DataSource, In } from "typeorm";
import {
  TransactionHistory,
  TransactionType,
} from "./entities/transaction-history.entity";
import { PoolIndexerState } from "./entities/pool-indexer-state.entity";
import { HorizonClient } from "../scout/horizon/horizon.client";
import { appConfig } from "../../config/app.config";
import { ConfigType } from "@nestjs/config";
import { parseLiquidityPoolOperation } from "./history-operation.parser";

export type SyncSingleTxStatus = "synced" | "invalid" | "retryable_error";

export interface SyncSingleTxResult {
  readonly status: SyncSingleTxStatus;
  readonly indexedCount: number;
  readonly reason?: string;
}

export interface BatchJobEnqueueResult {
  readonly queued: boolean;
  readonly status: "queued" | "already_running";
  readonly jobId: string;
}

const MANUAL_HISTORY_SYNC_JOB_ID = "manual-sync-transactions";

@Injectable()
export class HistoryService {
  private readonly logger = new Logger(HistoryService.name);

  constructor(
    @InjectRepository(TransactionHistory)
    private readonly historyRepository: Repository<TransactionHistory>,
    @InjectRepository(PoolIndexerState)
    private readonly indexerStateRepository: Repository<PoolIndexerState>,
    private readonly dataSource: DataSource,
    private readonly horizonClient: HorizonClient,
    @Inject(appConfig.KEY) private config: ConfigType<typeof appConfig>,
    @InjectQueue("history-indexer") private readonly indexerQueue: Queue,
  ) {}

  async logTransaction(
    params: {
      operationId: string;
      userPublicKey: string;
      poolId?: string;
      type: TransactionType;
      assetA: string;
      amountA: string;
      assetB?: string;
      amountB?: string;
      tx?: string;
      occurredAt: Date;
      sharesAmount?: string;
    },
    manager?: any,
  ) {
    try {
      const repo = manager
        ? manager.getRepository(TransactionHistory)
        : this.historyRepository;

      await repo
        .createQueryBuilder()
        .insert()
        .into(TransactionHistory)
        .values(params)
        .orIgnore() // ON CONFLICT DO NOTHING (relies on operationId unique constraint)
        .execute();

      this.logger.debug(
        `Logged ${params.type} for ${params.userPublicKey} op: ${params.operationId}`,
      );
    } catch (error) {
      this.logger.error(`Failed to log transaction: ${error.message}`);
    }
  }

  async syncSingleTransaction(
    txHash: string,
    expectedPoolId: string,
    expectedUserPublicKey?: string,
  ): Promise<SyncSingleTxResult> {
    let records: any[] | null;
    try {
      records = await this.horizonClient.fetchTransactionOperations(txHash);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `Transient Horizon error syncing tx ${txHash}: ${reason}`,
      );
      return { status: "retryable_error", indexedCount: 0, reason };
    }

    if (!records || records.length === 0) {
      return {
        status: "invalid",
        indexedCount: 0,
        reason: "Transaction not found or contains no operations",
      };
    }

    const transactionsToInsert = records
      .map((op) =>
        parseLiquidityPoolOperation(op, {
          expectedPoolId,
          expectedUserPublicKey,
          allowSwaps: false,
        }),
      )
      .filter(
        (parsed): parsed is NonNullable<typeof parsed> => parsed !== null,
      );

    if (transactionsToInsert.length === 0) {
      return {
        status: "invalid",
        indexedCount: 0,
        reason:
          "No successful matching pool operations found for user and pool",
      };
    }

    await this.historyRepository
      .createQueryBuilder()
      .insert()
      .into(TransactionHistory)
      .values(transactionsToInsert)
      .orIgnore()
      .execute();

    this.logger.debug(
      `Synchronously indexed ${transactionsToInsert.length} operations for tx ${txHash}`,
    );

    return {
      status: "synced",
      indexedCount: transactionsToInsert.length,
    };
  }

  async enqueueSyncTransactions(): Promise<BatchJobEnqueueResult> {
    const existing = await this.indexerQueue.getJob(MANUAL_HISTORY_SYNC_JOB_ID);
    if (existing) {
      const state = await existing.getState();
      if (state === "active" || state === "waiting" || state === "delayed") {
        return {
          queued: false,
          status: "already_running",
          jobId: MANUAL_HISTORY_SYNC_JOB_ID,
        };
      }
      await existing.remove().catch(() => {});
    }

    await this.indexerQueue.add(
      "sync-transactions",
      {},
      {
        jobId: MANUAL_HISTORY_SYNC_JOB_ID,
        removeOnComplete: true,
        removeOnFail: true,
      },
    );

    return {
      queued: true,
      status: "queued",
      jobId: MANUAL_HISTORY_SYNC_JOB_ID,
    };
  }

  async getUserHistory(publicKey: string, limit = 50, page = 1) {
    const skip = (page - 1) * limit;

    const [data, total] = await this.historyRepository.findAndCount({
      where: { userPublicKey: publicKey },
      order: { createdAt: "DESC" },
      take: limit,
      skip: skip,
    });

    return {
      data,
      total,
      page,
      lastPage: Math.ceil(total / limit),
    };
  }

  async getUserHistoryByPool(
    publicKey: string,
    poolId: string,
    limit = 50,
    page = 1,
  ) {
    const skip = (page - 1) * limit;

    const [data, total] = await this.historyRepository.findAndCount({
      where: { userPublicKey: publicKey, poolId: poolId },
      order: { createdAt: "DESC" },
      take: limit,
      skip: skip,
    });

    return {
      data,
      total,
      page,
      lastPage: Math.ceil(total / limit),
    };
  }

  async getAllUserHistoryByPool(
    publicKey: string,
    poolId: string,
  ): Promise<TransactionHistory[]> {
    return this.historyRepository.find({
      where: { userPublicKey: publicKey, poolId },
      order: { occurredAt: "ASC" },
    });
  }

  async syncTransactions() {
    this.logger.log("Starting historical transaction sync...");

    // Fetch active tracked Classic pools + Classic pools that active users have interacted with
    const poolsToSyncResult = await this.dataSource.query(`
      SELECT id FROM liquidity_pools
      WHERE "isActive" = true AND ("protocol" = 'classic' OR "protocol" IS NULL)
      UNION
      SELECT up."poolId" as id FROM user_positions up
      LEFT JOIN liquidity_pools lp ON lp.id = up."poolId"
      WHERE up."poolId" IS NOT NULL
        AND (lp.id IS NULL OR lp."protocol" = 'classic' OR lp."protocol" IS NULL)
    `);

    const targetPoolIds: string[] = poolsToSyncResult.map((p: any) => p.id);
    this.logger.log(`Found ${targetPoolIds.length} target pools to index.`);

    for (const poolId of targetPoolIds) {
      try {
        let state = await this.indexerStateRepository.findOne({
          where: { poolId },
        });
        if (!state) {
          state = this.indexerStateRepository.create({
            poolId,
            lastPagingToken: "0",
            isFullySynced: false,
          });
        }

        let pagesFetched = 0;
        let hasMore = true;

        while (hasMore) {
          // Break if fully synced and we just checked some pages, or if hard limit reached in one run to avoid memory bloat
          if (state.isFullySynced && pagesFetched >= 2) break;
          if (pagesFetched >= 20) break;

          const response = await this.horizonClient.fetchPoolOperations(
            poolId,
            state.lastPagingToken,
            200,
          );
          const records = response.records;

          if (records.length === 0) {
            hasMore = false;
            state.isFullySynced = true;
            await this.indexerStateRepository.save(state);
            break;
          }

          const queryRunner = this.dataSource.createQueryRunner();
          await queryRunner.connect();
          await queryRunner.startTransaction();

          let addedCount = 0;
          let lastPagingToken = state.lastPagingToken;

          try {
            const transactionsToInsert: any[] = [];

            for (const op of records) {
              const parsed = parseLiquidityPoolOperation(op, {
                expectedPoolId: poolId,
                allowSwaps: true,
              });
              if (parsed) {
                transactionsToInsert.push(parsed);
                addedCount++;
              }
              lastPagingToken = op.paging_token;
            }

            if (transactionsToInsert.length > 0) {
              await queryRunner.manager
                .createQueryBuilder()
                .insert()
                .into(TransactionHistory)
                .values(transactionsToInsert)
                .orIgnore() // ON CONFLICT DO NOTHING
                .execute();
            }

            state.lastPagingToken = lastPagingToken;
            await queryRunner.manager.save(PoolIndexerState, state);
            await queryRunner.commitTransaction();

            if (addedCount > 0) {
              this.logger.debug(
                `Indexed ${addedCount} operations for pool ${poolId}`,
              );
            }
          } catch (err) {
            await queryRunner.rollbackTransaction();
            throw err;
          } finally {
            await queryRunner.release();
          }

          if (!response.hasMore) {
            hasMore = false;
            state.isFullySynced = true;
            await this.indexerStateRepository.save(state);
          }
          pagesFetched++;
        }
      } catch (err) {
        this.logger.error(`Error syncing pool ${poolId}: ${err.message}`);
      }
    }

    this.logger.log("Historical transaction sync completed.");
  }

  async calculateUserCostBasis(
    publicKey: string,
    poolId: string,
  ): Promise<{ costBasisA: string; costBasisB: string }> {
    const map = await this.calculateBatchUserCostBasis(publicKey, [poolId]);
    return map.get(poolId) ?? { costBasisA: "0", costBasisB: "0" };
  }

  async calculateBatchUserCostBasis(
    publicKey: string,
    poolIds: string[],
  ): Promise<Map<string, { costBasisA: string; costBasisB: string }>> {
    const result = new Map<
      string,
      { costBasisA: string; costBasisB: string }
    >();
    if (poolIds.length === 0) {
      return result;
    }

    const history = await this.historyRepository.find({
      where: {
        userPublicKey: publicKey,
        poolId: In(poolIds),
      },
      order: { occurredAt: "ASC" },
    });

    const accMap = new Map<
      string,
      { costBasisA: number; costBasisB: number; totalShares: number }
    >();

    for (const tx of history) {
      if (!tx.poolId) continue;
      let acc = accMap.get(tx.poolId);
      if (!acc) {
        acc = { costBasisA: 0, costBasisB: 0, totalShares: 0 };
        accMap.set(tx.poolId, acc);
      }

      const shares = parseFloat(tx.sharesAmount || "0");
      if (tx.type === TransactionType.DEPOSIT && shares > 0) {
        acc.costBasisA += parseFloat(tx.amountA || "0");
        acc.costBasisB += parseFloat(tx.amountB || "0");
        acc.totalShares += shares;
      } else if (tx.type === TransactionType.WITHDRAW && acc.totalShares > 0) {
        const remainingRatio = Math.max(
          0,
          (acc.totalShares - shares) / acc.totalShares,
        );
        acc.costBasisA *= remainingRatio;
        acc.costBasisB *= remainingRatio;
        acc.totalShares = Math.max(0, acc.totalShares - shares);
      }
    }

    for (const poolId of poolIds) {
      const acc = accMap.get(poolId);
      result.set(poolId, {
        costBasisA: Math.max(0, acc?.costBasisA ?? 0).toString(),
        costBasisB: Math.max(0, acc?.costBasisB ?? 0).toString(),
      });
    }

    return result;
  }

  /**
   * Re-verifies stored DEPOSIT/WITHDRAW history records against Horizon's realized
   * reserve amounts so legacy records written with slippage bounds can be reconciled.
   */
  async reconcileEstimatedHistoryRecords(poolId?: string): Promise<{
    checked: number;
    updated: number;
  }> {
    const records = await this.historyRepository.find({
      where: poolId
        ? {
            poolId,
            type: In([TransactionType.DEPOSIT, TransactionType.WITHDRAW]),
          }
        : { type: In([TransactionType.DEPOSIT, TransactionType.WITHDRAW]) },
    });

    const byTxHash = new Map<string, TransactionHistory[]>();
    for (const row of records) {
      if (!row.tx || !row.poolId) continue;
      const list = byTxHash.get(row.tx) ?? [];
      list.push(row);
      byTxHash.set(row.tx, list);
    }

    let checked = 0;
    let updated = 0;

    for (const [txHash, rows] of byTxHash.entries()) {
      const ops = await this.horizonClient.fetchTransactionOperations(txHash);
      if (!ops) continue;

      for (const row of rows) {
        checked++;
        const matchingOp = ops.find((op) => String(op.id) === row.operationId);
        if (!matchingOp || !row.poolId) continue;

        const parsed = parseLiquidityPoolOperation(matchingOp, {
          expectedPoolId: row.poolId,
          expectedUserPublicKey: row.userPublicKey,
          allowSwaps: false,
        });
        if (!parsed) continue;

        if (
          row.amountA !== parsed.amountA ||
          row.amountB !== parsed.amountB ||
          row.sharesAmount !== parsed.sharesAmount
        ) {
          row.amountA = parsed.amountA;
          row.amountB = parsed.amountB;
          row.sharesAmount = parsed.sharesAmount;
          await this.historyRepository.save(row);
          updated++;
        }
      }
    }

    return { checked, updated };
  }
}

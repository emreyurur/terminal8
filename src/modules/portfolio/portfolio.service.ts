import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { UserPosition } from "./entities/user-position.entity";
import { PnlCalculator } from "./pnl.calculator";
import { PortfolioResponseDto } from "./dto/portfolio-response.dto";
import { ScoutService } from "../scout/scout.service";
import { HorizonClient } from "../scout/horizon/horizon.client";
import { HistoryService } from "../history/history.service";
import { OracleService } from "../oracle/oracle.service";
import { OracleAsset } from "../oracle/oracle.types";
import { RiskService } from "../risk/risk.service";

@Injectable()
export class PortfolioService {
  private readonly logger = new Logger(PortfolioService.name);

  constructor(
    @InjectRepository(UserPosition)
    private readonly positionRepository: Repository<UserPosition>,
    private readonly pnlCalculator: PnlCalculator,
    private readonly scoutService: ScoutService,
    private readonly horizonClient: HorizonClient,
    private readonly historyService: HistoryService,
    private readonly oracleService: OracleService,
    private readonly riskService: RiskService,
  ) {}

  async getPortfolio(publicKey: string): Promise<PortfolioResponseDto> {
    await this.syncBlockchainBalances(publicKey);

    const positions = await this.positionRepository.find({
      where: { userPublicKey: publicKey },
      relations: ["pool"],
    });

    let totalValueUsd = 0;
    let totalPnlUsd = 0;

    const positionDtos = [];

    for (const position of positions) {
      if (parseFloat(position.sharesOwned) === 0) continue;

      const pool =
        position.pool ?? (await this.scoutService.getPool(position.poolId));
      if (!pool) continue;

      const metrics = await this.pnlCalculator.calculatePositionMetrics(
        position,
        pool,
      );

      totalValueUsd += metrics.currentValueUsd;
      totalPnlUsd += metrics.pnlUsd;

      positionDtos.push({
        poolId: position.poolId,
        sharesOwned: position.sharesOwned,
        currentValueUsd: metrics.currentValueUsd,
        impermanentLossPct: metrics.impermanentLossPct,
        pnlUsd: metrics.pnlUsd,
      });
    }

    return {
      userPublicKey: publicKey,
      totalValueUsd,
      totalPnlUsd,
      positions: positionDtos,
    };
  }

  private async syncBlockchainBalances(publicKey: string) {
    try {
      const account = await this.horizonClient.fetchAccount(publicKey);
      if (!account || !account.balances) return;

      const lpBalances = account.balances.filter(
        (b) => b.asset_type === "liquidity_pool_shares" && b.liquidity_pool_id,
      );

      const dbPositions = await this.positionRepository.find({
        where: { userPublicKey: publicKey },
      });

      const allPoolIds = Array.from(
        new Set([
          ...dbPositions.map((p) => p.poolId),
          ...lpBalances.map((b) => b.liquidity_pool_id!),
        ]),
      );
      const costBasisByPool =
        await this.historyService.calculateBatchUserCostBasis(
          publicKey,
          allPoolIds,
        );

      // Update existing positions
      for (const pos of dbPositions) {
        const onChainMatch = lpBalances.find(
          (b) => b.liquidity_pool_id === pos.poolId,
        );
        const actualShares = onChainMatch ? onChainMatch.balance : "0";

        const costBasis = costBasisByPool.get(pos.poolId) ?? {
          costBasisA: "0",
          costBasisB: "0",
        };

        let changed = false;
        if (pos.sharesOwned !== actualShares) {
          pos.sharesOwned = actualShares;
          changed = true;
        }
        if (pos.assetADeposited !== costBasis.costBasisA) {
          pos.assetADeposited = costBasis.costBasisA;
          changed = true;
        }
        if (pos.assetBDeposited !== costBasis.costBasisB) {
          pos.assetBDeposited = costBasis.costBasisB;
          changed = true;
        }

        if (changed) {
          await this.positionRepository.save(pos);
        }
      }

      // Create missing positions if they have balances and the pool exists in our scout db
      for (const onChain of lpBalances) {
        const existsInDb = dbPositions.find(
          (p) => p.poolId === onChain.liquidity_pool_id,
        );
        if (!existsInDb) {
          let poolExists = await this.scoutService.getPool(
            onChain.liquidity_pool_id!,
          );
          if (!poolExists) {
            poolExists = await this.scoutService.forceFetchPool(
              onChain.liquidity_pool_id!,
            );
          }
          if (poolExists) {
            const costBasis = costBasisByPool.get(
              onChain.liquidity_pool_id!,
            ) ?? { costBasisA: "0", costBasisB: "0" };

            const newPos = this.positionRepository.create({
              userPublicKey: publicKey,
              poolId: onChain.liquidity_pool_id!,
              sharesOwned: onChain.balance || "0",
              assetADeposited: costBasis.costBasisA || "0",
              assetBDeposited: costBasis.costBasisB || "0",
              firstDepositAt: new Date(),
              lastUpdatedAt: new Date(),
            });
            await this.positionRepository.save(newPos);
          }
        }
      }
    } catch (e) {
      this.logger.warn(
        `Failed to sync blockchain balances for ${publicKey}: ${e.message}`,
      );
    }
  }

  // Frontend'den başarılı işlem sonrasında webhook/callback geldiğinde çağrılır
  async syncPosition(publicKey: string, poolId: string, txHash?: string) {
    let indexedCount = 0;

    if (txHash) {
      this.logger.log(
        `Syncing single transaction ${txHash} for pool ${poolId}`,
      );
      const syncResult = await this.historyService.syncSingleTransaction(
        txHash,
        poolId,
        publicKey,
      );

      if (syncResult.status === "invalid") {
        throw new BadRequestException(
          syncResult.reason || "Invalid or unmatched transaction",
        );
      }

      if (syncResult.status === "retryable_error") {
        throw new ServiceUnavailableException(
          syncResult.reason ||
            "Temporary Horizon error while verifying transaction",
        );
      }

      indexedCount = syncResult.indexedCount;
    }
    // İşlem başarılı olduktan sonra doğrudan ağdan en güncel havuz ve bakiye bilgilerini çekiyoruz.
    // Frontend'in gönderdiği tahmini "10.0" share gibi değerleri eklemek Interest Earned bug'ına yol açıyor.
    await this.scoutService.forceFetchPool(poolId);
    await this.syncBlockchainBalances(publicKey);

    return {
      success: true,
      status: "synced" as const,
      indexedCount,
    };
  }

  async getLendingDashboard(publicKey: string) {
    // 1. Calculate Global Market Size (Total TVL across all pools in the system)
    const allPools = await this.scoutService.getPools(1, 1000);
    let marketSizeUsd = 0;

    const unpricedPools = [];
    const oracleAssetsMap = new Map<string, OracleAsset>();

    for (const pool of allPools.data || []) {
      if (pool.tvlUsd !== null && pool.tvlUsd !== undefined) {
        const verifiedTvl = parseFloat(pool.tvlUsd);
        if (Number.isFinite(verifiedTvl) && verifiedTvl >= 0) {
          marketSizeUsd += verifiedTvl;
        }
        continue;
      }

      const assetA: OracleAsset = {
        code: pool.assetACode,
        issuer: pool.assetAIssuer,
        contractId: pool.assetAContractId,
      };
      const assetB: OracleAsset = {
        code: pool.assetBCode,
        issuer: pool.assetBIssuer,
        contractId: pool.assetBContractId,
      };
      oracleAssetsMap.set(this.oracleService.buildCacheKey(assetA), assetA);
      oracleAssetsMap.set(this.oracleService.buildCacheKey(assetB), assetB);
      unpricedPools.push({ pool, assetA, assetB });
    }

    if (unpricedPools.length > 0) {
      const prices = await this.oracleService.getBatchUsdPrices(
        Array.from(oracleAssetsMap.values()),
      );

      for (const { pool, assetA, assetB } of unpricedPools) {
        const priceA = prices.get(this.oracleService.buildCacheKey(assetA));
        const priceB = prices.get(this.oracleService.buildCacheKey(assetB));
        if (priceA === undefined || priceB === undefined) {
          continue; // Never assume 2x TVL when one side lacks a verified price
        }
        const reserveA = parseFloat(pool.reserveA) || 0;
        const reserveB = parseFloat(pool.reserveB) || 0;
        marketSizeUsd += reserveA * priceA + reserveB * priceB;
      }
    }

    await this.syncBlockchainBalances(publicKey);

    // 2. Fetch User Positions
    const positions = await this.positionRepository.find({
      where: { userPublicKey: publicKey },
      relations: ["pool"],
    });

    let vaultDepositsUsd = 0; // User's total value
    let totalPnlUsd = 0;
    const assets = [];

    const activePositions = positions.filter(
      (p) => parseFloat(p.sharesOwned) !== 0,
    );
    const riskByPool = await this.riskService.getRiskByPoolIds(
      activePositions.map((p) => p.poolId),
    );

    for (const position of activePositions) {
      const pool =
        position.pool ?? (await this.scoutService.getPool(position.poolId));
      if (!pool) continue;

      const metrics = await this.pnlCalculator.calculatePositionMetrics(
        position,
        pool,
      );

      vaultDepositsUsd += metrics.currentValueUsd;
      totalPnlUsd += metrics.pnlUsd;

      const riskData = riskByPool.get(pool.id);

      assets.push({
        poolId: position.poolId,
        assetName: `${pool.assetACode}-${pool.assetBCode} LP`,
        positionValueUsd: metrics.currentValueUsd,
        supplyApy: (riskData?.estimatedApy || 0) * 100,
        impermanentLossPct: metrics.impermanentLossPct,
        interestEarnedUsd: metrics.pnlUsd, // Showing PnL as "Interest Earned"
        vaultProfile: riskData?.riskLevel || "Dynamic",
      });
    }

    return {
      globalStats: {
        marketSizeUsd,
        vaultDepositsUsd, // For this specific user, the "Vault Deposits" is their portfolio value
      },
      userOverview: {
        activePositions: assets.length,
        positionsValueUsd: vaultDepositsUsd,
        avgApy:
          assets.length > 0
            ? assets.reduce((acc, curr) => acc + curr.supplyApy, 0) /
              assets.length
            : 0,
        interestEarnedUsd: totalPnlUsd,
      },
      assets,
    };
  }

  async getPositionChartData(publicKey: string, poolId: string, range: string) {
    const pool = await this.scoutService.getPool(poolId);
    if (!pool) return { chartData: [] };

    let limit = 30;
    if (range === "7d") limit = 7;
    else if (range === "90d") limit = 90;

    const snapshots = await this.scoutService.getPoolSnapshots(poolId, limit);
    if (!snapshots || snapshots.length === 0) return { chartData: [] };

    const history = await this.historyService.getAllUserHistoryByPool(
      publicKey,
      poolId,
    );

    const chartData = [];
    let costBasisA = 0;
    let costBasisB = 0;
    let totalShares = 0;
    let txIndex = 0;

    for (const snapshot of snapshots) {
      const snapshotTime = new Date(snapshot.snapshotAt).getTime();

      while (txIndex < history.length) {
        const tx = history[txIndex];
        const txTime = new Date(tx.occurredAt).getTime();
        if (txTime > snapshotTime) break;

        const shares = parseFloat(tx.sharesAmount || "0");
        if (tx.type === "DEPOSIT" && shares > 0) {
          costBasisA += parseFloat(tx.amountA || "0");
          costBasisB += parseFloat(tx.amountB || "0");
          totalShares += shares;
        } else if (tx.type === "WITHDRAW" && totalShares > 0) {
          const remainingRatio = Math.max(
            0,
            (totalShares - shares) / totalShares,
          );
          costBasisA *= remainingRatio;
          costBasisB *= remainingRatio;
          totalShares = Math.max(0, totalShares - shares);
        }
        txIndex++;
      }

      const totalPoolShares = parseFloat(snapshot.totalShares || "0");
      const shareRatio =
        totalPoolShares > 0 ? totalShares / totalPoolShares : 0;

      const priceA = parseFloat(snapshot.priceAUsd || "0");
      const priceB = parseFloat(snapshot.priceBUsd || "0");

      const reserveA = parseFloat(snapshot.reserveA || "0");
      const reserveB = parseFloat(snapshot.reserveB || "0");

      const positionValueUsd =
        (reserveA * priceA + reserveB * priceB) * shareRatio;
      const costBasisUsd = costBasisA * priceA + costBasisB * priceB;

      const interestEarnedUsd = positionValueUsd - costBasisUsd;

      chartData.push({
        date: snapshot.snapshotAt.toISOString().split("T")[0],
        positionValueUsd,
        interestEarnedUsd,
      });
    }

    return { chartData };
  }
}

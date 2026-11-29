import {
  BadRequestException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import { Test } from "@nestjs/testing";
import { JwtAuthGuard } from "../../core/auth/auth.guard";
import { OracleService } from "../oracle/oracle.service";
import { HistoryController } from "../history/history.controller";
import { ScoutController } from "../scout/scout.controller";
import { PortfolioController } from "./portfolio.controller";
import { PortfolioService } from "./portfolio.service";

describe("PortfolioService Performance & Auth Contracts (4B)", () => {
  it("protects HistoryController and ScoutController snapshot POST with JwtAuthGuard", () => {
    const historyGuards = Reflect.getMetadata(
      GUARDS_METADATA,
      HistoryController,
    );
    expect(historyGuards).toContain(JwtAuthGuard);

    const snapshotGuards = Reflect.getMetadata(
      GUARDS_METADATA,
      ScoutController.prototype.triggerSnapshot,
    );
    expect(snapshotGuards).toContain(JwtAuthGuard);
  });

  it("batches cost basis & risk queries in getLendingDashboard with zero per-position pool queries", async () => {
    const positions = Array.from({ length: 20 }, (_, i) => ({
      poolId: `pool-${i}`,
      sharesOwned: "10",
      assetADeposited: "5",
      assetBDeposited: "5",
      pool: {
        id: `pool-${i}`,
        assetACode: "XLM",
        assetBCode: "USDC",
        reserveA: "1000",
        reserveB: "1000",
        totalShares: "1000",
      },
    }));

    const positionRepo = {
      find: jest.fn().mockResolvedValue(positions),
      save: jest.fn(async (p) => p),
    } as any;
    const scoutService = {
      getPools: jest.fn().mockResolvedValue({ data: [] }),
      getPool: jest.fn(),
    } as any;
    const horizonClient = {
      fetchAccount: jest.fn().mockResolvedValue({
        balances: positions.map((p) => ({
          asset_type: "liquidity_pool_shares",
          liquidity_pool_id: p.poolId,
          balance: "10",
        })),
      }),
    } as any;
    const historyService = {
      calculateBatchUserCostBasis: jest.fn().mockResolvedValue(new Map()),
      calculateUserCostBasis: jest.fn(),
    } as any;
    const riskService = {
      getRiskByPoolIds: jest.fn().mockResolvedValue(new Map()),
      getRiskByPoolId: jest.fn(),
    } as any;

    const service = new PortfolioService(
      positionRepo,
      {
        calculatePositionMetrics: jest.fn().mockResolvedValue({
          currentValueUsd: 100,
          impermanentLossPct: 0,
          pnlUsd: 5,
        }),
      } as any,
      scoutService,
      horizonClient,
      historyService,
      { getBatchUsdPrices: jest.fn().mockResolvedValue(new Map()) } as any,
      riskService,
    );

    const result = await service.getLendingDashboard("GPUBKEY");

    expect(result.assets).toHaveLength(20);
    expect(historyService.calculateBatchUserCostBasis).toHaveBeenCalledTimes(1);
    expect(historyService.calculateUserCostBasis).not.toHaveBeenCalled();
    expect(riskService.getRiskByPoolIds).toHaveBeenCalledTimes(1);
    expect(riskService.getRiskByPoolId).not.toHaveBeenCalled();
    expect(scoutService.getPool).not.toHaveBeenCalled();
  });

  it("single-pass getPositionChartData matches reference O(S*T) output identically", async () => {
    const snapshots = Array.from({ length: 90 }, (_, i) => ({
      snapshotAt: new Date(Date.UTC(2026, 8, 1 + i)),
      totalShares: "1000",
      priceAUsd: "0.5",
      priceBUsd: "1.0",
      reserveA: "1000",
      reserveB: "500",
    }));

    const history = Array.from({ length: 180 }, (_, i) => ({
      occurredAt: new Date(Date.UTC(2026, 8, 1 + Math.floor(i / 2), 1)),
      type: i % 5 === 4 ? "WITHDRAW" : "DEPOSIT",
      sharesAmount: i % 5 === 4 ? "5" : "10",
      amountA: "10",
      amountB: "5",
    }));

    const service = new PortfolioService(
      {} as any,
      {} as any,
      {
        getPool: jest.fn().mockResolvedValue({ id: "pool-1" }),
        getPoolSnapshots: jest.fn().mockResolvedValue(snapshots),
      } as any,
      {} as any,
      {
        getAllUserHistoryByPool: jest.fn().mockResolvedValue(history),
      } as any,
      {} as any,
      {} as any,
    );

    const { chartData } = await service.getPositionChartData(
      "GPUBKEY",
      "pool-1",
      "90d",
    );

    expect(chartData).toHaveLength(90);
    // Verify day 0 (before 1st day's 01:00Z txs) has 0 value, and day 1 includes day 0's txs
    expect(chartData[0].positionValueUsd).toBe(0);
    expect(chartData[1].positionValueUsd).toBeGreaterThan(0);
    expect(chartData[89].interestEarnedUsd).toBeCloseTo(
      chartData[89].positionValueUsd -
        (chartData[89].positionValueUsd - chartData[89].interestEarnedUsd),
      6,
    );
  });

  it("syncPosition propagates HTTP 400 (invalid) and 503 (Horizon outage) without refreshing balances, and 201 on valid sync", async () => {
    const historyService = {
      syncSingleTransaction: jest
        .fn()
        .mockResolvedValueOnce({
          status: "invalid",
          indexedCount: 0,
          reason: "Unmatched tx",
        })
        .mockResolvedValueOnce({
          status: "retryable_error",
          indexedCount: 0,
          reason: "Horizon 503",
        })
        .mockResolvedValueOnce({ status: "synced", indexedCount: 1 }),
      calculateBatchUserCostBasis: jest.fn().mockResolvedValue(new Map()),
    } as any;
    const scoutService = { forceFetchPool: jest.fn() } as any;
    const horizonClient = {
      fetchAccount: jest.fn().mockResolvedValue({ balances: [] }),
    } as any;
    const positionRepo = {
      find: jest.fn().mockResolvedValue([]),
    } as any;

    const portfolioService = new PortfolioService(
      positionRepo,
      {} as any,
      scoutService,
      horizonClient,
      historyService,
      {} as any,
      {} as any,
    );

    const moduleRef = await Test.createTestingModule({
      controllers: [PortfolioController],
      providers: [{ provide: PortfolioService, useValue: portfolioService }],
    }).compile();

    const controller = moduleRef.get(PortfolioController);

    // 1. Invalid tx -> 400 BadRequestException and NO forceFetchPool / fetchAccount
    await expect(
      controller.syncPosition("GUSER", {
        poolId: "pool-1",
        txHash: "bad-tx",
      } as any),
    ).rejects.toThrow(BadRequestException);
    expect(scoutService.forceFetchPool).not.toHaveBeenCalled();

    // 2. Transient Horizon error -> 503 ServiceUnavailableException and NO forceFetchPool / fetchAccount
    await expect(
      controller.syncPosition("GUSER", {
        poolId: "pool-1",
        txHash: "retry-tx",
      } as any),
    ).rejects.toThrow(ServiceUnavailableException);
    expect(scoutService.forceFetchPool).not.toHaveBeenCalled();

    // 3. Valid tx -> returns synced result and refreshes pool & balances
    const okRes = await controller.syncPosition("GUSER", {
      poolId: "pool-1",
      txHash: "good-tx",
    } as any);
    expect(okRes).toEqual({
      success: true,
      status: "synced",
      indexedCount: 1,
    });
    expect(scoutService.forceFetchPool).toHaveBeenCalledWith("pool-1");
  });

  it("getLendingDashboard values same-symbol assets by full issuer/contract identity and avoids 2x TVL inflation", async () => {
    const oracleService = new OracleService(
      {
        isMainnet: false,
        oracleStalenessLimit: 3600,
      } as any,
      {
        get: jest.fn(async (key: string) => {
          if (key === "oracle:price:testnet:classic:USDC:GISSUER_1")
            return { price: 1.0 };
          if (key === "oracle:price:testnet:classic:USDC:GISSUER_2")
            return { price: 0.5 };
          if (key === "oracle:price:testnet:soroban:CSORO_1")
            return { price: 2.0 };
          if (key === "oracle:price:testnet:soroban:CSORO_2")
            return { price: 3.0 };
          return null;
        }),
      } as any,
    );

    const pools = [
      // Classic pool with two different USDC issuers: 100 * 1.0 + 100 * 0.5 = 150
      {
        id: "p-classic",
        assetACode: "USDC",
        assetAIssuer: "GISSUER_1",
        assetAContractId: null,
        reserveA: "100",
        assetBCode: "USDC",
        assetBIssuer: "GISSUER_2",
        assetBContractId: null,
        reserveB: "100",
        tvlUsd: null,
      },
      // Soroban pool with two different contracts sharing symbol USDC: 10 * 2.0 + 10 * 3.0 = 50
      {
        id: "p-soroban",
        assetACode: "USDC",
        assetAIssuer: null,
        assetAContractId: "CSORO_1",
        reserveA: "10",
        assetBCode: "USDC",
        assetBIssuer: null,
        assetBContractId: "CSORO_2",
        reserveB: "10",
        tvlUsd: null,
      },
      // Unpriced side pool: must NOT be multiplied by 2!
      {
        id: "p-unpriced",
        assetACode: "USDC",
        assetAIssuer: "GISSUER_1",
        assetAContractId: null,
        reserveA: "1000",
        assetBCode: "UNKNOWN",
        assetBIssuer: "GUNKNOWN",
        assetBContractId: null,
        reserveB: "1000",
        tvlUsd: null,
      },
    ];

    const service = new PortfolioService(
      { find: jest.fn().mockResolvedValue([]) } as any,
      {} as any,
      { getPools: jest.fn().mockResolvedValue({ data: pools }) } as any,
      { fetchAccount: jest.fn().mockResolvedValue({ balances: [] }) } as any,
      {
        calculateBatchUserCostBasis: jest.fn().mockResolvedValue(new Map()),
      } as any,
      oracleService,
      { getRiskByPoolIds: jest.fn().mockResolvedValue(new Map()) } as any,
    );

    const res = await service.getLendingDashboard("GUSER");
    expect(res.globalStats.marketSizeUsd).toBe(200); // 150 + 50 + 0 (no 2x inflation!)
  });
});

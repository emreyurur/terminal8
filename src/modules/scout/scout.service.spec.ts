import {
  POOL_NETWORKS,
  POOL_PROTOCOLS,
} from "../../core/database/pool-identity-backfill";
import { ApyCalculator } from "../risk/scorers/apy.calculator";
import { PoolMetricsService } from "./metrics/pool-metrics.service";
import { buildInternalPoolId, ScoutService } from "./scout.service";

describe("ScoutService (multi-source sync, idempotency, outage recovery)", () => {
  function createScoutService(overrides: {
    classicPools?: any;
    aquariusPools?: any;
    soroswapPools?: any;
  }) {
    const store = new Map<string, any>();
    const poolRepository = {
      findOne: jest.fn(async ({ where }: any) => {
        if (where.id) return store.get(where.id) ?? null;
        for (const p of store.values()) {
          if (
            p.network === where.network &&
            p.protocol === where.protocol &&
            p.sourcePoolId === where.sourcePoolId
          ) {
            return p;
          }
        }
        return null;
      }),
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (entity: any) => {
        store.set(entity.id, { ...entity });
        return entity;
      }),
    } as any;

    const redisStore = new Map<string, any>();
    const redisService = {
      get: jest.fn(async (k: string) => redisStore.get(k) ?? null),
      set: jest.fn(async (k: string, v: any) => {
        redisStore.set(k, v);
      }),
    } as any;

    const config = {
      isMainnet: false,
      oracleStalenessLimit: 3600,
    } as any;

    const metricsService = new PoolMetricsService(config, new ApyCalculator());

    const makeProvider = (protocol: any, impl: any) => ({
      protocol,
      fetchPools: impl,
      fetch24hVolume: jest.fn(),
    });

    const service = new ScoutService(
      poolRepository,
      {} as any,
      {} as any,
      redisService,
      { getUsdPrice: jest.fn().mockResolvedValue(null) } as any,
      makeProvider(
        POOL_PROTOCOLS.CLASSIC,
        overrides.classicPools ??
          jest.fn().mockResolvedValue({ pools: [], isCompleteScan: true }),
      ) as any,
      makeProvider(
        POOL_PROTOCOLS.AQUARIUS,
        overrides.aquariusPools ??
          jest.fn().mockResolvedValue({ pools: [], isCompleteScan: true }),
      ) as any,
      makeProvider(
        POOL_PROTOCOLS.SOROSWAP,
        overrides.soroswapPools ??
          jest.fn().mockResolvedValue({ pools: [], isCompleteScan: true }),
      ) as any,
      metricsService,
      config,
    );

    return { service, store, redisStore };
  }

  it("isolates provider outages so other sources continue updating and never deactivates existing pools", async () => {
    const sampleAquarius = {
      id: "CAQ_1",
      network: POOL_NETWORKS.TESTNET,
      protocol: POOL_PROTOCOLS.AQUARIUS,
      sourcePoolId: "CAQ_1",
      type: "constant_product",
      feeBp: 30,
      totalShares: "100.0000000",
      assetA: {
        code: "XLM",
        issuer: null,
        contractId: "CXLM",
        decimals: 7,
        assetKey: "CXLM",
      },
      assetB: {
        code: "USDC",
        issuer: null,
        contractId: "CUSDC",
        decimals: 7,
        assetKey: "CUSDC",
      },
      reserveA: "50.0000000",
      reserveB: "50.0000000",
      totalTrustlines: null,
      observedAt: new Date(),
      source: "aquarius-api+rpc",
    };

    const aquariusFetch = jest.fn().mockResolvedValue({
      pools: [sampleAquarius],
      isCompleteScan: true,
    });
    const soroswapFetch = jest.fn().mockRejectedValue(new Error("RPC timeout"));

    const { service, store, redisStore } = createScoutService({
      aquariusPools: aquariusFetch,
      soroswapPools: soroswapFetch,
    });

    // Pre-seed a Soroswap pool from an earlier successful sync
    store.set("CSORO_1", {
      id: "CSORO_1",
      network: POOL_NETWORKS.TESTNET,
      protocol: POOL_PROTOCOLS.SOROSWAP,
      sourcePoolId: "CSORO_1",
      isActive: true,
    });

    const results = await service.syncLiquidityPools();
    expect(
      results.find((r) => r.protocol === POOL_PROTOCOLS.AQUARIUS)?.syncedCount,
    ).toBe(1);
    expect(
      results.find((r) => r.protocol === POOL_PROTOCOLS.SOROSWAP)?.error,
    ).toContain("RPC timeout");
    expect(store.get("CSORO_1")?.isActive).toBe(true);
    expect(redisStore.get("scout:source-status:soroswap")?.status).toBe(
      "error",
    );
  });

  it("performs idempotent upserts on concurrent/repeated runs and recovers after outage", async () => {
    const sampleClassic = {
      id: "classic-1",
      network: POOL_NETWORKS.TESTNET,
      protocol: POOL_PROTOCOLS.CLASSIC,
      sourcePoolId: "classic-1",
      type: "constant_product",
      feeBp: 30,
      totalShares: "100.0000000",
      assetA: {
        code: "XLM",
        issuer: null,
        contractId: null,
        decimals: 7,
        assetKey: "native",
      },
      assetB: {
        code: "USDC",
        issuer: "GISSUER",
        contractId: null,
        decimals: 7,
        assetKey: "USDC:GISSUER",
      },
      reserveA: "100.0000000",
      reserveB: "100.0000000",
      totalTrustlines: 10,
      observedAt: new Date(),
      source: "horizon",
    };

    const classicFetch = jest
      .fn()
      .mockResolvedValueOnce({ pools: [sampleClassic], isCompleteScan: true })
      .mockRejectedValueOnce(new Error("Horizon 503"))
      .mockResolvedValueOnce({ pools: [sampleClassic], isCompleteScan: true });

    const { service, store, redisStore } = createScoutService({
      classicPools: classicFetch,
    });

    await service.syncProtocolPools(POOL_PROTOCOLS.CLASSIC);
    expect(store.size).toBe(1);
    expect(redisStore.get("scout:source-status:classic")?.status).toBe("ok");

    await service.syncProtocolPools(POOL_PROTOCOLS.CLASSIC);
    expect(redisStore.get("scout:source-status:classic")?.status).toBe("error");
    expect(store.size).toBe(1);

    await service.syncProtocolPools(POOL_PROTOCOLS.CLASSIC);
    expect(redisStore.get("scout:source-status:classic")?.status).toBe("ok");
    expect(store.size).toBe(1);
  });

  it("separates same sourcePoolId across protocols/networks, isolates bad pools as partial, and advances cursor without refreshing metricsObservedAt", async () => {
    const idAqua = buildInternalPoolId(
      POOL_NETWORKS.TESTNET,
      POOL_PROTOCOLS.AQUARIUS,
      "SAME_SOURCE_ID",
    );
    const idSoro = buildInternalPoolId(
      POOL_NETWORKS.TESTNET,
      POOL_PROTOCOLS.SOROSWAP,
      "SAME_SOURCE_ID",
    );
    expect(idAqua).not.toBe(idSoro);

    const oldObservedAt = new Date("2026-11-28T00:00:00Z");
    const goodPool1 = {
      id: "CAQ_GOOD_1",
      network: POOL_NETWORKS.TESTNET,
      protocol: POOL_PROTOCOLS.AQUARIUS,
      sourcePoolId: "CAQ_GOOD_1",
      type: "constant_product",
      feeBp: 30,
      totalShares: "100",
      assetA: {
        code: "XLM",
        issuer: null,
        contractId: "CXLM",
        decimals: 7,
        assetKey: "CXLM",
      },
      assetB: {
        code: "USDC",
        issuer: null,
        contractId: "CUSDC",
        decimals: 7,
        assetKey: "CUSDC",
      },
      reserveA: "100",
      reserveB: "100",
      totalTrustlines: null,
      observedAt: new Date("2026-11-29T08:00:00Z"),
      source: "aquarius-api+rpc",
    };
    const badPool = { ...goodPool1, id: "CAQ_BAD", sourcePoolId: "CAQ_BAD" };
    const goodPool2 = {
      ...goodPool1,
      id: "CAQ_GOOD_2",
      sourcePoolId: "CAQ_GOOD_2",
    };

    const aquariusFetch = jest
      .fn()
      .mockResolvedValueOnce({
        pools: [goodPool1, badPool, goodPool2],
        isCompleteScan: false,
        nextCursor: "page=2",
      })
      .mockResolvedValueOnce({
        pools: [goodPool2],
        isCompleteScan: true,
        nextCursor: null,
      });

    const { service, store, redisStore } = createScoutService({
      aquariusPools: aquariusFetch,
    });

    // Seed goodPool1 with older metricsObservedAt to verify reserve sync does not overwrite it
    store.set(
      buildInternalPoolId(
        POOL_NETWORKS.TESTNET,
        POOL_PROTOCOLS.AQUARIUS,
        "CAQ_GOOD_1",
      ),
      {
        id: buildInternalPoolId(
          POOL_NETWORKS.TESTNET,
          POOL_PROTOCOLS.AQUARIUS,
          "CAQ_GOOD_1",
        ),
        network: POOL_NETWORKS.TESTNET,
        protocol: POOL_PROTOCOLS.AQUARIUS,
        sourcePoolId: "CAQ_GOOD_1",
        metricsObservedAt: oldObservedAt,
      },
    );

    jest
      .spyOn(service, "upsertNormalizedPool")
      .mockImplementation(async (rec) => {
        if (rec.sourcePoolId === "CAQ_BAD") {
          throw new Error("numeric overflow");
        }
        const id = buildInternalPoolId(
          rec.network,
          rec.protocol,
          rec.sourcePoolId,
        );
        const existing = store.get(id) ?? {};
        const updated = {
          ...existing,
          id,
          network: rec.network,
          protocol: rec.protocol,
          sourcePoolId: rec.sourcePoolId,
          lastSyncedAt: rec.observedAt,
        };
        store.set(id, updated);
        return updated as any;
      });

    const res1 = await service.syncProtocolPools(POOL_PROTOCOLS.AQUARIUS);
    expect(res1.syncedCount).toBe(2);
    expect(res1.failedCount).toBe(1);
    expect(res1.isCompleteScan).toBe(false);
    expect(redisStore.get("scout:source-status:aquarius")?.status).toBe(
      "partial",
    );
    expect(redisStore.get("scout:source-cursor:aquarius")?.cursor).toBe(
      "page=2",
    );

    // metricsObservedAt was NOT overwritten by reserve sync
    const savedGood1 = store.get(
      buildInternalPoolId(
        POOL_NETWORKS.TESTNET,
        POOL_PROTOCOLS.AQUARIUS,
        "CAQ_GOOD_1",
      ),
    );
    expect(savedGood1.metricsObservedAt).toEqual(oldObservedAt);

    // Second sync receives the cursor from the first sync
    await service.syncProtocolPools(POOL_PROTOCOLS.AQUARIUS);
    expect(aquariusFetch).toHaveBeenNthCalledWith(
      2,
      POOL_NETWORKS.TESTNET,
      "page=2",
    );
  });

  it("getPoolDashboard computes chart APY/APR from stored snapshot tvlUsd and returns null when missing", async () => {
    const metricsService = new PoolMetricsService(
      { oracleStalenessLimit: 3600 } as any,
      new ApyCalculator(),
    );
    const pool = {
      id: "classic-1",
      network: POOL_NETWORKS.TESTNET,
      protocol: POOL_PROTOCOLS.CLASSIC,
      sourcePoolId: "classic-1",
      feeBp: 30,
      type: "constant_product",
      totalShares: "1000",
      assetACode: "XLM",
      assetAIssuer: null,
      reserveA: "500",
      assetBCode: "USDC",
      assetBIssuer: "GUSDC",
      reserveB: "500",
      lastSyncedAt: new Date(),
    };

    const snapshots = [
      {
        snapshotAt: new Date("2026-11-28T00:00:00Z"),
        reserveA: "500",
        reserveB: "500",
        tvlUsd: "100000.00", // Not 500*1 + 500*1 = 1000!
        volume24hUsd: "10000.00",
      },
      {
        snapshotAt: new Date("2026-11-29T00:00:00Z"),
        reserveA: "500",
        reserveB: "500",
        tvlUsd: null,
        volume24hUsd: "10000.00",
      },
    ];

    const service = new ScoutService(
      {
        findOne: jest.fn().mockResolvedValue(pool),
        manager: { query: jest.fn().mockResolvedValue([]) },
      } as any,
      { find: jest.fn().mockResolvedValue(snapshots) } as any,
      {} as any,
      { get: jest.fn(), set: jest.fn() } as any,
      { getUsdPrice: jest.fn().mockResolvedValue(null) } as any,
      {
        protocol: POOL_PROTOCOLS.CLASSIC,
        fetch24hVolume: jest.fn().mockResolvedValue({
          volume24hUsd: null,
          status: "missing_price",
          observationWindowSeconds: 86_400,
          observedFrom: new Date(),
          observedTo: new Date(),
          swapCount: null,
        }),
      } as any,
      {} as any,
      {} as any,
      metricsService,
      { isMainnet: false, oracleStalenessLimit: 3600 } as any,
    );

    const dashboard = await service.getPoolDashboard("classic-1");
    expect(dashboard).not.toBeNull();
    // dailyYield = (10000 * 0.003) / 100000 = 0.0003
    const expectedAprPct = 0.0003 * 365 * 100;
    const expectedApyPct = (Math.pow(1 + 0.0003, 365) - 1) * 100;
    expect(dashboard!.chartData[0].supplyApr).toBeCloseTo(expectedAprPct, 6);
    expect(dashboard!.chartData[0].supplyApy).toBeCloseTo(expectedApyPct, 6);
    expect(dashboard!.chartData[1].supplyApy).toBeNull();
    expect(dashboard!.chartData[1].supplyApr).toBeNull();
  });

  it("keeps APY freshness (metricsObservedAt) independent from reserve refresh (lastSyncedAt)", () => {
    const metricsService = new PoolMetricsService(
      { oracleStalenessLimit: 3600 } as any,
      new ApyCalculator(),
    );
    const service = new ScoutService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      metricsService,
      { isMainnet: false, oracleStalenessLimit: 3600 } as any,
    );

    const now = new Date();
    const staleMetricsTime = new Date(now.getTime() - 7200 * 1000);
    const staleApyDto = service.toPoolResponseDto({
      id: "p1",
      protocol: "classic",
      network: "testnet",
      sourcePoolId: "p1",
      feeBp: 30,
      type: "constant_product",
      totalShares: "100",
      assetACode: "XLM",
      assetAIssuer: null,
      reserveA: "50",
      assetBCode: "USDC",
      assetBIssuer: "GUSDC",
      reserveB: "50",
      tvlUsd: "1000.00",
      estimatedApy: 0.05,
      dataStatus: "fresh",
      lastSyncedAt: now, // Reserve just refreshed!
      metricsObservedAt: staleMetricsTime, // APY observation is 2h old!
      isActive: true,
    } as any);

    expect(staleApyDto.reserveDataStatus).toBe("fresh");
    expect(staleApyDto.dataStatus).toBe("stale");

    const freshApyDto = service.toPoolResponseDto({
      id: "p1",
      protocol: "classic",
      network: "testnet",
      sourcePoolId: "p1",
      feeBp: 30,
      type: "constant_product",
      totalShares: "100",
      assetACode: "XLM",
      assetAIssuer: null,
      reserveA: "50",
      assetBCode: "USDC",
      assetBIssuer: "GUSDC",
      reserveB: "50",
      tvlUsd: "1000.00",
      estimatedApy: 0.05,
      dataStatus: "fresh",
      lastSyncedAt: now,
      metricsObservedAt: now,
      isActive: true,
    } as any);
    expect(freshApyDto.dataStatus).toBe("fresh");
  });
});

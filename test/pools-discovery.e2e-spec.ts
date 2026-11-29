import { DataSource } from "typeorm";
import {
  POOL_NETWORKS,
  POOL_PROTOCOLS,
} from "../src/core/database/pool-identity-backfill";
import { InitialSchema1700000000001 } from "../src/core/database/migrations/1700000000001-InitialSchema";
import { AddPoolIdentityColumns1700000000002 } from "../src/core/database/migrations/1700000000002-AddPoolIdentityColumns";
import { AddMissingEntityTables1700000000003 } from "../src/core/database/migrations/1700000000003-AddMissingEntityTables";
import { MakePoolIdentityAdditiveForRollout1700000000004 } from "../src/core/database/migrations/1700000000004-MakePoolIdentityAdditiveForRollout";
import { AddPoolCatalogAndMetricColumns1700000000005 } from "../src/core/database/migrations/1700000000005-AddPoolCatalogAndMetricColumns";
import { WidenPoolReservePrecision1700000000006 } from "../src/core/database/migrations/1700000000006-WidenPoolReservePrecision";
import { AddLiquidityPoolAssetCount1700000000010 } from "../src/core/database/migrations/1700000000010-AddLiquidityPoolAssetCount";
import { ApyCalculator } from "../src/modules/risk/scorers/apy.calculator";
import { LiquidityPool } from "../src/modules/scout/entities/liquidity-pool.entity";
import { PoolSnapshot } from "../src/modules/scout/entities/pool-snapshot.entity";
import { PoolMetricsService } from "../src/modules/scout/metrics/pool-metrics.service";
import { ScoutService } from "../src/modules/scout/scout.service";

function resolveTestDbConfig(env: NodeJS.ProcessEnv) {
  const testDbName = env.TEST_DB_NAME?.trim();
  if (!testDbName) {
    throw new Error("TEST_DB_NAME must be explicitly set.");
  }
  if (env.DB_NAME?.trim() && testDbName === env.DB_NAME.trim()) {
    throw new Error("TEST_DB_NAME must differ from DB_NAME.");
  }
  return {
    host: env.TEST_DB_HOST ?? env.DB_HOST ?? "localhost",
    port: parseInt(env.TEST_DB_PORT ?? env.DB_PORT ?? "5432", 10),
    username: env.TEST_DB_USER ?? env.DB_USER ?? "terminal8",
    password: env.TEST_DB_PASSWORD ?? env.DB_PASSWORD ?? "supersecret",
    database: testDbName,
  };
}

describe("Pools Discovery SQL Filtering, Sorting & Pagination (e2e)", () => {
  let dataSource: DataSource;
  let scoutService: ScoutService;

  beforeAll(async () => {
    process.env.NETWORK_PASSPHRASE = "Test SDF Network ; September 2015";
    const dbConfig = resolveTestDbConfig(process.env);
    dataSource = new DataSource({
      type: "postgres",
      ...dbConfig,
      entities: [LiquidityPool, PoolSnapshot],
      migrations: [
        InitialSchema1700000000001,
        AddPoolIdentityColumns1700000000002,
        AddMissingEntityTables1700000000003,
        MakePoolIdentityAdditiveForRollout1700000000004,
        AddPoolCatalogAndMetricColumns1700000000005,
        WidenPoolReservePrecision1700000000006,
        AddLiquidityPoolAssetCount1700000000010,
      ],
      synchronize: false,
    });
    await dataSource.initialize();
    await dataSource.query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`);
    await dataSource.runMigrations();

    const poolRepo = dataSource.getRepository(LiquidityPool);
    const snapshotRepo = dataSource.getRepository(PoolSnapshot);
    const config = { isMainnet: false, oracleStalenessLimit: 3600 } as any;
    const metricsService = new PoolMetricsService(config, new ApyCalculator());

    scoutService = new ScoutService(
      poolRepo,
      snapshotRepo,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      metricsService,
      config,
    );

    const now = new Date();
    await poolRepo.save([
      poolRepo.create({
        id: "pool-classic-xlm-usdc",
        network: "testnet",
        protocol: "classic",
        sourcePoolId: "pool-classic-xlm-usdc",
        feeBp: 30,
        type: "constant_product",
        totalShares: "1000.0000000",
        assetACode: "XLM",
        assetAIssuer: null,
        reserveA: "500.0000000",
        assetBCode: "USDC",
        assetBIssuer: "GUSDC",
        reserveB: "500.0000000",
        totalTrustlines: 50,
        tvlUsd: "2000.00",
        estimatedApy: 0.05,
        healthScore: 80,
        dataStatus: "fresh",
        lastSyncedAt: now,
        isActive: true,
      }),
      poolRepo.create({
        id: "pool-aqua-1",
        network: "testnet",
        protocol: "aquarius",
        sourcePoolId: "pool-aqua-1",
        feeBp: 30,
        type: "constant_product",
        totalShares: "1000.0000000",
        assetACode: "AQUA",
        assetAIssuer: null,
        assetAContractId: "CAQUA",
        reserveA: "500.0000000",
        assetBCode: "XLM",
        assetBIssuer: null,
        assetBContractId: "CXLM",
        reserveB: "500.0000000",
        totalTrustlines: null,
        tvlUsd: "5000.00",
        estimatedApy: 0.12,
        healthScore: 70,
        dataStatus: "fresh",
        lastSyncedAt: now,
        isActive: true,
      }),
      poolRepo.create({
        id: "pool-aqua-2-tie",
        network: "testnet",
        protocol: "aquarius",
        sourcePoolId: "pool-aqua-2-tie",
        feeBp: 30,
        type: "constant_product",
        totalShares: "1000.0000000",
        assetACode: "EURC",
        assetAIssuer: null,
        assetAContractId: "CEURC",
        reserveA: "500.0000000",
        assetBCode: "XLM",
        assetBIssuer: null,
        assetBContractId: "CXLM",
        reserveB: "500.0000000",
        totalTrustlines: null,
        tvlUsd: "5000.00",
        estimatedApy: 0.12,
        healthScore: 70,
        dataStatus: "fresh",
        lastSyncedAt: now,
        isActive: true,
      }),
      poolRepo.create({
        id: "pool-soro-null-metrics",
        network: "testnet",
        protocol: "soroswap",
        sourcePoolId: "pool-soro-null-metrics",
        feeBp: 30,
        type: "constant_product",
        totalShares: "1000.0000000",
        assetACode: "TKN",
        assetAIssuer: null,
        assetAContractId: "CTKN",
        reserveA: "500.0000000",
        assetBCode: "XLM",
        assetBIssuer: null,
        assetBContractId: "CXLM",
        reserveB: "500.0000000",
        totalTrustlines: null,
        tvlUsd: null,
        estimatedApy: null,
        healthScore: null,
        dataStatus: "missing_price",
        lastSyncedAt: now,
        isActive: true,
      }),
    ]);
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.destroy();
    }
  });

  it("places NULL metrics last in both ascending and descending sort directions", async () => {
    const desc = await scoutService.getPools({
      sortBy: "tvlUsd",
      sortOrder: "desc",
    });
    expect(desc.data[0].tvlUsd).toBe("5000.00");
    expect(desc.data[desc.data.length - 1].id).toBe("pool-soro-null-metrics");

    const asc = await scoutService.getPools({
      sortBy: "tvlUsd",
      sortOrder: "asc",
    });
    expect(asc.data[0].id).toBe("pool-classic-xlm-usdc");
    expect(asc.data[asc.data.length - 1].id).toBe("pool-soro-null-metrics");
  });

  it("filters by protocol and metric ranges in SQL before pagination with stable tie-breaking", async () => {
    const page1 = await scoutService.getPools({
      protocol: "aquarius",
      minTvlUsd: 3000,
      sortBy: "tvlUsd",
      sortOrder: "desc",
      page: 1,
      limit: 1,
    });
    const page2 = await scoutService.getPools({
      protocol: "aquarius",
      minTvlUsd: 3000,
      sortBy: "tvlUsd",
      sortOrder: "desc",
      page: 2,
      limit: 1,
    });

    expect(page1.total).toBe(2);
    expect(page1.data[0].id).toBe("pool-aqua-1");
    expect(page2.data[0].id).toBe("pool-aqua-2-tie");
  });

  it("preserves parameterless Classic default ordering and executes without per-row metric queries", async () => {
    const querySpy = jest.spyOn(dataSource.driver, "createParameter");

    const result = await scoutService.getPools();
    expect(result.data[0].id).toBe("pool-classic-xlm-usdc");
    expect(result.page).toBe(1);
    expect(result.limit).toBe(50);

    // Ensure no per-row metric queries were triggered (only query builder SQL ran)
    const managerQuerySpy = jest.spyOn(dataSource.manager, "query");
    await scoutService.getPools({ sortBy: "healthScore", sortOrder: "desc" });
    expect(managerQuerySpy).not.toHaveBeenCalled();

    querySpy.mockRestore();
    managerQuerySpy.mockRestore();
  });

  it("caps discovery at 50 pools, reserves protocol quotas, and fills vacancies", async () => {
    const seed = async (protocol: string, count: number, tvl: number) => {
      await dataSource.query(
        `INSERT INTO liquidity_pools (
          id, network, protocol, "sourcePoolId", "feeBp", "totalShares",
          "assetACode", "assetBCode", "reserveA", "reserveB", "lastSyncedAt", "tvlUsd"
        )
        SELECT 'quota-' || $1 || '-' || n, 'testnet', $1, 'quota-' || $1 || '-' || n,
          30, 100, 'XLM', 'TEST', 10, 10, NOW(), $3::numeric + n
        FROM generate_series(1, $2::int) AS n`,
        [protocol, count, tvl],
      );
    };

    try {
      await seed("classic", 35, 10000);
      await seed("soroswap", 20, 20000);
      await seed("aquarius", 16, 30000);

      const first = await scoutService.getPools({ page: 1, limit: 30 });
      const second = await scoutService.getPools({ page: 2, limit: 30 });
      const catalogue = [...first.data, ...second.data];
      expect(first.total).toBe(50);
      expect(new Set(catalogue.map((pool) => pool.id)).size).toBe(50);
      expect(
        catalogue.filter((pool) => pool.protocol === "classic"),
      ).toHaveLength(20);
      expect(
        catalogue.filter((pool) => pool.protocol === "soroswap"),
      ).toHaveLength(15);
      expect(
        catalogue.filter((pool) => pool.protocol === "aquarius"),
      ).toHaveLength(15);

      const classic = await scoutService.getPools({ protocol: "classic" });
      expect(classic.total).toBe(20);
      expect(classic.data.map((pool) => pool.id)).not.toContain(
        "quota-classic-1",
      );

      await dataSource.query(
        `UPDATE liquidity_pools SET "isActive" = false WHERE protocol = 'aquarius'`,
      );
      const filled = await scoutService.getPools({ limit: 100 });
      expect(filled.total).toBe(50);
      expect(filled.data.every((pool) => pool.protocol !== "aquarius")).toBe(
        true,
      );
      expect(await scoutService.getPool("quota-aquarius-1")).not.toBeNull();
    } finally {
      await dataSource.query(
        `DELETE FROM liquidity_pools WHERE id LIKE 'quota-%'`,
      );
      await dataSource.query(
        `UPDATE liquidity_pools SET "isActive" = true WHERE protocol = 'aquarius'`,
      );
    }
  });

  it("isolates same Classic sourcePoolId across testnet & mainnet, handles concurrent upserts, and backfills legacy Classic rows", async () => {
    const sharedSourceId =
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const legacyClassicId =
      "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

    const poolRepo = dataSource.getRepository(LiquidityPool);
    const snapshotRepo = dataSource.getRepository(PoolSnapshot);
    const configTestnet = {
      isMainnet: false,
      oracleStalenessLimit: 3600,
    } as any;
    const metricsService = new PoolMetricsService(
      configTestnet,
      new ApyCalculator(),
    );
    const oracleMock = {
      getUsdPrice: jest.fn().mockResolvedValue(null),
    } as any;
    const redisMock = { get: jest.fn(), set: jest.fn() } as any;

    const svc = new ScoutService(
      poolRepo,
      snapshotRepo,
      {} as any,
      redisMock,
      oracleMock,
      {} as any,
      {} as any,
      {} as any,
      metricsService,
      configTestnet,
    );

    const baseRecord = {
      id: sharedSourceId,
      protocol: POOL_PROTOCOLS.CLASSIC,
      sourcePoolId: sharedSourceId,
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
        issuer: "GUSDC",
        contractId: null,
        decimals: 7,
        assetKey: "USDC:GUSDC",
      },
      reserveA: "100.0000000",
      reserveB: "100.0000000",
      totalTrustlines: 5,
      observedAt: new Date(),
      source: "horizon",
    };

    const aquariusRecord = {
      ...baseRecord,
      id: "test-aquarius-refresh",
      sourcePoolId: "test-aquarius-refresh",
      network: POOL_NETWORKS.TESTNET,
      protocol: POOL_PROTOCOLS.AQUARIUS,
      assetA: { ...baseRecord.assetA, contractId: "CXLM" },
      assetB: { ...baseRecord.assetB, contractId: "CUSDC" },
    };
    const legacyAquarius = await svc.upsertNormalizedPool(aquariusRecord);
    await svc.upsertNormalizedPool({ ...aquariusRecord, assetCount: 2 });
    const refreshedAquarius = await poolRepo.findOneByOrFail({
      id: legacyAquarius.id,
    });
    expect(refreshedAquarius.assetCount).toBe(2);
    expect(svc.toPoolResponseDto(refreshedAquarius).depositSupported).toBe(
      true,
    );

    // 1. Same Classic sourcePoolId on testnet & mainnet -> 2 distinct rows
    await svc.upsertNormalizedPool({
      ...baseRecord,
      network: POOL_NETWORKS.TESTNET,
      reserveA: "111.0000000",
    });
    await svc.upsertNormalizedPool({
      ...baseRecord,
      network: POOL_NETWORKS.MAINNET,
      reserveA: "999.0000000",
    });

    const testnetRow = await poolRepo.findOneBy({
      network: POOL_NETWORKS.TESTNET,
      protocol: POOL_PROTOCOLS.CLASSIC,
      sourcePoolId: sharedSourceId,
    });
    const mainnetRow = await poolRepo.findOneBy({
      network: POOL_NETWORKS.MAINNET,
      protocol: POOL_PROTOCOLS.CLASSIC,
      sourcePoolId: sharedSourceId,
    });
    expect(testnetRow).not.toBeNull();
    expect(mainnetRow).not.toBeNull();
    expect(testnetRow!.id).not.toBe(mainnetRow!.id);
    expect(Number(testnetRow!.reserveA)).toBe(111);
    expect(Number(mainnetRow!.reserveA)).toBe(999);

    // 2. Concurrent upserts with same composite identity leave 1 row
    await Promise.all([
      svc.upsertNormalizedPool({
        ...baseRecord,
        network: POOL_NETWORKS.TESTNET,
        reserveA: "222.0000000",
      }),
      svc.upsertNormalizedPool({
        ...baseRecord,
        network: POOL_NETWORKS.TESTNET,
        reserveA: "222.0000000",
      }),
    ]);
    const countSame = await poolRepo.count({
      where: {
        network: POOL_NETWORKS.TESTNET,
        protocol: POOL_PROTOCOLS.CLASSIC,
        sourcePoolId: sharedSourceId,
      },
    });
    expect(countSame).toBe(1);

    // 3. Legacy Classic row with null identity fields is preserved & backfilled in DB
    await dataSource.query(
      `INSERT INTO "liquidity_pools" ("id", "feeBp", "type", "totalShares", "assetACode", "reserveA", "assetBCode", "reserveB", "totalTrustlines", "lastSyncedAt", "isActive")
       VALUES ($1, 30, 'constant_product', 100, 'XLM', 50, 'USDC', 50, 1, NOW(), true)`,
      [legacyClassicId],
    );
    await dataSource.query(
      `INSERT INTO "pool_snapshots" ("poolId", "pool_id", "reserveA", "reserveB", "totalShares", "snapshotAt")
       VALUES ($1, $1, 50, 50, 100, NOW())`,
      [legacyClassicId],
    );

    await svc.upsertNormalizedPool({
      ...baseRecord,
      id: legacyClassicId,
      sourcePoolId: legacyClassicId,
      network: POOL_NETWORKS.TESTNET,
      reserveA: "75.0000000",
    });

    const [legacyAfter] = await dataSource.query(
      `SELECT "id", "network", "protocol", "sourcePoolId" FROM "liquidity_pools" WHERE "id" = $1`,
      [legacyClassicId],
    );
    expect(legacyAfter).toEqual({
      id: legacyClassicId,
      network: "testnet",
      protocol: "classic",
      sourcePoolId: legacyClassicId,
    });
    const [snapCount] = await dataSource.query(
      `SELECT COUNT(*)::int AS count FROM "pool_snapshots" WHERE "poolId" = $1`,
      [legacyClassicId],
    );
    expect(snapCount.count).toBe(1);
  });
});

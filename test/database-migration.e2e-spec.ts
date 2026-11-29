import { DataSource, Migration } from "typeorm";
import { InitialSchema1700000000001 } from "../src/core/database/migrations/1700000000001-InitialSchema";
import { AddPoolIdentityColumns1700000000002 } from "../src/core/database/migrations/1700000000002-AddPoolIdentityColumns";
import { AddMissingEntityTables1700000000003 } from "../src/core/database/migrations/1700000000003-AddMissingEntityTables";
import { MakePoolIdentityAdditiveForRollout1700000000004 } from "../src/core/database/migrations/1700000000004-MakePoolIdentityAdditiveForRollout";
import { AddPoolCatalogAndMetricColumns1700000000005 } from "../src/core/database/migrations/1700000000005-AddPoolCatalogAndMetricColumns";
import { WidenPoolReservePrecision1700000000006 } from "../src/core/database/migrations/1700000000006-WidenPoolReservePrecision";
import { CreateUserRiskProfiles1700000000007 } from "../src/core/database/migrations/1700000000007-CreateUserRiskProfiles";
import { AddVolatilityDataStatus1700000000008 } from "../src/core/database/migrations/1700000000008-AddVolatilityDataStatus";
import { CreatePreparedTransactions1700000000009 } from "../src/core/database/migrations/1700000000009-CreatePreparedTransactions";
import { AddLiquidityPoolAssetCount1700000000010 } from "../src/core/database/migrations/1700000000010-AddLiquidityPoolAssetCount";

const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";
const CLASSIC_POOL_ID =
  "4cd1f6defba237eecbc5fefe259f89ebc4b5edd49116beb5536c4034fc48d63f";
const LEGACY_CLASSIC_POOL_ID =
  "001041ac1d61419a62e0c0152e59f13aff7f8f65c2f04c1371ebbc662b31f4ab";
const TESTNET_USDC_ISSUER =
  "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const USER_PUBKEY = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";

const ALL_EXPECTED_TABLES = [
  "liquidity_pools",
  "pool_snapshots",
  "risk_scores",
  "transaction_history",
  "user_positions",
  "price_alerts",
  "pool_indexer_state",
  "position_snapshots",
  "alert_notifications",
  "user_risk_profiles",
  "prepared_transactions",
];

function resolveIsolatedTestDbConfig(env: NodeJS.ProcessEnv) {
  const testDbName = env.TEST_DB_NAME?.trim();
  if (!testDbName) {
    throw new Error(
      "TEST_DB_NAME must be explicitly set to run database migration e2e tests.",
    );
  }
  if (env.DB_NAME?.trim() && testDbName === env.DB_NAME.trim()) {
    throw new Error(
      "TEST_DB_NAME must differ from DB_NAME so tests never touch the application database.",
    );
  }

  return {
    host: env.TEST_DB_HOST ?? env.DB_HOST ?? "localhost",
    port: parseInt(env.TEST_DB_PORT ?? env.DB_PORT ?? "5432", 10),
    username: env.TEST_DB_USER ?? env.DB_USER ?? "terminal8",
    password: env.TEST_DB_PASSWORD ?? env.DB_PASSWORD ?? "supersecret",
    database: testDbName,
  };
}

function createTestDataSource(
  config: ReturnType<typeof resolveIsolatedTestDbConfig>,
): DataSource {
  return new DataSource({
    type: "postgres",
    ...config,
    migrations: [
      InitialSchema1700000000001,
      AddPoolIdentityColumns1700000000002,
      AddMissingEntityTables1700000000003,
      MakePoolIdentityAdditiveForRollout1700000000004,
      AddPoolCatalogAndMetricColumns1700000000005,
      WidenPoolReservePrecision1700000000006,
      CreateUserRiskProfiles1700000000007,
      AddVolatilityDataStatus1700000000008,
      CreatePreparedTransactions1700000000009,
      AddLiquidityPoolAssetCount1700000000010,
    ],
    synchronize: false,
  });
}

async function resetPublicSchema(ds: DataSource): Promise<void> {
  await ds.query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`);
}

async function revertMigrationsFrom(
  dataSource: DataSource,
  applied: Migration[],
  firstTimestamp: number,
): Promise<void> {
  for (const migration of [...applied].reverse()) {
    if (migration.timestamp < firstTimestamp) break;
    await dataSource.undoLastMigration();
  }
}

describe("PostgreSQL Schema Migrations (e2e)", () => {
  const originalPassphrase = process.env.NETWORK_PASSPHRASE;
  let dataSource: DataSource;

  beforeAll(async () => {
    const config = resolveIsolatedTestDbConfig(process.env);
    dataSource = createTestDataSource(config);
    await dataSource.initialize();
  });

  afterAll(async () => {
    process.env.NETWORK_PASSPHRASE = originalPassphrase;
    if (dataSource?.isInitialized) {
      await dataSource.destroy();
    }
  });

  beforeEach(async () => {
    process.env.NETWORK_PASSPHRASE = TESTNET_PASSPHRASE;
    await resetPublicSchema(dataSource);
  });

  it("rejects missing or non-isolated test database configuration before connecting", () => {
    expect(() => resolveIsolatedTestDbConfig({})).toThrow(/TEST_DB_NAME/);
    expect(() =>
      resolveIsolatedTestDbConfig({
        TEST_DB_NAME: "terminal8",
        DB_NAME: "terminal8",
      }),
    ).toThrow(/must differ from DB_NAME/);
  });

  it("installs the backend schema on an empty PostgreSQL database and enforces uniqueness", async () => {
    const executed = await dataSource.runMigrations();
    expect(executed).toHaveLength(10);

    const tables = (await dataSource.query(`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public'
    `)) as Array<{ tablename: string }>;
    const tableNames = tables.map((t) => t.tablename);

    for (const expectedTable of ALL_EXPECTED_TABLES) {
      expect(tableNames).toContain(expectedTable);
    }

    // Huge Aquarius-scale reserve (> 10^13) stores without numeric overflow
    await dataSource.query(
      `INSERT INTO "liquidity_pools" ("id", "network", "protocol", "sourcePoolId", "feeBp", "type", "totalShares", "assetACode", "reserveA", "assetBCode", "reserveB", "totalTrustlines", "lastSyncedAt", "isActive")
       VALUES ('huge-aqua-id', 'testnet', 'aquarius', 'CAQ_HUGE', 30, 'constant_product', 123456789012345678.123456789012345678, 'USDC', 9999999999999999999999.123456789012345678, 'XLM', 50, NULL, NOW(), true)`,
    );

    await dataSource.query(
      `INSERT INTO "liquidity_pools" ("id", "network", "protocol", "sourcePoolId", "feeBp", "type", "totalShares", "assetACode", "reserveA", "assetBCode", "reserveB", "totalTrustlines", "lastSyncedAt", "isActive")
       VALUES ($1, 'testnet', 'classic', $1, 30, 'constant_product', 100, 'XLM', 50, 'USDC', 50, 1, NOW(), true)`,
      [CLASSIC_POOL_ID],
    );

    await dataSource.query(
      `INSERT INTO "liquidity_pools" ("id", "network", "protocol", "sourcePoolId", "feeBp", "type", "totalShares", "assetACode", "reserveA", "assetBCode", "reserveB", "totalTrustlines", "lastSyncedAt", "isActive")
       VALUES ('alt-mainnet-id', 'mainnet', 'classic', $1, 30, 'constant_product', 100, 'XLM', 50, 'USDC', 50, 1, NOW(), true)`,
      [CLASSIC_POOL_ID],
    );
    await dataSource.query(
      `INSERT INTO "liquidity_pools" ("id", "network", "protocol", "sourcePoolId", "feeBp", "type", "totalShares", "assetACode", "reserveA", "assetBCode", "reserveB", "totalTrustlines", "lastSyncedAt", "isActive")
       VALUES ('alt-aquarius-id', 'testnet', 'aquarius', $1, 30, 'constant_product', 100, 'XLM', 50, 'USDC', 50, 1, NOW(), true)`,
      [CLASSIC_POOL_ID],
    );

    await expect(
      dataSource.query(
        `INSERT INTO "liquidity_pools" ("id", "network", "protocol", "sourcePoolId", "feeBp", "type", "totalShares", "assetACode", "reserveA", "assetBCode", "reserveB", "totalTrustlines", "lastSyncedAt", "isActive")
         VALUES ('dup-id', 'testnet', 'classic', $1, 30, 'constant_product', 100, 'XLM', 50, 'USDC', 50, 1, NOW(), true)`,
        [CLASSIC_POOL_ID],
      ),
    ).rejects.toThrow(/duplicate key|unique constraint/i);
  });

  it("migrates populated DB, allows legacy Scout writes during rollout, preserves references, and supports rollback", async () => {
    // 1. Run InitialSchema only to simulate pre-migration database
    const applied = await dataSource.runMigrations();
    await revertMigrationsFrom(dataSource, applied, 1700000000002);

    // 2. Seed representative Classic data
    await dataSource.query(
      `INSERT INTO "liquidity_pools" ("id", "feeBp", "type", "totalShares", "assetACode", "assetAIssuer", "reserveA", "assetBCode", "assetBIssuer", "reserveB", "totalTrustlines", "lastSyncedAt", "isActive")
       VALUES ($1, 30, 'constant_product', 1000, 'XLM', NULL, 500, 'USDC', $2, 500, 12, NOW(), true)`,
      [CLASSIC_POOL_ID, TESTNET_USDC_ISSUER],
    );
    await dataSource.query(
      `INSERT INTO "pool_snapshots" ("poolId", "pool_id", "reserveA", "reserveB", "totalShares", "tvlUsd", "volume24hUsd", "snapshotAt")
       VALUES ($1, $1, 500, 500, 1000, 1000.00, 250.00, NOW())`,
      [CLASSIC_POOL_ID],
    );
    await dataSource.query(
      `INSERT INTO "risk_scores" ("poolId", "pool_id", "trustScore", "tvlScore", "volatilityScore", "apyScore", "compositeScore", "riskLevel", "estimatedApy", "calculatedAt")
       VALUES ($1, $1, 80, 75, 70, 65, 74, 'LOW', 0.05, NOW())`,
      [CLASSIC_POOL_ID],
    );
    await dataSource.query(
      `INSERT INTO "transaction_history" ("operationId", "userPublicKey", "poolId", "type", "assetA", "amountA", "assetB", "amountB")
       VALUES ('op-1', $1, $2, 'DEPOSIT', 'XLM', '100', 'USDC', '100')`,
      [USER_PUBKEY, CLASSIC_POOL_ID],
    );
    await dataSource.query(
      `INSERT INTO "user_positions" ("userPublicKey", "poolId", "pool_id", "sharesOwned", "assetADeposited", "assetBDeposited", "firstDepositAt", "lastUpdatedAt")
       VALUES ($1, $2, $2, 100, 50, 50, NOW(), NOW())`,
      [USER_PUBKEY, CLASSIC_POOL_ID],
    );
    await dataSource.query(
      `INSERT INTO "price_alerts" ("userPublicKey", "poolId", "codeA", "codeB", "metric", "condition", "threshold")
       VALUES ($1, $2, 'XLM', 'USDC', 'PRICE', 'ABOVE', 1.2)`,
      [USER_PUBKEY, CLASSIC_POOL_ID],
    );

    const forward = await dataSource.runMigrations();

    const [pool] = await dataSource.query(
      `SELECT "id", "network", "protocol", "sourcePoolId" FROM "liquidity_pools" WHERE "id" = $1`,
      [CLASSIC_POOL_ID],
    );
    expect(pool).toEqual({
      id: CLASSIC_POOL_ID,
      network: "testnet",
      protocol: "classic",
      sourcePoolId: CLASSIC_POOL_ID,
    });

    for (const table of [
      "pool_snapshots",
      "risk_scores",
      "transaction_history",
      "user_positions",
      "price_alerts",
    ]) {
      const [row] = await dataSource.query(
        `SELECT COUNT(*)::int AS count FROM "${table}" WHERE "poolId" = $1`,
        [CLASSIC_POOL_ID],
      );
      expect(row.count).toBe(1);
    }

    // 4. Legacy Scout write test: insert a new Classic pool WITHOUT network/protocol/sourcePoolId
    await dataSource.query(
      `INSERT INTO "liquidity_pools" ("id", "feeBp", "type", "totalShares", "assetACode", "reserveA", "assetBCode", "reserveB", "totalTrustlines", "lastSyncedAt", "isActive")
       VALUES ($1, 30, 'constant_product', 200, 'XLM', 100, 'TDEX', 100, 1, NOW(), true)`,
      [LEGACY_CLASSIC_POOL_ID],
    );

    const [legacyInserted] = await dataSource.query(
      `SELECT "id", "network", "protocol", "sourcePoolId" FROM "liquidity_pools" WHERE "id" = $1`,
      [LEGACY_CLASSIC_POOL_ID],
    );
    expect(legacyInserted).toEqual({
      id: LEGACY_CLASSIC_POOL_ID,
      network: null,
      protocol: null,
      sourcePoolId: null,
    });

    await revertMigrationsFrom(dataSource, forward, 1700000000003);
    const [poolAfterUndo] = await dataSource.query(
      `SELECT COUNT(*)::int AS count FROM "liquidity_pools" WHERE "id" = $1`,
      [CLASSIC_POOL_ID],
    );
    expect(poolAfterUndo.count).toBe(1);
  });

  it("preserves pre-existing pool_indexer_state, position_snapshots, and alert_notifications on migration rollback", async () => {
    // 1. Simulate a populated DB that already had all 9 tables before migrations ran
    const applied = await dataSource.runMigrations();
    await revertMigrationsFrom(dataSource, applied, 1700000000002);

    await dataSource.query(`
      CREATE TABLE "pool_indexer_state" (
        "poolId" character varying NOT NULL,
        "lastPagingToken" character varying NOT NULL DEFAULT '0',
        "isFullySynced" boolean NOT NULL DEFAULT false,
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_pool_indexer_state_poolId" PRIMARY KEY ("poolId")
      )
    `);
    await dataSource.query(`
      CREATE TABLE "position_snapshots" (
        "id" SERIAL NOT NULL,
        "positionId" integer NOT NULL,
        "position_id" integer,
        "valueUsd" numeric(20,2) NOT NULL,
        "pnlUsd" numeric(20,2) NOT NULL,
        "impermanentLossPct" numeric(20,4) NOT NULL,
        "snapshotAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        CONSTRAINT "PK_position_snapshots_id" PRIMARY KEY ("id")
      )
    `);
    await dataSource.query(`
      CREATE TABLE "alert_notifications" (
        "id" SERIAL NOT NULL,
        "userPublicKey" character varying(56) NOT NULL,
        "alertId" uuid NOT NULL,
        "message" text NOT NULL,
        "value" double precision NOT NULL,
        "popup" boolean NOT NULL DEFAULT true,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "readAt" TIMESTAMP WITH TIME ZONE,
        CONSTRAINT "PK_alert_notifications_id" PRIMARY KEY ("id")
      )
    `);

    await dataSource.query(
      `INSERT INTO "pool_indexer_state" ("poolId", "lastPagingToken", "isFullySynced")
       VALUES ($1, 'paging-123', true)`,
      [CLASSIC_POOL_ID],
    );
    await dataSource.query(
      `INSERT INTO "position_snapshots" ("positionId", "valueUsd", "pnlUsd", "impermanentLossPct", "snapshotAt")
       VALUES (1, 1500.00, 120.50, 0.2500, NOW())`,
    );
    await dataSource.query(
      `INSERT INTO "alert_notifications" ("userPublicKey", "alertId", "message", "value")
       VALUES ($1, '11111111-1111-1111-1111-111111111111', 'Pre-existing alert', 1.25)`,
      [USER_PUBKEY],
    );

    const forward = await dataSource.runMigrations();

    await revertMigrationsFrom(dataSource, forward, 1700000000003);

    const [indexerRow] = await dataSource.query(
      `SELECT "lastPagingToken", "isFullySynced" FROM "pool_indexer_state" WHERE "poolId" = $1`,
      [CLASSIC_POOL_ID],
    );
    expect(indexerRow).toEqual({
      lastPagingToken: "paging-123",
      isFullySynced: true,
    });

    const [posSnapCount] = await dataSource.query(
      `SELECT COUNT(*)::int AS count FROM "position_snapshots"`,
    );
    expect(posSnapCount.count).toBe(1);

    const [notifCount] = await dataSource.query(
      `SELECT COUNT(*)::int AS count FROM "alert_notifications"`,
    );
    expect(notifCount.count).toBe(1);
  });

  it("aborts backfill on a populated database when NETWORK_PASSPHRASE is ambiguous", async () => {
    const applied = await dataSource.runMigrations();
    await revertMigrationsFrom(dataSource, applied, 1700000000002);

    await dataSource.query(
      `INSERT INTO "liquidity_pools" ("id", "feeBp", "type", "totalShares", "assetACode", "reserveA", "assetBCode", "reserveB", "totalTrustlines", "lastSyncedAt", "isActive")
       VALUES ($1, 30, 'constant_product', 1000, 'XLM', 500, 'USDC', 500, 12, NOW(), true)`,
      [CLASSIC_POOL_ID],
    );

    delete process.env.NETWORK_PASSPHRASE;
    await expect(dataSource.runMigrations()).rejects.toThrow(/ambiguous/);
  });
});

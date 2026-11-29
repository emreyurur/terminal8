import { MigrationInterface, QueryRunner } from "typeorm";

export class InitialSchema1700000000001 implements MigrationInterface {
  name = "InitialSchema1700000000001";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "liquidity_pools" (
        "id" character varying(64) NOT NULL,
        "feeBp" smallint NOT NULL,
        "type" character varying(20) NOT NULL DEFAULT 'constant_product',
        "totalShares" numeric(20,7) NOT NULL,
        "assetACode" character varying(12) NOT NULL,
        "assetAIssuer" character varying(56),
        "reserveA" numeric(20,7) NOT NULL,
        "assetBCode" character varying(12) NOT NULL,
        "assetBIssuer" character varying(56),
        "reserveB" numeric(20,7) NOT NULL,
        "totalTrustlines" integer NOT NULL DEFAULT 0,
        "lastSyncedAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        "isActive" boolean NOT NULL DEFAULT true,
        CONSTRAINT "PK_liquidity_pools_id" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "pool_snapshots" (
        "id" SERIAL NOT NULL,
        "poolId" character varying(64) NOT NULL,
        "pool_id" character varying(64),
        "reserveA" numeric(20,7) NOT NULL,
        "reserveB" numeric(20,7) NOT NULL,
        "totalShares" numeric(20,7) NOT NULL,
        "priceAUsd" numeric(20,7),
        "priceBUsd" numeric(20,7),
        "tvlUsd" numeric(20,2),
        "volume24hUsd" numeric(20,2),
        "snapshotAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        CONSTRAINT "PK_pool_snapshots_id" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_pool_snapshots_poolId_snapshotAt"
      ON "pool_snapshots" ("poolId", "snapshotAt")
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "risk_scores" (
        "id" SERIAL NOT NULL,
        "poolId" character varying(64) NOT NULL,
        "pool_id" character varying(64),
        "trustScore" real NOT NULL,
        "tvlScore" real NOT NULL,
        "volatilityScore" real NOT NULL,
        "apyScore" real NOT NULL,
        "compositeScore" real NOT NULL,
        "riskLevel" character varying(10) NOT NULL DEFAULT 'MEDIUM',
        "estimatedApy" real,
        "calculatedAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        CONSTRAINT "PK_risk_scores_id" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_risk_scores_poolId_calculatedAt"
      ON "risk_scores" ("poolId", "calculatedAt")
    `);

    await queryRunner.query(`
      DO $$ BEGIN
        CREATE TYPE "transaction_history_type_enum" AS ENUM ('MINT', 'DEPOSIT', 'WITHDRAW', 'SWAP');
      EXCEPTION
        WHEN duplicate_object THEN null;
      END $$;
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "transaction_history" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "operationId" character varying NOT NULL,
        "userPublicKey" character varying NOT NULL,
        "poolId" character varying,
        "type" "transaction_history_type_enum" NOT NULL DEFAULT 'SWAP',
        "assetA" character varying NOT NULL,
        "amountA" character varying NOT NULL,
        "assetB" character varying,
        "amountB" character varying,
        "tx" character varying,
        "occurredAt" TIMESTAMP WITH TIME ZONE,
        "sharesAmount" character varying,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_transaction_history_operationId" UNIQUE ("operationId"),
        CONSTRAINT "PK_transaction_history_id" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_transaction_history_userPublicKey"
      ON "transaction_history" ("userPublicKey")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_transaction_history_poolId"
      ON "transaction_history" ("poolId")
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "user_positions" (
        "id" SERIAL NOT NULL,
        "userPublicKey" character varying(56) NOT NULL,
        "poolId" character varying(64) NOT NULL,
        "pool_id" character varying(64),
        "sharesOwned" numeric(20,7) NOT NULL,
        "assetADeposited" numeric(20,7) NOT NULL,
        "assetBDeposited" numeric(20,7) NOT NULL,
        "firstDepositAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        "lastUpdatedAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        CONSTRAINT "PK_user_positions_id" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "IDX_user_positions_userPublicKey_poolId"
      ON "user_positions" ("userPublicKey", "poolId")
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "price_alerts" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "userPublicKey" character varying(56) NOT NULL,
        "poolId" character varying(64) NOT NULL,
        "codeA" character varying(12) NOT NULL,
        "codeB" character varying(12) NOT NULL,
        "metric" character varying(24) NOT NULL,
        "condition" character varying(5) NOT NULL,
        "threshold" double precision NOT NULL,
        "quoteSide" character varying(1) NOT NULL DEFAULT 'A',
        "notifyBrowser" boolean NOT NULL DEFAULT true,
        "notifyEmail" boolean NOT NULL DEFAULT false,
        "email" character varying(254),
        "status" character varying(10) NOT NULL DEFAULT 'ACTIVE',
        "lastValue" double precision,
        "lastCheckedAt" TIMESTAMP WITH TIME ZONE,
        "triggeredAt" TIMESTAMP WITH TIME ZONE,
        "triggeredValue" double precision,
        "emailStatus" character varying(8),
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_price_alerts_id" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_price_alerts_userPublicKey"
      ON "price_alerts" ("userPublicKey")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_price_alerts_status"
      ON "price_alerts" ("status")
    `);

    await queryRunner.query(`
      DO $$ BEGIN
        ALTER TABLE "pool_snapshots"
        ADD CONSTRAINT "FK_pool_snapshots_pool_id"
        FOREIGN KEY ("pool_id") REFERENCES "liquidity_pools"("id") ON DELETE CASCADE;
      EXCEPTION WHEN duplicate_object THEN null;
      END $$;
    `);

    await queryRunner.query(`
      DO $$ BEGIN
        ALTER TABLE "risk_scores"
        ADD CONSTRAINT "FK_risk_scores_pool_id"
        FOREIGN KEY ("pool_id") REFERENCES "liquidity_pools"("id") ON DELETE CASCADE;
      EXCEPTION WHEN duplicate_object THEN null;
      END $$;
    `);

    await queryRunner.query(`
      DO $$ BEGIN
        ALTER TABLE "user_positions"
        ADD CONSTRAINT "FK_user_positions_pool_id"
        FOREIGN KEY ("pool_id") REFERENCES "liquidity_pools"("id") ON DELETE CASCADE;
      EXCEPTION WHEN duplicate_object THEN null;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "price_alerts"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "user_positions"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "transaction_history"`);
    await queryRunner.query(
      `DROP TYPE IF EXISTS "transaction_history_type_enum"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "risk_scores"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "pool_snapshots"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "liquidity_pools"`);
  }
}

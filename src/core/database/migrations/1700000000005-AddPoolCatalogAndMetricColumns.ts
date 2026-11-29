import { MigrationInterface, QueryRunner } from "typeorm";

export class AddPoolCatalogAndMetricColumns1700000000005 implements MigrationInterface {
  name = "AddPoolCatalogAndMetricColumns1700000000005";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "liquidity_pools"
      ALTER COLUMN "totalTrustlines" DROP NOT NULL,
      ALTER COLUMN "totalTrustlines" DROP DEFAULT
    `);

    await queryRunner.query(`
      ALTER TABLE "liquidity_pools"
      ADD COLUMN IF NOT EXISTS "assetAContractId" character varying(56),
      ADD COLUMN IF NOT EXISTS "assetBContractId" character varying(56),
      ADD COLUMN IF NOT EXISTS "assetADecimals" smallint NOT NULL DEFAULT 7,
      ADD COLUMN IF NOT EXISTS "assetBDecimals" smallint NOT NULL DEFAULT 7,
      ADD COLUMN IF NOT EXISTS "tvlUsd" numeric(20,2),
      ADD COLUMN IF NOT EXISTS "volume24hUsd" numeric(20,2),
      ADD COLUMN IF NOT EXISTS "estimatedApy" real,
      ADD COLUMN IF NOT EXISTS "rewardApy" real,
      ADD COLUMN IF NOT EXISTS "healthScore" real,
      ADD COLUMN IF NOT EXISTS "dataStatus" character varying(24) NOT NULL DEFAULT 'fresh',
      ADD COLUMN IF NOT EXISTS "metricsSource" character varying(64),
      ADD COLUMN IF NOT EXISTS "metricsObservedAt" TIMESTAMP WITH TIME ZONE
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "liquidity_pools"
      DROP COLUMN IF EXISTS "metricsObservedAt",
      DROP COLUMN IF EXISTS "metricsSource",
      DROP COLUMN IF EXISTS "dataStatus",
      DROP COLUMN IF EXISTS "healthScore",
      DROP COLUMN IF EXISTS "rewardApy",
      DROP COLUMN IF EXISTS "estimatedApy",
      DROP COLUMN IF EXISTS "volume24hUsd",
      DROP COLUMN IF EXISTS "tvlUsd",
      DROP COLUMN IF EXISTS "assetBDecimals",
      DROP COLUMN IF EXISTS "assetADecimals",
      DROP COLUMN IF EXISTS "assetBContractId",
      DROP COLUMN IF EXISTS "assetAContractId"
    `);
  }
}

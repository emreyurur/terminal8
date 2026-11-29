import { MigrationInterface, QueryRunner } from "typeorm";
import {
  assertExistingPoolsMatchNetwork,
  POOL_PROTOCOLS,
  PoolIssuerRow,
  resolveDeploymentNetwork,
} from "../pool-identity-backfill";

export class AddPoolIdentityColumns1700000000002 implements MigrationInterface {
  name = "AddPoolIdentityColumns1700000000002";

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Phase 1: Additive nullable columns so existing rows and readers remain intact
    await queryRunner.query(`
      ALTER TABLE "liquidity_pools"
      ADD COLUMN IF NOT EXISTS "network" character varying(16),
      ADD COLUMN IF NOT EXISTS "protocol" character varying(24),
      ADD COLUMN IF NOT EXISTS "sourcePoolId" character varying(128)
    `);

    const unmigratedRows = (await queryRunner.query(`
      SELECT "assetAIssuer", "assetBIssuer"
      FROM "liquidity_pools"
      WHERE "network" IS NULL OR "protocol" IS NULL OR "sourcePoolId" IS NULL
    `)) as PoolIssuerRow[];

    // Phase 2: Verify deployment network and existing data before backfilling
    if (unmigratedRows.length > 0) {
      const network = resolveDeploymentNetwork(process.env.NETWORK_PASSPHRASE);
      assertExistingPoolsMatchNetwork(unmigratedRows, network);

      await queryRunner.query(
        `
        UPDATE "liquidity_pools"
        SET
          "network" = COALESCE("network", $1),
          "protocol" = COALESCE("protocol", $2),
          "sourcePoolId" = COALESCE("sourcePoolId", "id")
        WHERE "network" IS NULL OR "protocol" IS NULL OR "sourcePoolId" IS NULL
        `,
        [network, POOL_PROTOCOLS.CLASSIC],
      );
    }

    // Phase 3: Enforce NOT NULL and composite uniqueness after backfill verification
    await queryRunner.query(`
      ALTER TABLE "liquidity_pools"
      ALTER COLUMN "network" SET NOT NULL,
      ALTER COLUMN "protocol" SET NOT NULL,
      ALTER COLUMN "sourcePoolId" SET NOT NULL
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_liquidity_pools_network_protocol_source_pool_id"
      ON "liquidity_pools" ("network", "protocol", "sourcePoolId")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS "UQ_liquidity_pools_network_protocol_source_pool_id"
    `);

    await queryRunner.query(`
      ALTER TABLE "liquidity_pools"
      DROP COLUMN IF EXISTS "sourcePoolId",
      DROP COLUMN IF EXISTS "protocol",
      DROP COLUMN IF EXISTS "network"
    `);
  }
}

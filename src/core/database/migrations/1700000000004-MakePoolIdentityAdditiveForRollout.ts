import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Keeps network/protocol/sourcePoolId nullable during the rolling transition so
 * legacy Scout instances can continue inserting Classic pools without those columns,
 * while enforcing composite uniqueness whenever all three identity columns are set.
 * A follow-up deployment migration will enforce NOT NULL once legacy writers retire.
 */
export class MakePoolIdentityAdditiveForRollout1700000000004 implements MigrationInterface {
  name = "MakePoolIdentityAdditiveForRollout1700000000004";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "liquidity_pools"
      ALTER COLUMN "network" DROP NOT NULL,
      ALTER COLUMN "protocol" DROP NOT NULL,
      ALTER COLUMN "sourcePoolId" DROP NOT NULL
    `);

    await queryRunner.query(`
      DROP INDEX IF EXISTS "UQ_liquidity_pools_network_protocol_source_pool_id"
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_liquidity_pools_network_protocol_source_pool_id"
      ON "liquidity_pools" ("network", "protocol", "sourcePoolId")
      WHERE "network" IS NOT NULL AND "protocol" IS NOT NULL AND "sourcePoolId" IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS "UQ_liquidity_pools_network_protocol_source_pool_id"
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_liquidity_pools_network_protocol_source_pool_id"
      ON "liquidity_pools" ("network", "protocol", "sourcePoolId")
    `);
  }
}

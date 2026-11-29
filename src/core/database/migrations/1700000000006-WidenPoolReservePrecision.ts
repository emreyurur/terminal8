import { MigrationInterface, QueryRunner } from "typeorm";

export class WidenPoolReservePrecision1700000000006 implements MigrationInterface {
  name = "WidenPoolReservePrecision1700000000006";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "liquidity_pools"
      ALTER COLUMN "totalShares" TYPE numeric(48,18),
      ALTER COLUMN "reserveA" TYPE numeric(48,18),
      ALTER COLUMN "reserveB" TYPE numeric(48,18)
    `);

    await queryRunner.query(`
      ALTER TABLE "pool_snapshots"
      ALTER COLUMN "totalShares" TYPE numeric(48,18),
      ALTER COLUMN "reserveA" TYPE numeric(48,18),
      ALTER COLUMN "reserveB" TYPE numeric(48,18)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "pool_snapshots"
      ALTER COLUMN "totalShares" TYPE numeric(20,7),
      ALTER COLUMN "reserveA" TYPE numeric(20,7),
      ALTER COLUMN "reserveB" TYPE numeric(20,7)
    `);

    await queryRunner.query(`
      ALTER TABLE "liquidity_pools"
      ALTER COLUMN "totalShares" TYPE numeric(20,7),
      ALTER COLUMN "reserveA" TYPE numeric(20,7),
      ALTER COLUMN "reserveB" TYPE numeric(20,7)
    `);
  }
}

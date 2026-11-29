import { MigrationInterface, QueryRunner } from "typeorm";

export class AddLiquidityPoolAssetCount1700000000010 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "liquidity_pools" ADD COLUMN "assetCount" smallint`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "liquidity_pools" DROP COLUMN "assetCount"`,
    );
  }
}

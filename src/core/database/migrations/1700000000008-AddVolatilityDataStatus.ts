import { MigrationInterface, QueryRunner } from "typeorm";

export class AddVolatilityDataStatus1700000000008 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "risk_scores"
      ADD COLUMN "volatilityDataStatus" varchar(24) NOT NULL DEFAULT 'insufficient_history'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "risk_scores" DROP COLUMN "volatilityDataStatus"
    `);
  }
}

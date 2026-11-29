import { MigrationInterface, QueryRunner } from "typeorm";

export class CreatePreparedTransactions1700000000009 implements MigrationInterface {
  name = "CreatePreparedTransactions1700000000009";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$
      BEGIN
        IF to_regclass('public.prepared_transactions') IS NULL THEN
          CREATE TABLE "prepared_transactions" (
            "id" uuid NOT NULL DEFAULT gen_random_uuid(),
            "userPublicKey" character varying(56) NOT NULL,
            "network" character varying(16) NOT NULL,
            "protocol" character varying(16) NOT NULL,
            "poolId" character varying(128) NOT NULL,
            "sourcePoolId" character varying(128) NOT NULL,
            "action" character varying(16) NOT NULL,
            "txHash" character varying(64) NOT NULL,
            "txBodyXdr" text NOT NULL,
            "assetACode" character varying(32) NOT NULL,
            "assetADecimals" smallint NOT NULL,
            "assetBCode" character varying(32) NOT NULL,
            "assetBDecimals" smallint NOT NULL,
            "estimatedDepositA" character varying(80) NOT NULL,
            "estimatedDepositB" character varying(80) NOT NULL,
            "estimatedShares" character varying(80) NOT NULL,
            "status" character varying(16) NOT NULL DEFAULT 'prepared',
            "actualDepositA" character varying(80),
            "actualDepositB" character varying(80),
            "actualShares" character varying(80),
            "failureReason" text,
            "expiresAt" TIMESTAMP WITH TIME ZONE NOT NULL,
            "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
            "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
            CONSTRAINT "PK_prepared_transactions" PRIMARY KEY ("id")
          );
          COMMENT ON TABLE "prepared_transactions" IS 'created_by:1700000000009-CreatePreparedTransactions';
        END IF;
      END $$;
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_prepared_transactions_userPublicKey"
      ON "prepared_transactions" ("userPublicKey")
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "IDX_prepared_transactions_txHash"
      ON "prepared_transactions" ("txHash")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$
      BEGIN
        IF obj_description(to_regclass('public.prepared_transactions'), 'pg_class') = 'created_by:1700000000009-CreatePreparedTransactions' THEN
          DROP TABLE "prepared_transactions";
        END IF;
      END $$;
    `);
  }
}

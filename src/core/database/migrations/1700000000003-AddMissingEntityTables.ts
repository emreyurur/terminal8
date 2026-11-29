import { MigrationInterface, QueryRunner } from "typeorm";

const CREATED_BY_003 = "created_by:AddMissingEntityTables1700000000003";

async function tableExists(
  queryRunner: QueryRunner,
  tableName: string,
): Promise<boolean> {
  const rows = (await queryRunner.query(
    `SELECT to_regclass($1) IS NOT NULL AS exists`,
    [`public."${tableName}"`],
  )) as Array<{ exists: boolean }>;
  return Boolean(rows[0]?.exists);
}

async function isCreatedByThisMigration(
  queryRunner: QueryRunner,
  tableName: string,
): Promise<boolean> {
  const rows = (await queryRunner.query(
    `SELECT obj_description(to_regclass($1), 'pg_class') AS comment`,
    [`public."${tableName}"`],
  )) as Array<{ comment: string | null }>;
  return rows[0]?.comment === CREATED_BY_003;
}

export class AddMissingEntityTables1700000000003 implements MigrationInterface {
  name = "AddMissingEntityTables1700000000003";

  public async up(queryRunner: QueryRunner): Promise<void> {
    const hadIndexerState = await tableExists(
      queryRunner,
      "pool_indexer_state",
    );
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "pool_indexer_state" (
        "poolId" character varying NOT NULL,
        "lastPagingToken" character varying NOT NULL DEFAULT '0',
        "isFullySynced" boolean NOT NULL DEFAULT false,
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_pool_indexer_state_poolId" PRIMARY KEY ("poolId")
      )
    `);
    if (!hadIndexerState) {
      await queryRunner.query(
        `COMMENT ON TABLE "pool_indexer_state" IS '${CREATED_BY_003}'`,
      );
    }

    const hadPositionSnapshots = await tableExists(
      queryRunner,
      "position_snapshots",
    );
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "position_snapshots" (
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
    if (!hadPositionSnapshots) {
      await queryRunner.query(
        `COMMENT ON TABLE "position_snapshots" IS '${CREATED_BY_003}'`,
      );
    }

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_position_snapshots_positionId_snapshotAt"
      ON "position_snapshots" ("positionId", "snapshotAt")
    `);

    await queryRunner.query(`
      DO $$ BEGIN
        ALTER TABLE "position_snapshots"
        ADD CONSTRAINT "FK_position_snapshots_position_id"
        FOREIGN KEY ("position_id") REFERENCES "user_positions"("id") ON DELETE CASCADE;
      EXCEPTION WHEN duplicate_object THEN null;
      END $$;
    `);

    const hadAlertNotifications = await tableExists(
      queryRunner,
      "alert_notifications",
    );
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "alert_notifications" (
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
    if (!hadAlertNotifications) {
      await queryRunner.query(
        `COMMENT ON TABLE "alert_notifications" IS '${CREATED_BY_003}'`,
      );
    }

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_alert_notifications_userPublicKey"
      ON "alert_notifications" ("userPublicKey")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (await isCreatedByThisMigration(queryRunner, "alert_notifications")) {
      await queryRunner.query(`DROP TABLE IF EXISTS "alert_notifications"`);
    }
    if (await isCreatedByThisMigration(queryRunner, "position_snapshots")) {
      await queryRunner.query(`DROP TABLE IF EXISTS "position_snapshots"`);
    }
    if (await isCreatedByThisMigration(queryRunner, "pool_indexer_state")) {
      await queryRunner.query(`DROP TABLE IF EXISTS "pool_indexer_state"`);
    }
  }
}

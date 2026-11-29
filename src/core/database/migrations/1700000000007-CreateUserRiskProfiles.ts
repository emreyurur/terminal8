import { MigrationInterface, QueryRunner } from "typeorm";

export class CreateUserRiskProfiles1700000000007 implements MigrationInterface {
  name = "CreateUserRiskProfiles1700000000007";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$
      BEGIN
        IF to_regclass('public.user_risk_profiles') IS NULL THEN
          CREATE TABLE "user_risk_profiles" (
            "id" uuid NOT NULL DEFAULT gen_random_uuid(),
            "userPublicKey" character varying(56) NOT NULL,
            "questionnaireVersion" character varying(16) NOT NULL,
            "answers" jsonb NOT NULL,
            "calculatedScore" smallint NOT NULL,
            "calculatedLevel" character varying(16) NOT NULL,
            "preferredLevel" character varying(16) NOT NULL,
            "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
            "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
            CONSTRAINT "PK_user_risk_profiles" PRIMARY KEY ("id")
          );
          COMMENT ON TABLE "user_risk_profiles" IS 'created_by:1700000000007-CreateUserRiskProfiles';
        END IF;
      END $$;
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "IDX_user_risk_profiles_userPublicKey"
      ON "user_risk_profiles" ("userPublicKey")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$
      BEGIN
        IF obj_description(to_regclass('public.user_risk_profiles'), 'pg_class') = 'created_by:1700000000007-CreateUserRiskProfiles' THEN
          DROP TABLE "user_risk_profiles";
        END IF;
      END $$;
    `);
  }
}

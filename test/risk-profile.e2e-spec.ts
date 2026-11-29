import { INestApplication, ValidationPipe } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtModule, JwtService } from "@nestjs/jwt";
import { PassportModule } from "@nestjs/passport";
import { Test } from "@nestjs/testing";
import { getRepositoryToken } from "@nestjs/typeorm";
import * as request from "supertest";
import { DataSource } from "typeorm";
import { appConfig } from "../src/config/app.config";
import { JwtStrategy } from "../src/core/auth/strategies/jwt.strategy";
import { InitialSchema1700000000001 } from "../src/core/database/migrations/1700000000001-InitialSchema";
import { AddPoolIdentityColumns1700000000002 } from "../src/core/database/migrations/1700000000002-AddPoolIdentityColumns";
import { AddMissingEntityTables1700000000003 } from "../src/core/database/migrations/1700000000003-AddMissingEntityTables";
import { MakePoolIdentityAdditiveForRollout1700000000004 } from "../src/core/database/migrations/1700000000004-MakePoolIdentityAdditiveForRollout";
import { AddPoolCatalogAndMetricColumns1700000000005 } from "../src/core/database/migrations/1700000000005-AddPoolCatalogAndMetricColumns";
import { WidenPoolReservePrecision1700000000006 } from "../src/core/database/migrations/1700000000006-WidenPoolReservePrecision";
import { CreateUserRiskProfiles1700000000007 } from "../src/core/database/migrations/1700000000007-CreateUserRiskProfiles";
import { AddVolatilityDataStatus1700000000008 } from "../src/core/database/migrations/1700000000008-AddVolatilityDataStatus";
import { AddLiquidityPoolAssetCount1700000000010 } from "../src/core/database/migrations/1700000000010-AddLiquidityPoolAssetCount";
import { UserRiskProfile } from "../src/modules/risk-profile/entities/user-risk-profile.entity";
import { RiskProfileController } from "../src/modules/risk-profile/risk-profile.controller";
import { RiskProfileService } from "../src/modules/risk-profile/risk-profile.service";
import { CURRENT_QUESTIONNAIRE_VERSION } from "../src/modules/risk-profile/risk-questionnaire";
import { RISK_LEVELS } from "../src/shared/constants";

const WALLET_A = "GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI";
const WALLET_B = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";

const MEDIUM_ANSWERS = [
  { questionId: "holding_horizon", optionId: "horizon_medium" },
  { questionId: "volatility_reaction", optionId: "reaction_hold" },
  { questionId: "impermanent_loss_tolerance", optionId: "il_moderate" },
  { questionId: "lp_experience", optionId: "exp_some" },
];

const HIGH_ANSWERS = [
  { questionId: "holding_horizon", optionId: "horizon_long" },
  { questionId: "volatility_reaction", optionId: "reaction_add" },
  { questionId: "impermanent_loss_tolerance", optionId: "il_high" },
  { questionId: "lp_experience", optionId: "exp_experienced" },
];

function resolveIsolatedTestDbConfig(env: NodeJS.ProcessEnv) {
  const testDbName = env.TEST_DB_NAME?.trim();
  if (!testDbName) {
    throw new Error(
      "TEST_DB_NAME must be explicitly set to run risk profile e2e tests.",
    );
  }
  if (env.DB_NAME?.trim() && testDbName === env.DB_NAME.trim()) {
    throw new Error(
      "TEST_DB_NAME must differ from DB_NAME so tests never touch the application database.",
    );
  }

  return {
    host: env.TEST_DB_HOST ?? env.DB_HOST ?? "localhost",
    port: parseInt(env.TEST_DB_PORT ?? env.DB_PORT ?? "5432", 10),
    username: env.TEST_DB_USER ?? env.DB_USER ?? "terminal8",
    password: env.TEST_DB_PASSWORD ?? env.DB_PASSWORD ?? "supersecret",
    database: testDbName,
  };
}

describe("Risk Profile & Recommendations (PostgreSQL e2e)", () => {
  let dataSource: DataSource;
  let service: RiskProfileService;

  beforeAll(async () => {
    const config = resolveIsolatedTestDbConfig(process.env);
    dataSource = new DataSource({
      type: "postgres",
      ...config,
      entities: [UserRiskProfile],
      migrations: [
        InitialSchema1700000000001,
        AddPoolIdentityColumns1700000000002,
        AddMissingEntityTables1700000000003,
        MakePoolIdentityAdditiveForRollout1700000000004,
        AddPoolCatalogAndMetricColumns1700000000005,
        WidenPoolReservePrecision1700000000006,
        CreateUserRiskProfiles1700000000007,
        AddVolatilityDataStatus1700000000008,
        AddLiquidityPoolAssetCount1700000000010,
      ],
      synchronize: false,
    });
    await dataSource.initialize();
    await dataSource.query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`);
    await dataSource.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp";`);
    await dataSource.runMigrations();

    service = new RiskProfileService(
      dataSource.getRepository(UserRiskProfile),
      dataSource,
      {
        isMainnet: false,
        oracleStalenessLimit: 3600,
      } as never,
    );
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.destroy();
    }
  });

  beforeEach(async () => {
    await dataSource.query(
      `TRUNCATE TABLE risk_scores, liquidity_pools, user_risk_profiles CASCADE;`,
    );
  });

  it("handles concurrent upserts for the same wallet with a single row and isolates wallets", async () => {
    await Promise.all([
      service.upsertProfile(WALLET_A, {
        questionnaireVersion: CURRENT_QUESTIONNAIRE_VERSION,
        answers: MEDIUM_ANSWERS,
      }),
      service.upsertProfile(WALLET_A, {
        questionnaireVersion: CURRENT_QUESTIONNAIRE_VERSION,
        answers: HIGH_ANSWERS,
      }),
    ]);

    const rows = await dataSource.getRepository(UserRiskProfile).find({
      where: { userPublicKey: WALLET_A },
    });
    expect(rows).toHaveLength(1);

    const walletBProfile = await service.getMyProfile(WALLET_B);
    expect(walletBProfile.status).toBe("not_started");
  });

  it("filters recommendations by deposit support, network, freshness, TVL, and effectiveLevel before pagination", async () => {
    await service.upsertProfile(WALLET_A, {
      questionnaireVersion: CURRENT_QUESTIONNAIRE_VERSION,
      answers: MEDIUM_ANSWERS,
    });

    const now = new Date();
    const staleDate = new Date(now.getTime() - 2 * 3600 * 1000);

    await dataSource.query(
      `
      INSERT INTO liquidity_pools (
        id, network, protocol, "sourcePoolId", "feeBp", type, "totalShares",
        "assetACode", "assetAIssuer", "assetAContractId", "reserveA", "assetBCode", "assetBIssuer", "assetBContractId", "reserveB",
        "totalTrustlines", "tvlUsd", "estimatedApy", "healthScore", "isActive", "lastSyncedAt"
      ) VALUES
        ('classic-low-1', 'testnet', 'classic', 'src-1', 30, 'constant_product', 1000, 'XLM', NULL, NULL, 50000, 'USDC', $1, NULL, 50000, 100, 100000, NULL, 88.0, true, NOW()),
        ('classic-med-1', 'testnet', 'classic', 'src-2', 30, 'constant_product', 1000, 'XLM', NULL, NULL, 80000, 'EURC', $1, NULL, 80000, 120, 200000, 5.2, 76.0, true, NOW()),
        ('classic-high-1', 'testnet', 'classic', 'src-3', 30, 'constant_product', 1000, 'XLM', NULL, NULL, 20000, 'MEME', $1, NULL, 20000, 30, 50000, 18.5, 95.0, true, NOW()),
        ('classic-stale-1', 'testnet', 'classic', 'src-4', 30, 'constant_product', 1000, 'XLM', NULL, NULL, 20000, 'OLD', $1, NULL, 20000, 50, 90000, 3.0, 91.0, true, NOW()),
        ('classic-stale-sync-1', 'testnet', 'classic', 'src-4b', 30, 'constant_product', 1000, 'XLM', NULL, NULL, 20000, 'OLDSYNC', $1, NULL, 20000, 50, 90000, 3.0, 91.0, true, $2),
        ('classic-empty-1', 'testnet', 'classic', 'src-5', 30, 'constant_product', 0, 'XLM', NULL, NULL, 0, 'EMPTY', $1, NULL, 0, 50, 90000, 3.0, 91.0, true, NOW()),
        ('soroban-aquarius-supported-1', 'testnet', 'aquarius', 'CAQ_SUP_1', 30, 'constant_product', 1000, 'XLM', NULL, 'CXLM_SAC', 50000, 'USDC', NULL, 'CUSDC_SAC', 50000, NULL, 500000, 8.0, 92.0, true, NOW()),
        ('soroban-aquarius-three-asset-1', 'testnet', 'aquarius', 'CAQ_STABLE_3', 30, 'stable', 1000, 'XLM', NULL, 'CXLM_SAC', 50000, 'USDC', NULL, 'CUSDC_SAC', 50000, NULL, 500000, 8.0, 95.0, true, NOW()),
        ('soroban-aquarius-concentrated-1', 'testnet', 'aquarius', 'CAQ_CONC_1', 30, 'concentrated', 1000, 'XLM', NULL, 'CXLM_SAC', 50000, 'USDC', NULL, 'CUSDC_SAC', 50000, NULL, 500000, 8.0, 94.0, true, NOW()),
        ('classic-unmeasured-1', 'testnet', 'classic', 'src-8', 30, 'constant_product', 1000, 'XLM', NULL, NULL, 10000, 'USDC', $1, NULL, 50000, 50, 90000, NULL, 99.0, true, NOW()),
        ('classic-notvl-1', 'testnet', 'classic', 'src-7', 30, 'constant_product', 1000, 'XLM', NULL, NULL, 10000, 'NOTVL', $1, NULL, 10000, 10, NULL, 2.0, 75.0, true, NOW())
      `,
      [WALLET_B, staleDate],
    );

    await dataSource.query(
      `
      INSERT INTO risk_scores (
        "poolId", "trustScore", "tvlScore", "volatilityScore", "apyScore",
        "compositeScore", "riskLevel", "estimatedApy", "calculatedAt"
      ) VALUES
        ('classic-low-1', 90, 85, 90, 70, 88.0, 'LOW', NULL, $1),
        ('classic-med-1', 80, 80, 70, 75, 76.0, 'MEDIUM', 5.2, $1),
        ('classic-high-1', 60, 50, 40, 95, 95.0, 'HIGH', 18.5, $1),
        ('classic-stale-1', 90, 85, 90, 80, 91.0, 'LOW', 3.0, $2),
        ('classic-stale-sync-1', 90, 85, 90, 80, 91.0, 'LOW', 3.0, $1),
        ('classic-empty-1', 90, 85, 90, 80, 91.0, 'LOW', 3.0, $1),
        ('soroban-aquarius-supported-1', 90, 90, 90, 85, 92.0, 'LOW', 8.0, $1),
        ('soroban-aquarius-three-asset-1', 90, 90, 90, 85, 95.0, 'LOW', 8.0, $1),
        ('soroban-aquarius-concentrated-1', 90, 90, 90, 85, 94.0, 'LOW', 8.0, $1),
        ('classic-unmeasured-1', 100, 100, 50, 100, 99.0, 'LOW', NULL, $1),
        ('classic-notvl-1', 80, 0, 80, 70, 75.0, 'LOW', 2.0, $1)
      `,
      [now, staleDate],
    );

    await dataSource.query(`
      UPDATE risk_scores SET "volatilityDataStatus" = 'measured'
      WHERE "poolId" <> 'classic-unmeasured-1'
    `);

    await dataSource.query(
      `UPDATE liquidity_pools
       SET "assetCount" = CASE WHEN id = 'soroban-aquarius-three-asset-1' THEN 3 ELSE 2 END
       WHERE protocol = 'aquarius'`,
    );

    const mediumRecs = await service.getRecommendations(WALLET_A, {
      page: 1,
      limit: 1,
    });
    expect(mediumRecs.status).toBe("ok");
    expect(mediumRecs.effectiveLevel).toBe(RISK_LEVELS.MEDIUM);
    expect(mediumRecs.total).toBe(3);
    expect(mediumRecs.totalPages).toBe(3);
    expect(mediumRecs.items).toHaveLength(1);
    expect(mediumRecs.items[0].poolId).toBe("soroban-aquarius-supported-1");
    expect(mediumRecs.items[0].depositSupported).toBe(true);
    expect(mediumRecs.items[0].reasonCodes).toContain(
      "SOROBAN_DEPOSIT_SUPPORTED",
    );

    const mediumPage2 = await service.getRecommendations(WALLET_A, {
      page: 2,
      limit: 1,
    });
    expect(mediumPage2.items[0].poolId).toBe("classic-low-1");
    expect(mediumPage2.items[0].estimatedApy).toBeNull();

    const mediumPage4 = await service.getRecommendations(WALLET_A, {
      page: 4,
      limit: 1,
    });
    expect(mediumPage4).toEqual({
      status: "ok",
      effectiveLevel: RISK_LEVELS.MEDIUM,
      items: [],
      page: 4,
      limit: 1,
      total: 3,
      totalPages: 3,
    });

    await service.updatePreferences(WALLET_A, {
      preferredLevel: RISK_LEVELS.LOW,
    });
    const lowRecs = await service.getRecommendations(WALLET_A, {
      page: 1,
      limit: 10,
    });
    expect(lowRecs.status).toBe("ok");
    expect(lowRecs.effectiveLevel).toBe(RISK_LEVELS.LOW);
    expect(lowRecs.total).toBe(2);
    expect(lowRecs.items.map((item) => item.poolId)).toEqual([
      "soroban-aquarius-supported-1",
      "classic-low-1",
    ]);

    await dataSource.query(
      `UPDATE liquidity_pools
       SET network = 'mainnet'
       WHERE id IN ('classic-low-1', 'soroban-aquarius-supported-1')`,
    );
    const mainnetService = new RiskProfileService(
      dataSource.getRepository(UserRiskProfile),
      dataSource,
      { isMainnet: true, oracleStalenessLimit: 3600 } as never,
    );
    const mainnetRecs = await mainnetService.getRecommendations(WALLET_A, {
      page: 1,
      limit: 10,
    });
    expect(mainnetRecs.total).toBe(1);
    expect(mainnetRecs.items.map((item) => item.poolId)).toEqual([
      "classic-low-1",
    ]);
  });

  it("serves /api/v1/risk-profile routes over HTTP with JWT auth and wallet isolation", async () => {
    const testJwtSecret = "test-del3-http-e2e-secret";
    const moduleRef = await Test.createTestingModule({
      imports: [
        PassportModule.register({ defaultStrategy: "jwt" }),
        JwtModule.register({ secret: testJwtSecret }),
      ],
      controllers: [RiskProfileController],
      providers: [
        RiskProfileService,
        JwtStrategy,
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) =>
              key === "JWT_SECRET" ? testJwtSecret : undefined,
          },
        },
        {
          provide: getRepositoryToken(UserRiskProfile),
          useValue: dataSource.getRepository(UserRiskProfile),
        },
        {
          provide: DataSource,
          useValue: dataSource,
        },
        {
          provide: appConfig.KEY,
          useValue: {
            isMainnet: false,
            oracleStalenessLimit: 3600,
          },
        },
      ],
    }).compile();

    const app: INestApplication = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    await app.init();

    try {
      const jwtService = moduleRef.get(JwtService);
      const tokenA = jwtService.sign({ sub: WALLET_A });
      const tokenB = jwtService.sign({ sub: WALLET_B });

      const qRes = await request(app.getHttpServer())
        .get("/api/v1/risk-profile/questionnaire")
        .expect(200);
      expect(qRes.body.version).toBe(CURRENT_QUESTIONNAIRE_VERSION);
      expect(qRes.body.questions).toHaveLength(4);

      await request(app.getHttpServer())
        .get("/api/v1/risk-profile/me")
        .expect(401);

      const putRes = await request(app.getHttpServer())
        .put("/api/v1/risk-profile/me")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({
          questionnaireVersion: CURRENT_QUESTIONNAIRE_VERSION,
          answers: MEDIUM_ANSWERS,
        })
        .expect(200);
      expect(putRes.body.calculatedLevel).toBe(RISK_LEVELS.MEDIUM);

      const getARes = await request(app.getHttpServer())
        .get("/api/v1/risk-profile/me")
        .set("Authorization", `Bearer ${tokenA}`)
        .expect(200);
      expect(getARes.body.userPublicKey).toBe(WALLET_A);
      expect(getARes.body.status).toBe("completed");

      const getBRes = await request(app.getHttpServer())
        .get("/api/v1/risk-profile/me")
        .set("Authorization", `Bearer ${tokenB}`)
        .expect(200);
      expect(getBRes.body.status).toBe("not_started");
      expect(getBRes.body.userPublicKey).toBe(WALLET_B);

      const patchRes = await request(app.getHttpServer())
        .patch("/api/v1/risk-profile/me/preferences")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ preferredLevel: RISK_LEVELS.LOW })
        .expect(200);
      expect(patchRes.body.effectiveLevel).toBe(RISK_LEVELS.LOW);

      const recRes = await request(app.getHttpServer())
        .get("/api/v1/risk-profile/me/recommendations?page=3&limit=1")
        .set("Authorization", `Bearer ${tokenA}`)
        .expect(200);
      expect(recRes.body).toEqual({
        status: "no_eligible_pools",
        effectiveLevel: RISK_LEVELS.LOW,
        items: [],
        page: 3,
        limit: 1,
        total: 0,
        totalPages: 0,
      });
    } finally {
      await app.close();
    }
  });
});

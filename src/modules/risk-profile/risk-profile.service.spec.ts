import { BadRequestException, NotFoundException } from "@nestjs/common";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import { JwtAuthGuard } from "../../core/auth/auth.guard";
import { RISK_LEVELS } from "../../shared/constants";
import { UserRiskProfile } from "./entities/user-risk-profile.entity";
import { RiskProfileController } from "./risk-profile.controller";
import { RiskProfileService } from "./risk-profile.service";
import {
  CURRENT_QUESTIONNAIRE_VERSION,
  STALE_QUESTIONNAIRE_VERSION_CODE,
} from "./risk-questionnaire";

const WALLET_A = "GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI";
const WALLET_B = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";

const MEDIUM_ANSWERS = [
  { questionId: "holding_horizon", optionId: "horizon_medium" },
  { questionId: "volatility_reaction", optionId: "reaction_hold" },
  { questionId: "impermanent_loss_tolerance", optionId: "il_moderate" },
  { questionId: "lp_experience", optionId: "exp_some" },
];

describe("RiskProfileService", () => {
  let service: RiskProfileService;
  let profilesByWallet: Map<string, UserRiskProfile>;
  let mockQueryBuilder: {
    insert: jest.Mock;
    into: jest.Mock;
    values: jest.Mock;
    orUpdate: jest.Mock;
    execute: jest.Mock;
  };
  let mockDataSource: { query: jest.Mock };

  beforeEach(() => {
    profilesByWallet = new Map<string, UserRiskProfile>();

    mockQueryBuilder = {
      insert: jest.fn().mockReturnThis(),
      into: jest.fn().mockReturnThis(),
      values: jest.fn().mockImplementation((row: Partial<UserRiskProfile>) => {
        const now = new Date("2026-11-29T06:00:00.000Z");
        const existing = profilesByWallet.get(row.userPublicKey!);
        profilesByWallet.set(row.userPublicKey!, {
          id: existing?.id ?? `profile-${row.userPublicKey}`,
          userPublicKey: row.userPublicKey!,
          questionnaireVersion: row.questionnaireVersion!,
          answers: row.answers!,
          calculatedScore: row.calculatedScore!,
          calculatedLevel: row.calculatedLevel!,
          preferredLevel: row.preferredLevel!,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        });
        return mockQueryBuilder;
      }),
      orUpdate: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({}),
    };

    const mockRepo = {
      findOne: jest.fn().mockImplementation(({ where: { userPublicKey } }) => {
        return Promise.resolve(profilesByWallet.get(userPublicKey) ?? null);
      }),
      findOneOrFail: jest
        .fn()
        .mockImplementation(({ where: { userPublicKey } }) => {
          const found = profilesByWallet.get(userPublicKey);
          if (!found) {
            return Promise.reject(new Error("Not found"));
          }
          return Promise.resolve(found);
        }),
      save: jest.fn().mockImplementation((profile: UserRiskProfile) => {
        const saved = {
          ...profile,
          updatedAt: new Date("2026-11-29T06:05:00.000Z"),
        };
        profilesByWallet.set(saved.userPublicKey, saved);
        return Promise.resolve(saved);
      }),
      createQueryBuilder: jest.fn().mockReturnValue(mockQueryBuilder),
    };

    mockDataSource = {
      query: jest.fn().mockResolvedValue([]),
    };

    service = new RiskProfileService(
      mockRepo as never,
      mockDataSource as never,
      {
        isMainnet: false,
        oracleStalenessLimit: 3600,
      } as never,
    );
  });

  it("returns not_started for a wallet without a profile and isolates wallets", async () => {
    await service.upsertProfile(WALLET_A, {
      questionnaireVersion: CURRENT_QUESTIONNAIRE_VERSION,
      answers: MEDIUM_ANSWERS,
    });

    const profileA = await service.getMyProfile(WALLET_A);
    const profileB = await service.getMyProfile(WALLET_B);

    expect(profileA.status).toBe("completed");
    expect(profileB).toEqual({
      status: "not_started",
      userPublicKey: WALLET_B,
      currentQuestionnaireVersion: CURRENT_QUESTIONNAIRE_VERSION,
    });
  });

  it("rejects outdated questionnaire versions with STALE_QUESTIONNAIRE_VERSION", async () => {
    try {
      await service.upsertProfile(WALLET_A, {
        questionnaireVersion: "v0",
        answers: MEDIUM_ANSWERS,
      });
      fail("Expected BadRequestException");
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: STALE_QUESTIONNAIRE_VERSION_CODE,
        currentVersion: CURRENT_QUESTIONNAIRE_VERSION,
      });
    }
  });

  it("allows tightening preferredLevel and resetting to calculatedLevel, but rejects higher tolerance", async () => {
    await service.upsertProfile(WALLET_A, {
      questionnaireVersion: CURRENT_QUESTIONNAIRE_VERSION,
      answers: MEDIUM_ANSWERS,
    });

    const tightened = await service.updatePreferences(WALLET_A, {
      preferredLevel: RISK_LEVELS.LOW,
    });
    expect(tightened.preferredLevel).toBe(RISK_LEVELS.LOW);
    expect(tightened.effectiveLevel).toBe(RISK_LEVELS.LOW);

    await expect(
      service.updatePreferences(WALLET_A, {
        preferredLevel: RISK_LEVELS.HIGH,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    const reset = await service.updatePreferences(WALLET_A, {
      resetToCalculated: true,
    });
    expect(reset.preferredLevel).toBe(RISK_LEVELS.MEDIUM);
    expect(reset.effectiveLevel).toBe(RISK_LEVELS.MEDIUM);
  });

  it("throws NotFoundException when updating preferences before completing profile", async () => {
    await expect(
      service.updatePreferences(WALLET_A, {
        preferredLevel: RISK_LEVELS.LOW,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it("returns profile_required for recommendations when user has no profile", async () => {
    const result = await service.getRecommendations(WALLET_A, {
      page: 1,
      limit: 10,
    });

    expect(result).toEqual({
      status: "profile_required",
      effectiveLevel: null,
      items: [],
      page: 1,
      limit: 10,
      total: 0,
      totalPages: 0,
    });
    expect(mockDataSource.query).not.toHaveBeenCalled();
  });

  it("returns no_eligible_pools when SQL query returns no matching Classic pools", async () => {
    await service.upsertProfile(WALLET_A, {
      questionnaireVersion: CURRENT_QUESTIONNAIRE_VERSION,
      answers: MEDIUM_ANSWERS,
    });
    mockDataSource.query
      .mockResolvedValueOnce([{ total: 0 }])
      .mockResolvedValueOnce([]);

    const result = await service.getRecommendations(WALLET_A, {
      page: 1,
      limit: 10,
    });

    expect(result).toEqual({
      status: "no_eligible_pools",
      effectiveLevel: RISK_LEVELS.MEDIUM,
      items: [],
      page: 1,
      limit: 10,
      total: 0,
      totalPages: 0,
    });
  });

  it("passes effectiveLevel-derived risk levels to SQL and maps APY-less pools as eligible", async () => {
    await service.upsertProfile(WALLET_A, {
      questionnaireVersion: CURRENT_QUESTIONNAIRE_VERSION,
      answers: MEDIUM_ANSWERS,
    });
    await service.updatePreferences(WALLET_A, {
      preferredLevel: RISK_LEVELS.LOW,
    });

    mockDataSource.query
      .mockResolvedValueOnce([{ total: 1 }])
      .mockResolvedValueOnce([
        {
          poolId: "XLM-USDC-classic-1",
          protocol: "classic",
          assetACode: "XLM",
          assetAIssuer: null,
          assetBCode: "USDC",
          assetBIssuer: WALLET_B,
          feeBp: 30,
          tvlUsd: "500000.00",
          estimatedApy: null,
          healthScore: "82.5",
          poolRiskLevel: RISK_LEVELS.LOW,
          compositeScore: "82.5",
          riskEvaluatedAt: "2026-11-29T05:55:00.000Z",
        },
      ]);

    const result = await service.getRecommendations(WALLET_A, {
      page: 1,
      limit: 5,
    });

    expect(mockDataSource.query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('p."lastSyncedAt" >= $2'),
      ["testnet", expect.any(Date), [RISK_LEVELS.LOW], 5, 0],
    );
    expect(result.status).toBe("ok");
    expect(result.effectiveLevel).toBe(RISK_LEVELS.LOW);
    expect(result.total).toBe(1);
    expect(result.items[0]).toMatchObject({
      poolId: "XLM-USDC-classic-1",
      protocol: "classic",
      poolRiskLevel: RISK_LEVELS.LOW,
      healthScore: 82.5,
      tvlUsd: 500000,
      estimatedApy: null,
      depositSupported: true,
    });
    expect(result.items[0].reasonCodes).toContain("APY_UNAVAILABLE");
  });

  it("returns status ok with empty items and real total/totalPages when requesting past the last page", async () => {
    await service.upsertProfile(WALLET_A, {
      questionnaireVersion: CURRENT_QUESTIONNAIRE_VERSION,
      answers: MEDIUM_ANSWERS,
    });
    mockDataSource.query
      .mockResolvedValueOnce([{ total: 2 }])
      .mockResolvedValueOnce([]);

    const result = await service.getRecommendations(WALLET_A, {
      page: 3,
      limit: 1,
    });

    expect(result).toEqual({
      status: "ok",
      effectiveLevel: RISK_LEVELS.MEDIUM,
      items: [],
      page: 3,
      limit: 1,
      total: 2,
      totalPages: 2,
    });
  });

  it("protects /me routes with JwtAuthGuard while leaving questionnaire public", () => {
    const questionnaireGuards = Reflect.getMetadata(
      GUARDS_METADATA,
      RiskProfileController.prototype.getQuestionnaire,
    );
    const getMeGuards = Reflect.getMetadata(
      GUARDS_METADATA,
      RiskProfileController.prototype.getMyProfile,
    );
    const putMeGuards = Reflect.getMetadata(
      GUARDS_METADATA,
      RiskProfileController.prototype.upsertProfile,
    );
    const patchPrefsGuards = Reflect.getMetadata(
      GUARDS_METADATA,
      RiskProfileController.prototype.updatePreferences,
    );
    const recsGuards = Reflect.getMetadata(
      GUARDS_METADATA,
      RiskProfileController.prototype.getRecommendations,
    );

    expect(questionnaireGuards).toBeUndefined();
    expect(getMeGuards).toEqual([JwtAuthGuard]);
    expect(putMeGuards).toEqual([JwtAuthGuard]);
    expect(patchPrefsGuards).toEqual([JwtAuthGuard]);
    expect(recsGuards).toEqual([JwtAuthGuard]);
  });
});

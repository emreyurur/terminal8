import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { ConfigType } from "@nestjs/config";
import { InjectRepository } from "@nestjs/typeorm";
import { DataSource, Repository } from "typeorm";
import { appConfig } from "../../config/app.config";
import { RISK_LEVELS } from "../../shared/constants";
import {
  PatchRiskPreferencesDto,
  PutRiskProfileDto,
  RecommendationsQueryDto,
  RecommendationsResponseDto,
  RecommendedPoolItemDto,
  RiskProfileNotStartedDto,
  RiskProfileResponseDto,
} from "./dto/risk-profile.dto";
import { UserRiskProfile } from "./entities/user-risk-profile.entity";
import {
  CURRENT_QUESTIONNAIRE_VERSION,
  InvalidQuestionnaireAnswersError,
  isPreferredLevelAllowed,
  RISK_QUESTIONNAIRE_V1,
  RiskProfileLevel,
  ScoredQuestionnaireResult,
  scoreRiskQuestionnaire,
  STALE_QUESTIONNAIRE_VERSION_CODE,
  StaleQuestionnaireVersionError,
} from "./risk-questionnaire";

interface RecommendationQueryRow {
  poolId: string;
  protocol: string;
  assetACode: string;
  assetAIssuer: string | null;
  assetBCode: string;
  assetBIssuer: string | null;
  feeBp: number;
  tvlUsd: string | number | null;
  estimatedApy: string | number | null;
  healthScore: string | number | null;
  poolRiskLevel: RiskProfileLevel;
  compositeScore: string | number;
  riskEvaluatedAt: Date | string;
}

interface RecommendationCountRow {
  total: number;
}

const ALLOWED_LEVELS_BY_EFFECTIVE_LEVEL: Record<
  RiskProfileLevel,
  RiskProfileLevel[]
> = {
  [RISK_LEVELS.LOW]: [RISK_LEVELS.LOW],
  [RISK_LEVELS.MEDIUM]: [RISK_LEVELS.LOW, RISK_LEVELS.MEDIUM],
  [RISK_LEVELS.HIGH]: [RISK_LEVELS.LOW, RISK_LEVELS.MEDIUM, RISK_LEVELS.HIGH],
};

const HIGH_HEALTH_SCORE_THRESHOLD = 70;
const DEFAULT_RECOMMENDATIONS_PAGE = 1;
const DEFAULT_RECOMMENDATIONS_LIMIT = 10;

/**
 * Manages investor risk profiles, questionnaire scoring, preference tightening,
 * and risk-matched Classic pool recommendations.
 */
@Injectable()
export class RiskProfileService {
  constructor(
    @InjectRepository(UserRiskProfile)
    private readonly profileRepository: Repository<UserRiskProfile>,
    private readonly dataSource: DataSource,
    @Inject(appConfig.KEY)
    private readonly config: ConfigType<typeof appConfig>,
  ) {}

  /**
   * Returns the active risk questionnaire definition and scoring options.
   */
  getQuestionnaire() {
    return RISK_QUESTIONNAIRE_V1;
  }

  /**
   * Returns the authenticated user's saved risk profile, or a not_started status.
   */
  async getMyProfile(
    userPublicKey: string,
  ): Promise<RiskProfileResponseDto | RiskProfileNotStartedDto> {
    const profile = await this.profileRepository.findOne({
      where: { userPublicKey },
    });

    if (!profile) {
      return {
        status: "not_started",
        userPublicKey,
        currentQuestionnaireVersion: CURRENT_QUESTIONNAIRE_VERSION,
      };
    }

    return this.toProfileResponseDto(profile);
  }

  /**
   * Validates questionnaire answers, scores them on the server, and atomically
   * creates or updates the authenticated user's risk profile.
   */
  async upsertProfile(
    userPublicKey: string,
    dto: PutRiskProfileDto,
  ): Promise<RiskProfileResponseDto> {
    let scored: ScoredQuestionnaireResult;
    try {
      scored = scoreRiskQuestionnaire(dto.questionnaireVersion, dto.answers);
    } catch (error) {
      if (error instanceof StaleQuestionnaireVersionError) {
        throw new BadRequestException({
          message: error.message,
          code: STALE_QUESTIONNAIRE_VERSION_CODE,
          currentVersion: CURRENT_QUESTIONNAIRE_VERSION,
        });
      }
      if (error instanceof InvalidQuestionnaireAnswersError) {
        throw new BadRequestException({
          message: error.message,
          code: "INVALID_QUESTIONNAIRE_ANSWERS",
        });
      }
      throw error;
    }

    await this.profileRepository
      .createQueryBuilder()
      .insert()
      .into(UserRiskProfile)
      .values({
        userPublicKey,
        questionnaireVersion: scored.questionnaireVersion,
        answers: dto.answers.map((answer) => ({
          questionId: answer.questionId,
          optionId: answer.optionId,
        })),
        calculatedScore: scored.totalScore,
        calculatedLevel: scored.calculatedLevel,
        preferredLevel: scored.calculatedLevel,
      })
      .orUpdate(
        [
          "questionnaireVersion",
          "answers",
          "calculatedScore",
          "calculatedLevel",
          "preferredLevel",
          "updatedAt",
        ],
        ["userPublicKey"],
      )
      .execute();

    const saved = await this.profileRepository.findOneOrFail({
      where: { userPublicKey },
    });

    return this.toProfileResponseDto(saved);
  }

  /**
   * Updates the user's preferred risk level, permitting only equal or more
   * conservative settings than the questionnaire-calculated level (or a reset).
   */
  async updatePreferences(
    userPublicKey: string,
    dto: PatchRiskPreferencesDto,
  ): Promise<RiskProfileResponseDto> {
    const profile = await this.profileRepository.findOne({
      where: { userPublicKey },
    });

    if (!profile) {
      throw new NotFoundException({
        message: "Risk profile not found. Complete the questionnaire first.",
        code: "PROFILE_NOT_FOUND",
      });
    }

    let nextPreferredLevel: RiskProfileLevel;
    if (dto.resetToCalculated) {
      nextPreferredLevel = profile.calculatedLevel;
    } else if (dto.preferredLevel) {
      if (
        !isPreferredLevelAllowed(profile.calculatedLevel, dto.preferredLevel)
      ) {
        throw new BadRequestException({
          message: `Preferred risk level ${dto.preferredLevel} cannot be more tolerant than calculated level ${profile.calculatedLevel}.`,
          code: "PREFERRED_LEVEL_TOO_HIGH",
        });
      }
      nextPreferredLevel = dto.preferredLevel;
    } else {
      throw new BadRequestException({
        message: "Provide preferredLevel or set resetToCalculated to true.",
        code: "INVALID_PREFERENCES_UPDATE",
      });
    }

    profile.preferredLevel = nextPreferredLevel;
    const updated = await this.profileRepository.save(profile);
    return this.toProfileResponseDto(updated);
  }

  /**
   * Returns paginated, deposit-supported pool recommendations filtered by
   * the user's effective risk level and fresh, valid risk evaluations.
   */
  async getRecommendations(
    userPublicKey: string,
    query: RecommendationsQueryDto,
  ): Promise<RecommendationsResponseDto> {
    const page = query.page ?? DEFAULT_RECOMMENDATIONS_PAGE;
    const limit = query.limit ?? DEFAULT_RECOMMENDATIONS_LIMIT;

    const profile = await this.profileRepository.findOne({
      where: { userPublicKey },
    });

    if (!profile) {
      return {
        status: "profile_required",
        effectiveLevel: null,
        items: [],
        page,
        limit,
        total: 0,
        totalPages: 0,
      };
    }

    const effectiveLevel = profile.preferredLevel;
    const allowedLevels = ALLOWED_LEVELS_BY_EFFECTIVE_LEVEL[effectiveLevel];
    const network = this.config.isMainnet ? "mainnet" : "testnet";
    const freshnessCutoff = new Date(
      Date.now() - this.config.oracleStalenessLimit * 1000,
    );
    const offset = (page - 1) * limit;

    const filterWhereClause = `
      FROM liquidity_pools p
      INNER JOIN (
        SELECT DISTINCT ON ("poolId")
          "poolId",
          "riskLevel",
          "compositeScore",
          "tvlScore",
          "volatilityDataStatus",
          "calculatedAt"
        FROM risk_scores
        ORDER BY "poolId", "calculatedAt" DESC
      ) r ON r."poolId" = p.id
      WHERE p."isActive" = true
        AND p.network = $1
        AND (
          (p.protocol = 'classic' AND p.type = 'constant_product')
          OR (
            $1 = 'testnet'
            AND p.protocol = 'aquarius'
            AND p."assetCount" = 2
            AND p.type IN ('constant_product', 'stable')
            AND p."sourcePoolId" <> ''
            AND p."assetAContractId" <> ''
            AND p."assetBContractId" <> ''
          )
          OR (
            $1 = 'testnet'
            AND p.protocol = 'soroswap'
            AND p.type = 'constant_product'
            AND p."sourcePoolId" <> ''
            AND p."assetAContractId" <> ''
            AND p."assetBContractId" <> ''
          )
        )
        AND p."reserveA" > 0
        AND p."reserveB" > 0
        AND p."tvlUsd" IS NOT NULL
        AND p."lastSyncedAt" >= $2
        AND r."tvlScore" > 0
        AND r."volatilityDataStatus" = 'measured'
        AND r."calculatedAt" >= $2
        AND r."riskLevel" = ANY($3)
    `;

    const [countRows, rows] = await Promise.all([
      this.dataSource.query(
        `SELECT COUNT(*)::int AS total ${filterWhereClause}`,
        [network, freshnessCutoff, allowedLevels],
      ) as Promise<RecommendationCountRow[]>,
      this.dataSource.query(
        `
        SELECT
          p.id AS "poolId",
          p.protocol AS "protocol",
          p."assetACode" AS "assetACode",
          p."assetAIssuer" AS "assetAIssuer",
          p."assetBCode" AS "assetBCode",
          p."assetBIssuer" AS "assetBIssuer",
          p."feeBp" AS "feeBp",
          p."tvlUsd" AS "tvlUsd",
          p."estimatedApy" AS "estimatedApy",
          p."healthScore" AS "healthScore",
          r."riskLevel" AS "poolRiskLevel",
          r."compositeScore" AS "compositeScore",
          r."calculatedAt" AS "riskEvaluatedAt"
        ${filterWhereClause}
        ORDER BY
          COALESCE(p."healthScore", r."compositeScore") DESC,
          p."tvlUsd" DESC NULLS LAST,
          p.id ASC
        LIMIT $4 OFFSET $5
        `,
        [network, freshnessCutoff, allowedLevels, limit, offset],
      ) as Promise<RecommendationQueryRow[]>,
    ]);

    const total = countRows.length > 0 ? Number(countRows[0].total) : 0;
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

    if (total === 0) {
      return {
        status: "no_eligible_pools",
        effectiveLevel,
        items: [],
        page,
        limit,
        total: 0,
        totalPages: 0,
      };
    }

    const items = rows.map((row) => this.toRecommendedPoolItemDto(row));

    return {
      status: "ok",
      effectiveLevel,
      items,
      page,
      limit,
      total,
      totalPages,
    };
  }

  private toProfileResponseDto(
    profile: UserRiskProfile,
  ): RiskProfileResponseDto {
    return {
      status: "completed",
      userPublicKey: profile.userPublicKey,
      questionnaireVersion: profile.questionnaireVersion,
      answers: profile.answers,
      calculatedScore: profile.calculatedScore,
      calculatedLevel: profile.calculatedLevel,
      preferredLevel: profile.preferredLevel,
      effectiveLevel: profile.preferredLevel,
      createdAt: profile.createdAt.toISOString(),
      updatedAt: profile.updatedAt.toISOString(),
    };
  }

  private toRecommendedPoolItemDto(
    row: RecommendationQueryRow,
  ): RecommendedPoolItemDto {
    const healthScore =
      row.healthScore !== null && row.healthScore !== undefined
        ? Number(row.healthScore)
        : Number(row.compositeScore);
    const tvlUsd =
      row.tvlUsd !== null && row.tvlUsd !== undefined
        ? Number(row.tvlUsd)
        : null;
    const estimatedApy =
      row.estimatedApy !== null && row.estimatedApy !== undefined
        ? Number(row.estimatedApy)
        : null;

    const reasonCodes: string[] = [
      "WITHIN_RISK_TOLERANCE",
      row.protocol === "classic"
        ? "CLASSIC_DEPOSIT_SUPPORTED"
        : "SOROBAN_DEPOSIT_SUPPORTED",
    ];
    if (healthScore >= HIGH_HEALTH_SCORE_THRESHOLD) {
      reasonCodes.push("HIGH_HEALTH_SCORE");
    }
    if (estimatedApy !== null && estimatedApy > 0) {
      reasonCodes.push("POSITIVE_YIELD");
    } else if (estimatedApy === null) {
      reasonCodes.push("APY_UNAVAILABLE");
    }

    return {
      poolId: row.poolId,
      protocol: row.protocol,
      assetACode: row.assetACode,
      assetAIssuer: row.assetAIssuer ?? null,
      assetBCode: row.assetBCode,
      assetBIssuer: row.assetBIssuer ?? null,
      feeBp: Number(row.feeBp),
      poolRiskLevel: row.poolRiskLevel,
      healthScore,
      tvlUsd,
      estimatedApy,
      riskEvaluatedAt: new Date(row.riskEvaluatedAt).toISOString(),
      reasonCodes,
      depositSupported: true,
    };
  }
}

import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from "class-validator";
import { RISK_LEVELS } from "../../../shared/constants";
import { RiskProfileLevel } from "../risk-questionnaire";

const VALID_RISK_LEVELS: RiskProfileLevel[] = [
  RISK_LEVELS.LOW,
  RISK_LEVELS.MEDIUM,
  RISK_LEVELS.HIGH,
];

/**
 * Single questionnaire answer item submitted by the authenticated user.
 */
export class QuestionnaireAnswerDto {
  @ApiProperty({
    description: "Question identifier from the active questionnaire.",
    example: "holding_horizon",
  })
  @IsString()
  @IsNotEmpty()
  questionId: string;

  @ApiProperty({
    description: "Selected option identifier for the question.",
    example: "horizon_medium",
  })
  @IsString()
  @IsNotEmpty()
  optionId: string;
}

/**
 * Request body for PUT /api/v1/risk-profile/me.
 */
export class PutRiskProfileDto {
  @ApiProperty({
    description:
      "Questionnaire version obtained from GET /risk-profile/questionnaire.",
    example: "v1",
  })
  @IsString()
  @IsNotEmpty()
  questionnaireVersion: string;

  @ApiProperty({
    description:
      "Complete list of answers for all questions in the questionnaire.",
    type: [QuestionnaireAnswerDto],
    example: [
      { questionId: "holding_horizon", optionId: "horizon_medium" },
      { questionId: "volatility_reaction", optionId: "reaction_hold" },
      { questionId: "impermanent_loss_tolerance", optionId: "il_moderate" },
      { questionId: "lp_experience", optionId: "exp_some" },
    ],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => QuestionnaireAnswerDto)
  answers: QuestionnaireAnswerDto[];
}

/**
 * Request body for PATCH /api/v1/risk-profile/me/preferences.
 * Users may tighten their effective risk level to a more conservative setting
 * or reset it back to their questionnaire-calculated level.
 */
export class PatchRiskPreferencesDto {
  @ApiPropertyOptional({
    description:
      "Desired risk level (must be equal to or more conservative than calculatedLevel).",
    enum: VALID_RISK_LEVELS,
    example: RISK_LEVELS.LOW,
  })
  @IsOptional()
  @IsIn(VALID_RISK_LEVELS)
  preferredLevel?: RiskProfileLevel;

  @ApiPropertyOptional({
    description: "When true, resets preferredLevel back to calculatedLevel.",
    example: false,
  })
  @IsOptional()
  @IsBoolean()
  resetToCalculated?: boolean;
}

/**
 * Query parameters for GET /api/v1/risk-profile/me/recommendations.
 */
export class RecommendationsQueryDto {
  @ApiPropertyOptional({
    description: "1-based page number.",
    default: 1,
    minimum: 1,
    example: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({
    description: "Maximum number of recommended pools per page (1-50).",
    default: 10,
    minimum: 1,
    maximum: 50,
    example: 10,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number = 10;
}

/**
 * Response DTO when the authenticated user has a completed risk profile.
 */
export class RiskProfileResponseDto {
  @ApiProperty({ example: "completed" })
  status: "completed";

  @ApiProperty({
    example: "GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI",
  })
  userPublicKey: string;

  @ApiProperty({ example: "v1" })
  questionnaireVersion: string;

  @ApiProperty({ type: [QuestionnaireAnswerDto] })
  answers: QuestionnaireAnswerDto[];

  @ApiProperty({ example: 4 })
  calculatedScore: number;

  @ApiProperty({ enum: VALID_RISK_LEVELS, example: RISK_LEVELS.MEDIUM })
  calculatedLevel: RiskProfileLevel;

  @ApiProperty({ enum: VALID_RISK_LEVELS, example: RISK_LEVELS.LOW })
  preferredLevel: RiskProfileLevel;

  @ApiProperty({
    description: "Effective risk level used for pool recommendations.",
    enum: VALID_RISK_LEVELS,
    example: RISK_LEVELS.LOW,
  })
  effectiveLevel: RiskProfileLevel;

  @ApiProperty({ example: "2026-11-29T06:00:00.000Z" })
  createdAt: string;

  @ApiProperty({ example: "2026-11-29T06:00:00.000Z" })
  updatedAt: string;
}

/**
 * Response DTO when the authenticated user has not yet completed the questionnaire.
 */
export class RiskProfileNotStartedDto {
  @ApiProperty({ example: "not_started" })
  status: "not_started";

  @ApiProperty({
    example: "GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI",
  })
  userPublicKey: string;

  @ApiProperty({ example: "v1" })
  currentQuestionnaireVersion: string;
}

/**
 * Single recommended pool entry returned to the client.
 */
export class RecommendedPoolItemDto {
  @ApiProperty({ example: "XLM-USDC-classic-12" })
  poolId: string;

  @ApiProperty({ example: "classic" })
  protocol: string;

  @ApiProperty({ example: "XLM" })
  assetACode: string;

  @ApiProperty({ nullable: true, example: null })
  assetAIssuer: string | null;

  @ApiProperty({ example: "USDC" })
  assetBCode: string;

  @ApiProperty({
    nullable: true,
    example: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
  })
  assetBIssuer: string | null;

  @ApiProperty({ example: 30 })
  feeBp: number;

  @ApiProperty({ enum: VALID_RISK_LEVELS, example: RISK_LEVELS.LOW })
  poolRiskLevel: RiskProfileLevel;

  @ApiProperty({ example: 84.5 })
  healthScore: number;

  @ApiProperty({ nullable: true, example: 1250000.45 })
  tvlUsd: number | null;

  @ApiProperty({ nullable: true, example: 4.12 })
  estimatedApy: number | null;

  @ApiProperty({ example: "2026-11-29T05:55:00.000Z" })
  riskEvaluatedAt: string;

  @ApiProperty({
    description:
      "Machine-readable reasons explaining why this pool matched the profile.",
    example: [
      "WITHIN_RISK_TOLERANCE",
      "HIGH_HEALTH_SCORE",
      "CLASSIC_DEPOSIT_SUPPORTED",
    ],
  })
  reasonCodes: string[];

  @ApiProperty({
    description:
      "Indicates that the pool's protocol and type are supported by the dual-asset deposit builder with positive reserves (does not guarantee a specific wallet holds required trustlines or balances).",
    example: true,
  })
  depositSupported: boolean;
}

/**
 * Paginated pool recommendations response.
 */
export class RecommendationsResponseDto {
  @ApiProperty({
    enum: ["ok", "profile_required", "no_eligible_pools"],
    example: "ok",
  })
  status: "ok" | "profile_required" | "no_eligible_pools";

  @ApiProperty({
    nullable: true,
    enum: VALID_RISK_LEVELS,
    example: RISK_LEVELS.MEDIUM,
  })
  effectiveLevel: RiskProfileLevel | null;

  @ApiProperty({ type: [RecommendedPoolItemDto] })
  items: RecommendedPoolItemDto[];

  @ApiProperty({ example: 1 })
  page: number;

  @ApiProperty({ example: 10 })
  limit: number;

  @ApiProperty({ example: 3 })
  total: number;

  @ApiProperty({ example: 1 })
  totalPages: number;
}

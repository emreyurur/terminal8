import {
  Body,
  Controller,
  Get,
  Patch,
  Put,
  Query,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { JwtAuthGuard } from "../../core/auth/auth.guard";
import { CurrentUserPublicKey } from "../../shared/decorators/public-key.decorator";
import {
  PatchRiskPreferencesDto,
  PutRiskProfileDto,
  RecommendationsQueryDto,
  RecommendationsResponseDto,
  RiskProfileNotStartedDto,
  RiskProfileResponseDto,
} from "./dto/risk-profile.dto";
import { RiskProfileService } from "./risk-profile.service";
import {
  CURRENT_QUESTIONNAIRE_VERSION,
  RISK_QUESTIONNAIRE_V1,
  STALE_QUESTIONNAIRE_VERSION_CODE,
} from "./risk-questionnaire";

/**
 * HTTP endpoints for investor risk questionnaire, personal risk profile,
 * preference tightening, and risk-matched Classic pool recommendations.
 */
@ApiTags("Risk Profile")
@Controller("api/v1/risk-profile")
export class RiskProfileController {
  constructor(private readonly riskProfileService: RiskProfileService) {}

  /**
   * Public endpoint returning the active risk questionnaire definition.
   */
  @Get("questionnaire")
  @ApiOperation({
    summary: "Get active risk questionnaire",
    description:
      "Returns the current questionnaire version, questions, and selectable options.",
  })
  @ApiOkResponse({
    description: "Active questionnaire definition.",
    schema: {
      example: RISK_QUESTIONNAIRE_V1,
    },
  })
  getQuestionnaire() {
    return this.riskProfileService.getQuestionnaire();
  }

  /**
   * Returns the authenticated user's risk profile or a not_started status.
   */
  @Get("me")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Get my risk profile",
    description:
      "Returns the authenticated wallet's saved risk profile or `{ status: 'not_started' }`.",
  })
  @ApiOkResponse({
    description: "Completed risk profile or not_started indicator.",
    schema: {
      oneOf: [
        {
          example: {
            status: "completed",
            userPublicKey:
              "GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI",
            questionnaireVersion: CURRENT_QUESTIONNAIRE_VERSION,
            answers: [
              { questionId: "holding_horizon", optionId: "horizon_medium" },
              { questionId: "volatility_reaction", optionId: "reaction_hold" },
              {
                questionId: "impermanent_loss_tolerance",
                optionId: "il_moderate",
              },
              { questionId: "lp_experience", optionId: "exp_some" },
            ],
            calculatedScore: 4,
            calculatedLevel: "MEDIUM",
            preferredLevel: "MEDIUM",
            effectiveLevel: "MEDIUM",
            createdAt: "2026-11-29T06:00:00.000Z",
            updatedAt: "2026-11-29T06:00:00.000Z",
          },
        },
        {
          example: {
            status: "not_started",
            userPublicKey:
              "GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI",
            currentQuestionnaireVersion: CURRENT_QUESTIONNAIRE_VERSION,
          },
        },
      ],
    },
  })
  @ApiUnauthorizedResponse({ description: "Missing or invalid JWT token." })
  async getMyProfile(
    @CurrentUserPublicKey() publicKey: string,
  ): Promise<RiskProfileResponseDto | RiskProfileNotStartedDto> {
    return this.riskProfileService.getMyProfile(publicKey);
  }

  /**
   * Submits or replaces the authenticated user's questionnaire answers.
   */
  @Put("me")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Submit or update my risk profile",
    description:
      "Validates questionnaire version and answers, computes score and risk level server-side, and atomically saves the profile.",
  })
  @ApiOkResponse({
    description: "Saved risk profile with server-calculated score and level.",
    type: RiskProfileResponseDto,
  })
  @ApiBadRequestResponse({
    description: `Invalid answers or outdated questionnaire version (${STALE_QUESTIONNAIRE_VERSION_CODE}).`,
    schema: {
      example: {
        statusCode: 400,
        message: `Questionnaire version "v0" is outdated. Current version is "${CURRENT_QUESTIONNAIRE_VERSION}".`,
        code: STALE_QUESTIONNAIRE_VERSION_CODE,
        currentVersion: CURRENT_QUESTIONNAIRE_VERSION,
      },
    },
  })
  @ApiUnauthorizedResponse({ description: "Missing or invalid JWT token." })
  async upsertProfile(
    @CurrentUserPublicKey() publicKey: string,
    @Body() dto: PutRiskProfileDto,
  ): Promise<RiskProfileResponseDto> {
    return this.riskProfileService.upsertProfile(publicKey, dto);
  }

  /**
   * Tightens the user's preferred risk level or resets it to calculatedLevel.
   */
  @Patch("me/preferences")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Update my risk tolerance preference",
    description:
      "Allows setting preferredLevel to an equal or more conservative level than calculatedLevel, or resetting back to calculatedLevel.",
  })
  @ApiOkResponse({
    description: "Updated risk profile.",
    type: RiskProfileResponseDto,
  })
  @ApiBadRequestResponse({
    description:
      "Preferred level is more tolerant than calculatedLevel, or neither preferredLevel nor resetToCalculated was provided.",
  })
  @ApiNotFoundResponse({
    description: "Risk profile has not been created yet.",
  })
  @ApiUnauthorizedResponse({ description: "Missing or invalid JWT token." })
  async updatePreferences(
    @CurrentUserPublicKey() publicKey: string,
    @Body() dto: PatchRiskPreferencesDto,
  ): Promise<RiskProfileResponseDto> {
    return this.riskProfileService.updatePreferences(publicKey, dto);
  }

  /**
   * Returns paginated, deposit-supported Classic pool recommendations matched
   * to the authenticated user's effective risk level.
   */
  @Get("me/recommendations")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Get personalized pool recommendations",
    description:
      "Returns active, Classic deposit-supported pools with fresh risk evaluations filtered by effectiveLevel. Returns status `profile_required` when no profile exists, or `no_eligible_pools` when no pools match.",
  })
  @ApiOkResponse({
    description:
      "Paginated pool recommendations (`ok`), or `profile_required` / `no_eligible_pools` status.",
    type: RecommendationsResponseDto,
    schema: {
      oneOf: [
        {
          example: {
            status: "ok",
            effectiveLevel: "MEDIUM",
            items: [
              {
                poolId: "XLM-USDC-classic-12",
                protocol: "classic",
                assetACode: "XLM",
                assetAIssuer: null,
                assetBCode: "USDC",
                assetBIssuer:
                  "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
                feeBp: 30,
                poolRiskLevel: "LOW",
                healthScore: 84.5,
                tvlUsd: 1250000.45,
                estimatedApy: 4.12,
                riskEvaluatedAt: "2026-11-29T05:55:00.000Z",
                reasonCodes: [
                  "WITHIN_RISK_TOLERANCE",
                  "CLASSIC_DEPOSIT_SUPPORTED",
                  "HIGH_HEALTH_SCORE",
                  "POSITIVE_YIELD",
                ],
                depositSupported: true,
              },
            ],
            page: 1,
            limit: 10,
            total: 1,
            totalPages: 1,
          },
        },
        {
          example: {
            status: "profile_required",
            effectiveLevel: null,
            items: [],
            page: 1,
            limit: 10,
            total: 0,
            totalPages: 0,
          },
        },
        {
          example: {
            status: "no_eligible_pools",
            effectiveLevel: "LOW",
            items: [],
            page: 1,
            limit: 10,
            total: 0,
            totalPages: 0,
          },
        },
      ],
    },
  })
  @ApiUnauthorizedResponse({ description: "Missing or invalid JWT token." })
  async getRecommendations(
    @CurrentUserPublicKey() publicKey: string,
    @Query() query: RecommendationsQueryDto,
  ): Promise<RecommendationsResponseDto> {
    return this.riskProfileService.getRecommendations(publicKey, query);
  }
}

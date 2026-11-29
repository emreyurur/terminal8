import { RISK_LEVELS } from "../../shared/constants";

export const CURRENT_QUESTIONNAIRE_VERSION = "v1";
export const STALE_QUESTIONNAIRE_VERSION_CODE = "STALE_QUESTIONNAIRE_VERSION";

export type RiskProfileLevel = (typeof RISK_LEVELS)[keyof typeof RISK_LEVELS];

export const RISK_LEVEL_RANK: Record<RiskProfileLevel, number> = {
  [RISK_LEVELS.LOW]: 0,
  [RISK_LEVELS.MEDIUM]: 1,
  [RISK_LEVELS.HIGH]: 2,
};

export interface QuestionnaireOption {
  readonly id: string;
  readonly label: string;
  readonly score: 0 | 1 | 2;
}

export interface QuestionnaireQuestion {
  readonly id: string;
  readonly prompt: string;
  readonly options: readonly QuestionnaireOption[];
}

export interface QuestionnaireDefinition {
  readonly version: string;
  readonly questions: readonly QuestionnaireQuestion[];
}

export const RISK_QUESTIONNAIRE_V1: QuestionnaireDefinition = {
  version: CURRENT_QUESTIONNAIRE_VERSION,
  questions: [
    {
      id: "holding_horizon",
      prompt: "How long do you plan to keep liquidity in a pool?",
      options: [
        { id: "horizon_short", label: "Less than 1 month", score: 0 },
        { id: "horizon_medium", label: "1 to 6 months", score: 1 },
        { id: "horizon_long", label: "More than 6 months", score: 2 },
      ],
    },
    {
      id: "volatility_reaction",
      prompt:
        "How would you respond to a 15% short-term drop in your LP position value?",
      options: [
        { id: "reaction_withdraw", label: "Withdraw immediately", score: 0 },
        { id: "reaction_hold", label: "Wait and monitor", score: 1 },
        {
          id: "reaction_add",
          label: "Stay invested or add liquidity",
          score: 2,
        },
      ],
    },
    {
      id: "impermanent_loss_tolerance",
      prompt:
        "How much impermanent loss can you tolerate compared to holding tokens?",
      options: [
        {
          id: "il_minimal",
          label: "Minimal — protect principal over yield",
          score: 0,
        },
        {
          id: "il_moderate",
          label: "Moderate — accept balanced swings for fees",
          score: 1,
        },
        {
          id: "il_high",
          label: "High — pursue higher yield despite divergence",
          score: 2,
        },
      ],
    },
    {
      id: "lp_experience",
      prompt: "What is your experience with AMM liquidity pools?",
      options: [
        { id: "exp_new", label: "First time providing liquidity", score: 0 },
        { id: "exp_some", label: "Used a few pools before", score: 1 },
        {
          id: "exp_experienced",
          label: "Regularly manage LP positions",
          score: 2,
        },
      ],
    },
  ],
};

export interface SubmittedAnswer {
  readonly questionId: string;
  readonly optionId: string;
}

export interface ScoredQuestionnaireResult {
  readonly questionnaireVersion: string;
  readonly totalScore: number;
  readonly calculatedLevel: RiskProfileLevel;
  readonly cappedByMinimalIlTolerance: boolean;
  readonly normalizedAnswers: Record<string, string>;
}

export class StaleQuestionnaireVersionError extends Error {
  readonly code = STALE_QUESTIONNAIRE_VERSION_CODE;
  readonly currentVersion = CURRENT_QUESTIONNAIRE_VERSION;

  constructor(submittedVersion: string) {
    super(
      `Questionnaire version '${submittedVersion}' is outdated. Current version is '${CURRENT_QUESTIONNAIRE_VERSION}'.`,
    );
  }
}

export class InvalidQuestionnaireAnswersError extends Error {
  constructor(message: string) {
    super(message);
  }
}

/**
 * Validates submitted questionnaire version and answers, and computes the risk profile.
 */
export function scoreRiskQuestionnaire(
  version: string,
  answers: readonly SubmittedAnswer[],
): ScoredQuestionnaireResult {
  if (version !== CURRENT_QUESTIONNAIRE_VERSION) {
    throw new StaleQuestionnaireVersionError(version);
  }

  const questionMap = new Map(
    RISK_QUESTIONNAIRE_V1.questions.map((q) => [q.id, q]),
  );

  if (answers.length !== RISK_QUESTIONNAIRE_V1.questions.length) {
    throw new InvalidQuestionnaireAnswersError(
      `Expected ${RISK_QUESTIONNAIRE_V1.questions.length} answers, received ${answers.length}.`,
    );
  }

  const seen = new Set<string>();
  const normalizedAnswers: Record<string, string> = {};
  let totalScore = 0;

  for (const answer of answers) {
    if (seen.has(answer.questionId)) {
      throw new InvalidQuestionnaireAnswersError(
        `Duplicate answer for question '${answer.questionId}'.`,
      );
    }

    const question = questionMap.get(answer.questionId);
    if (!question) {
      throw new InvalidQuestionnaireAnswersError(
        `Unknown question '${answer.questionId}'.`,
      );
    }

    const option = question.options.find((o) => o.id === answer.optionId);
    if (!option) {
      throw new InvalidQuestionnaireAnswersError(
        `Invalid option '${answer.optionId}' for question '${answer.questionId}'.`,
      );
    }

    seen.add(answer.questionId);
    normalizedAnswers[answer.questionId] = option.id;
    totalScore += option.score;
  }

  let calculatedLevel: RiskProfileLevel = RISK_LEVELS.LOW;
  if (totalScore >= 6) {
    calculatedLevel = RISK_LEVELS.HIGH;
  } else if (totalScore >= 3) {
    calculatedLevel = RISK_LEVELS.MEDIUM;
  }

  const cappedByMinimalIlTolerance =
    normalizedAnswers["impermanent_loss_tolerance"] === "il_minimal";
  if (cappedByMinimalIlTolerance) {
    calculatedLevel = RISK_LEVELS.LOW;
  }

  return {
    questionnaireVersion: CURRENT_QUESTIONNAIRE_VERSION,
    totalScore,
    calculatedLevel,
    cappedByMinimalIlTolerance,
    normalizedAnswers,
  };
}

export function isPreferredLevelAllowed(
  calculatedLevel: RiskProfileLevel,
  preferredLevel: RiskProfileLevel,
): boolean {
  return RISK_LEVEL_RANK[preferredLevel] <= RISK_LEVEL_RANK[calculatedLevel];
}

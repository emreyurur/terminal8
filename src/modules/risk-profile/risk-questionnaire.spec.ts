import { RISK_LEVELS } from "../../shared/constants";
import {
  CURRENT_QUESTIONNAIRE_VERSION,
  InvalidQuestionnaireAnswersError,
  isPreferredLevelAllowed,
  scoreRiskQuestionnaire,
  StaleQuestionnaireVersionError,
} from "./risk-questionnaire";

describe("Risk Questionnaire & Scoring (DEL 3 Step 1)", () => {
  it("scores boundary totals deterministically: 0-2 LOW, 3-5 MEDIUM, 6-8 HIGH", () => {
    // Score 2 -> LOW
    const low = scoreRiskQuestionnaire(CURRENT_QUESTIONNAIRE_VERSION, [
      { questionId: "holding_horizon", optionId: "horizon_short" }, // 0
      { questionId: "volatility_reaction", optionId: "reaction_hold" }, // 1
      { questionId: "impermanent_loss_tolerance", optionId: "il_moderate" }, // 1
      { questionId: "lp_experience", optionId: "exp_new" }, // 0
    ]);
    expect(low.totalScore).toBe(2);
    expect(low.calculatedLevel).toBe(RISK_LEVELS.LOW);

    // Score 3 -> MEDIUM
    const medLow = scoreRiskQuestionnaire(CURRENT_QUESTIONNAIRE_VERSION, [
      { questionId: "holding_horizon", optionId: "horizon_medium" }, // 1
      { questionId: "volatility_reaction", optionId: "reaction_hold" }, // 1
      { questionId: "impermanent_loss_tolerance", optionId: "il_moderate" }, // 1
      { questionId: "lp_experience", optionId: "exp_new" }, // 0
    ]);
    expect(medLow.totalScore).toBe(3);
    expect(medLow.calculatedLevel).toBe(RISK_LEVELS.MEDIUM);

    // Score 5 -> MEDIUM
    const medHigh = scoreRiskQuestionnaire(CURRENT_QUESTIONNAIRE_VERSION, [
      { questionId: "holding_horizon", optionId: "horizon_long" }, // 2
      { questionId: "volatility_reaction", optionId: "reaction_add" }, // 2
      { questionId: "impermanent_loss_tolerance", optionId: "il_moderate" }, // 1
      { questionId: "lp_experience", optionId: "exp_new" }, // 0
    ]);
    expect(medHigh.totalScore).toBe(5);
    expect(medHigh.calculatedLevel).toBe(RISK_LEVELS.MEDIUM);

    // Score 6 -> HIGH
    const high = scoreRiskQuestionnaire(CURRENT_QUESTIONNAIRE_VERSION, [
      { questionId: "holding_horizon", optionId: "horizon_long" }, // 2
      { questionId: "volatility_reaction", optionId: "reaction_add" }, // 2
      { questionId: "impermanent_loss_tolerance", optionId: "il_high" }, // 2
      { questionId: "lp_experience", optionId: "exp_new" }, // 0
    ]);
    expect(high.totalScore).toBe(6);
    expect(high.calculatedLevel).toBe(RISK_LEVELS.HIGH);
  });

  it("caps calculated profile at LOW when lowest impermanent loss tolerance (il_minimal) is selected", () => {
    // 2 + 2 + 0 + 2 = 6 (would be HIGH, but il_minimal caps to LOW!)
    const result = scoreRiskQuestionnaire(CURRENT_QUESTIONNAIRE_VERSION, [
      { questionId: "holding_horizon", optionId: "horizon_long" },
      { questionId: "volatility_reaction", optionId: "reaction_add" },
      { questionId: "impermanent_loss_tolerance", optionId: "il_minimal" },
      { questionId: "lp_experience", optionId: "exp_experienced" },
    ]);

    expect(result.totalScore).toBe(6);
    expect(result.cappedByMinimalIlTolerance).toBe(true);
    expect(result.calculatedLevel).toBe(RISK_LEVELS.LOW);
  });

  it("rejects stale version, missing answers, duplicate answers, and invalid options", () => {
    expect(() => scoreRiskQuestionnaire("v0", [])).toThrow(
      StaleQuestionnaireVersionError,
    );

    expect(() =>
      scoreRiskQuestionnaire(CURRENT_QUESTIONNAIRE_VERSION, [
        { questionId: "holding_horizon", optionId: "horizon_short" },
      ]),
    ).toThrow(InvalidQuestionnaireAnswersError);

    expect(() =>
      scoreRiskQuestionnaire(CURRENT_QUESTIONNAIRE_VERSION, [
        { questionId: "holding_horizon", optionId: "horizon_short" },
        { questionId: "holding_horizon", optionId: "horizon_long" },
        { questionId: "impermanent_loss_tolerance", optionId: "il_minimal" },
        { questionId: "lp_experience", optionId: "exp_new" },
      ]),
    ).toThrow(InvalidQuestionnaireAnswersError);

    expect(() =>
      scoreRiskQuestionnaire(CURRENT_QUESTIONNAIRE_VERSION, [
        { questionId: "holding_horizon", optionId: "nonexistent_opt" },
        { questionId: "volatility_reaction", optionId: "reaction_hold" },
        { questionId: "impermanent_loss_tolerance", optionId: "il_minimal" },
        { questionId: "lp_experience", optionId: "exp_new" },
      ]),
    ).toThrow(InvalidQuestionnaireAnswersError);
  });

  it("allows equal or more conservative preferred levels and rejects more tolerant ones", () => {
    expect(isPreferredLevelAllowed(RISK_LEVELS.HIGH, RISK_LEVELS.LOW)).toBe(
      true,
    );
    expect(
      isPreferredLevelAllowed(RISK_LEVELS.MEDIUM, RISK_LEVELS.MEDIUM),
    ).toBe(true);
    expect(isPreferredLevelAllowed(RISK_LEVELS.LOW, RISK_LEVELS.MEDIUM)).toBe(
      false,
    );
  });
});

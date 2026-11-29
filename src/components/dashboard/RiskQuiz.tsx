import { useEffect, useMemo, useState } from 'react'
import { AlertCircle, Check, X } from 'lucide-react'
import type { RiskProfileModel } from '../../hooks/useRiskProfile'
import {
  riskLevelLabel,
  type RiskProfileCompleted,
  type SubmittedAnswer,
} from '../../services/riskProfileApi'
import type { RiskLevel } from '../../types/stellar'

const levelMeta: Record<
  RiskLevel,
  {
    title: string
    description: string
    color: string
    dotColor: string
    barColor: string
    activeIndex: 0 | 1 | 2
  }
> = {
  LOW: {
    title: 'Conservative',
    description: 'Prioritizes principal protection, deeper liquidity, and lower-risk Stellar Classic pools.',
    color: 'text-[#35D49A]',
    dotColor: 'bg-[#35D49A]',
    barColor: 'bg-[#35D49A]',
    activeIndex: 0,
  },
  MEDIUM: {
    title: 'Balanced',
    description: 'Balances fee yield with liquidity depth across low- and medium-risk Classic pools.',
    color: 'text-[#F2C12E]',
    dotColor: 'bg-[#F2C12E]',
    barColor: 'bg-[#F2C12E]',
    activeIndex: 1,
  },
  HIGH: {
    title: 'Aggressive',
    description: 'Includes the full range of eligible Classic pools, including higher-volatility yield pairs.',
    color: 'text-[#EF4444]',
    dotColor: 'bg-[#EF4444]',
    barColor: 'bg-[#EF4444]',
    activeIndex: 2,
  },
}

const SPECTRUM_TIERS: Array<{ level: RiskLevel; label: string; range: string }> = [
  { level: 'LOW', label: 'Conservative', range: '0–2' },
  { level: 'MEDIUM', label: 'Balanced', range: '3–5' },
  { level: 'HIGH', label: 'Aggressive', range: '6–8' },
]

function RiskSpectrumBar({
  effectiveLevel,
  score,
}: {
  effectiveLevel: RiskLevel
  score: number
}) {
  const meta = levelMeta[effectiveLevel]
  const clampedPct = Math.max(4, Math.min(96, (score / 8) * 100))

  return (
    <div className="rounded-xl border border-white/[0.07] bg-[#0B1017] p-4">
      <div className="mb-2.5 flex items-center justify-between text-[11px] font-medium">
        <span className="text-[#98A6B7]">Risk Spectrum</span>
        <span className="font-mono tabular-nums text-[#D7DEE8]">{score} / 8 pts</span>
      </div>

      {/* 3-segment quantitative risk meter */}
      <div className="relative">
        <div className="grid grid-cols-3 gap-1.5">
          {SPECTRUM_TIERS.map((tier, idx) => {
            const isActive = idx === meta.activeIndex
            return (
              <div
                key={tier.level}
                className={`h-2 rounded-full transition-all ${
                  isActive ? meta.barColor : 'bg-white/[0.08]'
                }`}
              />
            )
          })}
        </div>

        {/* Score tick indicator */}
        <div
          className="pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2"
          style={{ left: `${clampedPct}%` }}
        >
          <span className="block size-3 rounded-full border-2 border-[#0B1017] bg-white shadow-sm" />
        </div>
      </div>

      <div className="mt-2.5 grid grid-cols-3 gap-1.5 text-[11px]">
        {SPECTRUM_TIERS.map((tier, idx) => {
          const isActive = idx === meta.activeIndex
          return (
            <div
              key={tier.level}
              className={idx === 0 ? 'text-left' : idx === 1 ? 'text-center' : 'text-right'}
            >
              <span className={isActive ? `font-semibold ${meta.color}` : 'text-[#657284]'}>
                {tier.label}
              </span>
              <span className="ml-1 font-mono text-[10px] text-[#4B5563]">{tier.range}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function RiskQuiz({
  model,
  connected,
  onConnectWallet,
  onClose,
}: {
  model: RiskProfileModel
  connected: boolean
  onConnectWallet: () => void
  onClose: () => void
}) {
  const questions = useMemo(() => model.questionnaire?.questions ?? [], [model.questionnaire])
  const initialSelections = useMemo(() => {
    const map: Record<string, string> = {}
    for (const answer of model.completedProfile?.answers ?? []) {
      map[answer.questionId] = answer.optionId
    }
    return map
  }, [model.completedProfile])

  const [step, setStep] = useState(0)
  const [userSelections, setUserSelections] = useState<Record<string, string>>({})
  const [savedProfile, setSavedProfile] = useState<RiskProfileCompleted | null>(null)
  const [localError, setLocalError] = useState<string | null>(null)

  const selections = useMemo(
    () => ({ ...initialSelections, ...userSelections }),
    [initialSelections, userSelections],
  )

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !model.submitting) {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [model.submitting, onClose])

  const totalSteps = questions.length
  const safeStep = Math.min(step, Math.max(0, totalSteps - 1))
  const currentQuestion = questions[safeStep]
  const currentSelection = currentQuestion ? selections[currentQuestion.id] : undefined
  const isLastStep = totalSteps > 0 && safeStep === totalSteps - 1

  const handleSelectOption = (questionId: string, optionId: string) => {
    setLocalError(null)
    setUserSelections((prev) => ({ ...prev, [questionId]: optionId }))
  }

  const handleSubmit = async () => {
    if (!connected) {
      onConnectWallet()
      return
    }

    const answers: SubmittedAnswer[] = questions
      .map((q) => ({ questionId: q.id, optionId: selections[q.id] ?? '' }))
      .filter((a) => a.optionId !== '')

    if (answers.length !== questions.length) {
      setLocalError('Please answer all questions before submitting.')
      return
    }

    setLocalError(null)
    try {
      const result = await model.submitAssessment(answers)
      setSavedProfile(result)
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to save risk profile.')
    }
  }

  const handleNext = () => {
    if (!currentQuestion || !currentSelection) return
    if (!isLastStep) {
      setStep((s) => s + 1)
      return
    }
    void handleSubmit()
  }

  if (savedProfile) {
    const meta = levelMeta[savedProfile.effectiveLevel]
    const cappedByMinimalIl =
      savedProfile.answers.some(
        (a) => a.questionId === 'impermanent_loss_tolerance' && a.optionId === 'il_minimal',
      ) && savedProfile.calculatedScore >= 3

    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-[#080B10]/85 px-4 backdrop-blur-sm"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose()
        }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="risk-result-title"
      >
        <div className="w-full max-w-md overflow-hidden rounded-2xl border border-white/[0.10] bg-[#111620] shadow-2xl">
          <div className="flex items-center justify-between border-b border-white/[0.07] px-6 py-4">
            <div className="flex items-center gap-2">
              <span className={`size-2 rounded-full ${meta.dotColor}`} aria-hidden="true" />
              <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-[#98A6B7]">
                Risk Assessment Complete
              </p>
            </div>
            <button
              aria-label="Close"
              className="flex size-8 items-center justify-center rounded-lg text-[#98A6B7] transition hover:bg-white/[0.06] hover:text-white"
              onClick={onClose}
              type="button"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>

          <div className="space-y-5 p-6">
            <div>
              <div className="flex items-baseline justify-between gap-3">
                <h2 id="risk-result-title" className={`text-3xl font-semibold tracking-tight ${meta.color}`}>
                  {meta.title}
                </h2>
                <span className="rounded-md border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 font-mono text-xs font-medium text-[#D7DEE8]">
                  {savedProfile.effectiveLevel}
                </span>
              </div>
              <p className="mt-2.5 text-sm leading-relaxed text-[#98A6B7]">{meta.description}</p>
            </div>

            <RiskSpectrumBar
              effectiveLevel={savedProfile.effectiveLevel}
              score={savedProfile.calculatedScore}
            />

            {cappedByMinimalIl && (
              <p className="rounded-lg border border-[#35D49A]/25 bg-[#35D49A]/[0.08] px-3.5 py-2.5 text-xs leading-5 text-[#A7F3D0]">
                Minimal impermanent loss tolerance overrides score-based tiering, capping your profile at{' '}
                <strong>{riskLevelLabel(savedProfile.calculatedLevel)}</strong>.
              </p>
            )}

            <p className="text-[11px] leading-4 text-[#657284]">
              Informational recommendations only based on your selected preferences — not financial advice or a guarantee of returns.
            </p>
          </div>

          <div className="border-t border-white/[0.07] px-6 py-4">
            <button
              className="w-full rounded-xl bg-[#F2C12E] py-3 text-sm font-semibold text-[#0D0D12] transition hover:bg-[#FDE047]"
              onClick={onClose}
              type="button"
            >
              View Personalized Pools
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#080B10]/85 px-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget && !model.submitting) onClose()
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="risk-quiz-title"
    >
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-white/[0.12] bg-[#111620] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/[0.07] px-6 py-4">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-[#F2C12E]">
              Risk Assessment{totalSteps > 0 ? ` · ${safeStep + 1} / ${totalSteps}` : ''}
            </p>
            <p className="mt-0.5 text-xs text-[#718096]">
              {model.questionnaire ? `Questionnaire ${model.questionnaire.version}` : 'Loading questions...'}
            </p>
          </div>
          <button
            aria-label="Close risk assessment"
            className="flex size-8 items-center justify-center rounded-lg text-[#98A6B7] transition hover:bg-white/[0.06] hover:text-white"
            onClick={onClose}
            type="button"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>

        {model.questionnaireLoading && !currentQuestion ? (
          <div className="space-y-3 p-6">
            <div className="h-5 w-3/4 animate-pulse rounded bg-white/[0.08]" />
            <div className="h-14 w-full animate-pulse rounded-xl bg-white/[0.06]" />
            <div className="h-14 w-full animate-pulse rounded-xl bg-white/[0.06]" />
            <div className="h-14 w-full animate-pulse rounded-xl bg-white/[0.06]" />
          </div>
        ) : !currentQuestion ? (
          <div className="p-6 text-center">
            <AlertCircle className="mx-auto size-8 text-red-400" aria-hidden="true" />
            <p className="mt-3 text-sm font-medium text-white">Unable to load risk assessment</p>
            <p className="mt-1 text-xs text-[#98A6B7]">{model.questionnaireError ?? 'Please try again.'}</p>
            <button
              className="mt-4 rounded-xl bg-[#F2C12E] px-5 py-2.5 text-xs font-semibold text-[#0D0D12]"
              onClick={() => void model.reloadQuestionnaire()}
              type="button"
            >
              Retry
            </button>
          </div>
        ) : (
          <>
            <div className="px-6 pt-5">
              <div className="mb-5 flex gap-1.5">
                {questions.map((q, idx) => (
                  <div
                    className={`h-1 flex-1 rounded-full transition-all duration-300 ${
                      idx <= safeStep ? 'bg-[#F2C12E]' : 'bg-white/[0.10]'
                    }`}
                    key={q.id}
                  />
                ))}
              </div>

              <h2 id="risk-quiz-title" className="text-lg font-semibold leading-snug text-white">
                {currentQuestion.prompt}
              </h2>
            </div>

            <div className="space-y-2.5 p-6">
              {currentQuestion.options.map((option) => {
                const isSelected = currentSelection === option.id
                return (
                  <button
                    className={`w-full rounded-xl border p-4 text-left transition-all duration-150 ${
                      isSelected
                        ? 'border-[#F2C12E] bg-[#F2C12E]/15 text-white'
                        : 'border-white/[0.09] bg-white/[0.03] text-[#D7DEE8] hover:border-white/[0.2] hover:bg-white/[0.06]'
                    }`}
                    key={option.id}
                    onClick={() => handleSelectOption(currentQuestion.id, option.id)}
                    type="button"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-sm font-medium leading-snug">{option.label}</span>
                      <span
                        className={`flex size-5 shrink-0 items-center justify-center rounded-full border transition ${
                          isSelected
                            ? 'border-[#F2C12E] bg-[#F2C12E] text-[#0D0D12]'
                            : 'border-white/[0.2] bg-transparent'
                        }`}
                      >
                        {isSelected && <Check className="size-3" strokeWidth={3} aria-hidden="true" />}
                      </span>
                    </div>
                  </button>
                )
              })}

              {(localError || model.error) && (
                <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300">
                  {localError ?? model.error}
                </div>
              )}

              {isLastStep && connected && !model.signedIn && (
                <p className="rounded-xl border border-[#3B82F6]/25 bg-[#3B82F6]/10 px-3.5 py-2.5 text-xs text-[#BFDBFE]">
                  Submitting will ask your connected wallet to sign a free Testnet auth challenge so your risk profile is saved securely.
                </p>
              )}
            </div>

            <div className="border-t border-white/[0.07] px-6 py-4">
              <div className="flex items-center gap-2.5">
                {safeStep > 0 && (
                  <button
                    className="inline-flex h-11 items-center justify-center rounded-xl border border-white/[0.1] px-4 text-sm font-medium text-[#D7DEE8] transition hover:border-white/[0.2] hover:text-white"
                    disabled={model.submitting}
                    onClick={() => setStep((s) => Math.max(0, s - 1))}
                    type="button"
                  >
                    Back
                  </button>
                )}

                <button
                  className="h-11 flex-1 rounded-xl bg-[#F2C12E] text-sm font-semibold text-[#0D0D12] transition hover:bg-[#FDE047] disabled:cursor-not-allowed disabled:opacity-40"
                  disabled={!currentSelection || model.submitting}
                  onClick={handleNext}
                  type="button"
                >
                  {model.submitting
                    ? 'Saving risk profile...'
                    : !isLastStep
                      ? 'Continue'
                      : !connected
                        ? 'Connect Wallet & Save'
                        : 'Save My Risk Profile'}
                </button>
              </div>
              <p className="mt-3 text-center text-[11px] text-[#718096]">
                Informational recommendations only — not financial advice.
              </p>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { RiskProfileModel } from '../../hooks/useRiskProfile'
import { RiskRecommendationsSection } from './RiskRecommendationsSection'

function createModel(overrides: Partial<RiskProfileModel> = {}): RiskProfileModel {
  return {
    questionnaire: null,
    questionnaireLoading: false,
    questionnaireError: null,
    profile: null,
    completedProfile: null,
    recommendations: null,
    recommendedPoolIds: new Set(),
    signedIn: true,
    loading: false,
    submitting: false,
    updatingPreference: false,
    error: null,
    page: 1,
    setPage: vi.fn(),
    signIn: vi.fn().mockResolvedValue(true),
    refresh: vi.fn().mockResolvedValue(undefined),
    reloadQuestionnaire: vi.fn().mockResolvedValue(null),
    submitAssessment: vi.fn(),
    setPreferredLevel: vi.fn(),
    resetPreferredLevel: vi.fn(),
    clearError: vi.fn(),
    ...overrides,
  }
}

describe('RiskRecommendationsSection', () => {
  it('renders completed profile, allows tightening preference, blocks higher preference, and navigates to deposit screen', () => {
    const setPreferredLevel = vi.fn().mockResolvedValue(undefined)
    const onSelectPool = vi.fn()
    const completedProfile = {
      status: 'completed' as const,
      userPublicKey: 'GUSER',
      questionnaireVersion: 'v1',
      answers: [],
      calculatedScore: 4,
      calculatedLevel: 'MEDIUM' as const,
      preferredLevel: 'MEDIUM' as const,
      effectiveLevel: 'MEDIUM' as const,
      createdAt: '2026-11-29T06:00:00.000Z',
      updatedAt: '2026-11-29T06:00:00.000Z',
    }

    const model = createModel({
      profile: completedProfile,
      completedProfile,
      recommendations: {
        status: 'ok',
        effectiveLevel: 'MEDIUM',
        items: [
          {
            poolId: 'classic-xlm-usdc',
            protocol: 'classic',
            assetACode: 'XLM',
            assetAIssuer: null,
            assetBCode: 'USDC',
            assetBIssuer: 'GBBD',
            feeBp: 30,
            poolRiskLevel: 'LOW',
            healthScore: 84.5,
            tvlUsd: 1_250_000,
            estimatedApy: 0.0412,
            riskEvaluatedAt: '2026-11-29T06:00:00.000Z',
            reasonCodes: ['WITHIN_RISK_TOLERANCE', 'CLASSIC_DEPOSIT_SUPPORTED', 'HIGH_HEALTH_SCORE'],
            depositSupported: true,
          },
          {
            poolId: 'aqua-xlm-usdc',
            protocol: 'aquarius',
            assetACode: 'AQUA',
            assetAIssuer: null,
            assetBCode: 'XLM',
            assetBIssuer: null,
            feeBp: 30,
            poolRiskLevel: 'MEDIUM',
            healthScore: 76,
            tvlUsd: 420_000,
            estimatedApy: 0.085,
            riskEvaluatedAt: '2026-11-29T06:00:00.000Z',
            reasonCodes: ['WITHIN_RISK_TOLERANCE', 'SOROBAN_DEPOSIT_SUPPORTED'],
            depositSupported: true,
          },
        ],
        page: 1,
        limit: 6,
        total: 2,
        totalPages: 1,
      },
      recommendedPoolIds: new Set(['classic-xlm-usdc', 'aqua-xlm-usdc']),
      setPreferredLevel,
    })

    render(
      <RiskRecommendationsSection
        connected={true}
        model={model}
        onConnectWallet={vi.fn()}
        onOpenQuiz={vi.fn()}
        onSelectPool={onSelectPool}
      />,
    )

    // APY ratio 0.0412 renders as 4.12%
    expect(screen.getByText('4.12%')).toBeInTheDocument()
    expect(screen.getByText('XLM / USDC')).toBeInTheDocument()
    expect(screen.getByText('85/100')).toBeInTheDocument()
    expect(screen.getByText('AQUA / XLM')).toBeInTheDocument()
    expect(screen.getByText('Aquarius')).toBeInTheDocument()
    expect(screen.getByText('Soroban deposit ready')).toBeInTheDocument()

    // Conservative (LOW) is allowed when calculatedLevel is MEDIUM
    const conservativeBtn = screen.getByRole('button', { name: 'Conservative' })
    const aggressiveBtn = screen.getByRole('button', { name: 'Aggressive' })
    expect(conservativeBtn).toBeEnabled()
    expect(aggressiveBtn).toBeDisabled()

    fireEvent.click(conservativeBtn)
    expect(setPreferredLevel).toHaveBeenCalledWith('LOW')

    // Clicking Deposit into Pool navigates directly to the pool
    fireEvent.click(screen.getAllByRole('button', { name: /Deposit into Pool/i })[0])
    expect(onSelectPool).toHaveBeenCalledWith('classic-xlm-usdc')
  })
})

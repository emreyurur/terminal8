import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  fetchMyRiskProfile,
  fetchRiskQuestionnaire,
  fetchRiskRecommendations,
  isPreferredLevelAllowed,
  reasonCodeLabel,
  RiskProfileAuthError,
  StaleQuestionnaireError,
  submitRiskProfile,
  updateRiskPreferences,
} from './riskProfileApi'

function mockResponse(body: unknown, status = 200): Response {
  const text = body === undefined ? '' : JSON.stringify(body)
  return {
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn().mockResolvedValue(body),
    text: vi.fn().mockResolvedValue(text),
  } as unknown as Response
}

describe('riskProfileApi', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    localStorage.setItem('terminal8_jwt_token', 'jwt-token')
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    localStorage.clear()
    vi.unstubAllGlobals()
  })

  it('fetches the public risk questionnaire without requiring auth', async () => {
    localStorage.clear()
    fetchMock.mockResolvedValueOnce(
      mockResponse({
        version: 'v1',
        questions: [{ id: 'holding_horizon', prompt: 'Horizon?', options: [] }],
      }),
    )

    const result = await fetchRiskQuestionnaire()
    expect(result.version).toBe('v1')
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/v1\/risk-profile\/questionnaire$/)
  })

  it('throws RiskProfileAuthError when JWT is missing or rejected with 401', async () => {
    localStorage.clear()
    await expect(fetchMyRiskProfile()).rejects.toBeInstanceOf(RiskProfileAuthError)

    localStorage.setItem('terminal8_jwt_token', 'expired-token')
    fetchMock.mockResolvedValueOnce(mockResponse({ message: 'Unauthorized' }, 401))
    await expect(fetchMyRiskProfile()).rejects.toBeInstanceOf(RiskProfileAuthError)
    expect(localStorage.getItem('terminal8_jwt_token')).toBeNull()
  })

  it('submits answers to PUT /api/v1/risk-profile/me and surfaces stale version errors', async () => {
    fetchMock.mockResolvedValueOnce(
      mockResponse(
        {
          statusCode: 400,
          message: 'Questionnaire outdated',
          code: 'STALE_QUESTIONNAIRE_VERSION',
          currentVersion: 'v2',
        },
        400,
      ),
    )

    await expect(
      submitRiskProfile('v1', [{ questionId: 'holding_horizon', optionId: 'horizon_medium' }]),
    ).rejects.toBeInstanceOf(StaleQuestionnaireError)
  })

  it('updates risk preferences via PATCH /api/v1/risk-profile/me/preferences', async () => {
    fetchMock.mockResolvedValueOnce(
      mockResponse({
        status: 'completed',
        userPublicKey: 'GUSER',
        questionnaireVersion: 'v1',
        answers: [],
        calculatedScore: 4,
        calculatedLevel: 'MEDIUM',
        preferredLevel: 'LOW',
        effectiveLevel: 'LOW',
        createdAt: '2026-11-29T00:00:00.000Z',
        updatedAt: '2026-11-29T00:01:00.000Z',
      }),
    )

    const updated = await updateRiskPreferences({ preferredLevel: 'LOW' })
    expect(updated.effectiveLevel).toBe('LOW')
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'PATCH' })
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ preferredLevel: 'LOW' })
  })

  it('requests paginated recommendations from GET /api/v1/risk-profile/me/recommendations', async () => {
    fetchMock.mockResolvedValueOnce(
      mockResponse({
        status: 'ok',
        effectiveLevel: 'MEDIUM',
        items: [],
        page: 2,
        limit: 6,
        total: 0,
        totalPages: 0,
      }),
    )

    const recs = await fetchRiskRecommendations(2, 6)
    expect(recs.status).toBe('ok')
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/v1\/risk-profile\/me\/recommendations\?page=2&limit=6$/)
  })

  it('enforces preference tightening rules and maps reason codes cleanly', () => {
    expect(isPreferredLevelAllowed('MEDIUM', 'LOW')).toBe(true)
    expect(isPreferredLevelAllowed('MEDIUM', 'MEDIUM')).toBe(true)
    expect(isPreferredLevelAllowed('MEDIUM', 'HIGH')).toBe(false)
    expect(isPreferredLevelAllowed('HIGH', 'LOW')).toBe(true)
    expect(reasonCodeLabel('WITHIN_RISK_TOLERANCE')).toBe('Matches risk tolerance')
    expect(reasonCodeLabel('CLASSIC_DEPOSIT_SUPPORTED')).toBe('Deposit ready')
    expect(reasonCodeLabel('SOROBAN_DEPOSIT_SUPPORTED')).toBe('Soroban deposit ready')
  })
})

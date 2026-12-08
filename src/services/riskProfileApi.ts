import { API_BASE, clearStoredJwtToken, getStoredJwtToken } from './terminal8Api'
import type { PoolProtocol, RiskLevel, RiskProfile } from '../types/stellar'

export interface QuestionnaireOption {
  id: string
  label: string
  score: 0 | 1 | 2
}

export interface QuestionnaireQuestion {
  id: string
  prompt: string
  options: QuestionnaireOption[]
}

export interface QuestionnaireDefinition {
  version: string
  questions: QuestionnaireQuestion[]
}

export interface SubmittedAnswer {
  questionId: string
  optionId: string
}

export interface RiskProfileCompleted {
  status: 'completed'
  userPublicKey: string
  questionnaireVersion: string
  answers: SubmittedAnswer[]
  calculatedScore: number
  calculatedLevel: RiskLevel
  preferredLevel: RiskLevel
  effectiveLevel: RiskLevel
  createdAt: string
  updatedAt: string
}

export interface RiskProfileNotStarted {
  status: 'not_started'
  userPublicKey: string
  currentQuestionnaireVersion: string
}

export type RiskProfileStateResponse = RiskProfileCompleted | RiskProfileNotStarted

export interface PatchRiskPreferencesInput {
  preferredLevel?: RiskLevel
  resetToCalculated?: boolean
}

export interface RecommendedPoolItem {
  poolId: string
  protocol: PoolProtocol | string
  assetACode: string
  assetAIssuer: string | null
  assetBCode: string
  assetBIssuer: string | null
  feeBp: number
  poolRiskLevel: RiskLevel
  healthScore: number
  tvlUsd: number | null
  /** Ratio returned by backend (e.g. 0.0412 = 4.12%). */
  estimatedApy: number | null
  riskEvaluatedAt: string
  reasonCodes: string[]
  depositSupported: boolean
}

export interface RecommendationsResponse {
  status: 'ok' | 'profile_required' | 'no_eligible_pools'
  effectiveLevel: RiskLevel | null
  items: RecommendedPoolItem[]
  page: number
  limit: number
  total: number
  totalPages: number
}

export const RISK_LEVEL_RANK: Record<RiskLevel, number> = {
  LOW: 0,
  MEDIUM: 1,
  HIGH: 2,
}

export function isPreferredLevelAllowed(calculatedLevel: RiskLevel, preferredLevel: RiskLevel): boolean {
  return RISK_LEVEL_RANK[preferredLevel] <= RISK_LEVEL_RANK[calculatedLevel]
}

export function riskLevelToProfile(level?: RiskLevel | string | null): RiskProfile {
  const normalized = String(level ?? '').toUpperCase()
  if (normalized === 'LOW') return 'Conservative'
  if (normalized === 'HIGH') return 'Aggressive'
  return 'Moderate'
}

export function riskLevelLabel(level: RiskLevel): string {
  if (level === 'LOW') return 'Conservative'
  if (level === 'MEDIUM') return 'Balanced'
  return 'Aggressive'
}

export function reasonCodeLabel(code: string): string {
  switch (code) {
    case 'WITHIN_RISK_TOLERANCE':
      return 'Matches risk tolerance'
    case 'CLASSIC_DEPOSIT_SUPPORTED':
      return 'Deposit ready'
    case 'SOROBAN_DEPOSIT_SUPPORTED':
      return 'Soroban deposit ready'
    case 'HIGH_HEALTH_SCORE':
      return 'High health score'
    case 'POSITIVE_YIELD':
      return 'Active yield'
    case 'APY_UNAVAILABLE':
      return 'APY syncing'
    default:
      return code.replace(/_/g, ' ').toLowerCase()
  }
}

export class RiskProfileAuthError extends Error {
  constructor() {
    super('Sign in with your wallet to access your risk profile.')
    this.name = 'RiskProfileAuthError'
  }
}

export class StaleQuestionnaireError extends Error {
  readonly currentVersion?: string

  constructor(message: string, currentVersion?: string) {
    super(message)
    this.name = 'StaleQuestionnaireError'
    this.currentVersion = currentVersion
  }
}

function parseErrorPayload(text: string): { message?: string | string[]; code?: string; currentVersion?: string } {
  try {
    return JSON.parse(text) as { message?: string | string[]; code?: string; currentVersion?: string }
  } catch {
    return {}
  }
}

async function authenticatedRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const jwt = getStoredJwtToken()
  if (!jwt) throw new RiskProfileAuthError()

  const res = await fetch(`${API_BASE}api/v1/risk-profile${path}`, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      Authorization: `Bearer ${jwt}`,
      ...init.headers,
    },
  })

  if (res.status === 401) {
    if (getStoredJwtToken() === jwt) clearStoredJwtToken()
    throw new RiskProfileAuthError()
  }

  const text = await res.text()
  if (!res.ok) {
    const body = parseErrorPayload(text)
    const message = Array.isArray(body.message)
      ? body.message.join(', ')
      : body.message || text || `Request failed (${res.status})`
    if (body.code === 'STALE_QUESTIONNAIRE_VERSION') {
      throw new StaleQuestionnaireError(message, body.currentVersion)
    }
    throw new Error(message)
  }

  return (text ? JSON.parse(text) : undefined) as T
}

/**
 * Public endpoint: returns the active risk questionnaire version and questions.
 */
export async function fetchRiskQuestionnaire(signal?: AbortSignal): Promise<QuestionnaireDefinition> {
  const res = await fetch(`${API_BASE}api/v1/risk-profile/questionnaire`, {
    headers: { Accept: 'application/json' },
    signal,
  })
  if (!res.ok) {
    throw new Error(`Failed to fetch risk questionnaire (${res.status})`)
  }
  return res.json() as Promise<QuestionnaireDefinition>
}

/**
 * Authenticated endpoint: returns the user's saved risk profile or `{ status: 'not_started' }`.
 */
export async function fetchMyRiskProfile(signal?: AbortSignal): Promise<RiskProfileStateResponse> {
  return authenticatedRequest<RiskProfileStateResponse>('/me', { method: 'GET', signal })
}

/**
 * Authenticated endpoint: submits questionnaire answers and saves the server-scored risk profile.
 */
export async function submitRiskProfile(
  questionnaireVersion: string,
  answers: SubmittedAnswer[],
): Promise<RiskProfileCompleted> {
  return authenticatedRequest<RiskProfileCompleted>('/me', {
    method: 'PUT',
    body: JSON.stringify({ questionnaireVersion, answers }),
  })
}

/**
 * Authenticated endpoint: tightens preferred risk level (<= calculatedLevel) or resets it to calculatedLevel.
 */
export async function updateRiskPreferences(input: PatchRiskPreferencesInput): Promise<RiskProfileCompleted> {
  return authenticatedRequest<RiskProfileCompleted>('/me/preferences', {
    method: 'PATCH',
    body: JSON.stringify(input),
  })
}

/**
 * Authenticated endpoint: fetches paginated deposit-supported pool recommendations
 * across Classic, Aquarius, and Soroswap.
 */
export async function fetchRiskRecommendations(
  page = 1,
  limit = 10,
  signal?: AbortSignal,
): Promise<RecommendationsResponse> {
  const params = new URLSearchParams({
    page: String(page),
    limit: String(limit),
  })
  return authenticatedRequest<RecommendationsResponse>(`/me/recommendations?${params.toString()}`, {
    method: 'GET',
    signal,
  })
}

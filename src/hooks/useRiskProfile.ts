import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  fetchMyRiskProfile,
  fetchRiskQuestionnaire,
  fetchRiskRecommendations,
  RiskProfileAuthError,
  StaleQuestionnaireError,
  submitRiskProfile,
  updateRiskPreferences,
  type QuestionnaireDefinition,
  type RecommendationsResponse,
  type RiskProfileCompleted,
  type RiskProfileStateResponse,
  type SubmittedAnswer,
} from '../services/riskProfileApi'
import { AUTH_CHANGED_EVENT, getStoredJwtToken, loginWithFreighterFlow } from '../services/terminal8Api'
import { signWithConnectedWallet } from '../services/walletSigner'
import type { RiskLevel } from '../types/stellar'

const DEFAULT_RECOMMENDATIONS_LIMIT = 6

export interface RiskProfileModel {
  questionnaire: QuestionnaireDefinition | null
  questionnaireLoading: boolean
  questionnaireError: string | null
  profile: RiskProfileStateResponse | null
  completedProfile: RiskProfileCompleted | null
  recommendations: RecommendationsResponse | null
  recommendedPoolIds: Set<string>
  signedIn: boolean
  loading: boolean
  submitting: boolean
  updatingPreference: boolean
  error: string | null
  page: number
  setPage: (page: number) => void
  signIn: () => Promise<boolean>
  refresh: () => Promise<void>
  reloadQuestionnaire: () => Promise<QuestionnaireDefinition | null>
  submitAssessment: (answers: SubmittedAnswer[]) => Promise<RiskProfileCompleted>
  setPreferredLevel: (level: RiskLevel) => Promise<RiskProfileCompleted>
  resetPreferredLevel: () => Promise<RiskProfileCompleted>
  clearError: () => void
}

export function useRiskProfile(publicKey: string | null): RiskProfileModel {
  const [questionnaire, setQuestionnaire] = useState<QuestionnaireDefinition | null>(null)
  const [questionnaireLoading, setQuestionnaireLoading] = useState(true)
  const [questionnaireError, setQuestionnaireError] = useState<string | null>(null)

  const [profile, setProfile] = useState<RiskProfileStateResponse | null>(null)
  const [recommendations, setRecommendations] = useState<RecommendationsResponse | null>(null)
  const [signedIn, setSignedIn] = useState<boolean>(() => Boolean(publicKey && getStoredJwtToken(publicKey)))
  const [loading, setLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [updatingPreference, setUpdatingPreference] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const generationRef = useRef(0)

  const reloadQuestionnaire = useCallback(async (): Promise<QuestionnaireDefinition | null> => {
    setQuestionnaireLoading(true)
    setQuestionnaireError(null)
    try {
      const def = await fetchRiskQuestionnaire()
      setQuestionnaire(def)
      return def
    } catch (err) {
      setQuestionnaireError(err instanceof Error ? err.message : 'Unable to load risk assessment')
      return null
    } finally {
      setQuestionnaireLoading(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    fetchRiskQuestionnaire(controller.signal)
      .then((def) => {
        if (controller.signal.aborted) return
        setQuestionnaire(def)
        setQuestionnaireError(null)
      })
      .catch((err) => {
        if (controller.signal.aborted) return
        setQuestionnaireError(err instanceof Error ? err.message : 'Unable to load risk assessment')
      })
      .finally(() => {
        if (!controller.signal.aborted) setQuestionnaireLoading(false)
      })
    return () => controller.abort()
  }, [])

  const loadAuthenticatedState = useCallback(async (targetPage = page) => {
    const generation = ++generationRef.current
    if (!publicKey) {
      setSignedIn(false)
      setProfile(null)
      setRecommendations(null)
      setLoading(false)
      setError(null)
      return
    }

    if (!getStoredJwtToken(publicKey)) {
      setSignedIn(false)
      setProfile(null)
      setRecommendations(null)
      setLoading(false)
      return
    }

    setLoading(true)
    setError(null)
    try {
      const profileRes = await fetchMyRiskProfile()
      if (generation !== generationRef.current) return

      setSignedIn(true)
      setProfile(profileRes)

      if (profileRes.status === 'completed') {
        const recs = await fetchRiskRecommendations(targetPage, DEFAULT_RECOMMENDATIONS_LIMIT)
        if (generation !== generationRef.current) return
        setRecommendations(recs)
      } else {
        setRecommendations({
          status: 'profile_required',
          effectiveLevel: null,
          items: [],
          page: 1,
          limit: DEFAULT_RECOMMENDATIONS_LIMIT,
          total: 0,
          totalPages: 0,
        })
      }
    } catch (err) {
      if (generation !== generationRef.current) return
      if (err instanceof RiskProfileAuthError) {
        setSignedIn(false)
        setProfile(null)
        setRecommendations(null)
        setError(null)
      } else {
        setError(err instanceof Error ? err.message : 'Unable to load risk profile')
      }
    } finally {
      if (generation === generationRef.current) {
        setLoading(false)
      }
    }
  }, [publicKey, page])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAuthenticatedState(page)
    }, 0)
    const handleAuthChanged = () => {
      void loadAuthenticatedState(page)
    }
    window.addEventListener(AUTH_CHANGED_EVENT, handleAuthChanged)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener(AUTH_CHANGED_EVENT, handleAuthChanged)
    }
  }, [loadAuthenticatedState, page])

  const signIn = useCallback(async (): Promise<boolean> => {
    if (!publicKey) {
      setError('Connect a Stellar Testnet wallet first.')
      return false
    }
    setError(null)
    try {
      await loginWithFreighterFlow(publicKey, signWithConnectedWallet)
      setSignedIn(true)
      await loadAuthenticatedState(1)
      return true
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Wallet authentication cancelled or failed.')
      return false
    }
  }, [publicKey, loadAuthenticatedState])

  const ensureSignedIn = useCallback(async () => {
    if (getStoredJwtToken(publicKey)) return
    const ok = await signIn()
    if (!ok) {
      throw new RiskProfileAuthError()
    }
  }, [publicKey, signIn])

  const submitAssessment = useCallback(async (answers: SubmittedAnswer[]): Promise<RiskProfileCompleted> => {
    setSubmitting(true)
    setError(null)
    try {
      await ensureSignedIn()
      const activeQuestionnaire = questionnaire ?? (await reloadQuestionnaire())
      if (!activeQuestionnaire) {
        throw new Error('Risk assessment questions could not be loaded.')
      }

      let saved: RiskProfileCompleted
      try {
        saved = await submitRiskProfile(activeQuestionnaire.version, answers)
      } catch (err) {
        if (err instanceof RiskProfileAuthError) {
          const ok = await signIn()
          if (!ok) throw err
          saved = await submitRiskProfile(activeQuestionnaire.version, answers)
        } else if (err instanceof StaleQuestionnaireError) {
          await reloadQuestionnaire()
          throw new Error('The risk assessment was updated. Please review the latest questions and submit again.', {
            cause: err,
          })
        } else {
          throw err
        }
      }

      setSignedIn(true)
      setProfile(saved)
      setPage(1)
      const recs = await fetchRiskRecommendations(1, DEFAULT_RECOMMENDATIONS_LIMIT)
      setRecommendations(recs)
      return saved
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not save risk profile'
      setError(msg)
      throw err
    } finally {
      setSubmitting(false)
    }
  }, [ensureSignedIn, questionnaire, reloadQuestionnaire, signIn])

  const setPreferredLevel = useCallback(async (level: RiskLevel): Promise<RiskProfileCompleted> => {
    setUpdatingPreference(true)
    setError(null)
    try {
      await ensureSignedIn()
      const updated = await updateRiskPreferences({ preferredLevel: level })
      setProfile(updated)
      setPage(1)
      const recs = await fetchRiskRecommendations(1, DEFAULT_RECOMMENDATIONS_LIMIT)
      setRecommendations(recs)
      return updated
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not update risk preference'
      setError(msg)
      throw err
    } finally {
      setUpdatingPreference(false)
    }
  }, [ensureSignedIn])

  const resetPreferredLevel = useCallback(async (): Promise<RiskProfileCompleted> => {
    setUpdatingPreference(true)
    setError(null)
    try {
      await ensureSignedIn()
      const updated = await updateRiskPreferences({ resetToCalculated: true })
      setProfile(updated)
      setPage(1)
      const recs = await fetchRiskRecommendations(1, DEFAULT_RECOMMENDATIONS_LIMIT)
      setRecommendations(recs)
      return updated
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not reset risk preference'
      setError(msg)
      throw err
    } finally {
      setUpdatingPreference(false)
    }
  }, [ensureSignedIn])

  const completedProfile = profile?.status === 'completed' ? profile : null

  const recommendedPoolIds = useMemo(
    () => new Set((recommendations?.items ?? []).map((item) => item.poolId)),
    [recommendations],
  )

  return {
    questionnaire,
    questionnaireLoading,
    questionnaireError,
    profile,
    completedProfile,
    recommendations,
    recommendedPoolIds,
    signedIn,
    loading,
    submitting,
    updatingPreference,
    error,
    page,
    setPage,
    signIn,
    refresh: () => loadAuthenticatedState(page),
    reloadQuestionnaire,
    submitAssessment,
    setPreferredLevel,
    resetPreferredLevel,
    clearError: () => setError(null),
  }
}

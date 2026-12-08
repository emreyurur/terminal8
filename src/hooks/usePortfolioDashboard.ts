import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AUTH_CHANGED_EVENT,
  fetchLendingDashboard,
  fetchUserPortfolio,
  getStoredJwtToken,
  loginWithFreighterFlow,
  Terminal8ApiError,
  type LendingDashboardResponse,
  type PortfolioPositionsResponse,
} from '../services/terminal8Api'
import { signWithConnectedWallet } from '../services/walletSigner'

export interface PortfolioCombinedData {
  lendingDashboard: LendingDashboardResponse
  portfolio: PortfolioPositionsResponse
}

export type PortfolioDashboardState =
  | { status: 'idle' }
  | { status: 'auth_required' }
  | { status: 'loading' }
  | { status: 'success'; data: PortfolioCombinedData }
  | { status: 'error'; message?: string }

function isAuthFailure(err: unknown): boolean {
  if (err instanceof Terminal8ApiError) return err.statusCode === 401
  if (err instanceof Error) return err.message.includes('(401)') || err.message.includes('Unauthorized')
  return false
}

export function usePortfolioDashboard(publicKey: string | null) {
  const [state, setState] = useState<PortfolioDashboardState>({ status: 'idle' })
  const [signingIn, setSigningIn] = useState(false)
  const [signInError, setSignInError] = useState<string | null>(null)
  const requestVersion = useRef(0)

  const refresh = useCallback(async (silent = false) => {
    const version = ++requestVersion.current
    if (!publicKey) {
      setState({ status: 'idle' })
      return
    }

    const jwt = getStoredJwtToken(publicKey)
    if (!jwt) {
      setState({ status: 'auth_required' })
      return
    }

    if (!silent) setState({ status: 'loading' })
    try {
      const [portfolio, lendingDashboard] = await Promise.all([
        fetchUserPortfolio(publicKey),
        fetchLendingDashboard(publicKey).catch(() => ({}) as LendingDashboardResponse),
      ])
      if (version === requestVersion.current) {
        setState({
          status: 'success',
          data: { lendingDashboard, portfolio },
        })
      }
    } catch (err) {
      if (version !== requestVersion.current) return
      if (isAuthFailure(err)) {
        setState({ status: 'auth_required' })
        return
      }
      if (!silent) {
        setState({
          status: 'error',
          message: err instanceof Error ? err.message : 'Failed to load portfolio metrics',
        })
      }
    }
  }, [publicKey])

  const signIn = useCallback(async (): Promise<boolean> => {
    if (!publicKey || signingIn) return false
    setSigningIn(true)
    setSignInError(null)
    try {
      await loginWithFreighterFlow(publicKey, signWithConnectedWallet)
      await refresh(false)
      return true
    } catch (err) {
      setSignInError(err instanceof Error ? err.message : 'Wallet sign-in failed.')
      return false
    } finally {
      setSigningIn(false)
    }
  }, [publicKey, refresh, signingIn])

  useEffect(() => {
    queueMicrotask(() => {
      void refresh()
    })
    return () => {
      requestVersion.current += 1
    }
  }, [refresh])

  // Re-fetch immediately whenever JWT auth changes anywhere in the app (Risk Profile, Alerts, Transactions, etc.)
  useEffect(() => {
    if (!publicKey) return
    const handleAuthChanged = () => {
      setSignInError(null)
      void refresh(false)
    }
    window.addEventListener(AUTH_CHANGED_EVENT, handleAuthChanged)
    return () => {
      window.removeEventListener(AUTH_CHANGED_EVENT, handleAuthChanged)
    }
  }, [publicKey, refresh])

  return {
    state,
    refresh,
    signIn,
    signingIn,
    signInError,
  }
}

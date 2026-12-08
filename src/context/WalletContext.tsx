import { StellarWalletsKit, Networks } from '@creit.tech/stellar-wallets-kit'
import { FreighterModule } from '@creit.tech/stellar-wallets-kit/modules/freighter'
import { xBullModule } from '@creit.tech/stellar-wallets-kit/modules/xbull'
import { LobstrModule } from '@creit.tech/stellar-wallets-kit/modules/lobstr'
import { AlbedoModule } from '@creit.tech/stellar-wallets-kit/modules/albedo'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { WalletStatus } from '../types/stellar'
import { WalletContext } from './walletContextValue'
import { classifyWalletError, isWalletCancellationError } from '../lib/walletErrors'
import {
  clearStoredJwtToken,
  getStoredJwtOwner,
  getStoredJwtToken,
  loginWithFreighterFlow,
} from '../services/terminal8Api'
import { signWithConnectedWallet } from '../services/walletSigner'

export type { WalletErrorType } from '../lib/walletErrors'

// ─── Kit initialisation (once per page load) ──────────────────────────────────

const varialModule = new FreighterModule()
varialModule.productName = 'Varial'
varialModule.productUrl = 'https://varialwallet.com'

StellarWalletsKit.init({
  modules: [
    varialModule,
    new xBullModule(),
    new LobstrModule(),
    new AlbedoModule(),
  ],
  network: Networks.TESTNET,
})

const WALLET_SESSION_STORAGE_KEY = 'terminal8_wallet_session'

interface StoredWalletSession {
  publicKey: string
  network: string | null
  networkPassphrase: string | null
  sorobanRpcUrl: string | null
  networkUrl: string | null
}

function loadStoredWalletSession(): StoredWalletSession | null {
  try {
    const raw = localStorage.getItem(WALLET_SESSION_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as StoredWalletSession
      const isTestnet = parsed?.networkPassphrase?.toLowerCase().includes('test') === true
      if (parsed && isTestnet && typeof parsed.publicKey === 'string' && parsed.publicKey.startsWith('G') && parsed.publicKey.length === 56) {
        return parsed
      }
    }
  } catch {
    /* ignore */
  }
  return null
}

function saveWalletSession(session: StoredWalletSession | null) {
  try {
    if (!session) {
      localStorage.removeItem(WALLET_SESSION_STORAGE_KEY)
    } else {
      localStorage.setItem(WALLET_SESSION_STORAGE_KEY, JSON.stringify(session))
    }
  } catch {
    /* ignore */
  }
}

// ─── Provider ─────────────────────────────────────────────────────────────────

export function WalletProvider({ children }: { children: ReactNode }) {
  const initialSession = useMemo(() => loadStoredWalletSession(), [])
  const [status, setStatus] = useState<WalletStatus>(() => (initialSession ? 'CONNECTED' : 'DISCONNECTED'))
  const [publicKey, setPublicKey] = useState<string | null>(() => (initialSession ? initialSession.publicKey : null))
  const [network, setNetwork] = useState<string | null>(() => (initialSession ? initialSession.network : null))
  const [networkPassphrase, setNetworkPassphrase] = useState<string | null>(() => (initialSession ? initialSession.networkPassphrase : null))
  const [sorobanRpcUrl, setSorobanRpcUrl] = useState<string | null>(() => (initialSession ? initialSession.sorobanRpcUrl : null))
  const [networkUrl, setNetworkUrl] = useState<string | null>(() => (initialSession ? initialSession.networkUrl : null))
  const [error, setError] = useState<string | null>(null)
  const [errorType, setErrorType] = useState<ReturnType<typeof classifyWalletError>['type'] | null>(null)

  const connect = useCallback(async () => {
    setStatus('CONNECTING')
    setError(null)
    setErrorType(null)

    try {
      const { address } = await StellarWalletsKit.authModal()

      const networkInfo = await StellarWalletsKit.getNetwork()
      const passphrase = networkInfo.networkPassphrase

      const isTestnet = passphrase.toLowerCase().includes('test')
      if (!isTestnet) {
        await StellarWalletsKit.disconnect()
        clearStoredJwtToken()
        throw new Error('Terminal8 supports Stellar Testnet only. Switch your wallet network to Testnet and reconnect.')
      }

      // Never reuse a JWT minted for a different wallet account.
      const previousOwner = getStoredJwtOwner()
      if ((publicKey && publicKey !== address) || (previousOwner && previousOwner !== address)) {
        clearStoredJwtToken()
      }

      // Authenticate immediately as part of connecting the wallet so Portfolio,
      // Risk Profile, and Alerts load in a single flow without extra Sign In clicks.
      if (!getStoredJwtToken(address)) {
        try {
          await loginWithFreighterFlow(address, signWithConnectedWallet)
        } catch (authErr) {
          // If the user declines the auth signature or the API is temporarily unreachable,
          // keep the wallet connected so they can still browse and sign in later.
          console.warn('Initial wallet sign-in skipped:', authErr)
        }
      }

      const resolvedNetworkUrl = import.meta.env.VITE_HORIZON_TESTNET_URL || 'https://horizon-testnet.stellar.org'
      const resolvedSorobanUrl = import.meta.env.VITE_SOROBAN_TESTNET_URL || 'https://soroban-testnet.stellar.org'
      const resolvedNetwork = 'TESTNET'

      setPublicKey(address)
      setNetwork(resolvedNetwork)
      setNetworkPassphrase(passphrase)
      setSorobanRpcUrl(resolvedSorobanUrl)
      setNetworkUrl(resolvedNetworkUrl)
      setStatus('CONNECTED')

      saveWalletSession({
        publicKey: address,
        network: resolvedNetwork,
        networkPassphrase: passphrase,
        sorobanRpcUrl: resolvedSorobanUrl,
        networkUrl: resolvedNetworkUrl,
      })
    } catch (reason) {
      if (isWalletCancellationError(reason)) {
        setStatus(publicKey ? 'CONNECTED' : 'DISCONNECTED')
        setError(null)
        setErrorType(null)
        return
      }

      const { type, message } = classifyWalletError(reason)
      setPublicKey(null)
      setNetwork(null)
      setNetworkPassphrase(null)
      setSorobanRpcUrl(null)
      setNetworkUrl(null)
      setStatus('ERROR')
      setError(message)
      setErrorType(type)
    }
  }, [publicKey])

  const reset = useCallback(async () => {
    try {
      await StellarWalletsKit.disconnect()
    } catch {
      // ignore disconnect errors
    }
    clearStoredJwtToken()
    setStatus('DISCONNECTED')
    setPublicKey(null)
    setNetwork(null)
    setNetworkPassphrase(null)
    setSorobanRpcUrl(null)
    setNetworkUrl(null)
    setError(null)
    setErrorType(null)
    saveWalletSession(null)
  }, [])

  useEffect(() => {
    const unsub = StellarWalletsKit.on('DISCONNECT' as never, () => {
      clearStoredJwtToken()
      setStatus('DISCONNECTED')
      setPublicKey(null)
      setNetwork(null)
      setNetworkPassphrase(null)
      setSorobanRpcUrl(null)
      setNetworkUrl(null)
      setError(null)
      setErrorType(null)
      saveWalletSession(null)
    })
    return unsub
  }, [])

  const value = useMemo(
    () => ({
      status,
      publicKey,
      network,
      networkPassphrase,
      sorobanRpcUrl,
      networkUrl,
      error,
      errorType,
      connect,
      reset,
    }),
    [
      connect,
      error,
      errorType,
      network,
      networkPassphrase,
      networkUrl,
      publicKey,
      reset,
      sorobanRpcUrl,
      status,
    ],
  )

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>
}

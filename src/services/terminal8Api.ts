const rawApiBase = import.meta.env.VITE_API_BASE_URL || 'https://batuhantekin.icu/stellar/'
export const API_BASE = rawApiBase.endsWith('/') ? rawApiBase : `${rawApiBase}/`
export const HORIZON_URL = import.meta.env.VITE_HORIZON_TESTNET_URL || 'https://horizon-testnet.stellar.org'
export const TESTNET_NETWORK_PASSPHRASE = 'Test SDF Network ; September 2015'

export function assertTestnetPassphrase(networkPassphrase: string): void {
  if (networkPassphrase !== TESTNET_NETWORK_PASSPHRASE) {
    throw new Error('Terminal8 rejected a non-Testnet transaction.')
  }
}

const JWT_STORAGE_KEY = 'terminal8_jwt_token'
const JWT_OWNER_STORAGE_KEY = 'terminal8_jwt_owner'
const ALERT_SESSION_STORAGE_KEY = 'terminal8_alert_session'
export const AUTH_CHANGED_EVENT = 'terminal8:auth-changed'

function emitAuthChanged(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new Event(AUTH_CHANGED_EVENT))
  }
}

export function getStoredJwtOwner(): string | null {
  try {
    return localStorage.getItem(JWT_OWNER_STORAGE_KEY)
  } catch {
    return null
  }
}

/**
 * Retrieves stored JWT access token from localStorage.
 * When expectedPublicKey is provided, rejects and clears any token minted for a different wallet.
 */
export function getStoredJwtToken(expectedPublicKey?: string | null): string | null {
  try {
    const token = localStorage.getItem(JWT_STORAGE_KEY)
    if (!token) return null
    if (expectedPublicKey) {
      const owner = localStorage.getItem(JWT_OWNER_STORAGE_KEY)
      if (owner && owner !== expectedPublicKey) {
        clearStoredJwtToken()
        return null
      }
    }
    return token
  } catch {
    return null
  }
}

/**
 * Persists JWT access token in localStorage and binds it to the authenticated wallet public key.
 */
export function setStoredJwtToken(token: string, ownerPublicKey?: string | null): void {
  try {
    localStorage.setItem(JWT_STORAGE_KEY, token)
    if (ownerPublicKey) {
      localStorage.setItem(JWT_OWNER_STORAGE_KEY, ownerPublicKey)
    }
    emitAuthChanged()
  } catch {
    // ignore storage errors
  }
}

/**
 * Clears stored JWT access token, wallet binding, and alert session scope.
 */
export function clearStoredJwtToken(): void {
  try {
    localStorage.removeItem(JWT_STORAGE_KEY)
    localStorage.removeItem(JWT_OWNER_STORAGE_KEY)
    sessionStorage.removeItem(ALERT_SESSION_STORAGE_KEY)
    emitAuthChanged()
  } catch {
    // ignore storage errors
  }
}

export interface AuthChallengeResponse {
  transaction: string
  networkPassphrase: string
}

export interface AuthVerifyResponse {
  accessToken: string
}

export type TransactionSubmissionMethod = 'horizon' | 'rpc'
export type PreparedTransactionLifecycleStatus = 'pending' | 'success' | 'failed'
export type TransactionExecutionStage = 'authenticating' | 'building' | 'signing' | 'submitting' | 'confirming'

export interface ApiErrorPayload {
  statusCode?: number
  message?: string | string[]
  code?: string
  retryable?: boolean
  hash?: string
  preparationId?: string
}

export class Terminal8ApiError extends Error {
  readonly statusCode: number
  readonly code?: string
  readonly retryable?: boolean
  readonly hash?: string
  readonly preparationId?: string

  constructor(message: string, statusCode: number, payload: ApiErrorPayload = {}) {
    super(message)
    this.name = 'Terminal8ApiError'
    this.statusCode = statusCode
    this.code = payload.code
    this.retryable = payload.retryable
    this.hash = payload.hash
    this.preparationId = payload.preparationId
  }
}

async function parseApiError(res: Response, fallbackPrefix: string): Promise<Terminal8ApiError> {
  const rawText = await res.text()
  let payload: ApiErrorPayload = {}
  if (rawText) {
    try {
      const parsed = JSON.parse(rawText) as ApiErrorPayload
      if (parsed && typeof parsed === 'object') {
        payload = parsed
      }
    } catch {
      // non-JSON response
    }
  }

  const extractedMessage = Array.isArray(payload.message)
    ? payload.message.join(', ')
    : typeof payload.message === 'string' && payload.message.trim()
      ? payload.message.trim()
      : rawText.trim()

  const finalMessage = extractedMessage
    ? `${fallbackPrefix} (${res.status}): ${extractedMessage}`
    : `${fallbackPrefix} (${res.status})`

  return new Terminal8ApiError(finalMessage, res.status, payload)
}

function isUnauthorizedError(err: unknown): boolean {
  if (err instanceof Terminal8ApiError) return err.statusCode === 401
  if (err instanceof Error) return err.message.includes('(401)') || err.message.includes('Unauthorized')
  return false
}

export interface BuildTransactionParams {
  poolId: string
  action: 'DEPOSIT' | 'WITHDRAW'
  amountA?: number | string
  amountB?: number | string
  shareAmount?: number
  slippageBps?: number
  userAddress?: string
  publicKey?: string
}

export interface BuildTransactionResponse {
  xdr: string
  networkPassphrase: string
  submissionMethod?: TransactionSubmissionMethod
  preparationId?: string
  expiresAt?: string
  estimatedDepositA?: string
  estimatedDepositB?: string
  estimatedShares?: string
  minShares?: string
  resourceFee?: string
  [key: string]: unknown
}

export interface SubmitTransactionParams {
  preparationId: string
  signedXdr: string
}

export interface SubmitTransactionResponse {
  preparationId: string
  hash: string
  status: PreparedTransactionLifecycleStatus
}

export interface TransactionStatusResponse {
  hash: string
  status: PreparedTransactionLifecycleStatus
  protocol: string
  poolId: string
  sourcePoolId: string
  actualDepositA: string | null
  actualDepositB: string | null
  actualShares: string | null
  estimatedDepositA: string
  estimatedDepositB: string
  estimatedShares: string
  failureReason: string | null
  retryable?: boolean
  updatedAt: string
}

export interface ExecuteApiPoolTransactionResult {
  hash: string
  status: 'SUCCESS' | 'PENDING'
  xdr: string
  submissionMethod: TransactionSubmissionMethod
  preparationId?: string
  estimatedDepositA?: string
  estimatedDepositB?: string
  estimatedShares?: string
  actualDepositA?: string | null
  actualDepositB?: string | null
  actualShares?: string | null
  minShares?: string
  resourceFee?: string
}

export interface HorizonSubmitResponse {
  hash?: string
  id?: string
  [key: string]: unknown
}

export interface SyncPortfolioParams {
  poolId: string
  txHash: string
}

/**
 * 1. Requests auth challenge from backend for a given public key
 */
export async function getAuthChallenge(publicKey: string): Promise<AuthChallengeResponse> {
  const url = `${API_BASE}auth/challenge?publicKey=${encodeURIComponent(publicKey)}`
  const res = await fetch(url)
  if (!res.ok) {
    const errorText = await res.text()
    throw new Error(`Failed to fetch challenge (${res.status}): ${errorText}`)
  }
  return res.json()
}

/**
 * 2. Verifies signed XDR and returns JWT access token
 */
export async function verifyAuthChallenge(signedXdr: string, ownerPublicKey?: string): Promise<string> {
  const res = await fetch(`${API_BASE}auth/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ signedXdr }),
  })
  if (!res.ok) {
    const errorText = await res.text()
    throw new Error(`Failed to verify challenge (${res.status}): ${errorText}`)
  }
  const data: AuthVerifyResponse = await res.json()
  if (data.accessToken) {
    setStoredJwtToken(data.accessToken, ownerPublicKey)
  }
  return data.accessToken
}

export type FreighterSignFn = (
  xdr: string,
  opts: { networkPassphrase: string; accountToSign?: string },
) => Promise<string | { signedTxXdr: string }>

export async function signToString(
  signFn: FreighterSignFn,
  xdr: string,
  networkPassphrase: string,
  accountToSign?: string,
): Promise<string> {
  const res = await signFn(xdr, { networkPassphrase, accountToSign })
  const signed = typeof res === 'string' ? res : res.signedTxXdr
  if (!signed) {
    const reason = (res as { error?: { message?: string } | string }).error
    const detail = typeof reason === 'string' ? reason : reason?.message
    throw new Error(`Wallet did not sign the transaction${detail ? `: ${detail}` : ' (rejected or site not authorized)'}`)
  }
  return signed
}

type BuildTransactionDto = {
  poolId: string
  action: 'DEPOSIT' | 'WITHDRAW'
  amountA?: number | string
  amountB?: number | string
  shareAmount?: number
  slippageBps?: number
}

function normalizePositiveAmount(value: number | string | undefined): number | string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed ? trimmed : undefined
  }
  if (!Number.isFinite(value) || value <= 0) return undefined
  const asString = String(value)
  // Avoid scientific notation (e.g. 1e-7), which backend decimal validation rejects.
  if (asString.includes('e') || asString.includes('E')) {
    return value.toFixed(7).replace(/\.?0+$/, '')
  }
  return value
}

function toBuildTransactionDto(params: BuildTransactionParams): BuildTransactionDto {
  const deposit = params.action === 'DEPOSIT'
  const dto: BuildTransactionDto = {
    poolId: params.poolId,
    action: params.action,
  }

  if (deposit) {
    const amountA = normalizePositiveAmount(params.amountA)
    const amountB = normalizePositiveAmount(params.amountB)
    if (amountA !== undefined) dto.amountA = amountA
    if (amountB !== undefined) dto.amountB = amountB
  } else {
    dto.shareAmount = Number(params.shareAmount ?? 0)
  }

  if (params.slippageBps !== undefined && Number.isFinite(Number(params.slippageBps))) {
    dto.slippageBps = Math.round(Number(params.slippageBps))
  }

  return dto
}

async function normalizeSignedXdr(
  signFn: FreighterSignFn,
  xdr: string,
  networkPassphrase: string,
  accountToSign?: string,
): Promise<string> {
  return signToString(signFn, xdr, networkPassphrase, accountToSign)
}

/**
 * Full Freighter authentication flow: challenge -> sign -> verify -> store JWT token
 */
export async function loginWithFreighterFlow(
  publicKey: string,
  signTransactionFn: FreighterSignFn,
): Promise<string> {
  const challenge = await getAuthChallenge(publicKey)
  assertTestnetPassphrase(challenge.networkPassphrase)
  const signedXdr = await normalizeSignedXdr(
    signTransactionFn,
    challenge.transaction,
    challenge.networkPassphrase,
    publicKey,
  )
  const token = await verifyAuthChallenge(signedXdr, publicKey)
  return token
}

/**
 * 3. Fetch portfolio & PnL for user from backend
 */
export async function getPortfolioFromApi(publicKey: string, token?: string | null): Promise<unknown> {
  const jwt = token ?? getStoredJwtToken()
  if (!jwt) {
    throw new Error('JWT Token not found. Please login first.')
  }
  const res = await fetch(`${API_BASE}api/v1/portfolio/${encodeURIComponent(publicKey)}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json',
    },
  })
  if (!res.ok) {
    const errorText = await res.text()
    throw new Error(`Failed to get portfolio (${res.status}): ${errorText}`)
  }
  return res.json()
}

/**
 * 4. Build deposit / withdraw XDR transaction (Classic Horizon or Soroban RPC)
 */
export async function buildTransactionFromApi(
  params: BuildTransactionParams,
  token?: string | null,
): Promise<BuildTransactionResponse> {
  const jwt = token ?? getStoredJwtToken()
  if (!jwt) {
    throw new Error('JWT Token not found. Please login first.')
  }
  const res = await fetch(`${API_BASE}api/v1/transactions/build`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(toBuildTransactionDto(params)),
  })
  if (!res.ok) {
    throw await parseApiError(res, 'Failed to build transaction')
  }
  return res.json()
}

/**
 * 4b. Verify and submit a client-signed Soroban transaction via backend guard
 */
export async function submitPreparedTransactionToApi(
  params: SubmitTransactionParams,
  token?: string | null,
): Promise<SubmitTransactionResponse> {
  const jwt = token ?? getStoredJwtToken()
  if (!jwt) {
    throw new Error('JWT Token not found. Please login first.')
  }
  const res = await fetch(`${API_BASE}api/v1/transactions/submit`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      preparationId: params.preparationId,
      signedXdr: params.signedXdr,
    }),
  })
  if (!res.ok) {
    throw await parseApiError(res, 'Failed to submit Soroban transaction')
  }
  return res.json() as Promise<SubmitTransactionResponse>
}

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

/**
 * Submits a signed Soroban XDR and retries idempotently on 503 RPC_SUBMISSION_RETRY
 * using the exact same signed envelope before the preparation expires.
 */
export async function submitPreparedTransactionWithRetry(
  params: SubmitTransactionParams,
  options: {
    token?: string | null
    expiresAt?: string
    maxAttempts?: number
    retryDelayMs?: number
  } = {},
): Promise<SubmitTransactionResponse> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3)
  const retryDelayMs = Math.max(0, options.retryDelayMs ?? 1_200)
  const expiryMs = options.expiresAt ? Date.parse(options.expiresAt) : Number.NaN

  let lastError: unknown
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await submitPreparedTransactionToApi(params, options.token)
    } catch (err) {
      lastError = err
      const isRetryable =
        err instanceof Terminal8ApiError &&
        (err.retryable === true || err.code === 'RPC_SUBMISSION_RETRY' || err.statusCode === 503)

      const expired = Number.isFinite(expiryMs) && Date.now() >= expiryMs
      if (!isRetryable || expired || attempt >= maxAttempts) {
        throw err
      }
      await delayMs(retryDelayMs * attempt)
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Failed to submit Soroban transaction')
}

/**
 * 4c. Query ledger-verified status and realized amounts for a Soroban transaction
 */
export async function getTransactionStatusFromApi(
  hash: string,
  token?: string | null,
): Promise<TransactionStatusResponse> {
  const jwt = token ?? getStoredJwtToken()
  if (!jwt) {
    throw new Error('JWT Token not found. Please login first.')
  }
  const res = await fetch(`${API_BASE}api/v1/transactions/${encodeURIComponent(hash)}/status`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${jwt}`,
      Accept: 'application/json',
    },
  })
  if (!res.ok) {
    throw await parseApiError(res, 'Failed to fetch transaction status')
  }
  return res.json() as Promise<TransactionStatusResponse>
}

/**
 * Polls GET /api/v1/transactions/:hash/status until ledger finality ('success' or 'failed')
 * or until maxAttempts is reached.
 */
export async function waitForTransactionFinality(
  hash: string,
  options: {
    token?: string | null
    pollIntervalMs?: number
    maxAttempts?: number
    onPoll?: (status: TransactionStatusResponse) => void
  } = {},
): Promise<TransactionStatusResponse> {
  const pollIntervalMs = Math.max(0, options.pollIntervalMs ?? 1_500)
  const maxAttempts = Math.max(1, options.maxAttempts ?? 30)

  let lastStatus: TransactionStatusResponse | null = null
  let lastError: unknown = null

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const status = await getTransactionStatusFromApi(hash, options.token)
      lastStatus = status
      options.onPoll?.(status)

      if (status.status === 'success' || status.status === 'failed') {
        return status
      }
    } catch (err) {
      lastError = err
      // Fail immediately on non-transient client/auth errors
      if (err instanceof Terminal8ApiError && err.statusCode >= 400 && err.statusCode < 500 && err.statusCode !== 429) {
        throw err
      }
    }

    if (attempt < maxAttempts && pollIntervalMs > 0) {
      await delayMs(pollIntervalMs)
    }
  }

  if (lastStatus) {
    return lastStatus
  }
  throw lastError instanceof Error ? lastError : new Error('Timed out while checking transaction status.')
}

/**
 * Complete flow for interacting with /api/v1/transactions/build for DEPOSIT & WITHDRAW.
 * Supports both Classic (Horizon submit + portfolio sync) and Soroban (Aquarius/Soroswap
 * backend /submit + /:hash/status ledger finality polling).
 * Automatically handles JWT auth challenge if token is missing or expired (401).
 */
export async function executeApiPoolTransaction({
  publicKey,
  signTransactionFn,
  params,
  onStageChange,
  pollIntervalMs,
  maxPollAttempts,
  submitRetryDelayMs,
}: {
  publicKey: string
  signTransactionFn: FreighterSignFn
  params: BuildTransactionParams
  onStageChange?: (stage: TransactionExecutionStage) => void
  pollIntervalMs?: number
  maxPollAttempts?: number
  submitRetryDelayMs?: number
}): Promise<ExecuteApiPoolTransactionResult> {
  let jwt = getStoredJwtToken(publicKey)

  // If no token, authenticate via challenge -> sign -> verify
  if (!jwt) {
    onStageChange?.('authenticating')
    jwt = await loginWithFreighterFlow(publicKey, signTransactionFn)
  }

  onStageChange?.('building')
  let buildRes: BuildTransactionResponse
  try {
    buildRes = await buildTransactionFromApi(params, jwt)
  } catch (err: unknown) {
    // If 401 Unauthorized or token expired, re-login once and retry
    if (isUnauthorizedError(err)) {
      clearStoredJwtToken()
      onStageChange?.('authenticating')
      jwt = await loginWithFreighterFlow(publicKey, signTransactionFn)
      onStageChange?.('building')
      buildRes = await buildTransactionFromApi(params, jwt)
    } else {
      throw err
    }
  }

  if (!buildRes.xdr) {
    throw new Error('No XDR returned from transaction build API.')
  }

  let networkPassphrase = buildRes.networkPassphrase || TESTNET_NETWORK_PASSPHRASE
  assertTestnetPassphrase(networkPassphrase)
  onStageChange?.('signing')
  let signedXdr = await normalizeSignedXdr(signTransactionFn, buildRes.xdr, networkPassphrase, publicKey)

  // Soroban RPC path (Aquarius & Soroswap deposits)
  if (buildRes.submissionMethod === 'rpc') {
    if (!buildRes.preparationId) {
      throw new Error('Soroban transaction build response is missing preparationId.')
    }

    onStageChange?.('submitting')
    let submitRes: SubmitTransactionResponse
    try {
      submitRes = await submitPreparedTransactionWithRetry(
        { preparationId: buildRes.preparationId, signedXdr },
        { token: jwt, expiresAt: buildRes.expiresAt, retryDelayMs: submitRetryDelayMs },
      )
    } catch (err) {
      if (isUnauthorizedError(err)) {
        clearStoredJwtToken()
        onStageChange?.('authenticating')
        jwt = await loginWithFreighterFlow(publicKey, signTransactionFn)
        onStageChange?.('submitting')
        submitRes = await submitPreparedTransactionWithRetry(
          { preparationId: buildRes.preparationId, signedXdr },
          { token: jwt, expiresAt: buildRes.expiresAt, retryDelayMs: submitRetryDelayMs },
        )
      } else {
        throw err
      }
    }

    onStageChange?.('confirming')
    const finalStatus = await waitForTransactionFinality(submitRes.hash, {
      token: jwt,
      pollIntervalMs,
      maxAttempts: maxPollAttempts,
    })

    if (finalStatus.status === 'failed') {
      throw new Error(finalStatus.failureReason || 'Transaction failed on Stellar ledger.')
    }

    return {
      hash: finalStatus.hash || submitRes.hash,
      status: finalStatus.status === 'success' ? 'SUCCESS' : 'PENDING',
      xdr: buildRes.xdr,
      submissionMethod: 'rpc',
      preparationId: buildRes.preparationId,
      estimatedDepositA: finalStatus.estimatedDepositA ?? buildRes.estimatedDepositA,
      estimatedDepositB: finalStatus.estimatedDepositB ?? buildRes.estimatedDepositB,
      estimatedShares: finalStatus.estimatedShares ?? buildRes.estimatedShares,
      actualDepositA: finalStatus.actualDepositA,
      actualDepositB: finalStatus.actualDepositB,
      actualShares: finalStatus.actualShares,
      minShares: buildRes.minShares,
      resourceFee: buildRes.resourceFee,
    }
  }

  // Classic Horizon path
  onStageChange?.('submitting')
  let submitRes: HorizonSubmitResponse | undefined

  try {
    submitRes = await submitToHorizon(signedXdr)
  } catch (err: unknown) {
    const errStr = err instanceof Error ? err.message : String(err)
    if (errStr.includes('tx_bad_auth') || errStr.includes('bad_auth') || errStr.includes('401')) {
      clearStoredJwtToken()
      onStageChange?.('authenticating')
      jwt = await loginWithFreighterFlow(publicKey, signTransactionFn)
      onStageChange?.('building')
      buildRes = await buildTransactionFromApi(params, jwt)
      networkPassphrase = buildRes.networkPassphrase || TESTNET_NETWORK_PASSPHRASE
      assertTestnetPassphrase(networkPassphrase)
      onStageChange?.('signing')
      signedXdr = await normalizeSignedXdr(signTransactionFn, buildRes.xdr, networkPassphrase, publicKey)
      onStageChange?.('submitting')
      submitRes = await submitToHorizon(signedXdr)
    } else {
      throw err
    }
  }

  const transactionHash = submitRes?.hash || submitRes?.id
  if (!transactionHash) {
    throw new Error('Horizon confirmed the request without returning a transaction hash.')
  }

  // Trigger non-blocking portfolio sync so dashboard reflects new Classic position immediately
  try {
    await fetch(
      `${API_BASE}api/v1/portfolio/sync`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${jwt}`,
        },
        body: JSON.stringify({
          poolId: params.poolId,
          txHash: transactionHash,
        }),
      },
    )
  } catch (syncErr) {
    console.warn('Portfolio sync non-fatal warning:', syncErr)
  }

  return {
    hash: transactionHash,
    status: 'SUCCESS',
    xdr: buildRes.xdr,
    submissionMethod: 'horizon',
  }
}

/**
 * 5. Submit signed XDR transaction to Horizon Testnet
 */
export async function submitToHorizon(signedXdr: string): Promise<HorizonSubmitResponse> {
  const params = new URLSearchParams()
  params.append('tx', signedXdr)

  const res = await fetch(`${HORIZON_URL}/transactions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  })
  const data = await res.json()
  if (!res.ok) {
    throw new Error(JSON.stringify(data.extras?.result_codes || data, null, 2))
  }
  return data as HorizonSubmitResponse
}

/**
 * 6. Sync portfolio after transaction
 */
export async function syncPortfolioToApi(
  params: SyncPortfolioParams,
  token?: string | null,
): Promise<unknown> {
  const jwt = token ?? getStoredJwtToken()
  if (!jwt) {
    throw new Error('JWT Token not found. Please login first.')
  }
  const res = await fetch(`${API_BASE}api/v1/portfolio/sync`, {
    method: 'POST',
    headers: {
      accept: '*/*',
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(params),
  })
  if (!res.ok) {
    const errorText = await res.text()
    throw new Error(`Failed to sync portfolio (${res.status}): ${errorText}`)
  }
  return res.json()
}

// ─── Pool Risk & On-Chain Trust Score API ──────────────────────────────────────

export type VolatilityDataStatus = 'measured' | 'insufficient_history'

export interface PoolRiskResponse {
  poolId: string
  trustScore: number
  tvlScore: number
  volatilityScore: number
  volatilityDataStatus?: VolatilityDataStatus
  apyScore: number
  compositeScore: number
  riskLevel: 'HIGH' | 'MEDIUM' | 'LOW'
  estimatedApy?: number
}

function parseRiskNumber(value: unknown, field: string, max = 100): number {
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  if (typeof parsed !== 'number' || !Number.isFinite(parsed) || parsed < 0 || parsed > max) {
    throw new Error(`Invalid pool risk field: ${field}`)
  }
  return parsed
}

export function parsePoolRiskResponse(payload: unknown): PoolRiskResponse {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Invalid pool risk response')
  }

  const data = payload as Record<string, unknown>
  const riskLevel = String(data.riskLevel ?? '').toUpperCase()
  if (!['LOW', 'MEDIUM', 'HIGH'].includes(riskLevel)) {
    throw new Error('Invalid pool risk field: riskLevel')
  }

  const estimatedApy = data.estimatedApy == null
    ? undefined
    : parseRiskNumber(data.estimatedApy, 'estimatedApy', Number.MAX_SAFE_INTEGER)

  const volatilityDataStatus =
    data.volatilityDataStatus === 'measured' || data.volatilityDataStatus === 'insufficient_history'
      ? data.volatilityDataStatus
      : undefined

  return {
    poolId: String(data.poolId ?? ''),
    trustScore: parseRiskNumber(data.trustScore, 'trustScore'),
    tvlScore: parseRiskNumber(data.tvlScore, 'tvlScore'),
    volatilityScore: parseRiskNumber(data.volatilityScore, 'volatilityScore'),
    ...(volatilityDataStatus ? { volatilityDataStatus } : {}),
    apyScore: parseRiskNumber(data.apyScore, 'apyScore'),
    compositeScore: parseRiskNumber(data.compositeScore, 'compositeScore'),
    riskLevel: riskLevel as PoolRiskResponse['riskLevel'],
    estimatedApy,
  }
}

/**
 * Fetch Risk & Trust Score details for a specific pool
 */
export async function fetchPoolRisk(poolId: string, signal?: AbortSignal): Promise<PoolRiskResponse> {
  const res = await fetch(`${API_BASE}api/v1/pools/${encodeURIComponent(poolId)}/risk`, {
    headers: { accept: 'application/json' },
    signal,
  })
  if (!res.ok) {
    throw new Error(`Failed to fetch pool risk (${res.status})`)
  }
  return parsePoolRiskResponse(await res.json())
}

export interface PoolDashboardResponse {
  vaultOverview?: {
    totalSupplied: number
    totalBorrowed: number
    utilization: number
    supplyApy: number
    supplyApy90dAvg: number
  }
  strategyOverview?: {
    name: string
    profile: string
    description: string
  }
  chartData?: Array<{
    timestamp: string
    supplyApy: number
    totalSupply: number
  }>
}

export async function fetchPoolDashboard(poolId: string, signal?: AbortSignal): Promise<PoolDashboardResponse> {
  let lastError: unknown

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const res = await fetch(`${API_BASE}api/v1/pools/${encodeURIComponent(poolId)}/dashboard`, {
        headers: { accept: 'application/json' },
        signal,
      })
      if (res.ok) return res.json()

      const error = new Error(`Failed to fetch pool dashboard (${res.status})`)
      if (res.status !== 429 && res.status < 500) throw error
      lastError = error
    } catch (error) {
      if (signal?.aborted) throw error
      lastError = error
    }

    if (attempt < 2) {
      await new Promise((resolve) => window.setTimeout(resolve, 250 * (attempt + 1)))
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Failed to fetch pool dashboard')
}

/**
 * Fetch pools filtered by risk level
 */
export async function fetchPoolsByRiskLevel(level: 'HIGH' | 'MEDIUM' | 'LOW' | string, limit = 15): Promise<unknown> {
  const res = await fetch(`${API_BASE}api/v1/pools/level/${level}?page=1&limit=${limit}`, {
    headers: { accept: '*/*' },
  })
  if (!res.ok) {
    throw new Error(`Failed to fetch pools by risk level (${res.status})`)
  }
  return res.json()
}

// ─── Portfolio & Lending Dashboard Endpoints ──────────────────────────────────

export interface LendingDashboardResponse {
  globalStats?: {
    marketSizeUsd: number
    vaultDepositsUsd: number
  }
  userOverview?: {
    activePositions: number
    positionsValueUsd: number
    avgApy: number
    interestEarnedUsd: number
  }
  assets?: unknown[]
}

export interface PortfolioPositionsResponse {
  userPublicKey: string
  totalValueUsd: number
  totalPnlUsd: number
  positions: Array<{
    poolId?: string
    asset?: string
    sharesOwned?: number | string
    shares?: number | string
    amount?: number | string
    valueUsd?: number
    pnlUsd?: number
    [key: string]: unknown
  }>
}

export async function fetchLendingDashboard(publicKey: string): Promise<LendingDashboardResponse> {
  const jwt = getStoredJwtToken(publicKey)
  const headers: Record<string, string> = { accept: '*/*' }
  if (jwt) headers.Authorization = `Bearer ${jwt}`

  const res = await fetch(`${API_BASE}api/v1/portfolio/lending-dashboard/${encodeURIComponent(publicKey)}`, {
    headers,
  })
  if (res.status === 401 && jwt && getStoredJwtToken(publicKey) === jwt) {
    clearStoredJwtToken()
  }
  if (!res.ok) throw await parseApiError(res, 'Failed to fetch lending dashboard')
  return res.json()
}

export async function fetchUserPortfolio(publicKey: string): Promise<PortfolioPositionsResponse> {
  const jwt = getStoredJwtToken(publicKey)
  const headers: Record<string, string> = { accept: 'application/json' }
  if (jwt) headers.Authorization = `Bearer ${jwt}`

  const res = await fetch(`${API_BASE}api/v1/portfolio/${encodeURIComponent(publicKey)}`, {
    headers,
  })
  if (res.status === 401 && jwt && getStoredJwtToken(publicKey) === jwt) {
    clearStoredJwtToken()
  }
  if (!res.ok) throw await parseApiError(res, 'Failed to fetch user portfolio')
  return res.json()
}

export interface ApiHistoryItem {
  id?: string
  hash?: string
  txHash?: string
  type?: string
  action?: string
  poolId?: string
  asset?: string
  tokenCode?: string
  tokens?: string
  amount?: number | string
  value?: number | string
  usdValue?: number | string
  timestamp?: string | number
  createdAt?: string | number
  date?: string
  [key: string]: unknown
}

/**
 * Fetches deposit and withdraw transaction history from /api/v1/history?limit=...&page=...
 */
export async function fetchTransactionHistory(
  limit = 10,
  page = 1,
  token?: string | null,
): Promise<ApiHistoryItem[]> {
  const jwt = token ?? getStoredJwtToken()
  const headers: Record<string, string> = {
    accept: '*/*',
  }
  if (jwt) {
    headers.Authorization = `Bearer ${jwt}`
  }

  try {
    const url = `${API_BASE}api/v1/history?limit=${limit}&page=${page}`
    const res = await fetch(url, { method: 'GET', headers })
    if (!res.ok) {
      return []
    }
    const json = await res.json()
    if (Array.isArray(json)) return json
    if (json.data && Array.isArray(json.data)) return json.data
    if (json.items && Array.isArray(json.items)) return json.items
    if (json.history && Array.isArray(json.history)) return json.history
    if (json.transactions && Array.isArray(json.transactions)) return json.transactions
    return []
  } catch (err) {
    console.debug('Failed to fetch history from API:', err)
    return []
  }
}

/**
 * Reads the wallet's LP share balance for a pool straight from Horizon.
 * Returns null when the account has no share line for that pool.
 */
export async function getOnChainLpShares(
  horizonUrl: string,
  publicKey: string,
  poolId: string,
): Promise<string | null> {
  const res = await fetch(`${horizonUrl.replace(/\/$/, '')}/accounts/${publicKey}`)
  if (!res.ok) throw new Error(`Horizon returned ${res.status} while reading LP shares.`)
  const account = (await res.json()) as {
    balances: { liquidity_pool_id?: string; balance: string }[]
  }
  return account.balances.find((b) => b.liquidity_pool_id === poolId)?.balance ?? null
}


// ─── Multi-Protocol Pool Discovery & Catalog API (DEL 1) ───────────────────────

export type PoolProtocolFilter = 'classic' | 'aquarius' | 'soroswap'

export type PoolSortField = 'tvlUsd' | 'estimatedApy' | 'healthScore' | 'feeBp' | 'lastSyncedAt'

export type SortOrder = 'asc' | 'desc'

export interface ListPoolsQuery {
  protocol?: PoolProtocolFilter
  search?: string
  minTvlUsd?: number
  maxTvlUsd?: number
  /** Minimum estimated APY as a ratio (e.g. 0.05 = 5%). */
  minApy?: number
  /** Maximum estimated APY as a ratio (e.g. 0.50 = 50%). */
  maxApy?: number
  minHealthScore?: number
  maxHealthScore?: number
  sortBy?: PoolSortField
  sortOrder?: SortOrder
  page?: number
  limit?: number
}

export interface ApiPoolResponse {
  id: string
  protocol?: PoolProtocolFilter | string
  network?: string
  sourcePoolId?: string
  feeBp: number
  type: string
  totalShares: number | string
  assetACode: string
  assetAIssuer: string | null
  assetAContractId?: string | null
  assetADecimals?: number
  reserveA: number | string
  assetBCode: string
  assetBIssuer: string | null
  assetBContractId?: string | null
  assetBDecimals?: number
  reserveB: number | string
  totalTrustlines: number | null
  tvlUsd?: string | number | null
  volume24hUsd?: string | number | null
  /** Annualized APY ratio (e.g. 0.0393 = 3.93%), or null when unavailable. */
  estimatedApy?: number | string | null
  rewardApy?: number | string | null
  healthScore?: number | string | null
  dataStatus?: 'fresh' | 'stale' | 'missing_price' | 'incomplete' | string
  reserveDataStatus?: 'fresh' | 'stale' | string
  metricsSource?: string | null
  metricsObservedAt?: string | null
  observationWindowSeconds?: number
  lastSyncedAt: string
  isActive: boolean
  depositSupported?: boolean
  singleAssetDepositSupported?: boolean
  withdrawSupported?: boolean
}

export interface PaginatedPoolsResponse {
  data: ApiPoolResponse[]
  total: number
  page: number
  limit: number
  totalPages: number
}

export interface PoolSourceStatusItem {
  protocol: PoolProtocolFilter | string
  status: string
  lastSuccessAt: string | null
  lastAttemptAt: string | null
  syncedCount: number
  failedCount?: number
  skippedCount?: number
  isCompleteScan?: boolean
  error: string | null
}

export interface PoolSourcesStatusResponse {
  sources: PoolSourceStatusItem[]
}

export function buildPoolsQueryString(query: ListPoolsQuery = {}): string {
  const params = new URLSearchParams()

  if (query.protocol) params.set('protocol', query.protocol)
  const trimmedSearch = query.search?.trim()
  if (trimmedSearch) params.set('search', trimmedSearch)
  if (query.minTvlUsd !== undefined && Number.isFinite(query.minTvlUsd)) params.set('minTvlUsd', String(query.minTvlUsd))
  if (query.maxTvlUsd !== undefined && Number.isFinite(query.maxTvlUsd)) params.set('maxTvlUsd', String(query.maxTvlUsd))
  if (query.minApy !== undefined && Number.isFinite(query.minApy)) params.set('minApy', String(query.minApy))
  if (query.maxApy !== undefined && Number.isFinite(query.maxApy)) params.set('maxApy', String(query.maxApy))
  if (query.minHealthScore !== undefined && Number.isFinite(query.minHealthScore)) {
    params.set('minHealthScore', String(query.minHealthScore))
  }
  if (query.maxHealthScore !== undefined && Number.isFinite(query.maxHealthScore)) {
    params.set('maxHealthScore', String(query.maxHealthScore))
  }
  if (query.sortBy) params.set('sortBy', query.sortBy)
  if (query.sortOrder) params.set('sortOrder', query.sortOrder)
  if (query.page !== undefined && Number.isInteger(query.page) && query.page >= 1) {
    params.set('page', String(query.page))
  }
  if (query.limit !== undefined && Number.isInteger(query.limit) && query.limit >= 1) {
    params.set('limit', String(query.limit))
  }

  return params.toString()
}

export async function fetchPoolsCatalog(
  query: ListPoolsQuery = {},
  signal?: AbortSignal,
): Promise<PaginatedPoolsResponse> {
  const qs = buildPoolsQueryString(query)
  const url = `${API_BASE}api/v1/pools${qs ? `?${qs}` : ''}`
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal,
  })
  if (!res.ok) {
    const errorText = await res.text()
    throw new Error(`Failed to fetch pools (${res.status}): ${errorText}`)
  }
  const json = await res.json()
  if (Array.isArray(json)) {
    return {
      data: json as ApiPoolResponse[],
      total: json.length,
      page: query.page ?? 1,
      limit: query.limit ?? json.length,
      totalPages: 1,
    }
  }
  return {
    data: Array.isArray(json?.data) ? (json.data as ApiPoolResponse[]) : [],
    total: Number(json?.total ?? 0),
    page: Number(json?.page ?? query.page ?? 1),
    limit: Number(json?.limit ?? query.limit ?? 50),
    totalPages: Number(json?.totalPages ?? 1),
  }
}

export async function fetchPoolById(poolId: string, signal?: AbortSignal): Promise<ApiPoolResponse> {
  const res = await fetch(`${API_BASE}api/v1/pools/${encodeURIComponent(poolId)}`, {
    headers: { Accept: 'application/json' },
    signal,
  })
  if (!res.ok) {
    throw new Error(`Failed to fetch pool (${res.status})`)
  }
  return res.json() as Promise<ApiPoolResponse>
}

export async function fetchPoolSourcesStatus(signal?: AbortSignal): Promise<PoolSourcesStatusResponse> {
  const res = await fetch(`${API_BASE}api/v1/pools/sources/status`, {
    headers: { Accept: 'application/json' },
    signal,
  })
  if (!res.ok) {
    throw new Error(`Failed to fetch pool source statuses (${res.status})`)
  }
  const json = (await res.json()) as { sources?: PoolSourceStatusItem[] }
  return {
    sources: Array.isArray(json?.sources) ? json.sources : [],
  }
}

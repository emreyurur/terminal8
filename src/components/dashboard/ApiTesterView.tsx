import { useState } from 'react'
import { useWallet } from '../../context/useWallet'
import {
  assertTestnetPassphrase,
  buildTransactionFromApi,
  clearStoredJwtToken,
  fetchPoolsCatalog,
  fetchPoolSourcesStatus,
  getPortfolioFromApi,
  getStoredJwtToken,
  getTransactionStatusFromApi,
  loginWithFreighterFlow,
  signToString,
  submitPreparedTransactionWithRetry,
  submitToHorizon,
  syncPortfolioToApi,
  waitForTransactionFinality,
  type BuildTransactionResponse,
  type PoolProtocolFilter,
  type PoolSortField,
  type SortOrder,
} from '../../services/terminal8Api'
import {
  fetchMyRiskProfile,
  fetchRiskQuestionnaire,
  fetchRiskRecommendations,
} from '../../services/riskProfileApi'
import { signWithConnectedWallet } from '../../services/walletSigner'

export function ApiTesterView() {
  const { connect, publicKey: walletPublicKey, status: walletStatus } = useWallet()
  const [jwtToken, setJwtToken] = useState<string | null>(() => getStoredJwtToken(walletPublicKey))
  const [revealToken, setRevealToken] = useState(false)
  const [authStatus, setAuthStatus] = useState<string>('Not authenticated')
  const [authError, setAuthError] = useState<boolean>(false)

  // Discovery & Risk Profile tester state
  const [catalogProtocol, setCatalogProtocol] = useState<'' | PoolProtocolFilter>('')
  const [catalogSortBy, setCatalogSortBy] = useState<PoolSortField>('tvlUsd')
  const [catalogSortOrder, setCatalogSortOrder] = useState<SortOrder>('desc')
  const [catalogResult, setCatalogResult] = useState<string>('Click an endpoint button to inspect live responses...')
  const [catalogLoading, setCatalogLoading] = useState(false)

  const [riskResult, setRiskResult] = useState<string>('Click an endpoint button to inspect live risk-profile responses...')
  const [riskLoading, setRiskLoading] = useState(false)

  // Portfolio state
  const [portfolioLoading, setPortfolioLoading] = useState(false)
  const [portfolioResult, setPortfolioResult] = useState<string>('No result yet...')

  // Orchestrator state
  const [poolId, setPoolId] = useState('')
  const [action, setAction] = useState<'DEPOSIT' | 'WITHDRAW'>('DEPOSIT')
  const [amountA, setAmountA] = useState('100.5')
  const [amountB, setAmountB] = useState('250.0')
  const [shareAmount, setShareAmount] = useState('5.25')
  const [slippageBps, setSlippageBps] = useState('50')

  const [buildLoading, setBuildLoading] = useState(false)
  const [buildResult, setBuildResult] = useState<string>('Waiting for request...')
  const [pendingTx, setPendingTx] = useState<BuildTransactionResponse | null>(null)

  // Submit & status state
  const [submitLoading, setSubmitLoading] = useState(false)
  const [submitStatus, setSubmitStatus] = useState<string>('')
  const [submitError, setSubmitError] = useState<boolean>(false)
  const [submitResult, setSubmitResult] = useState<string>('')
  const [statusHash, setStatusHash] = useState<string>('')
  const [statusLoading, setStatusLoading] = useState<boolean>(false)
  const [statusResult, setStatusResult] = useState<string>('')

  const handleLogin = async () => {
    setAuthError(false)
    try {
      if (walletStatus !== 'CONNECTED' || !walletPublicKey) {
        setAuthStatus('Connect your wallet first...')
        await connect()
        return
      }

      setAuthStatus('Requesting auth challenge from backend...')
      const token = await loginWithFreighterFlow(walletPublicKey, signWithConnectedWallet)
      setJwtToken(token)
      setAuthStatus(`Authenticated: ${walletPublicKey}`)
    } catch (err) {
      setAuthError(true)
      setAuthStatus(`Error: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const handleLogout = () => {
    clearStoredJwtToken()
    setJwtToken(null)
    setRevealToken(false)
    setAuthStatus('Signed out')
  }

  const handleTestPoolsCatalog = async () => {
    setCatalogLoading(true)
    try {
      const data = await fetchPoolsCatalog({
        ...(catalogProtocol ? { protocol: catalogProtocol } : {}),
        sortBy: catalogSortBy,
        sortOrder: catalogSortOrder,
        page: 1,
        limit: 10,
      })
      setCatalogResult(JSON.stringify(data, null, 2))
    } catch (err) {
      setCatalogResult(`API Error: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setCatalogLoading(false)
    }
  }

  const handleTestSourcesStatus = async () => {
    setCatalogLoading(true)
    try {
      const data = await fetchPoolSourcesStatus()
      setCatalogResult(JSON.stringify(data, null, 2))
    } catch (err) {
      setCatalogResult(`API Error: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setCatalogLoading(false)
    }
  }

  const handleTestRiskEndpoint = async (endpoint: 'questionnaire' | 'me' | 'recommendations') => {
    setRiskLoading(true)
    try {
      const data =
        endpoint === 'questionnaire'
          ? await fetchRiskQuestionnaire()
          : endpoint === 'me'
            ? await fetchMyRiskProfile()
            : await fetchRiskRecommendations(1, 10)
      setRiskResult(JSON.stringify(data, null, 2))
    } catch (err) {
      setRiskResult(`API Error: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setRiskLoading(false)
    }
  }

  const handleGetPortfolio = async () => {
    if (!jwtToken || !walletPublicKey) return
    setPortfolioLoading(true)
    setPortfolioResult('Fetching portfolio data from backend...')
    try {
      const data = await getPortfolioFromApi(walletPublicKey, jwtToken)
      setPortfolioResult(JSON.stringify(data, null, 2))
    } catch (err) {
      setPortfolioResult(`API Error: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setPortfolioLoading(false)
    }
  }

  const handleBuildTx = async () => {
    if (!jwtToken) return
    setBuildLoading(true)
    setBuildResult('Building transaction XDR...')
    setPendingTx(null)
    setSubmitStatus('')
    setSubmitResult('')

    try {
      const params = {
        poolId,
        action,
        slippageBps: parseInt(slippageBps, 10) || 0,
        ...(action === 'DEPOSIT'
          ? { amountA: amountA.trim(), amountB: amountB.trim() }
          : { shareAmount: parseFloat(shareAmount) }),
      }
      const data = await buildTransactionFromApi(params, jwtToken)
      setBuildResult(JSON.stringify(data, null, 2))
      setPendingTx(data)
    } catch (err) {
      setBuildResult(`API Error: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBuildLoading(false)
    }
  }

  const handleSignAndSubmit = async () => {
    if (!pendingTx || !walletPublicKey) return
    setSubmitLoading(true)
    setSubmitError(false)
    setSubmitStatus('Please sign transaction in your wallet...')
    setSubmitResult('')

    try {
      assertTestnetPassphrase(pendingTx.networkPassphrase)
      const signedTx = await signToString(
        signWithConnectedWallet,
        pendingTx.xdr,
        pendingTx.networkPassphrase,
        walletPublicKey,
      )

      if (pendingTx.submissionMethod === 'rpc') {
        if (!pendingTx.preparationId) {
          throw new Error('Soroban build response did not include preparationId.')
        }
        setSubmitStatus('Signed. Submitting via POST /api/v1/transactions/submit...')
        const rpcSubmit = await submitPreparedTransactionWithRetry(
          { preparationId: pendingTx.preparationId, signedXdr: signedTx },
          { token: jwtToken, expiresAt: pendingTx.expiresAt },
        )
        setStatusHash(rpcSubmit.hash)
        setSubmitStatus('Accepted by Soroban RPC (pending). Polling GET /api/v1/transactions/:hash/status...')
        setSubmitResult(JSON.stringify(rpcSubmit, null, 2))

        const finalStatus = await waitForTransactionFinality(rpcSubmit.hash, {
          token: jwtToken,
          onPoll: (latest) => {
            setStatusResult(JSON.stringify(latest, null, 2))
          },
        })
        setStatusResult(JSON.stringify(finalStatus, null, 2))
        if (finalStatus.status === 'failed') {
          throw new Error(finalStatus.failureReason || 'Transaction failed on Stellar ledger.')
        }
        setSubmitStatus(
          finalStatus.status === 'success'
            ? 'Soroban deposit confirmed on Stellar ledger.'
            : 'Transaction submitted and still pending ledger finality.',
        )
      } else {
        setSubmitStatus('Signed. Submitting to Stellar Horizon Testnet...')
        const submitData = await submitToHorizon(signedTx)
        const txHash = (submitData as { hash?: string; id?: string }).hash || (submitData as { id?: string }).id || ''

        setSubmitStatus('Transaction submitted. Synchronizing portfolio...')
        setSubmitResult(
          `Hash: ${txHash || 'Success'}\nLedger: ${(submitData as { ledger?: number }).ledger || 'N/A'}`,
        )

        if (txHash) {
          await syncPortfolioToApi({ poolId, txHash }, jwtToken)
        }

        setSubmitStatus('Transaction confirmed and portfolio synchronized.')
      }
    } catch (err) {
      setSubmitError(true)
      setSubmitStatus('Transaction failed')
      setSubmitResult(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitLoading(false)
    }
  }

  const handleCheckTxStatus = async () => {
    if (!jwtToken || !statusHash.trim()) return
    setStatusLoading(true)
    try {
      const data = await getTransactionStatusFromApi(statusHash.trim(), jwtToken)
      setStatusResult(JSON.stringify(data, null, 2))
    } catch (err) {
      setStatusResult(`API Error: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setStatusLoading(false)
    }
  }

  const maskedToken = jwtToken ? `${jwtToken.slice(0, 12)}••••••••••••${jwtToken.slice(-8)}` : 'None'

  return (
    <div className="mx-auto max-w-4xl space-y-6 text-[#F0F0F0]">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#F2C12E]">Terminal8 API Tester &amp; Auth</h1>
        <p className="mt-1 text-sm text-[#9CA3AF]">
          Inspect live Pool Discovery (DEL 1), Risk Profile &amp; Recommendations (DEL 3), Portfolio, and XDR Orchestration endpoints on Stellar Testnet.
        </p>
      </div>

      {/* 1. Wallet Auth Card */}
      <div className="rounded-2xl border border-white/10 bg-[#0C1118] p-6 shadow-xl">
        <h2 className="text-lg font-semibold text-[#F0F0F0]">1. Wallet Authentication</h2>
        <p className="mt-1 text-sm text-[#9CA3AF]">
          Sign a Testnet challenge using your connected Stellar wallet to obtain a scoped JWT session.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            onClick={handleLogin}
            className="rounded-xl bg-[#F2C12E] px-4 py-2 text-sm font-semibold text-[#0A0A0E] transition hover:bg-[#F2C12E]/90"
            type="button"
          >
            {walletStatus === 'CONNECTED' && walletPublicKey ? 'Authenticate Connected Wallet' : 'Connect Wallet'}
          </button>
          {jwtToken && (
            <>
              <button
                onClick={() => setRevealToken((v) => !v)}
                className="rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-sm font-semibold text-[#D7DEE8] transition hover:bg-white/10"
                type="button"
              >
                {revealToken ? 'Hide Token' : 'Reveal Token'}
              </button>
              <button
                onClick={handleLogout}
                className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2 text-sm font-semibold text-red-300 transition hover:bg-red-500/20"
                type="button"
              >
                Clear Token
              </button>
            </>
          )}
        </div>

        <div className={`mt-3 text-sm font-medium ${authError ? 'text-red-400' : 'text-[#35D49A]'}`}>
          {authStatus}
        </div>

        <div className="mt-3 overflow-x-auto rounded-xl border border-white/10 bg-[#080B10] p-4 font-mono text-xs text-[#E5E7EB]">
          JWT Token: {revealToken && jwtToken ? jwtToken : maskedToken}
        </div>
      </div>

      {/* 2. DEL 1 Pool Discovery & Source Status */}
      <div className="space-y-4 rounded-2xl border border-[#35D49A]/25 bg-[#0C1118] p-6 shadow-xl">
        <div>
          <h2 className="text-lg font-semibold text-[#35D49A]">2. Pool Discovery &amp; Sources Status (DEL 1)</h2>
          <p className="mt-1 text-sm text-[#9CA3AF]">
            Test <code className="text-xs text-[#F2C12E]">GET /api/v1/pools</code> and{' '}
            <code className="text-xs text-[#F2C12E]">GET /api/v1/pools/sources/status</code>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            className="rounded-xl border border-white/10 bg-[#080B10] px-3 py-2 text-xs text-white"
            value={catalogProtocol}
            onChange={(e) => setCatalogProtocol(e.target.value as '' | PoolProtocolFilter)}
          >
            <option value="">All Protocols</option>
            <option value="classic">Classic</option>
            <option value="aquarius">Aquarius</option>
            <option value="soroswap">Soroswap</option>
          </select>
          <select
            className="rounded-xl border border-white/10 bg-[#080B10] px-3 py-2 text-xs text-white"
            value={catalogSortBy}
            onChange={(e) => setCatalogSortBy(e.target.value as PoolSortField)}
          >
            <option value="tvlUsd">tvlUsd</option>
            <option value="estimatedApy">estimatedApy</option>
            <option value="healthScore">healthScore</option>
            <option value="feeBp">feeBp</option>
            <option value="lastSyncedAt">lastSyncedAt</option>
          </select>
          <select
            className="rounded-xl border border-white/10 bg-[#080B10] px-3 py-2 text-xs text-white"
            value={catalogSortOrder}
            onChange={(e) => setCatalogSortOrder(e.target.value as SortOrder)}
          >
            <option value="desc">desc (High to Low)</option>
            <option value="asc">asc (Low to High)</option>
          </select>
          <button
            onClick={handleTestPoolsCatalog}
            disabled={catalogLoading}
            className="rounded-xl bg-[#35D49A] px-4 py-2 text-xs font-semibold text-[#080B10] transition hover:opacity-90 disabled:opacity-50"
            type="button"
          >
            GET /pools
          </button>
          <button
            onClick={handleTestSourcesStatus}
            disabled={catalogLoading}
            className="rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs font-semibold text-white transition hover:bg-white/10 disabled:opacity-50"
            type="button"
          >
            GET /pools/sources/status
          </button>
        </div>

        <pre className="max-h-60 overflow-y-auto rounded-xl border border-white/10 bg-[#080B10] p-4 font-mono text-xs text-[#E5E7EB]">
          {catalogResult}
        </pre>
      </div>

      {/* 3. DEL 3 Risk Profile & Recommendations */}
      <div className="space-y-4 rounded-2xl border border-[#F2C12E]/25 bg-[#0C1118] p-6 shadow-xl">
        <div>
          <h2 className="text-lg font-semibold text-[#F2C12E]">3. Risk Profile &amp; Recommendations (DEL 3)</h2>
          <p className="mt-1 text-sm text-[#9CA3AF]">
            Inspect active questionnaire, saved profile, and personalized Classic recommendations.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={() => void handleTestRiskEndpoint('questionnaire')}
            disabled={riskLoading}
            className="rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs font-semibold text-white transition hover:bg-white/10 disabled:opacity-50"
            type="button"
          >
            GET /questionnaire
          </button>
          <button
            onClick={() => void handleTestRiskEndpoint('me')}
            disabled={!jwtToken || riskLoading}
            className="rounded-xl bg-[#F2C12E] px-4 py-2 text-xs font-semibold text-[#0A0A0E] transition hover:opacity-90 disabled:opacity-50"
            type="button"
          >
            GET /risk-profile/me
          </button>
          <button
            onClick={() => void handleTestRiskEndpoint('recommendations')}
            disabled={!jwtToken || riskLoading}
            className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-blue-500 disabled:opacity-50"
            type="button"
          >
            GET /me/recommendations
          </button>
        </div>

        <pre className="max-h-60 overflow-y-auto rounded-xl border border-white/10 bg-[#080B10] p-4 font-mono text-xs text-[#E5E7EB]">
          {riskResult}
        </pre>
      </div>

      {/* 4. Portfolio & PnL Card */}
      <div className="rounded-2xl border border-blue-500/25 bg-[#0C1118] p-6 shadow-xl">
        <h2 className="text-lg font-semibold text-[#60A5FA]">4. Portfolio &amp; PnL (Portfolio)</h2>
        <p className="mt-1 text-sm text-[#9CA3AF]">
          Fetch connected wallet pool positions and profit/loss directly from backend.
        </p>
        <div className="mt-4">
          <button
            onClick={handleGetPortfolio}
            disabled={!jwtToken || !walletPublicKey || portfolioLoading}
            className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:opacity-50"
            type="button"
          >
            {portfolioLoading ? 'Loading...' : 'Fetch Portfolio'}
          </button>
        </div>

        <pre className="mt-3 max-h-60 overflow-y-auto rounded-xl border border-white/10 bg-[#080B10] p-4 font-mono text-xs text-[#E5E7EB]">
          {portfolioResult}
        </pre>
      </div>

      {/* 5. Transaction Orchestrator Card */}
      <div className="space-y-4 rounded-2xl border border-white/10 bg-[#0C1118] p-6 shadow-xl">
        <div>
          <h2 className="text-lg font-semibold text-[#F0F0F0]">5. Transaction Builder (Orchestrator)</h2>
          <p className="mt-1 text-sm text-[#9CA3AF]">
            Generate XDR for Classic, Aquarius, or Soroswap DEPOSIT (or Classic WITHDRAW), submit signed envelopes, and poll ledger status.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-[#9CA3AF]">
              Pool ID
            </label>
            <input
              type="text"
              value={poolId}
              onChange={(e) => setPoolId(e.target.value)}
              placeholder="e.g. 4cd1f6..."
              className="w-full rounded-xl border border-white/10 bg-[#080B10] px-3 py-2 text-sm text-[#F0F0F0] focus:border-[#F2C12E] focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-[#9CA3AF]">
              Action
            </label>
            <select
              value={action}
              onChange={(e) => setAction(e.target.value as 'DEPOSIT' | 'WITHDRAW')}
              className="w-full rounded-xl border border-white/10 bg-[#080B10] px-3 py-2 text-sm text-[#F0F0F0] focus:border-[#F2C12E] focus:outline-none"
            >
              <option value="DEPOSIT">Add Liquidity (DEPOSIT)</option>
              <option value="WITHDRAW">Remove Liquidity (WITHDRAW)</option>
            </select>
          </div>
        </div>

        {action === 'DEPOSIT' ? (
          <div className="grid grid-cols-1 gap-4 rounded-xl border border-white/5 bg-[#080B10]/60 p-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#9CA3AF]">Amount A</label>
              <input
                type="number"
                step="0.0000001"
                value={amountA}
                onChange={(e) => setAmountA(e.target.value)}
                className="w-full rounded-xl border border-white/10 bg-[#0C1118] px-3 py-2 text-sm text-[#F0F0F0]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#9CA3AF]">Amount B</label>
              <input
                type="number"
                step="0.0000001"
                value={amountB}
                onChange={(e) => setAmountB(e.target.value)}
                className="w-full rounded-xl border border-white/10 bg-[#0C1118] px-3 py-2 text-sm text-[#F0F0F0]"
              />
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-white/5 bg-[#080B10]/60 p-4">
            <label className="mb-1 block text-xs font-semibold text-[#9CA3AF]">Share Amount</label>
            <input
              type="number"
              step="0.0000001"
              value={shareAmount}
              onChange={(e) => setShareAmount(e.target.value)}
              className="w-full rounded-xl border border-white/10 bg-[#0C1118] px-3 py-2 text-sm text-[#F0F0F0]"
            />
          </div>
        )}

        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-[#9CA3AF]">
            Slippage (BPS e.g. 50 = 0.5%)
          </label>
          <input
            type="number"
            value={slippageBps}
            onChange={(e) => setSlippageBps(e.target.value)}
            className="w-full rounded-xl border border-white/10 bg-[#080B10] px-3 py-2 text-sm text-[#F0F0F0]"
          />
        </div>

        <button
          onClick={handleBuildTx}
          disabled={!jwtToken || buildLoading}
          className="rounded-xl bg-[#F2C12E] px-4 py-2 text-sm font-semibold text-[#0A0A0E] transition hover:bg-[#F2C12E]/90 disabled:opacity-50"
          type="button"
        >
          {buildLoading ? 'Building...' : 'Request XDR'}
        </button>

        <pre className="max-h-60 overflow-y-auto rounded-xl border border-white/10 bg-[#080B10] p-4 font-mono text-xs text-[#E5E7EB]">
          {buildResult}
        </pre>

        {pendingTx && (
          <div className="mt-4 space-y-3 rounded-xl border border-[#35D49A]/30 bg-[#35D49A]/10 p-4">
            <p className="text-sm font-semibold text-[#35D49A]">
              {pendingTx.submissionMethod === 'rpc'
                ? 'Soroban XDR ready. Sign with your wallet and submit via POST /api/v1/transactions/submit.'
                : 'Classic XDR ready. Sign with your wallet and submit to Horizon Testnet.'}
            </p>
            <button
              onClick={handleSignAndSubmit}
              disabled={submitLoading || !walletPublicKey}
              className="rounded-xl bg-[#35D49A] px-4 py-2 text-sm font-semibold text-[#080B10] transition hover:opacity-90 disabled:opacity-50"
              type="button"
            >
              {submitLoading ? 'Submitting...' : 'Sign and Submit'}
            </button>

            {submitStatus && (
              <div className={`text-sm font-medium ${submitError ? 'text-red-400' : 'text-[#35D49A]'}`}>
                {submitStatus}
              </div>
            )}

            {submitResult && (
              <pre className="max-h-40 overflow-y-auto rounded-xl border border-white/10 bg-[#080B10] p-3 font-mono text-xs text-[#E5E7EB]">
                {submitResult}
              </pre>
            )}
          </div>
        )}

        <div className="space-y-3 border-t border-white/10 pt-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#9CA3AF]">
            Inspect Soroban Transaction Status (GET /api/v1/transactions/:hash/status)
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={statusHash}
              onChange={(e) => setStatusHash(e.target.value)}
              placeholder="64-character hex transaction hash"
              className="min-w-[240px] flex-1 rounded-xl border border-white/10 bg-[#080B10] px-3 py-2 font-mono text-xs text-[#F0F0F0] focus:border-[#F2C12E] focus:outline-none"
            />
            <button
              onClick={() => void handleCheckTxStatus()}
              disabled={!jwtToken || !statusHash.trim() || statusLoading}
              className="rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs font-semibold text-white transition hover:bg-white/10 disabled:opacity-50"
              type="button"
            >
              {statusLoading ? 'Checking...' : 'GET /:hash/status'}
            </button>
          </div>
          {statusResult && (
            <pre className="max-h-48 overflow-y-auto rounded-xl border border-white/10 bg-[#080B10] p-3 font-mono text-xs text-[#E5E7EB]">
              {statusResult}
            </pre>
          )}
        </div>
      </div>
    </div>
  )
}

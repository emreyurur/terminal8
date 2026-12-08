import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  ChevronRight,
  Info,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import xlmLogo from '../../assets/xlm.svg'
import stellarLogo from '../../assets/stellar.svg'
import usdcLogo from '../../assets/usdc.svg'
import eurcLogo from '../../assets/eurc.svg'
import aquaLogo from '../../assets/aquarius.png'
import soroswapLogo from '../../assets/soroswap.svg'
import { useWallet } from '../../context/useWallet'
import { formatSignedCurrency } from '../../lib/format'
import { applyLivePoolApys } from '../../lib/positions'
import {
  fetchPoolById,
  type ListPoolsQuery,
  type PoolProtocolFilter,
  type PoolSortField,
  type SortOrder,
} from '../../services/terminal8Api'
import { usePortfolioDashboard } from '../../hooks/usePortfolioDashboard'
import { usePoolCatalog, mapApiPoolToDeFiPool, normalizeProtocol } from '../../hooks/usePools'
import type { RiskProfileModel } from '../../hooks/useRiskProfile'
import type { DeFiPool, LocalPosition, PoolDataStatus, RiskProfile, WalletBalance } from '../../types/stellar'
import { MetricValueFallback } from './MetricValueFallback'
import { PoolDetailsView } from './PoolDetailsView'
import { RiskRecommendationsSection } from './RiskRecommendationsSection'

class SafeErrorBoundary extends Component<
  { onReset: () => void; children: ReactNode },
  { hasError: boolean; errorMessage: string; errorStack: string }
> {
  constructor(props: { onReset: () => void; children: ReactNode }) {
    super(props)
    this.state = { hasError: false, errorMessage: '', errorStack: '' }
  }
  static getDerivedStateFromError(error: unknown) {
    return {
      hasError: true,
      errorMessage: error instanceof Error ? error.message : String(error),
      errorStack: error instanceof Error ? error.stack || '' : '',
    }
  }
  componentDidCatch(error: Error) {
    console.error('PoolDetailsView crashed:', error)
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="rounded-2xl border border-red-500/30 bg-[#111119] p-8 text-center">
          <p className="text-lg font-bold text-red-400">Unable to display pool details</p>
          <p className="mt-2 font-mono text-sm text-white">{this.state.errorMessage}</p>
          {this.state.errorStack && (
            <pre className="mt-4 max-h-40 overflow-auto rounded-lg bg-black/40 p-3 text-left text-xs text-[#9CA3AF]">
              {this.state.errorStack}
            </pre>
          )}
          <button
            onClick={() => {
              this.setState({ hasError: false, errorMessage: '', errorStack: '' })
              this.props.onReset()
            }}
            className="mt-6 rounded-xl bg-[#F2C12E] px-6 py-2.5 text-xs font-bold text-[#0D0D12]"
            type="button"
          >
            Back to Overview
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

const XLM_TESTNET_GUIDE_COMPLETED_KEY = 'terminal8_xlm_testnet_guide_completed_v1'
const POOLS_PER_PAGE = 20

function hasCompletedXlmTestnetGuide(): boolean {
  try {
    return localStorage.getItem(XLM_TESTNET_GUIDE_COMPLETED_KEY) === '1'
  } catch {
    return false
  }
}

function formatUsd(val: number | string): string {
  const num = Number(val) || 0
  return num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function formatAmount(val: number | string, decimals = 2): string {
  const num = Number(val) || 0
  return num.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
}

function formatTokenAmount(val: number | string): string {
  const num = Number(val) || 0
  if (num > 0 && num < 0.01) return '<0.01'
  return num.toLocaleString('en-US', { maximumFractionDigits: 2 })
}

function formatEarnedUsd(val: number): string {
  const decimals = Math.abs(val) > 0 && Math.abs(val) < 0.01 ? 4 : 2
  return formatSignedCurrency(val, decimals)
}

function pnlTextColor(value: number): string {
  if (value < 0) return 'text-[#FF5C6C]'
  if (value > 0) return 'text-[#35D49A]'
  return 'text-[#98A6B7]'
}

function healthScoreLabel(score: number): 'Trusted' | 'Moderate' | 'Risky' {
  if (score >= 75) return 'Trusted'
  if (score >= 50) return 'Moderate'
  return 'Risky'
}

function protocolBadgeStyle(protocolKey?: string): string {
  if (protocolKey === 'aquarius') return 'border-[#06B6D4]/30 bg-[#06B6D4]/10 text-[#22D3EE]'
  if (protocolKey === 'soroswap') return 'border-[#A855F7]/30 bg-[#A855F7]/10 text-[#C084FC]'
  return 'border-[#3B82F6]/30 bg-[#3B82F6]/10 text-[#93C5FD]'
}

function dataStatusMeta(status?: PoolDataStatus): { label: string; className: string } | null {
  if (!status || status === 'fresh') return null
  if (status === 'missing_price') {
    return { label: 'Unpriced', className: 'border-white/[0.08] bg-white/[0.04] text-[#98A6B7]' }
  }
  if (status === 'stale') {
    return { label: 'Stale', className: 'border-[#F2C12E]/25 bg-[#F2C12E]/10 text-[#F2C12E]' }
  }
  return { label: 'Incomplete', className: 'border-white/[0.08] bg-white/[0.04] text-[#98A6B7]' }
}

function parseOptionalNonNegative(raw: string): number | undefined {
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  const num = Number(trimmed)
  if (!Number.isFinite(num) || num < 0) return undefined
  return num
}

const TOKEN_COLORS: Record<string, string> = {
  XLM: '#3b82f6',
  USDC: '#10b981',
  AQUA: '#06b6d4',
  BTC: '#f59e0b',
  ETH: '#8b5cf6',
  EURC: '#6366f1',
  YRK: '#f59e0b',
}

function tokenBg(code: string): string {
  if (TOKEN_COLORS[code]) return TOKEN_COLORS[code]
  const palette = ['#3b82f6', '#8b5cf6', '#06b6d4', '#10b981', '#f59e0b', '#ef4444']
  let h = 0
  for (let i = 0; i < code.length; i++) h = (h * 31 + code.charCodeAt(i)) & 0xfff
  return palette[h % palette.length]
}

function TokenAvatar({ code = 'XLM' }: { code?: string; size?: string }) {
  const safeCode = typeof code === 'string' && code ? code : 'XLM'
  const upper = safeCode.toUpperCase()
  if (upper === 'XLM' || upper === 'YXLM') {
    return (
      <img
        alt={code}
        className="size-7 shrink-0 rounded-full bg-[#12121A] p-0.5 ring-2 ring-[#0D0D12]"
        src={xlmLogo}
      />
    )
  }
  if (upper === 'USDC') {
    return (
      <img
        alt={code}
        className="size-7 shrink-0 rounded-full bg-[#12121A] p-0.5 ring-2 ring-[#0D0D12]"
        src={usdcLogo}
      />
    )
  }
  if (upper === 'EURC') {
    return (
      <img
        alt={code}
        className="size-7 shrink-0 rounded-full bg-[#12121A] p-0.5 ring-2 ring-[#0D0D12]"
        src={eurcLogo}
      />
    )
  }
  if (upper === 'AQUA') {
    return (
      <img
        alt={code}
        className="size-7 shrink-0 rounded-full bg-[#12121A] p-0.5 ring-2 ring-[#0D0D12]"
        src={aquaLogo}
      />
    )
  }

  return (
    <div
      className="flex size-7 shrink-0 items-center justify-center rounded-full text-white shadow-inner ring-2 ring-[#0D0D12]"
      style={{ backgroundColor: tokenBg(code) }}
      title={code}
    >
      <svg className="size-3.5 opacity-90" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v12m-3-2.818.879.659c1.171.879 3.07.879 4.242 0 1.172-.879 1.172-2.303 0-3.182C13.536 12.219 12.768 12 12 12c-.725 0-1.45-.22-2.003-.659-1.106-.879-1.106-2.303 0-3.182s2.9-.879 4.006 0l.415.33M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
      </svg>
    </div>
  )
}

function SectionLabel({ children }: { children: ReactNode }) {
  return <h2 className="text-lg font-medium text-white">{children}</h2>
}

function SortColumnButton({
  active,
  direction,
  label,
  onClick,
}: {
  active: boolean
  direction: SortOrder
  label: string
  onClick: () => void
}) {
  return (
    <button
      className={`inline-flex items-center gap-1 text-left text-xs font-medium transition ${
        active ? 'text-[#F2C12E]' : 'text-[#718096] hover:text-white'
      }`}
      onClick={onClick}
      type="button"
    >
      <span>{label}</span>
      <span className="text-[10px] leading-none" aria-hidden="true">
        {active ? (direction === 'desc' ? '↓' : '↑') : '↕'}
      </span>
    </button>
  )
}

function findMatchingPool(pos: LocalPosition, allKnownPools: DeFiPool[], fallbackPool: DeFiPool): DeFiPool {
  if (!pos) return fallbackPool

  if (pos.poolId && pos.poolId.trim() !== '') {
    const cleanId = pos.poolId.trim().toLowerCase()
    const exactMatch = allKnownPools.find((p) => {
      const pId = (p.id || '').toLowerCase()
      const pContract = (p.contractId || '').toLowerCase()
      return (
        pId === cleanId ||
        pContract === cleanId ||
        (cleanId.length > 8 &&
          (pId.includes(cleanId) || cleanId.includes(pId) || pContract.includes(cleanId) || cleanId.includes(pContract)))
      )
    })
    if (exactMatch) return exactMatch
  }

  const posAssetClean = (pos.asset || '').trim().toUpperCase()
  if (posAssetClean && posAssetClean !== 'XLM' && posAssetClean !== 'USDC') {
    const tokenParts = posAssetClean.split('/').map((t) => t.trim())
    const targetToken = tokenParts.find((t) => t !== 'XLM' && t !== 'USDC') || posAssetClean

    const symbolMatch = allKnownPools.find((p) => {
      const pAsset = (p.asset || '').toUpperCase()
      const pSec = (p.secondaryAsset || '').toUpperCase()
      return (
        pAsset === targetToken ||
        pSec === targetToken ||
        `${pAsset}/${pSec}` === posAssetClean ||
        `${pSec}/${pAsset}` === posAssetClean
      )
    })
    if (symbolMatch) return symbolMatch
  }

  const basicMatch = allKnownPools.find((p) => (p.asset || '').toUpperCase() === posAssetClean && !p.secondaryAsset)
  if (basicMatch) return basicMatch

  return fallbackPool
}

export function DefiOperations({
  balances,
  onCatalogPoolsChange,
  onDetailRouteChange,
  onPositionAdded,
  onRetakeQuiz,
  onWithdrawn,
  positions,
  riskProfile,
  riskProfileModel,
  routeDetailTab,
  routePoolId,
  usdcBalance,
  xlmBalance,
}: {
  balances?: WalletBalance[]
  onCatalogPoolsChange?: (pools: DeFiPool[]) => void
  onDetailRouteChange: (poolId: string | null, detailTab: 'overview' | 'position') => void
  onPositionAdded: (pos: Omit<LocalPosition, 'id'>) => void
  onRetakeQuiz: () => void
  onWithdrawn: (id: string, amount: number) => void
  positions: LocalPosition[]
  riskProfile: RiskProfile | null
  riskProfileModel: RiskProfileModel
  routeDetailTab: 'overview' | 'position'
  routePoolId: string | null
  usdcBalance: number
  xlmBalance: number
}) {
  const selectedPoolId = routePoolId
  const detailTab = routeDetailTab

  // ─── DEL 1 Server-Side Discovery, Filtering, Sorting & Pagination State ───
  const [protocolFilter, setProtocolFilter] = useState<'all' | PoolProtocolFilter>('all')
  const [searchInput, setSearchInput] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false)
  const [minTvlInput, setMinTvlInput] = useState('')
  const [maxTvlInput, setMaxTvlInput] = useState('')
  const [minApyPctInput, setMinApyPctInput] = useState('')
  const [maxApyPctInput, setMaxApyPctInput] = useState('')
  const [minHealthInput, setMinHealthInput] = useState('')
  const [maxHealthInput, setMaxHealthInput] = useState('')
  const [sortBy, setSortBy] = useState<PoolSortField>('tvlUsd')
  const [sortOrder, setSortOrder] = useState<SortOrder>('desc')
  const [page, setPage] = useState(1)
  const [showXlmGuide, setShowXlmGuide] = useState(true)
  const [refreshSpinning, setRefreshSpinning] = useState(false)
  const refreshSpinTimer = useRef<number | null>(null)
  const [directLookup, setDirectLookup] = useState<{
    poolId: string
    pool: DeFiPool | null
    error: string | null
    loading: boolean
  } | null>(null)

  useEffect(() => {
    const trimmed = searchInput.trim()
    if (trimmed === debouncedSearch) return
    const timer = window.setTimeout(() => {
      setDebouncedSearch(trimmed)
      setPage(1)
    }, 280)
    return () => window.clearTimeout(timer)
  }, [searchInput, debouncedSearch])

  const catalogQuery = useMemo<ListPoolsQuery>(() => {
    const minTvlUsd = parseOptionalNonNegative(minTvlInput)
    const maxTvlUsd = parseOptionalNonNegative(maxTvlInput)
    const minApyPct = parseOptionalNonNegative(minApyPctInput)
    const maxApyPct = parseOptionalNonNegative(maxApyPctInput)
    const minHealthScore = parseOptionalNonNegative(minHealthInput)
    const maxHealthScore = parseOptionalNonNegative(maxHealthInput)

    return {
      ...(protocolFilter !== 'all' ? { protocol: protocolFilter } : {}),
      ...(debouncedSearch ? { search: debouncedSearch } : {}),
      ...(minTvlUsd !== undefined ? { minTvlUsd } : {}),
      ...(maxTvlUsd !== undefined ? { maxTvlUsd } : {}),
      // Backend expects APY ratio (e.g. 5% -> 0.05)
      ...(minApyPct !== undefined ? { minApy: Math.min(100, minApyPct / 100) } : {}),
      ...(maxApyPct !== undefined ? { maxApy: Math.min(100, maxApyPct / 100) } : {}),
      ...(minHealthScore !== undefined ? { minHealthScore: Math.min(100, minHealthScore) } : {}),
      ...(maxHealthScore !== undefined ? { maxHealthScore: Math.min(100, maxHealthScore) } : {}),
      sortBy,
      sortOrder,
      page,
      limit: POOLS_PER_PAGE,
    }
  }, [
    protocolFilter,
    debouncedSearch,
    minTvlInput,
    maxTvlInput,
    minApyPctInput,
    maxApyPctInput,
    minHealthInput,
    maxHealthInput,
    sortBy,
    sortOrder,
    page,
  ])

  const activeAdvancedFilterCount = [
    minTvlInput,
    maxTvlInput,
    minApyPctInput,
    maxApyPctInput,
    minHealthInput,
    maxHealthInput,
  ].filter((v) => v.trim() !== '').length

  const hasAnyFilter = protocolFilter !== 'all' || searchInput.trim() !== '' || activeAdvancedFilterCount > 0

  const clearAllFilters = () => {
    setProtocolFilter('all')
    setSearchInput('')
    setDebouncedSearch('')
    setMinTvlInput('')
    setMaxTvlInput('')
    setMinApyPctInput('')
    setMaxApyPctInput('')
    setMinHealthInput('')
    setMaxHealthInput('')
    setPage(1)
  }

  const handleSortFieldClick = (field: PoolSortField) => {
    setPage(1)
    if (sortBy === field) {
      setSortOrder((current) => (current === 'desc' ? 'asc' : 'desc'))
    } else {
      setSortBy(field)
      setSortOrder('desc')
    }
  }

  const openPoolDetails = (poolId: string, tab: 'overview' | 'position') => {
    onDetailRouteChange(poolId, tab)
  }

  const closePoolDetails = () => {
    onDetailRouteChange(null, 'overview')
  }

  const { connect, publicKey, status: walletStatus } = useWallet()
  const connected = walletStatus === 'CONNECTED' && Boolean(publicKey)
  const {
    state: portfolioDashboardState,
    refresh: refreshPortfolio,
    signIn: signInPortfolio,
    signingIn: signingInPortfolio,
    signInError: portfolioSignInError,
  } = usePortfolioDashboard(publicKey)
  const catalog = usePoolCatalog(catalogQuery)
  const [transactionMetricsSyncing, setTransactionMetricsSyncing] = useState(false)
  const metricsRefreshGeneration = useRef(0)
  const metricsRefreshTimers = useRef<number[]>([])

  const clearMetricsRefreshTimers = useCallback(() => {
    metricsRefreshTimers.current.forEach((timer) => window.clearTimeout(timer))
    metricsRefreshTimers.current = []
  }, [])

  const refreshPositionMetricsAfterTransaction = useCallback(() => {
    clearMetricsRefreshTimers()
    const generation = ++metricsRefreshGeneration.current
    setTransactionMetricsSyncing(true)
    void refreshPortfolio(false)

    const delays = [1_500, 3_500, 6_000]
    metricsRefreshTimers.current = delays.map((delay, index) => window.setTimeout(() => {
      void refreshPortfolio(true).finally(() => {
        const isFinalAttempt = index === delays.length - 1
        if (isFinalAttempt && generation === metricsRefreshGeneration.current) {
          setTransactionMetricsSyncing(false)
        }
      })
    }, delay))
  }, [clearMetricsRefreshTimers, refreshPortfolio])

  useEffect(() => () => {
    metricsRefreshGeneration.current += 1
    clearMetricsRefreshTimers()
    if (refreshSpinTimer.current !== null) {
      window.clearTimeout(refreshSpinTimer.current)
    }
  }, [clearMetricsRefreshTimers])

  const handleManualRefresh = () => {
    if (refreshSpinTimer.current !== null) {
      window.clearTimeout(refreshSpinTimer.current)
    }
    setRefreshSpinning(true)
    catalog.refresh()
    refreshSpinTimer.current = window.setTimeout(() => {
      setRefreshSpinning(false)
      refreshSpinTimer.current = null
    }, 650)
  }

  const isRefreshingPools = refreshSpinning || catalog.isFetching

  const portfolioAuthRequired = portfolioDashboardState.status === 'auth_required'
  const positionMetricsLoading =
    transactionMetricsSyncing || portfolioDashboardState.status === 'loading'
  const metricFallbackLabel = portfolioAuthRequired ? 'Sign in' : 'Unavailable'
  const activePools = catalog.pools

  useEffect(() => {
    if (catalog.status === 'success' && onCatalogPoolsChange) {
      onCatalogPoolsChange(catalog.pools)
    }
  }, [catalog.status, catalog.pools, onCatalogPoolsChange])

  const displayPositions = useMemo(() => {
    if (!publicKey) return []
    const apiPosList = portfolioDashboardState.status === 'success' ? portfolioDashboardState.data.portfolio.positions : []
    const validApiList = apiPosList.filter((apiP) => {
      if (!apiP) return false
      const cat = String(apiP.category || apiP.type || '').toUpperCase()
      if (cat === 'TOKEN' || cat === 'WALLET' || cat === 'BALANCE' || apiP.isToken === true || apiP.isLp === false) {
        return false
      }
      const pId = String(apiP.poolId ?? apiP.pool_id ?? apiP.contractId ?? apiP.contract_id ?? apiP.poolAddress ?? apiP.pool_address ?? '')
      const shares = Number(apiP.shares ?? apiP.lpShares ?? apiP.lp_shares ?? 0)
      if (!pId && shares <= 0 && cat !== 'AMM LP' && cat !== 'POOL') {
        return false
      }
      return true
    })
    const apiApyByPool = new Map<string, number>()
    const mappedApi: LocalPosition[] = validApiList.map((apiP, idx) => {
      const pId = String(apiP.poolId ?? apiP.pool_id ?? apiP.contractId ?? apiP.contract_id ?? apiP.poolAddress ?? apiP.pool_address ?? apiP.pool ?? apiP.id ?? '')
      const assetStr = String(apiP.asset ?? apiP.tokenSymbol ?? apiP.tokenCode ?? apiP.tokens ?? apiP.assetCode ?? apiP.asset_code ?? apiP.symbol ?? apiP.pair ?? apiP.assetA ?? apiP.asset_a ?? 'XLM')
      const rawCurrentValueUsd = apiP.currentValueUsd ?? apiP.valueUsd
      const rawPnlUsd = apiP.pnlUsd
      const rawApy = apiP.apy ?? apiP.estimatedApy
      const apiApy = rawApy != null && Number.isFinite(Number(rawApy)) ? Number(rawApy) : null
      if (pId && apiApy !== null) apiApyByPool.set(pId, apiApy)
      return {
        id: `api_pos_${idx}_${pId || assetStr}`,
        poolId: pId,
        asset: assetStr,
        amount: Number(apiP.amount ?? apiP.sharesOwned ?? apiP.shares ?? apiP.balance ?? 0),
        apy: apiApy ?? 0,
        openedAt: Number.isFinite(Number(apiP.timestamp ?? apiP.openedAt)) ? Number(apiP.timestamp ?? apiP.openedAt) : 0,
        hash: String(apiP.hash ?? apiP.txHash ?? ''),
        protocol: String(apiP.protocol ?? 'Stellar Classic'),
        status: String(apiP.status ?? 'SUCCESS'),
        timestamp: String(apiP.date ?? ''),
        category: (apiP.category as LocalPosition['category']) || 'AMM LP',
        currentValueUsd:
          rawCurrentValueUsd != null && Number.isFinite(Number(rawCurrentValueUsd))
            ? Number(rawCurrentValueUsd)
            : undefined,
        pnlUsd: rawPnlUsd != null && Number.isFinite(Number(rawPnlUsd)) ? Number(rawPnlUsd) : undefined,
        sharesOwned: Number(apiP.sharesOwned ?? apiP.shares ?? 0),
      }
    })
    const combined = [...positions]
    for (const p of mappedApi) {
      const existingIndex = combined.findIndex((candidate) => Boolean(candidate.poolId) && candidate.poolId === p.poolId)
      if (existingIndex >= 0) {
        const apiApy = apiApyByPool.get(p.poolId)
        combined[existingIndex] = {
          ...combined[existingIndex],
          ...(apiApy === undefined ? {} : { apy: apiApy }),
          currentValueUsd: p.currentValueUsd,
          pnlUsd: p.pnlUsd,
          sharesOwned: p.sharesOwned,
        }
      } else if (p.poolId) {
        combined.push(p)
      }
    }
    return applyLivePoolApys(combined, activePools)
  }, [activePools, publicKey, positions, portfolioDashboardState])

  const positionPools: DeFiPool[] = useMemo(
    () =>
      displayPositions.map((pos) => {
        const protocolKey = normalizeProtocol(pos.protocol)
        return {
          id: pos.poolId,
          asset: pos.asset || 'XLM',
          protocol: pos.protocol || 'Stellar Classic',
          protocolKey,
          depositSupported: true,
          singleAssetDepositSupported: protocolKey === 'classic',
          withdrawSupported: protocolKey === 'classic',
          apy: Number.isFinite(Number(pos.apy)) ? Number(pos.apy) : 0,
          apyAvailable: Number.isFinite(Number(pos.apy)),
          tvl: '--',
          tvlRaw: 0,
          depositsAvailable: false,
          risk: 'Conservative',
          riskDataAvailable: false,
          category: 'AMM LP',
          feeBp: 30,
          reputation: { liquidity: 0, age: 0, audit: 0, activity: 0 },
          method: 'addLiquidity()',
          rationale: 'Active user position liquidity pool.',
          contractId: pos.poolId || 'StellarClassicPool',
        }
      }),
    [displayPositions],
  )

  const matchedDirectPool = directLookup?.poolId === selectedPoolId ? directLookup.pool : null
  const allKnownPools = useMemo(
    () => [
      ...activePools,
      ...(matchedDirectPool ? [matchedDirectPool] : []),
      ...positionPools,
    ],
    [activePools, matchedDirectPool, positionPools],
  )

  const selectedPoolFromCache = allKnownPools.find((p) => p.id === selectedPoolId) ?? null

  // Direct backend lookup when user navigates to a recommended pool or URL not on the current catalog page.
  useEffect(() => {
    if (!selectedPoolId || selectedPoolFromCache) return
    const controller = new AbortController()
    queueMicrotask(() => {
      if (!controller.signal.aborted) {
        setDirectLookup({ poolId: selectedPoolId, pool: null, error: null, loading: true })
      }
    })
    fetchPoolById(selectedPoolId, controller.signal)
      .then((apiPool) => {
        if (!controller.signal.aborted) {
          setDirectLookup({
            poolId: selectedPoolId,
            pool: mapApiPoolToDeFiPool(apiPool),
            error: null,
            loading: false,
          })
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setDirectLookup({
            poolId: selectedPoolId,
            pool: null,
            error: err instanceof Error ? err.message : 'Pool could not be loaded.',
            loading: false,
          })
        }
      })
    return () => controller.abort()
  }, [selectedPoolId, selectedPoolFromCache])

  const selectedPool = selectedPoolFromCache
  const isDirectLoading = Boolean(selectedPoolId && !selectedPool && (!directLookup || directLookup.poolId !== selectedPoolId || directLookup.loading))
  const directError = selectedPoolId && !selectedPool && directLookup?.poolId === selectedPoolId ? directLookup.error : null
  const xlmFeaturedPool = activePools.find(
    (pool) =>
      pool.protocolKey === 'classic' &&
      (pool.asset?.toUpperCase() === 'XLM' || pool.secondaryAsset?.toUpperCase() === 'XLM'),
  ) ?? activePools.find(
    (pool) => pool.asset?.toUpperCase() === 'XLM' || pool.secondaryAsset?.toUpperCase() === 'XLM',
  )
  const featuredPools = xlmFeaturedPool
    ? [xlmFeaturedPool, ...activePools.filter((pool) => pool.id !== xlmFeaturedPool.id).slice(0, 2)]
    : activePools.slice(0, 3)

  const hasOpenPosition = displayPositions.length > 0
  const portfolioCheckComplete =
    !publicKey ||
    portfolioDashboardState.status === 'success' ||
    portfolioDashboardState.status === 'error' ||
    portfolioDashboardState.status === 'auth_required'
  const shouldShowXlmGuide = showXlmGuide && !hasOpenPosition && !hasCompletedXlmTestnetGuide() && portfolioCheckComplete

  useEffect(() => {
    if (!hasOpenPosition) return
    try {
      localStorage.setItem(XLM_TESTNET_GUIDE_COMPLETED_KEY, '1')
    } catch {
      /* ignore */
    }
  }, [hasOpenPosition])

  const getAvailableBalance = (assetCode?: string) => {
    if (!assetCode || typeof assetCode !== 'string') return 0
    if (!balances || balances.length === 0) {
      return assetCode === 'XLM' ? xlmBalance : usdcBalance
    }
    const matching = balances.filter(
      (b) => b.code && typeof b.code === 'string' && b.code.toUpperCase() === assetCode.toUpperCase(),
    )
    if (matching.length === 0) return 0
    return matching.reduce((max, b) => Math.max(max, Number(b.balance) || 0), 0)
  }

  if (isDirectLoading) {
    return (
      <div className="rounded-2xl border border-white/[0.08] bg-[#0C1118] p-12 text-center">
        <p className="text-sm text-[#98A6B7]">Loading pool details from Terminal8 API...</p>
      </div>
    )
  }

  if (directError) {
    return (
      <div className="rounded-2xl border border-white/[0.08] bg-[#0C1118] p-10 text-center">
        <p className="text-base font-semibold text-white">Pool not found</p>
        <p className="mt-1.5 text-xs text-[#98A6B7]">{directError}</p>
        <button
          className="mt-5 rounded-lg bg-[#F2C12E] px-5 py-2.5 text-xs font-semibold text-[#0D0D12] transition hover:bg-[#FDE047]"
          onClick={closePoolDetails}
          type="button"
        >
          Back to Overview
        </button>
      </div>
    )
  }

  if (selectedPool) {
    return (
      <SafeErrorBoundary onReset={closePoolDetails}>
        <PoolDetailsView
          available={getAvailableBalance(selectedPool.asset)}
          initialTab={detailTab}
          onBack={closePoolDetails}
          onTabChange={(tab) => openPoolDetails(selectedPool.id, tab)}
          onPositionAdded={onPositionAdded}
          onPositionRemoved={onWithdrawn}
          onPositionMetricsRefresh={refreshPositionMetricsAfterTransaction}
          pool={selectedPool}
          positionMetricsLoading={positionMetricsLoading}
          userPositions={displayPositions.filter(
            (p) => Boolean(p.poolId) && (p.poolId === selectedPool.id || (selectedPool.contractId && p.poolId === selectedPool.contractId)),
          )}
        />
      </SafeErrorBoundary>
    )
  }

  const rangeStart = catalog.total === 0 ? 0 : (catalog.page - 1) * catalog.limit + 1
  const rangeEnd = Math.min(catalog.total, catalog.page * catalog.limit)

  return (
    <div className="space-y-10">
      {/* ── My Positions Section ── */}
      {displayPositions.length > 0 && (
        <div className="space-y-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-lg font-medium text-white">My positions</h2>
              <p className="mt-1 text-sm text-[#9CA3AF]">Track supplied liquidity and accrued yield.</p>
            </div>
            {portfolioAuthRequired && (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[#3B82F6]/25 bg-[#101722] px-4 py-2.5">
                <span className="text-xs text-[#98A6B7]">
                  Sign in to load live USD supplied values and earned yield.
                </span>
                <button
                  className="h-8 shrink-0 rounded-lg bg-[#F2C12E] px-3.5 text-xs font-semibold text-[#0D0D12] transition hover:bg-[#FDE047] disabled:opacity-50"
                  disabled={signingInPortfolio}
                  onClick={() => void signInPortfolio()}
                  type="button"
                >
                  {signingInPortfolio ? 'Signing in…' : 'Sign In'}
                </button>
              </div>
            )}
          </div>

          {portfolioSignInError && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-300">
              {portfolioSignInError}
            </div>
          )}

          {(() => {
            const valuedPositions = displayPositions.filter((position) => Number.isFinite(position.currentValueUsd))
            const totalValUsd =
              valuedPositions.length > 0
                ? valuedPositions.reduce((acc, position) => acc + Number(position.currentValueUsd), 0)
                : null
            const weightedApy =
              totalValUsd !== null && totalValUsd > 0
                ? valuedPositions.reduce((acc, p) => acc + Number(p.currentValueUsd) * p.apy, 0) / Number(totalValUsd)
                : displayPositions.reduce((acc, p) => acc + p.apy, 0) / (displayPositions.length || 1)
            const pnlPositions = displayPositions.filter((position) => Number.isFinite(position.pnlUsd))
            const totalEarnedUsd =
              pnlPositions.length > 0
                ? pnlPositions.reduce((acc, position) => acc + Number(position.pnlUsd), 0)
                : null
            const displayCount = displayPositions.length
            const displayApy = Number.isFinite(weightedApy) ? weightedApy : 0

            return (
              <div className="grid grid-cols-2 overflow-hidden rounded-xl border border-white/[0.07] bg-[#0F141C] lg:grid-cols-4">
                <div className="p-4 sm:px-5">
                  <p className="text-xs text-[#718096]">Positions</p>
                  <p className="font-terminal mt-1.5 text-lg font-medium tabular-nums text-white">{displayCount}</p>
                </div>
                <div className="border-l border-white/[0.07] p-4 sm:px-5">
                  <p className="text-xs text-[#718096]">Supplied</p>
                  <p className="font-terminal mt-1.5 flex h-7 items-center text-lg font-medium tabular-nums text-white">
                    {totalValUsd === null ? (
                      <MetricValueFallback label={metricFallbackLabel} loading={positionMetricsLoading} />
                    ) : (
                      `$${formatUsd(totalValUsd)}`
                    )}
                  </p>
                </div>
                <div className="border-t border-white/[0.07] p-4 sm:px-5 lg:border-l lg:border-t-0">
                  <p className="text-xs text-[#718096]">Avg APY</p>
                  <p className="font-terminal mt-1.5 text-lg font-medium tabular-nums text-[#35D49A]">
                    {formatAmount(displayApy, 2)}%
                  </p>
                </div>
                <div className="border-l border-t border-white/[0.07] p-4 sm:px-5 lg:border-t-0">
                  <p className="text-xs text-[#718096]">Earned</p>
                  <p
                    className={`font-terminal mt-1.5 flex h-7 items-center text-lg font-medium tabular-nums ${
                      totalEarnedUsd === null ? 'text-[#98A6B7]' : pnlTextColor(totalEarnedUsd)
                    }`}
                  >
                    {totalEarnedUsd === null ? (
                      <MetricValueFallback label={metricFallbackLabel} loading={positionMetricsLoading} />
                    ) : (
                      formatEarnedUsd(totalEarnedUsd)
                    )}
                  </p>
                </div>
              </div>
            )
          })()}

          <div className="overflow-hidden rounded-xl border border-white/[0.07] bg-[#0F141C]">
            <div className="hidden grid-cols-[minmax(220px,2fr)_minmax(180px,1.2fr)_110px_minmax(170px,1.2fr)_100px] items-center gap-6 border-b border-white/[0.07] px-6 py-3.5 text-xs font-medium text-[#718096] lg:grid">
              <span>Position</span>
              <span>Supplied</span>
              <span>APY</span>
              <span>Earned</span>
              <span />
            </div>
            <div className="divide-y divide-white/[0.06]">
              {displayPositions.map((pos) => {
                const matchingPool = findMatchingPool(
                  pos,
                  allKnownPools,
                  positionPools.find((pool) => pool.id === pos.poolId) ?? positionPools[0],
                )
                const posValUsd = Number.isFinite(pos.currentValueUsd) ? Number(pos.currentValueUsd) : null
                const earnedUsd = Number.isFinite(pos.pnlUsd) ? Number(pos.pnlUsd) : null
                const posPair = matchingPool.secondaryAsset
                  ? `${matchingPool.asset} / ${matchingPool.secondaryAsset}`
                  : pos.asset === 'XLM'
                    ? 'XLM / USDC'
                    : `${pos.asset} / XLM`
                const openPosition = () => {
                  openPoolDetails(matchingPool.id, 'position')
                }

                return (
                  <div key={pos.id}>
                    <button
                      className="grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2 px-4 py-4 text-left transition hover:bg-white/[0.02] lg:hidden"
                      onClick={openPosition}
                      type="button"
                    >
                      <span className="flex min-w-0 items-center gap-3">
                        <TokenAvatar code={pos.asset} size="md" />
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium text-white">{posPair}</span>
                          <span className="mt-0.5 block truncate text-xs text-[#718096]">{matchingPool.protocol}</span>
                        </span>
                      </span>
                      <span className="flex items-center gap-2 text-sm font-medium text-[#35D49A]">
                        {formatAmount(pos.apy, 2)}% <ChevronRight size={16} className="text-[#718096]" />
                      </span>
                      <span className="col-start-1 flex min-h-5 items-center gap-1 text-xs text-[#98A6B7]">
                        {formatTokenAmount(pos.amount)} {pos.asset} <span aria-hidden="true">&middot;</span>{' '}
                        {posValUsd === null ? (
                          <MetricValueFallback compact label={metricFallbackLabel} loading={positionMetricsLoading} />
                        ) : (
                          `$${formatUsd(posValUsd)}`
                        )}
                      </span>
                      <span
                        className={`col-start-2 flex min-h-5 items-center justify-end text-right text-xs ${
                          earnedUsd === null ? 'text-[#98A6B7]' : pnlTextColor(earnedUsd)
                        }`}
                      >
                        {earnedUsd === null ? (
                          <MetricValueFallback compact label={metricFallbackLabel} loading={positionMetricsLoading} />
                        ) : (
                          formatEarnedUsd(earnedUsd)
                        )}
                      </span>
                    </button>

                    <div className="hidden grid-cols-[minmax(220px,2fr)_minmax(180px,1.2fr)_110px_minmax(170px,1.2fr)_100px] items-center gap-6 px-6 py-4 transition hover:bg-white/[0.02] lg:grid">
                      <div className="flex min-w-0 items-center gap-3">
                        <TokenAvatar code={pos.asset} size="md" />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-white">{posPair}</p>
                          <p className="mt-0.5 truncate text-xs text-[#718096]">{matchingPool.protocol}</p>
                        </div>
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-white">
                          {formatTokenAmount(pos.amount)} {pos.asset}
                        </p>
                        <p className="mt-0.5 flex min-h-5 items-center text-xs text-[#718096]">
                          {posValUsd === null ? (
                            <MetricValueFallback compact label={metricFallbackLabel} loading={positionMetricsLoading} />
                          ) : (
                            `$${formatUsd(posValUsd)}`
                          )}
                        </p>
                      </div>
                      <span className="text-sm font-medium text-[#35D49A]">{formatAmount(pos.apy, 2)}%</span>
                      <div className="min-w-0">
                        <p
                          className={`flex min-h-5 items-center truncate text-sm font-medium ${
                            earnedUsd === null ? 'text-[#98A6B7]' : pnlTextColor(earnedUsd)
                          }`}
                        >
                          {earnedUsd === null ? (
                            <MetricValueFallback compact label={metricFallbackLabel} loading={positionMetricsLoading} />
                          ) : (
                            formatEarnedUsd(earnedUsd)
                          )}
                        </p>
                      </div>
                      <button
                        className="h-9 rounded-md bg-[#1A2230] px-4 text-sm font-medium text-white transition hover:bg-[#222C3B]"
                        onClick={openPosition}
                        type="button"
                      >
                        Manage
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}

      {/* ── DEL 3: Risk Profile & Personalized Recommendations ── */}
      <RiskRecommendationsSection
        connected={connected}
        model={riskProfileModel}
        onConnectWallet={() => void connect()}
        onOpenQuiz={onRetakeQuiz}
        onSelectPool={(poolId) => openPoolDetails(poolId, 'overview')}
      />

      {/* ── Featured Pools Strip ── */}
      {featuredPools.length > 0 && (
        <div>
          <SectionLabel>Featured pools</SectionLabel>

          {shouldShowXlmGuide && xlmFeaturedPool && (
            <div
              className="animate-fade-slide-up relative mt-4 flex flex-col gap-4 overflow-hidden rounded-lg border border-[#3B82F6]/30 bg-[#101722] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
              role="status"
            >
              <div className="flex min-w-0 items-start gap-3">
                <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-[#3B82F6]/12 text-[#70A5FF]">
                  <Info aria-hidden="true" size={17} />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white">Testnet quick start</p>
                  <p className="mt-1 max-w-3xl text-xs leading-5 text-[#98A6B7]">
                    Open the highlighted XLM pool and choose <span className="font-medium text-[#D7DEE8]">Single asset</span> to test deposits and withdrawals using the Testnet XLM already in your wallet.
                  </p>
                  <p className="mt-1 text-[11px] leading-4 text-[#718096]">
                    Live metrics note: Testnet pools with low swap volume or unpriced custom tokens may show 0% APY or unpriced TVL.
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2 pl-11 sm:pl-0">
                <button
                  className="h-8 rounded-md bg-[#3B82F6] px-3 text-xs font-semibold text-white transition hover:bg-[#4B8CF7]"
                  onClick={() => {
                    setShowXlmGuide(false)
                    openPoolDetails(xlmFeaturedPool.id, 'overview')
                  }}
                  type="button"
                >
                  Try XLM pool
                </button>
                <button
                  aria-label="Dismiss Testnet quick start"
                  className="flex size-8 items-center justify-center rounded-md text-[#7D899A] transition hover:bg-white/[0.06] hover:text-white"
                  onClick={() => setShowXlmGuide(false)}
                  type="button"
                >
                  <X aria-hidden="true" size={16} />
                </button>
              </div>
            </div>
          )}

          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {featuredPools.map((pool) => {
              const pairLabel = pool.secondaryAsset ? `${pool.asset} / ${pool.secondaryAsset}` : pool.asset
              const isGuidedXlmPool = shouldShowXlmGuide && pool.id === xlmFeaturedPool?.id
              return (
                <div
                  key={`featured-${pool.id}`}
                  onClick={() => openPoolDetails(pool.id, 'overview')}
                  className={`group relative cursor-pointer overflow-hidden rounded-xl border p-5 transition-all duration-200 ${
                    selectedPoolId === pool.id
                      ? 'border-[#F2C12E]/55 bg-[#171A1D]'
                      : isGuidedXlmPool
                        ? 'border-[#3B82F6]/55 bg-[#111D2B] ring-1 ring-[#3B82F6]/20'
                        : 'border-white/[0.07] bg-[#101923] hover:border-white/[0.16] hover:bg-[#131E29]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div className="flex shrink-0">
                        <TokenAvatar code={pool.asset} />
                        {pool.secondaryAsset && (
                          <div className="-ml-2.5">
                            <TokenAvatar code={pool.secondaryAsset} />
                          </div>
                        )}
                      </div>
                      <span className="truncate text-sm font-semibold text-[#F0F0F0]">{pairLabel}</span>
                      {isGuidedXlmPool && (
                        <span className="shrink-0 rounded-full border border-[#3B82F6]/30 bg-[#0E1B2C] px-2 py-0.5 text-[10px] font-semibold text-[#70A5FF]">
                          Start here
                        </span>
                      )}
                    </div>
                    <span className="shrink-0 rounded-full border border-white/[0.08] px-2.5 py-1 text-[10px] font-medium text-[#98A6B7]">
                      {pool.tvl} TVL
                    </span>
                  </div>

                  <div className="mt-4 flex items-end justify-between">
                    <div>
                      <p className="text-3xl font-medium leading-8 text-[#F2C12E]">
                        {pool.apyAvailable ? `${pool.apy.toFixed(2)}%` : '--'}{' '}
                        <span className="text-xs font-medium text-[#F2C12E]">APY</span>
                      </p>
                      <p className="mt-1 text-xs text-[#9CA3AF]">{pool.protocol}</p>
                    </div>
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-white/[0.05] text-[#98A6B7] transition group-hover:bg-[#F2C12E]/10 group-hover:text-[#F2C12E]">
                      <ChevronRight size={16} />
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* ── DEL 1: Live Multi-Protocol Pool Discovery, Filtering & Sorting ── */}
      <div className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <SectionLabel>Live Stellar Liquidity Pools</SectionLabel>
            <p className="mt-1 text-xs text-[#98A6B7]">
              Real-time multi-protocol discovery across Stellar Classic, Aquarius, and Soroswap with server-side filtering and sorting.
            </p>
          </div>

          <button
            aria-label="Refresh live pools"
            className={`inline-flex h-8 items-center gap-1.5 self-start rounded-lg border px-3 text-xs font-medium transition sm:self-auto ${
              isRefreshingPools
                ? 'border-[#F2C12E]/40 bg-[#141C27] text-white'
                : 'border-white/[0.08] bg-[#0F141C] text-[#98A6B7] hover:border-white/[0.2] hover:text-white'
            }`}
            onClick={handleManualRefresh}
            title="Refresh live pool data"
            type="button"
          >
            <RefreshCw
              className={`size-3.5 transition-transform ${isRefreshingPools ? 'animate-spin text-[#F2C12E]' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>

        {/* Protocol Filter Tabs + Search + Sort + Range Filter Toggle */}
        <div className="flex flex-col gap-3 border-b border-white/[0.07] pb-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-2 overflow-x-auto pb-1 lg:pb-0">
            {(
              [
                { key: 'all', label: 'All Protocols' },
                { key: 'classic', label: 'Stellar Classic' },
                { key: 'aquarius', label: 'Aquarius' },
                { key: 'soroswap', label: 'Soroswap' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                onClick={() => {
                  setProtocolFilter(tab.key)
                  setPage(1)
                }}
                type="button"
                className={`flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-4 text-xs font-medium transition-colors ${
                  protocolFilter === tab.key
                    ? 'border-[#F2C12E]/55 bg-[#F2C12E]/10 text-white'
                    : 'border-transparent bg-[#141A24] text-[#98A6B7] hover:bg-[#19212D] hover:text-white'
                }`}
              >
                {tab.key === 'classic' && <img src={stellarLogo} alt="" className="size-4" />}
                {tab.key === 'aquarius' && <img src={aquaLogo} alt="" className="size-4 rounded-full" />}
                {tab.key === 'soroswap' && <img src={soroswapLogo} alt="" className="size-4" />}
                <span>{tab.label}</span>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Search */}
            <div className="relative flex-1 sm:flex-initial">
              <Search aria-hidden="true" className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#718096]" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search asset (e.g. XLM, USDC)..."
                className="h-9 w-full rounded-lg border border-white/[0.08] bg-[#141A24] pl-9 pr-3 text-xs text-white placeholder-[#718096] outline-none transition focus:border-[#F2C12E]/45 sm:w-52"
              />
            </div>

            {/* Sort Field & Min/Max Order */}
            <div className="flex items-center gap-1.5">
              <label className="sr-only" htmlFor="pool-sort-field">
                Sort pools by
              </label>
              <select
                id="pool-sort-field"
                className="h-9 rounded-lg border border-white/[0.08] bg-[#141A24] px-2.5 text-xs font-medium text-white outline-none transition focus:border-[#F2C12E]/45"
                value={sortBy}
                onChange={(e) => {
                  setSortBy(e.target.value as PoolSortField)
                  setPage(1)
                }}
              >
                <option value="tvlUsd">Sort: Liquidity (TVL)</option>
                <option value="estimatedApy">Sort: APY</option>
                <option value="healthScore">Sort: Health Score</option>
                <option value="feeBp">Sort: Fee</option>
                <option value="lastSyncedAt">Sort: Last Synced</option>
              </select>

              <button
                aria-label={sortOrder === 'desc' ? 'Sorting max to min, switch to min to max' : 'Sorting min to max, switch to max to min'}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#141A24] px-3 text-xs font-medium text-[#D7DEE8] transition hover:border-[#F2C12E]/40 hover:text-white"
                onClick={() => {
                  setSortOrder((d) => (d === 'desc' ? 'asc' : 'desc'))
                  setPage(1)
                }}
                type="button"
              >
                {sortOrder === 'desc' ? (
                  <>
                    <ArrowDownWideNarrow className="size-3.5 text-[#F2C12E]" aria-hidden="true" />
                    <span>High to Low</span>
                  </>
                ) : (
                  <>
                    <ArrowUpNarrowWide className="size-3.5 text-[#F2C12E]" aria-hidden="true" />
                    <span>Low to High</span>
                  </>
                )}
              </button>
            </div>

            {/* Advanced Filters Toggle */}
            <button
              aria-expanded={showAdvancedFilters}
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition ${
                showAdvancedFilters || activeAdvancedFilterCount > 0
                  ? 'border-[#F2C12E]/50 bg-[#F2C12E]/10 text-[#F2C12E]'
                  : 'border-white/[0.08] bg-[#141A24] text-[#D7DEE8] hover:border-white/[0.2] hover:text-white'
              }`}
              onClick={() => setShowAdvancedFilters((v) => !v)}
              type="button"
            >
              <SlidersHorizontal className="size-3.5" aria-hidden="true" />
              <span>Filters</span>
              {activeAdvancedFilterCount > 0 && (
                <span className="rounded-full bg-[#F2C12E] px-1.5 py-px text-[10px] font-bold text-[#0D0D12]">
                  {activeAdvancedFilterCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Collapsible Min/Max Range Filters (TVL, APY, Health Score) */}
        {showAdvancedFilters && (
          <div className="rounded-xl border border-white/[0.08] bg-[#0F141C] p-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <p className="mb-1.5 text-[11px] font-medium text-[#98A6B7]">Liquidity / TVL (USD)</p>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    aria-label="Minimum TVL in USD"
                    className="h-9 rounded-lg border border-white/[0.08] bg-[#080B10] px-3 text-xs text-white placeholder-[#657284] outline-none focus:border-[#F2C12E]/50"
                    min={0}
                    onChange={(e) => {
                      setMinTvlInput(e.target.value)
                      setPage(1)
                    }}
                    placeholder="Min $"
                    type="number"
                    value={minTvlInput}
                  />
                  <input
                    aria-label="Maximum TVL in USD"
                    className="h-9 rounded-lg border border-white/[0.08] bg-[#080B10] px-3 text-xs text-white placeholder-[#657284] outline-none focus:border-[#F2C12E]/50"
                    min={0}
                    onChange={(e) => {
                      setMaxTvlInput(e.target.value)
                      setPage(1)
                    }}
                    placeholder="Max $"
                    type="number"
                    value={maxTvlInput}
                  />
                </div>
              </div>

              <div>
                <p className="mb-1.5 text-[11px] font-medium text-[#98A6B7]">Estimated APY (%)</p>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    aria-label="Minimum APY percent"
                    className="h-9 rounded-lg border border-white/[0.08] bg-[#080B10] px-3 text-xs text-white placeholder-[#657284] outline-none focus:border-[#F2C12E]/50"
                    min={0}
                    onChange={(e) => {
                      setMinApyPctInput(e.target.value)
                      setPage(1)
                    }}
                    placeholder="Min %"
                    step="0.01"
                    type="number"
                    value={minApyPctInput}
                  />
                  <input
                    aria-label="Maximum APY percent"
                    className="h-9 rounded-lg border border-white/[0.08] bg-[#080B10] px-3 text-xs text-white placeholder-[#657284] outline-none focus:border-[#F2C12E]/50"
                    min={0}
                    onChange={(e) => {
                      setMaxApyPctInput(e.target.value)
                      setPage(1)
                    }}
                    placeholder="Max %"
                    step="0.01"
                    type="number"
                    value={maxApyPctInput}
                  />
                </div>
              </div>

              <div>
                <p className="mb-1.5 text-[11px] font-medium text-[#98A6B7]">Health Score (0 – 100)</p>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    aria-label="Minimum health score"
                    className="h-9 rounded-lg border border-white/[0.08] bg-[#080B10] px-3 text-xs text-white placeholder-[#657284] outline-none focus:border-[#F2C12E]/50"
                    max={100}
                    min={0}
                    onChange={(e) => {
                      setMinHealthInput(e.target.value)
                      setPage(1)
                    }}
                    placeholder="Min 0"
                    type="number"
                    value={minHealthInput}
                  />
                  <input
                    aria-label="Maximum health score"
                    className="h-9 rounded-lg border border-white/[0.08] bg-[#080B10] px-3 text-xs text-white placeholder-[#657284] outline-none focus:border-[#F2C12E]/50"
                    max={100}
                    min={0}
                    onChange={(e) => {
                      setMaxHealthInput(e.target.value)
                      setPage(1)
                    }}
                    placeholder="Max 100"
                    type="number"
                    value={maxHealthInput}
                  />
                </div>
              </div>
            </div>

            {hasAnyFilter && (
              <div className="mt-3 flex justify-end border-t border-white/[0.06] pt-3">
                <button
                  className="text-xs font-medium text-[#F2C12E] hover:underline"
                  onClick={clearAllFilters}
                  type="button"
                >
                  Clear all filters
                </button>
              </div>
            )}
          </div>
        )}

        {/* Result summary strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#718096]">
          <span>
            {catalog.status === 'loading'
              ? 'Loading live pools...'
              : `Showing ${rangeStart}–${rangeEnd} of ${catalog.total} live pools`}
          </span>
        </div>

        {/* Pools Table */}
        <div className="overflow-hidden rounded-xl border border-white/[0.07] bg-[#0C1118]">
          {/* Desktop Table Header with Sortable Columns */}
          <div className="hidden grid-cols-[minmax(0,2.5fr)_110px_145px_155px_85px_110px] items-center gap-5 border-b border-white/[0.07] px-6 py-3.5 lg:grid">
            <span className="text-xs font-medium text-[#718096]">Pool &amp; Protocol</span>
            <SortColumnButton
              active={sortBy === 'estimatedApy'}
              direction={sortOrder}
              label="APY"
              onClick={() => handleSortFieldClick('estimatedApy')}
            />
            <SortColumnButton
              active={sortBy === 'tvlUsd'}
              direction={sortOrder}
              label="Liquidity (TVL)"
              onClick={() => handleSortFieldClick('tvlUsd')}
            />
            <SortColumnButton
              active={sortBy === 'healthScore'}
              direction={sortOrder}
              label="Health Score"
              onClick={() => handleSortFieldClick('healthScore')}
            />
            <SortColumnButton
              active={sortBy === 'feeBp'}
              direction={sortOrder}
              label="Fee"
              onClick={() => handleSortFieldClick('feeBp')}
            />
            <span className="text-xs font-medium text-[#718096]">Action</span>
          </div>

          <div className={`divide-y divide-white/[0.04] transition-opacity duration-200 ${isRefreshingPools && catalog.status === 'success' ? 'opacity-60' : 'opacity-100'}`}>
            {activePools.map((pool) => {
              const score = Number.isFinite(Number(pool.compositeScore)) ? Math.round(Number(pool.compositeScore)) : null
              const label = score === null ? null : healthScoreLabel(score)
              const pairLabel = pool.secondaryAsset ? `${pool.asset} / ${pool.secondaryAsset}` : pool.asset
              const isSelected = selectedPoolId === pool.id
              const isRecommended =
                riskProfileModel.recommendedPoolIds.has(pool.id) ||
                (!riskProfileModel.completedProfile && pool.riskDataAvailable && riskProfile ? pool.risk === riskProfile : false)
              const statusBadge = dataStatusMeta(pool.dataStatus)
              const canDirectDeposit = pool.depositSupported === true

              return (
                <div key={pool.id}>
                  {/* Mobile row */}
                  <button
                    className={`grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2 px-4 py-4 text-left transition-colors lg:hidden ${
                      isSelected ? 'bg-[#F2C12E]/[0.06]' : 'hover:bg-white/[0.025]'
                    }`}
                    onClick={() => openPoolDetails(pool.id, 'overview')}
                    type="button"
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <span className="flex shrink-0">
                        <TokenAvatar code={pool.asset} />
                        {pool.secondaryAsset && (
                          <span className="-ml-2.5">
                            <TokenAvatar code={pool.secondaryAsset} />
                          </span>
                        )}
                      </span>
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-medium text-white">{pairLabel}</span>
                          {isRecommended && (
                            <span className="shrink-0 rounded-full border border-[#35D49A]/25 bg-[#35D49A]/15 px-1.5 py-px text-[10px] font-semibold text-[#35D49A]">
                              Match
                            </span>
                          )}
                        </span>
                        <span className="mt-0.5 flex items-center gap-1.5 text-xs text-[#718096]">
                          <span>{pool.protocol}</span>
                          <span>&middot;</span>
                          <span>{pool.feeBp != null ? `${(pool.feeBp / 100).toFixed(2)}%` : '--'}</span>
                        </span>
                      </span>
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="text-sm font-medium text-[#35D49A]">
                        {pool.apyAvailable ? `${pool.apy.toFixed(2)}%` : '--'}
                      </span>
                      <ChevronRight size={16} className="text-[#718096]" />
                    </span>
                    <span className="col-start-1 text-xs text-[#718096]">
                      TVL: <strong className="font-medium text-[#D7DEE8]">{pool.tvl}</strong>
                    </span>
                    <span className="col-start-2 text-right text-xs text-[#98A6B7]">
                      Health: {score === null ? '--' : `${score} · ${label}`}
                    </span>
                  </button>

                  {/* Desktop row */}
                  <div
                    onClick={() => openPoolDetails(pool.id, 'overview')}
                    className={`hidden cursor-pointer grid-cols-[minmax(0,2.5fr)_110px_145px_155px_85px_110px] items-center gap-5 px-6 py-4 transition-colors lg:grid ${
                      isSelected ? 'bg-[#F2C12E]/[0.06]' : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    {/* Pool & Protocol */}
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex shrink-0">
                        <TokenAvatar code={pool.asset} />
                        {pool.secondaryAsset && (
                          <div className="-ml-2.5">
                            <TokenAvatar code={pool.secondaryAsset} />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-sm font-medium text-[#F0F0F0]">{pairLabel}</span>
                          <span className={`shrink-0 rounded border px-1.5 py-px text-[10px] font-medium ${protocolBadgeStyle(pool.protocolKey)}`}>
                            {pool.protocolKey === 'aquarius'
                              ? 'Aquarius'
                              : pool.protocolKey === 'soroswap'
                                ? 'Soroswap'
                                : 'Classic'}
                          </span>
                          {isRecommended && (
                            <span className="shrink-0 rounded-full border border-[#35D49A]/25 bg-[#35D49A]/15 px-2 py-0.5 text-[10px] font-semibold text-[#35D49A]">
                              Recommended
                            </span>
                          )}
                          {statusBadge && (
                            <span className={`shrink-0 rounded border px-1.5 py-px text-[10px] ${statusBadge.className}`}>
                              {statusBadge.label}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 truncate text-xs text-[#718096]">
                          {pool.protocol}
                          {pool.metricsSource ? ` · ${pool.metricsSource}` : ''}
                        </p>
                      </div>
                    </div>

                    {/* APY */}
                    <div>
                      <span className="text-sm font-medium tabular-nums text-[#35D49A]">
                        {pool.apyAvailable ? `${pool.apy.toFixed(2)}%` : '--'}
                      </span>
                      {pool.rewardApy != null && pool.rewardApy > 0 && (
                        <p className="text-[10px] text-[#F2C12E]">+{pool.rewardApy.toFixed(2)}% rewards</p>
                      )}
                    </div>

                    {/* TVL & 24h Vol */}
                    <div>
                      <span className="block text-sm font-medium tabular-nums text-[#D7DEE8]">{pool.tvl}</span>
                      {pool.volume24h && pool.volume24h !== '--' && (
                        <span className="text-[11px] text-[#718096]">Vol {pool.volume24h}</span>
                      )}
                    </div>

                    {/* Health Score */}
                    <div className="flex items-center">
                      <span
                        className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium leading-none ${
                          label === null
                            ? 'border-white/[0.08] bg-white/[0.035] text-[#7D899A]'
                            : label === 'Trusted'
                              ? 'border-[#35D49A]/20 bg-[#35D49A]/[0.07] text-[#35D49A]'
                              : label === 'Moderate'
                                ? 'border-[#F2C12E]/20 bg-[#F2C12E]/[0.07] text-[#F2C12E]'
                                : 'border-red-400/20 bg-red-400/[0.07] text-red-400'
                        }`}
                      >
                        {score === null ? (
                          <span>Unavailable</span>
                        ) : (
                          <>
                            <span className="tabular-nums">{score}</span>
                            <span className="opacity-50">&middot;</span>
                            <span>{label}</span>
                          </>
                        )}
                      </span>
                    </div>

                    {/* Fee */}
                    <span className="font-mono text-xs tabular-nums text-[#98A6B7]">
                      {pool.feeBp != null ? `${(pool.feeBp / 100).toFixed(2)}%` : '--'}
                    </span>

                    {/* Action */}
                    <div className="flex items-center justify-start">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          openPoolDetails(pool.id, 'overview')
                        }}
                        className={`h-9 w-[92px] rounded-md px-3 text-xs font-semibold transition-all ${
                          isSelected
                            ? 'bg-[#F2C12E] text-[#0D0D12]'
                            : canDirectDeposit
                              ? 'bg-[#1A2230] text-[#F0F0F0] hover:bg-[#222C3B]'
                              : 'border border-white/[0.1] bg-transparent text-[#D7DEE8] hover:border-white/[0.22] hover:text-white'
                        }`}
                      >
                        {isSelected ? 'Selected' : canDirectDeposit ? 'Deposit' : 'Inspect'}
                      </button>
                    </div>
                  </div>
                </div>
              )
            })}

            {catalog.status === 'loading' && (
              <div className="px-6 py-10 text-center text-sm text-[#7D899A]">Loading live pool metrics...</div>
            )}
            {catalog.status === 'error' && (
              <div className="px-6 py-10 text-center">
                <p className="text-sm text-[#98A6B7]">Live pool metrics are currently unavailable.</p>
                {catalog.error && <p className="mt-1 text-xs text-[#657284]">{catalog.error}</p>}
                <button
                  className="mt-3 rounded-lg bg-[#1A2230] px-4 py-2 text-xs font-medium text-white hover:bg-[#222C3B]"
                  onClick={catalog.refresh}
                  type="button"
                >
                  Retry
                </button>
              </div>
            )}
            {catalog.status === 'success' && activePools.length === 0 && (
              <div className="px-6 py-10 text-center">
                <p className="text-sm text-[#98A6B7]">No pools match the selected filters.</p>
                {hasAnyFilter && (
                  <button
                    className="mt-3 rounded-lg border border-white/[0.1] px-4 py-1.5 text-xs font-medium text-[#F2C12E] hover:border-[#F2C12E]/40"
                    onClick={clearAllFilters}
                    type="button"
                  >
                    Reset filters
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Pagination Footer */}
          {catalog.status === 'success' && catalog.totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-white/[0.07] bg-[#0F141C] px-5 py-3 text-xs text-[#98A6B7]">
              <span>
                Page <strong className="text-white">{catalog.page}</strong> of{' '}
                <strong className="text-white">{catalog.totalPages}</strong> ({catalog.total} pools)
              </span>
              <div className="flex items-center gap-2">
                <button
                  className="inline-flex h-8 items-center rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 text-xs font-medium text-white transition hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-40"
                  disabled={catalog.page <= 1 || catalog.isFetching}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  type="button"
                >
                  Previous
                </button>
                <button
                  className="inline-flex h-8 items-center rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 text-xs font-medium text-white transition hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-40"
                  disabled={catalog.page >= catalog.totalPages || catalog.isFetching}
                  onClick={() => setPage((p) => Math.min(catalog.totalPages, p + 1))}
                  type="button"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  fetchPoolsCatalog,
  type ApiPoolResponse,
  type ListPoolsQuery,
  type PoolDashboardResponse,
  type PoolRiskResponse,
} from '../services/terminal8Api'
import type {
  DeFiPool,
  PoolDataStatus,
  PoolProtocol,
  PoolReputation,
  ReserveDataStatus,
  RiskProfile,
} from '../types/stellar'

export type ApiPool = ApiPoolResponse

export function normalizeProtocol(protocol?: string): PoolProtocol {
  const normalized = String(protocol ?? 'classic').toLowerCase()
  if (normalized === 'aquarius' || normalized.includes('aquarius')) return 'aquarius'
  if (normalized === 'soroswap' || normalized.includes('soroswap')) return 'soroswap'
  return 'classic'
}

export function formatProtocolLabel(protocol?: string): string {
  const key = normalizeProtocol(protocol)
  if (key === 'aquarius') return 'Aquarius AMM'
  if (key === 'soroswap') return 'Soroswap AMM'
  return 'Stellar Classic'
}

function mapRiskToReputation(risk?: PoolRiskResponse): PoolReputation {
  return {
    liquidity: Math.round((Number(risk?.tvlScore) || 0) * 0.4),
    age: Math.round((Number(risk?.volatilityScore) || 0) * 0.2),
    audit: Math.round((Number(risk?.trustScore) || 0) * 0.2),
    activity: Math.round((Number(risk?.apyScore) || 0) * 0.2),
  }
}

function mapRiskLevel(level?: string): RiskProfile {
  const normalized = level?.toUpperCase()
  if (normalized === 'LOW') return 'Conservative'
  if (normalized === 'HIGH') return 'Aggressive'
  return 'Moderate'
}

function deriveRiskProfileFromHealth(healthScore: number | null, depositsAvailable: boolean): RiskProfile {
  if (healthScore === null) return 'Moderate'
  if (healthScore >= 67 && depositsAvailable) return 'Conservative'
  if (healthScore <= 33 || !depositsAvailable) return 'Aggressive'
  return 'Moderate'
}

export function formatUsdCompact(value: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    notation: value >= 1_000 ? 'compact' : 'standard',
    maximumFractionDigits: value >= 1_000 ? 2 : 0,
  }).format(value)
}

function parseFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const num = Number(value)
  return Number.isFinite(num) ? num : null
}

function isXlmPool(pool: ApiPool): boolean {
  return pool.assetACode?.toUpperCase() === 'XLM' || pool.assetBCode?.toUpperCase() === 'XLM'
}

export function prioritizeXlmPool(pools: ApiPool[], limit: number): ApiPool[] {
  const limited = pools.slice(0, limit)
  if (limited.some(isXlmPool)) return limited

  const xlmPool = pools.find(isXlmPool)
  return xlmPool ? [xlmPool, ...limited.slice(0, Math.max(0, limit - 1))] : limited
}

export function mapApiPoolToDeFiPool(
  pool: ApiPool,
  metrics: { risk?: PoolRiskResponse; dashboard?: PoolDashboardResponse } = {},
): DeFiPool {
  const protocolKey = normalizeProtocol(pool.protocol)
  const dashboardSupplied = parseFiniteNumber(metrics.dashboard?.vaultOverview?.totalSupplied)
  const catalogTvlUsd = parseFiniteNumber(pool.tvlUsd)
  const supplied = dashboardSupplied ?? catalogTvlUsd
  const depositsAvailable = supplied !== null

  const dashboardApy = parseFiniteNumber(metrics.dashboard?.vaultOverview?.supplyApy)
  const catalogApyRatio = parseFiniteNumber(pool.estimatedApy)
  const riskEstimatedApy = parseFiniteNumber(metrics.risk?.estimatedApy)

  let apyAvailable = false
  let apy = 0
  if (dashboardApy !== null) {
    apy = dashboardApy
    apyAvailable = true
  } else if (catalogApyRatio !== null) {
    apy = catalogApyRatio * 100
    apyAvailable = true
  } else if (riskEstimatedApy !== null && riskEstimatedApy > 0) {
    apy = riskEstimatedApy
    apyAvailable = true
  }

  const rewardApyRatio = parseFiniteNumber(pool.rewardApy)
  const rewardApy = rewardApyRatio !== null ? rewardApyRatio * 100 : null

  const volume24hUsd = parseFiniteNumber(pool.volume24hUsd)
  const trustScore = parseFiniteNumber(metrics.risk?.trustScore)
  const riskCompositeScore = parseFiniteNumber(metrics.risk?.compositeScore)
  const catalogHealthScore = parseFiniteNumber(pool.healthScore)
  const healthScore = riskCompositeScore ?? catalogHealthScore

  let assetA = pool.assetACode || 'XLM'
  let assetB = pool.assetBCode || 'USDC'
  let assetAIssuer = pool.assetAIssuer
  let assetBIssuer = pool.assetBIssuer
  let assetAContractId = pool.assetAContractId ?? null
  let assetBContractId = pool.assetBContractId ?? null
  let assetADecimals = Number.isInteger(pool.assetADecimals) ? Number(pool.assetADecimals) : 7
  let assetBDecimals = Number.isInteger(pool.assetBDecimals) ? Number(pool.assetBDecimals) : 7
  let reserveA = Number(pool.reserveA) || 0
  let reserveB = Number(pool.reserveB) || 0
  let assetsSwapped = false

  if (assetA === 'XLM' && assetB !== 'USDC' && assetB !== 'EURC' && assetB !== 'XLM') {
    assetA = pool.assetBCode || 'USDC'
    assetB = pool.assetACode || 'XLM'
    assetAIssuer = pool.assetBIssuer
    assetBIssuer = pool.assetAIssuer
    assetAContractId = pool.assetBContractId ?? null
    assetBContractId = pool.assetAContractId ?? null
    assetADecimals = Number.isInteger(pool.assetBDecimals) ? Number(pool.assetBDecimals) : 7
    assetBDecimals = Number.isInteger(pool.assetADecimals) ? Number(pool.assetADecimals) : 7
    reserveA = Number(pool.reserveB) || 0
    reserveB = Number(pool.reserveA) || 0
    assetsSwapped = true
  } else if (assetB === 'XLM' && (assetA === 'USDC' || assetA === 'EURC')) {
    assetA = pool.assetBCode
    assetB = pool.assetACode || 'USDC'
    assetAIssuer = pool.assetBIssuer
    assetBIssuer = pool.assetAIssuer
    assetAContractId = pool.assetBContractId ?? null
    assetBContractId = pool.assetAContractId ?? null
    assetADecimals = Number.isInteger(pool.assetBDecimals) ? Number(pool.assetBDecimals) : 7
    assetBDecimals = Number.isInteger(pool.assetADecimals) ? Number(pool.assetADecimals) : 7
    reserveA = Number(pool.reserveB) || 0
    reserveB = Number(pool.reserveA) || 0
    assetsSwapped = true
  }

  const feeBp = Number.isFinite(Number(pool.feeBp)) ? Number(pool.feeBp) : 30
  const riskDataAvailable = Boolean(metrics.risk) || healthScore !== null
  const risk = metrics.risk
    ? mapRiskLevel(metrics.risk.riskLevel)
    : deriveRiskProfileFromHealth(healthScore, depositsAvailable)

  const normalizedDataStatus = pool.dataStatus as PoolDataStatus | undefined
  const normalizedReserveStatus = pool.reserveDataStatus as ReserveDataStatus | undefined
  const classicFallbackSupported = protocolKey === 'classic' && reserveA > 0 && reserveB > 0
  const depositSupported =
    typeof pool.depositSupported === 'boolean' ? pool.depositSupported : classicFallbackSupported
  const singleAssetDepositSupported =
    typeof pool.singleAssetDepositSupported === 'boolean'
      ? pool.singleAssetDepositSupported
      : classicFallbackSupported
  const withdrawSupported =
    typeof pool.withdrawSupported === 'boolean' ? pool.withdrawSupported : classicFallbackSupported

  return {
    id: pool.id,
    protocol: formatProtocolLabel(pool.protocol),
    protocolKey,
    network: pool.network ?? 'testnet',
    poolType: pool.type,
    sourcePoolId: pool.sourcePoolId ?? pool.id,
    category: 'AMM LP',
    asset: assetA,
    secondaryAsset: assetB,
    assetAIssuer,
    assetBIssuer,
    assetAContractId,
    assetBContractId,
    assetADecimals,
    assetBDecimals,
    assetsSwapped,
    apy,
    rewardApy,
    apyAvailable,
    tvl: depositsAvailable ? formatUsdCompact(supplied) : '--',
    tvlRaw: depositsAvailable ? supplied : 0,
    depositsAvailable,
    utilization: parseFiniteNumber(metrics.dashboard?.vaultOverview?.utilization) ?? undefined,
    volume24h: volume24hUsd !== null ? formatUsdCompact(volume24hUsd) : '--',
    volume24hUsd,
    reserveA,
    reserveB,
    totalTrustlines: pool.totalTrustlines ?? null,
    reputation: mapRiskToReputation(metrics.risk),
    risk,
    riskDataAvailable,
    trustScore: trustScore ?? undefined,
    compositeScore: healthScore ?? undefined,
    healthScore,
    dataStatus: normalizedDataStatus,
    reserveDataStatus: normalizedReserveStatus,
    metricsSource: pool.metricsSource ?? null,
    metricsObservedAt: pool.metricsObservedAt ?? null,
    lastSyncedAt: pool.lastSyncedAt,
    depositSupported,
    singleAssetDepositSupported,
    withdrawSupported,
    method: 'addLiquidity()',
    rationale: `Add liquidity to the ${assetA} / ${assetB} pool on ${formatProtocolLabel(pool.protocol)} (${(feeBp / 100).toFixed(2)}% swap fee).`,
    contractId: pool.sourcePoolId ?? pool.id,
    feeBp,
  }
}

export function formatTokenDecimalAmount(value: number, decimals = 7): string {
  if (!Number.isFinite(value) || value <= 0) return '0'
  const safeDecimals = Number.isInteger(decimals) ? Math.max(0, Math.min(18, decimals)) : 7
  const fixed = value.toFixed(safeDecimals)
  const trimmed = fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed
  return trimmed || '0'
}

export function toBackendDepositAmounts(
  pool: Pick<DeFiPool, 'assetsSwapped' | 'assetADecimals' | 'assetBDecimals'>,
  primaryAmount: number,
  secondaryAmount: number,
): { amountA: number; amountB: number } {
  const decimalsPrimary = pool.assetADecimals ?? 7
  const decimalsSecondary = pool.assetBDecimals ?? 7
  const roundedPrimary = Number(formatTokenDecimalAmount(primaryAmount, decimalsPrimary))
  const roundedSecondary = Number(formatTokenDecimalAmount(secondaryAmount, decimalsSecondary))
  if (pool.assetsSwapped) {
    return { amountA: roundedSecondary, amountB: roundedPrimary }
  }
  return { amountA: roundedPrimary, amountB: roundedSecondary }
}

export function toBackendDepositDecimalAmounts(
  pool: Pick<DeFiPool, 'assetsSwapped' | 'assetADecimals' | 'assetBDecimals'>,
  primaryAmount: number,
  secondaryAmount: number,
): { amountA: string; amountB: string } {
  const decimalsPrimary = pool.assetADecimals ?? 7
  const decimalsSecondary = pool.assetBDecimals ?? 7
  const formattedPrimary = formatTokenDecimalAmount(primaryAmount, decimalsPrimary)
  const formattedSecondary = formatTokenDecimalAmount(secondaryAmount, decimalsSecondary)
  if (pool.assetsSwapped) {
    return { amountA: formattedSecondary, amountB: formattedPrimary }
  }
  return { amountA: formattedPrimary, amountB: formattedSecondary }
}

export type PoolsState =
  | { status: 'loading' }
  | { status: 'success'; pools: DeFiPool[] }
  | { status: 'error'; message: string }

export interface PoolCatalogState {
  status: 'loading' | 'success' | 'error'
  isFetching: boolean
  pools: DeFiPool[]
  total: number
  page: number
  limit: number
  totalPages: number
  error: string | null
  refresh: () => void
}

/**
 * Server-backed pool discovery catalog hook with SQL filtering, sorting, and pagination
 * across Classic, Aquarius, and Soroswap pools.
 */
export function usePoolCatalog(query: ListPoolsQuery): PoolCatalogState {
  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading')
  const [isFetching, setIsFetching] = useState(true)
  const [pools, setPools] = useState<DeFiPool[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(query.page ?? 1)
  const [limit, setLimit] = useState(query.limit ?? 20)
  const [totalPages, setTotalPages] = useState(1)
  const [error, setError] = useState<string | null>(null)
  const [reloadTick, setReloadTick] = useState(0)
  const requestIdRef = useRef(0)

  const queryKey = JSON.stringify(query)

  const refresh = useCallback(() => {
    setReloadTick((tick) => tick + 1)
  }, [])

  useEffect(() => {
    const parsedQuery = JSON.parse(queryKey) as ListPoolsQuery
    const requestId = ++requestIdRef.current
    const controller = new AbortController()

    queueMicrotask(() => {
      if (requestId === requestIdRef.current) {
        setIsFetching(true)
      }
    })

    fetchPoolsCatalog(parsedQuery, controller.signal)
      .then((res) => {
        if (requestId !== requestIdRef.current) return
        const mapped = res.data.filter((pool) => pool.isActive !== false).map((pool) => mapApiPoolToDeFiPool(pool))
        setPools(mapped)
        setTotal(res.total)
        setPage(res.page)
        setLimit(res.limit)
        setTotalPages(Math.max(1, res.totalPages))
        setError(null)
        setStatus('success')
      })
      .catch((err) => {
        if (requestId !== requestIdRef.current || controller.signal.aborted) return
        setError(err instanceof Error ? err.message : 'Failed to load pools')
        setStatus((current) => (current === 'success' ? 'success' : 'error'))
      })
      .finally(() => {
        if (requestId === requestIdRef.current) {
          setIsFetching(false)
        }
      })

    return () => {
      controller.abort()
    }
  }, [queryKey, reloadTick])

  return {
    status,
    isFetching,
    pools,
    total,
    page,
    limit,
    totalPages,
    error,
    refresh,
  }
}

/**
 * Convenience hook returning top active pools (used by Terminal commands & featured pool lookups).
 */
export function usePools(publicKey?: string | null): PoolsState {
  void publicKey
  const catalog = usePoolCatalog({
    limit: 50,
    page: 1,
    sortBy: 'tvlUsd',
    sortOrder: 'desc',
  })

  if (catalog.status === 'loading') return { status: 'loading' }
  if (catalog.status === 'error') return { status: 'error', message: catalog.error ?? 'Failed to load pools' }
  return { status: 'success', pools: catalog.pools }
}

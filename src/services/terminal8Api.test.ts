import { afterEach, describe, expect, it } from 'vitest'
import {
  assertTestnetPassphrase,
  buildPoolsQueryString,
  clearStoredJwtToken,
  getStoredJwtToken,
  parsePoolRiskResponse,
  setStoredJwtToken,
  TESTNET_NETWORK_PASSPHRASE,
} from './terminal8Api'

describe('Testnet network guard', () => {
  it('accepts only the Stellar Testnet passphrase', () => {
    expect(() => assertTestnetPassphrase(TESTNET_NETWORK_PASSPHRASE)).not.toThrow()
    expect(() => assertTestnetPassphrase('Public Global Stellar Network ; September 2015'))
      .toThrow('Terminal8 rejected a non-Testnet transaction.')
  })
})

describe('parsePoolRiskResponse', () => {
  it('maps valid backend health telemetry without changing the values', () => {
    expect(parsePoolRiskResponse({
      poolId: 'pool-1',
      trustScore: '82',
      tvlScore: 74,
      volatilityScore: 68,
      volatilityDataStatus: 'insufficient_history',
      apyScore: 91,
      compositeScore: 66,
      riskLevel: 'medium',
      estimatedApy: 328.5,
    })).toEqual({
      poolId: 'pool-1',
      trustScore: 82,
      tvlScore: 74,
      volatilityScore: 68,
      volatilityDataStatus: 'insufficient_history',
      apyScore: 91,
      compositeScore: 66,
      riskLevel: 'MEDIUM',
      estimatedApy: 328.5,
    })
  })

  it('rejects missing or invalid scores instead of inventing fallback values', () => {
    expect(() => parsePoolRiskResponse({
      poolId: 'pool-1',
      trustScore: null,
      tvlScore: 74,
      volatilityScore: 68,
      apyScore: 91,
      compositeScore: 79,
      riskLevel: 'LOW',
    })).toThrow('Invalid pool risk field: trustScore')

    expect(() => parsePoolRiskResponse({
      poolId: 'pool-1',
      trustScore: 82,
      tvlScore: 74,
      volatilityScore: 68,
      apyScore: 91,
      compositeScore: 101,
      riskLevel: 'LOW',
    })).toThrow('Invalid pool risk field: compositeScore')
  })
})

describe('buildPoolsQueryString', () => {
  it('serializes protocol, search, range filters, sorting, and pagination parameters', () => {
    const qs = buildPoolsQueryString({
      protocol: 'aquarius',
      search: ' USDC ',
      minTvlUsd: 1000,
      maxTvlUsd: 500000,
      minApy: 0.02,
      maxApy: 0.5,
      minHealthScore: 50,
      maxHealthScore: 95,
      sortBy: 'healthScore',
      sortOrder: 'asc',
      page: 2,
      limit: 20,
    })

    const params = new URLSearchParams(qs)
    expect(params.get('protocol')).toBe('aquarius')
    expect(params.get('search')).toBe('USDC')
    expect(params.get('minTvlUsd')).toBe('1000')
    expect(params.get('maxTvlUsd')).toBe('500000')
    expect(params.get('minApy')).toBe('0.02')
    expect(params.get('maxApy')).toBe('0.5')
    expect(params.get('minHealthScore')).toBe('50')
    expect(params.get('maxHealthScore')).toBe('95')
    expect(params.get('sortBy')).toBe('healthScore')
    expect(params.get('sortOrder')).toBe('asc')
    expect(params.get('page')).toBe('2')
    expect(params.get('limit')).toBe('20')
  })

  it('omits empty or undefined filters cleanly', () => {
    expect(buildPoolsQueryString({ search: '   ', sortBy: 'tvlUsd', sortOrder: 'desc' })).toBe(
      'sortBy=tvlUsd&sortOrder=desc',
    )
  })
})

describe('owner-bound JWT isolation', () => {
  afterEach(() => {
    clearStoredJwtToken()
  })

  it('returns token for the matching wallet and clears it when another wallet connects', () => {
    setStoredJwtToken('wallet-a-jwt', 'GWALLET_A')
    expect(getStoredJwtToken('GWALLET_A')).toBe('wallet-a-jwt')
    expect(getStoredJwtToken('GWALLET_B')).toBeNull()
    expect(localStorage.getItem('terminal8_jwt_token')).toBeNull()
  })
})

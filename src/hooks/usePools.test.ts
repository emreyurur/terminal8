import { describe, expect, it } from 'vitest'
import {
  mapApiPoolToDeFiPool,
  prioritizeXlmPool,
  toBackendDepositAmounts,
  toBackendDepositDecimalAmounts,
  type ApiPool,
} from './usePools'

function pool(id: string, assetACode: string, assetBCode: string): ApiPool {
  return {
    id,
    assetACode,
    assetAIssuer: null,
    assetBCode,
    assetBIssuer: null,
    feeBp: 30,
    isActive: true,
    lastSyncedAt: '2026-09-25T00:00:00.000Z',
    reserveA: 100,
    reserveB: 100,
    totalShares: 100,
    totalTrustlines: 1,
    type: 'constant_product',
  }
}

describe('prioritizeXlmPool', () => {
  it('keeps an XLM pool inside a limited pool result', () => {
    const pools = [
      pool('one', 'USDC', 'EURC'),
      pool('two', 'AQUA', 'USDC'),
      pool('xlm', 'XLM', 'USDC'),
    ]

    expect(prioritizeXlmPool(pools, 2).map((item) => item.id)).toEqual(['xlm', 'one'])
  })

  it('preserves order when the limited result already contains XLM', () => {
    const pools = [pool('one', 'USDC', 'XLM'), pool('two', 'AQUA', 'USDC')]

    expect(prioritizeXlmPool(pools, 2).map((item) => item.id)).toEqual(['one', 'two'])
  })
})

describe('mapApiPoolToDeFiPool', () => {
  it('uses live dashboard and risk metrics without frontend estimates', () => {
    const mapped = mapApiPoolToDeFiPool(pool('xlm-usdc', 'XLM', 'USDC'), {
      dashboard: {
        vaultOverview: {
          totalSupplied: 2_783_880.25,
          totalBorrowed: 0,
          utilization: 24.05,
          supplyApy: 26.3364,
          supplyApy90dAvg: 26.3364,
        },
      },
      risk: {
        poolId: 'xlm-usdc',
        trustScore: 60,
        tvlScore: 100,
        volatilityScore: 50,
        apyScore: 100,
        compositeScore: 78,
        riskLevel: 'LOW',
        estimatedApy: 0.301,
      },
    })

    expect(mapped.apy).toBe(26.3364)
    expect(mapped.tvlRaw).toBe(2_783_880.25)
    expect(mapped.tvl).toBe('$2.78M')
    expect(mapped.trustScore).toBe(60)
    expect(mapped.compositeScore).toBe(78)
    expect(mapped.risk).toBe('Conservative')
    expect(mapped.apyAvailable).toBe(true)
    expect(mapped.depositsAvailable).toBe(true)
    expect(mapped.riskDataAvailable).toBe(true)
  })

  it('does not fabricate display metrics when enrichment endpoints fail', () => {
    const mapped = mapApiPoolToDeFiPool(pool('missing-metrics', 'AQUA', 'USDC'))

    expect(mapped.apyAvailable).toBe(false)
    expect(mapped.depositsAvailable).toBe(false)
    expect(mapped.riskDataAvailable).toBe(false)
    expect(mapped.tvl).toBe('--')
    expect(mapped.trustScore).toBeUndefined()
  })

  it('does not treat a zero risk estimate as live APY when the dashboard request fails', () => {
    const mapped = mapApiPoolToDeFiPool(pool('yrk-xlm', 'yrk', 'XLM'), {
      risk: {
        poolId: 'yrk-xlm',
        trustScore: 50,
        tvlScore: 10,
        volatilityScore: 50,
        apyScore: 25,
        compositeScore: 33,
        riskLevel: 'HIGH',
        estimatedApy: 0,
      },
    })

    expect(mapped.apy).toBe(0)
    expect(mapped.apyAvailable).toBe(false)
  })

  it('maps live DEL 1 catalog metrics across Classic, Aquarius, and Soroswap pools', () => {
    const aquariusPool = mapApiPoolToDeFiPool({
      ...pool('aqua-1', 'BTC', 'XLM'),
      protocol: 'aquarius',
      tvlUsd: '250000.50',
      volume24hUsd: '14500.00',
      estimatedApy: 0.0625,
      rewardApy: 0.015,
      healthScore: 78.4,
      dataStatus: 'fresh',
      reserveDataStatus: 'fresh',
      metricsSource: 'aquarius-api+rpc',
    })

    expect(aquariusPool.protocol).toBe('Aquarius AMM')
    expect(aquariusPool.protocolKey).toBe('aquarius')
    expect(aquariusPool.depositSupported).toBe(false)
    expect(aquariusPool.singleAssetDepositSupported).toBe(false)
    expect(aquariusPool.withdrawSupported).toBe(false)
    expect(aquariusPool.apy).toBeCloseTo(6.25, 4)
    expect(aquariusPool.rewardApy).toBeCloseTo(1.5, 4)
    expect(aquariusPool.tvlRaw).toBe(250000.5)
    expect(aquariusPool.tvl).toBe('$250K')
    expect(aquariusPool.volume24h).toBe('$14.5K')
    expect(aquariusPool.compositeScore).toBe(78.4)
    expect(aquariusPool.risk).toBe('Conservative')

    const enabledSorobanPool = mapApiPoolToDeFiPool({
      ...pool('soroswap-1', 'USDC', 'XLM'),
      protocol: 'soroswap',
      depositSupported: true,
      singleAssetDepositSupported: false,
      withdrawSupported: false,
      assetADecimals: 6,
      assetBDecimals: 7,
    })
    expect(enabledSorobanPool.protocol).toBe('Soroswap AMM')
    expect(enabledSorobanPool.depositSupported).toBe(true)
    expect(enabledSorobanPool.singleAssetDepositSupported).toBe(false)
    expect(enabledSorobanPool.withdrawSupported).toBe(false)
    expect(enabledSorobanPool.assetsSwapped).toBe(true)
    expect(toBackendDepositDecimalAmounts(enabledSorobanPool, 10.123456789, 5.123456789)).toEqual({
      amountA: '5.123457',
      amountB: '10.1234568',
    })

    const classicPool = mapApiPoolToDeFiPool({
      ...pool('classic-1', 'XLM', 'USDC'),
      protocol: 'classic',
      tvlUsd: '75157167.39',
      estimatedApy: 0.000201,
      healthScore: 73.5,
      dataStatus: 'fresh',
    })
    expect(classicPool.protocol).toBe('Stellar Classic')
    expect(classicPool.depositSupported).toBe(true)
    expect(classicPool.singleAssetDepositSupported).toBe(true)
    expect(classicPool.withdrawSupported).toBe(true)
    expect(classicPool.apy).toBeCloseTo(0.0201, 4)
  })

  it('tracks swapped display asset order and restores backend amountA/amountB order for deposits', () => {
    const swapped = mapApiPoolToDeFiPool({
      ...pool('usdc-xlm', 'USDC', 'XLM'),
      protocol: 'classic',
      reserveA: 500,
      reserveB: 5000,
    })

    expect(swapped.asset).toBe('XLM')
    expect(swapped.secondaryAsset).toBe('USDC')
    expect(swapped.assetsSwapped).toBe(true)
    expect(toBackendDepositAmounts(swapped, 100, 10)).toEqual({ amountA: 10, amountB: 100 })

    const unswapped = mapApiPoolToDeFiPool({
      ...pool('xlm-usdc', 'XLM', 'USDC'),
      protocol: 'classic',
    })
    expect(unswapped.assetsSwapped).toBe(false)
    expect(toBackendDepositAmounts(unswapped, 100, 10)).toEqual({ amountA: 100, amountB: 10 })
  })
})

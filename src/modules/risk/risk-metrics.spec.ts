import { PoolMetricsService } from "../scout/metrics/pool-metrics.service";
import { RiskService } from "./risk.service";
import { ApyCalculator, MAX_ANNUALIZED_APY } from "./scorers/apy.calculator";
import { TrustScorer } from "./scorers/trust.scorer";
import { TvlScorer } from "./scorers/tvl.scorer";

describe("Unified Pool Metrics, APY, and Health Score", () => {
  const config = {
    minTvlUsd: 50_000,
    oracleStalenessLimit: 3600,
    riskWeights: { trust: 0.3, tvl: 0.3, volatility: 0.2, apy: 0.2 },
  } as any;

  it("ApyCalculator returns null on missing inputs or low TVL and caps extreme estimates", () => {
    const calc = new ApyCalculator();

    expect(calc.calculate(null, 100_000, 30).apy).toBeNull();
    expect(calc.calculate(50_000, null, 30).apy).toBeNull();
    expect(calc.calculate(50_000, 50, 30).apy).toBeNull(); // Low TVL < $100
    expect(calc.calculate(0, 100_000, 30).apy).toBe(0);

    const extreme = calc.calculate(10_000_000, 1_000, 30);
    expect(extreme.apy).toBe(MAX_ANNUALIZED_APY);
  });

  it("PoolMetricsService returns tvlUsd: null when either asset price is missing and marks stale syncs", () => {
    const metricsService = new PoolMetricsService(config, new ApyCalculator());
    const now = new Date("2026-11-29T08:00:00Z");
    const staleDate = new Date("2026-11-29T06:00:00Z");

    const missingPrice = metricsService.computeMetrics({
      reserveA: "1000",
      reserveB: "1000",
      priceAUsd: 1.0,
      priceBUsd: null,
      volumeObservation: {
        volume24hUsd: 0,
        status: "verified_zero",
        observationWindowSeconds: 86_400,
        observedFrom: staleDate,
        observedTo: now,
        swapCount: 0,
      },
      feeBp: 30,
      lastSyncedAt: now,
      now,
    });

    expect(missingPrice.tvlUsd).toBeNull();
    expect(missingPrice.estimatedApy).toBeNull();
    expect(missingPrice.dataStatus).toBe("missing_price");
    expect(metricsService.computeFreshnessStatus(staleDate, now)).toBe("stale");
  });

  it("TrustScorer does not fabricate Classic trustlines/issuers for Soroban pools", async () => {
    const horizonClient = { fetchAccount: jest.fn() } as any;
    const scorer = new TrustScorer(
      { get: jest.fn(), set: jest.fn() } as any,
      horizonClient,
    );

    const score = await scorer.score({
      assetACode: "XLM",
      assetAIssuer: null,
      assetAContractId: "CXLM_SAC",
      assetBCode: "TOKEN",
      assetBIssuer: null,
      assetBContractId: "CTOKEN_CONTRACT",
    } as any);

    expect(score).toBe(75); // (100 + 50) / 2
    expect(horizonClient.fetchAccount).not.toHaveBeenCalled();
  });

  it("RiskService prevents high estimated APY from inflating health score when TVL is low or missing", async () => {
    const riskRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((x) => x),
      save: jest.fn(async (x) => x),
    } as any;
    const snapshotRepo = {
      findOne: jest.fn().mockResolvedValue({
        tvlUsd: "500.00", // Very low TVL (< minTvlUsd 50,000 => tvlScore = 10)
        volume24hUsd: "100000.00", // Huge volume => high APY
      }),
    } as any;
    const scoutService = {
      getPool: jest.fn().mockResolvedValue({
        id: "low-tvl-pool",
        feeBp: 30,
        reserveA: "250",
        reserveB: "250",
        assetACode: "XLM",
        assetAIssuer: null,
        assetBCode: "USDC",
        assetBIssuer: null,
      }),
    } as any;

    const riskService = new RiskService(
      riskRepo,
      snapshotRepo,
      config,
      scoutService,
      { score: jest.fn().mockResolvedValue(100) } as any,
      new TvlScorer(config),
      { score: jest.fn().mockResolvedValue(95) } as any,
      new ApyCalculator(),
      { getUsdPrice: jest.fn().mockResolvedValue(null) } as any,
    );

    const result = await riskService.calculatePoolRisk("low-tvl-pool");
    expect(result.apyScore).toBe(100);
    expect(result.compositeScore).toBeLessThanOrEqual(33);
    expect(result.riskLevel).toBe("HIGH");
  });
});

import axios from "axios";
import {
  POOL_NETWORKS,
  POOL_PROTOCOLS,
} from "../../../core/database/pool-identity-backfill";
import { ApyCalculator } from "../../risk/scorers/apy.calculator";
import { PoolMetricsService } from "../metrics/pool-metrics.service";
import { AquariusPoolProvider } from "./aquarius-pool.provider";
import { ClassicPoolProvider } from "./classic-pool.provider";
import { formatRawAmount } from "./decimal-amount.util";
import { SorobanRpcClient } from "./soroban-rpc.client";
import { SoroswapPoolProvider } from "./soroswap-pool.provider";

const OFFICIAL_TESTNET_USDC =
  "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

describe("formatRawAmount", () => {
  it("formats 7-decimal, 6-decimal, 18-decimal, and 0-decimal amounts without precision loss", () => {
    expect(formatRawAmount(41872008941n, 7)).toBe("4187.2008941");
    expect(formatRawAmount("1500000", 6)).toBe("1.500000");
    expect(formatRawAmount("1000000000000000000", 18)).toBe(
      "1.000000000000000000",
    );
    expect(formatRawAmount(42n, 0)).toBe("42");
  });
});

describe("Pool Providers", () => {
  it("ClassicPoolProvider filters fake USDC, normalizes assets, and computes single-sided volume", async () => {
    const mockHorizon = {
      fetchAllPools: jest.fn().mockResolvedValue([
        {
          id: "classic-valid",
          fee_bp: 30,
          type: "constant_product",
          total_shares: "100.0000000",
          total_trustlines: 5,
          reserves: [
            { asset: "native", amount: "1000.0000000" },
            { asset: `USDC:${OFFICIAL_TESTNET_USDC}`, amount: "500.0000000" },
          ],
        },
        {
          id: "classic-fake-usdc",
          fee_bp: 30,
          type: "constant_product",
          total_shares: "100.0000000",
          total_trustlines: 1,
          reserves: [
            { asset: "native", amount: "100.0000000" },
            { asset: "USDC:GFAKEISSUER1234567890", amount: "100.0000000" },
          ],
        },
      ]),
      fetchPoolTrades: jest.fn().mockResolvedValue([
        {
          base_asset_type: "native",
          base_amount: "100.0000000",
          counter_asset_type: "credit_alphanum4",
          counter_asset_code: "USDC",
          counter_asset_issuer: OFFICIAL_TESTNET_USDC,
          counter_amount: "50.0000000",
        },
      ]),
    } as any;

    const provider = new ClassicPoolProvider(mockHorizon, {
      network: { usdc: { code: "USDC", issuer: OFFICIAL_TESTNET_USDC } },
    } as any);

    const { pools } = await provider.fetchPools(POOL_NETWORKS.TESTNET);
    expect(pools).toHaveLength(1);
    expect(pools[0].protocol).toBe(POOL_PROTOCOLS.CLASSIC);
    expect(pools[0].assetA.assetKey).toBe("native");
    expect(pools[0].assetB.assetKey).toBe(`USDC:${OFFICIAL_TESTNET_USDC}`);

    // Single-sided volume: 100 XLM * $0.50 = $50 (NOT $50 + $50 = $100)
    const vol = await provider.fetch24hVolume(pools[0], 0.5, 1.0);
    expect(vol.status).toBe("verified");
    expect(vol.volume24hUsd).toBe(50);
  });

  it("AquariusPoolProvider keeps same-symbol different-contract tokens distinct and sets totalTrustlines to null", async () => {
    const mockRpc = {
      readContract: jest
        .fn()
        .mockResolvedValueOnce([10_000_000n, 20_000_000n]) // get_reserves
        .mockResolvedValueOnce(14_000_000n) // get_total_shares
        .mockResolvedValueOnce(30) // get_fee_fraction
        .mockResolvedValueOnce(["CUSDC_1", "CUSDC_2"]), // get_tokens
      readTokenMetadata: jest
        .fn()
        .mockResolvedValueOnce({
          contractId: "CUSDC_1",
          symbol: "USDC",
          decimals: 7,
        })
        .mockResolvedValueOnce({
          contractId: "CUSDC_2",
          symbol: "USDC",
          decimals: 6,
        }),
      fetch24hContractEvents: jest.fn().mockResolvedValue({
        events: [],
        isCompleteScan: true,
        observedFrom: new Date(),
        observedTo: new Date(),
      }),
    } as any;

    const provider = new AquariusPoolProvider(mockRpc);
    const pool = await provider.verifyAndNormalizePool(
      {
        index: "idx",
        address: "CAQ_POOL_1",
        tokens_addresses: ["CUSDC_1", "CUSDC_2"],
        pool_type: "stable",
      },
      POOL_NETWORKS.TESTNET,
    );

    expect(pool).not.toBeNull();
    expect(pool!.totalTrustlines).toBeNull();
    expect(pool!.assetCount).toBe(2);
    expect(pool!.assetA.assetKey).toBe("CUSDC_1");
    expect(pool!.assetB.assetKey).toBe("CUSDC_2");
    expect(pool!.reserveA).toBe("1.0000000");
    expect(pool!.reserveB).toBe("20.000000");

    const vol = await provider.fetch24hVolume(pool!, 1, 1);
    expect(vol.status).toBe("verified_zero");
    expect(vol.volume24hUsd).toBe(0);
  });

  it("SoroswapPoolProvider distinguishes incomplete event scans from verified zero volume", async () => {
    const mockRpc = {
      readContract: jest
        .fn()
        .mockResolvedValueOnce("CTOKEN_0")
        .mockResolvedValueOnce("CTOKEN_1")
        .mockResolvedValueOnce([50_000_000n, 100_000_000n])
        .mockResolvedValueOnce(70_000_000n)
        .mockResolvedValueOnce(7),
      readTokenMetadata: jest
        .fn()
        .mockResolvedValueOnce({
          contractId: "CTOKEN_0",
          symbol: "TKN0",
          decimals: 7,
        })
        .mockResolvedValueOnce({
          contractId: "CTOKEN_1",
          symbol: "native",
          decimals: 7,
        }),
      fetch24hContractEvents: jest.fn().mockResolvedValue({
        events: [],
        isCompleteScan: false,
        observedFrom: new Date(),
        observedTo: new Date(),
      }),
    } as any;

    const provider = new SoroswapPoolProvider(mockRpc);
    const pool = await provider.readAndNormalizePair(
      "CSORO_PAIR",
      POOL_NETWORKS.TESTNET,
      "soroswap-factory-rpc",
    );

    expect(pool).not.toBeNull();
    expect(pool!.totalTrustlines).toBeNull();
    expect(pool!.feeBp).toBe(30);

    const vol = await provider.fetch24hVolume(pool!, 1, 0.5);
    expect(vol.status).toBe("incomplete");
    expect(vol.volume24hUsd).toBeNull();
  });

  it("parses real Aquarius and Soroswap swap events into single-sided USD volume", async () => {
    const aqMockRpc = {
      fetch24hContractEvents: jest.fn().mockResolvedValue({
        events: [
          {
            ledger: 100,
            ledgerClosedAt: "2026-11-29T04:00:00Z",
            topics: ["trade"],
            value: {
              token_in: "CUSDC_1",
              token_out: "CXLM_1",
              amount_in: 200_000_000n, // 20.0 USDC
              amount_out: 400_000_000n, // 40.0 XLM
            },
          },
        ],
        isCompleteScan: true,
        observedFrom: new Date("2026-11-28T04:00:00Z"),
        observedTo: new Date("2026-11-29T04:00:00Z"),
      }),
    } as any;

    const aqProvider = new AquariusPoolProvider(aqMockRpc);
    const aqPool = {
      id: "aq-1",
      network: POOL_NETWORKS.TESTNET,
      protocol: POOL_PROTOCOLS.AQUARIUS,
      sourcePoolId: "CAQ_1",
      type: "constant_product",
      feeBp: 30,
      totalShares: "100",
      assetA: {
        code: "USDC",
        issuer: null,
        contractId: "CUSDC_1",
        decimals: 7,
        assetKey: "CUSDC_1",
      },
      assetB: {
        code: "XLM",
        issuer: null,
        contractId: "CXLM_1",
        decimals: 7,
        assetKey: "CXLM_1",
      },
      reserveA: "1000",
      reserveB: "2000",
      totalTrustlines: null,
      observedAt: new Date(),
      source: "aquarius-api+rpc",
    };
    const aqVol = await aqProvider.fetch24hVolume(aqPool, 1.0, 0.5);
    expect(aqVol.status).toBe("verified");
    expect(aqVol.volume24hUsd).toBe(20); // Single-sided: 20 USDC * $1.0

    const soroMockRpc = {
      fetch24hContractEvents: jest.fn().mockResolvedValue({
        events: [
          {
            ledger: 101,
            ledgerClosedAt: "2026-11-29T04:00:00Z",
            topics: ["swap"],
            value: {
              amount_0_in: 500_000_000n, // 50.0 Token0
              amount_1_in: 0n,
              amount_0_out: 0n,
              amount_1_out: 100_000_000n,
            },
          },
        ],
        isCompleteScan: true,
        observedFrom: new Date("2026-11-28T04:00:00Z"),
        observedTo: new Date("2026-11-29T04:00:00Z"),
      }),
    } as any;
    const soroProvider = new SoroswapPoolProvider(soroMockRpc);
    const soroVol = await soroProvider.fetch24hVolume(
      { ...aqPool, protocol: POOL_PROTOCOLS.SOROSWAP },
      1.0,
      0.5,
    );
    expect(soroVol.status).toBe("verified");
    expect(soroVol.volume24hUsd).toBe(50);
  });

  it("AquariusPoolProvider processes 40 pools across 2 pages (limit 25) without skipping mid-page items", async () => {
    const page1Items = Array.from({ length: 20 }, (_, i) => ({
      index: `idx-${i}`,
      address: `CAQ_${i}`,
      tokens_addresses: ["CT0", "CT1"],
    }));
    const page2Items = Array.from({ length: 20 }, (_, i) => ({
      index: `idx-${20 + i}`,
      address: `CAQ_${20 + i}`,
      tokens_addresses: ["CT0", "CT1"],
    }));

    const axiosSpy = jest
      .spyOn(axios, "get")
      .mockResolvedValueOnce({
        data: {
          next: "https://amm-api-testnet.aqua.network/api/external/v2/pools/?page=2",
          results: page1Items,
        },
      })
      .mockResolvedValueOnce({
        data: { next: null, results: page2Items },
      })
      .mockResolvedValueOnce({
        data: { next: null, results: page2Items },
      });

    const provider = new AquariusPoolProvider({} as any);
    jest.spyOn(provider, "verifyAndNormalizePool").mockImplementation(
      async (item) =>
        ({
          id: item.address,
          network: POOL_NETWORKS.TESTNET,
          protocol: POOL_PROTOCOLS.AQUARIUS,
          sourcePoolId: item.address,
        }) as any,
    );

    const run1 = await provider.fetchPools(POOL_NETWORKS.TESTNET, null);
    expect(run1.pools).toHaveLength(25);
    expect(run1.isCompleteScan).toBe(false);
    expect(run1.nextCursor).not.toBeNull();

    const run2 = await provider.fetchPools(
      POOL_NETWORKS.TESTNET,
      run1.nextCursor,
    );
    expect(run2.pools).toHaveLength(15);
    expect(run2.pools[0].sourcePoolId).toBe("CAQ_25");
    expect(run2.pools[14].sourcePoolId).toBe("CAQ_39");
    expect(run2.isCompleteScan).toBe(true);
    expect(run2.nextCursor).toBeNull();

    axiosSpy.mockRestore();
  });

  it("SoroswapPoolProvider API key flow paginates beyond the first 20 pools", async () => {
    const prevKey = process.env.SOROSWAP_API_KEY;
    process.env.SOROSWAP_API_KEY = "sk_test_dummy";
    const apiItems = Array.from({ length: 35 }, (_, i) => ({
      address: `CSORO_${i}`,
    }));

    const axiosSpy = jest
      .spyOn(axios, "get")
      .mockResolvedValue({ data: apiItems });

    const provider = new SoroswapPoolProvider({} as any);
    jest.spyOn(provider, "readAndNormalizePair").mockImplementation(
      async (addr) =>
        ({
          id: addr,
          network: POOL_NETWORKS.TESTNET,
          protocol: POOL_PROTOCOLS.SOROSWAP,
          sourcePoolId: addr,
        }) as any,
    );

    const run1 = await provider.fetchPools(POOL_NETWORKS.TESTNET, null);
    expect(run1.pools).toHaveLength(20);
    expect(run1.isCompleteScan).toBe(false);
    expect(run1.nextCursor).toBe("20");

    const run2 = await provider.fetchPools(
      POOL_NETWORKS.TESTNET,
      run1.nextCursor,
    );
    expect(run2.pools).toHaveLength(15);
    expect(run2.pools[0].sourcePoolId).toBe("CSORO_20");
    expect(run2.isCompleteScan).toBe(true);
    expect(run2.nextCursor).toBeNull();

    axiosSpy.mockRestore();
    process.env.SOROSWAP_API_KEY = prevKey;
  });

  it("SorobanRpcClient filters 24h events by ledgerClosedAt, deduplicates resumed events, and PoolMetricsService requires known LP fee share", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const oldCloseIso = new Date((nowSec - 90_000) * 1000).toISOString(); // > 24h ago
    const inWindowIso = new Date((nowSec - 3_600) * 1000).toISOString(); // 1h ago

    const rpc = new SorobanRpcClient({
      sorobanRpcUrl: "https://soroban-testnet.stellar.org:443",
      networkPassphrase: "Test SDF Network ; September 2015",
    } as any);

    jest
      .spyOn(rpc as any, "postRpc")
      .mockResolvedValueOnce({
        result: {
          latestLedger: 100_000,
          oldestLedger: 50_000,
          oldestLedgerCloseTime: String(nowSec - 100_000),
        },
      })
      .mockResolvedValueOnce({
        result: {
          events: [
            ...Array.from({ length: 99 }, (_, i) => ({
              id: `ev-old-${i}`,
              ledger: 82_000 + i,
              ledgerClosedAt: oldCloseIso,
              topic: [],
              value: null,
            })),
            {
              id: "ev-1",
              ledger: 99_000,
              ledgerClosedAt: inWindowIso,
              topic: [],
              value: null,
            },
          ],
          cursor: "cur-2",
        },
      })
      .mockResolvedValueOnce({
        result: {
          events: [
            {
              id: "ev-1",
              ledger: 99_000,
              ledgerClosedAt: inWindowIso,
              topic: [],
              value: null,
            }, // duplicate!
            {
              id: "ev-2",
              ledger: 99_500,
              ledgerClosedAt: inWindowIso,
              topic: [],
              value: null,
            },
          ],
        },
      });

    const scan = await rpc.fetch24hContractEvents("CCONTRACT");
    expect(scan.isCompleteScan).toBe(true);
    expect(scan.events.map((e) => e.id)).toEqual(["ev-1", "ev-2"]);

    // Unknown lpFeeShare -> volume can be shown, APY & APR MUST remain null
    const metricsService = new PoolMetricsService(
      { oracleStalenessLimit: 3600 } as any,
      new ApyCalculator(),
    );
    const unknownShareMetrics = metricsService.computeMetrics({
      reserveA: "1000",
      reserveB: "1000",
      priceAUsd: 1,
      priceBUsd: 1,
      volumeObservation: {
        volume24hUsd: 500,
        status: "verified",
        observationWindowSeconds: 86_400,
        observedFrom: new Date(),
        observedTo: new Date(),
        swapCount: 2,
        lpFeeShare: null,
      },
      feeBp: 30,
      lastSyncedAt: new Date(),
    });
    expect(unknownShareMetrics.volume24hUsd).toBe(500);
    expect(unknownShareMetrics.estimatedApy).toBeNull();
    expect(unknownShareMetrics.apr).toBeNull();
  });
});

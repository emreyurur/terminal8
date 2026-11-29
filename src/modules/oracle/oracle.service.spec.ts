import { OracleService } from "./oracle.service";

describe("OracleService Soroban & Classic pricing (Fix #1)", () => {
  const config = {
    isMainnet: false,
    networkPassphrase: "Test SDF Network ; September 2015",
    reflectorContractId:
      "CAVLP5DH2GJPZMVO7IJY4CVOD5MWEFTJFVPD2YY2FQXOQHRGHK4D6HLP",
    sorobanRpcUrl: "https://soroban-testnet.stellar.org:443",
    oracleCacheTtl: 60,
    oracleStaleTtl: 300,
    oracleStalenessLimit: 3600,
    network: {
      usdc: {
        code: "USDC",
        issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
      },
    },
  } as any;

  it("isolates cache keys by network and contractId so same-symbol Soroban tokens never collide or fall back to XLM", async () => {
    const cache = new Map<string, any>();
    cache.set("oracle:price:testnet:native", {
      price: 0.5,
      timestamp: Math.floor(Date.now() / 1000),
      ageSeconds: 10,
    });
    cache.set("oracle:price:testnet:soroban:CCONTRACT_A", {
      price: 1.01,
      timestamp: Math.floor(Date.now() / 1000),
      ageSeconds: 10,
    });

    const redis = {
      get: jest.fn(async (k: string) => cache.get(k) ?? null),
      set: jest.fn(async (k: string, v: any) => {
        cache.set(k, v);
      }),
    } as any;

    const service = new OracleService(config, redis);
    const chainSpy = jest
      .spyOn(service as any, "fetchPriceFromChain")
      .mockResolvedValue(null);

    // Contract A has a verified price
    const priceA = await service.getUsdPrice("USDC", null, "CCONTRACT_A");
    expect(priceA).toBe(1.01);

    // Contract B has the SAME symbol "USDC" but no price -> MUST return null, NOT Contract A or XLM!
    const priceB = await service.getUsdPrice("USDC", null, "CCONTRACT_B");
    expect(priceB).toBeNull();
    expect(chainSpy).toHaveBeenCalledWith("CCONTRACT_B", "USDC", true);

    // Native XLM continues to work
    const xlmPrice = await service.getUsdPrice("XLM", null, null);
    expect(xlmPrice).toBe(0.5);
  });

  it("uses Testnet-only fallback for verified Testnet USDC and Horizon XLM/USDC ratio, never on Mainnet", async () => {
    const cache = new Map<string, any>();
    const redis = {
      get: jest.fn(async (k: string) => cache.get(k) ?? null),
      set: jest.fn(async (k: string, v: any) => {
        cache.set(k, v);
      }),
    } as any;

    const originalFetch = global.fetch;
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        reserves: [
          { asset: "native", amount: "1000.0000000" },
          {
            asset:
              "USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
            amount: "250.0000000",
          },
        ],
      }),
    }) as any;

    try {
      const testnetService = new OracleService(
        { ...config, horizonUrl: "https://horizon-testnet.stellar.org" },
        redis,
      );
      jest
        .spyOn(testnetService as any, "fetchPriceFromChain")
        .mockResolvedValue(null);

      expect(
        await testnetService.getUsdPrice(
          "USDC",
          "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
          null,
        ),
      ).toBe(1);
      expect(await testnetService.getUsdPrice("XLM", null, null)).toBe(0.25);
      // Unverified Classic issuer must still return null
      expect(
        await testnetService.getUsdPrice(
          "USDC",
          "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
          null,
        ),
      ).toBeNull();

      // Mainnet must never use Testnet fallback
      const mainnetService = new OracleService(
        { ...config, isMainnet: true },
        redis,
      );
      jest
        .spyOn(mainnetService as any, "fetchPriceFromChain")
        .mockResolvedValue(null);
      expect(
        await mainnetService.getUsdPrice(
          "USDC",
          "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
          null,
        ),
      ).toBeNull();
      expect(await mainnetService.getUsdPrice("XLM", null, null)).toBeNull();
    } finally {
      global.fetch = originalFetch;
    }
  });
});

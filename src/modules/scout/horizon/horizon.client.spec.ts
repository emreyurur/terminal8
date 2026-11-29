import { HorizonClient } from "./horizon.client";

describe("HorizonClient (regression)", () => {
  const mockConfig = {
    horizonUrl: "https://horizon-testnet.stellar.org",
  } as any;

  it("paginates fetchAllPools until a partial page is returned", async () => {
    const client = new HorizonClient(mockConfig);
    const firstPage = Array.from({ length: 200 }, (_, i) => ({
      id: `pool-${i}`,
      fee_bp: 30,
      type: "constant_product",
      total_shares: "100.0000000",
      total_trustlines: 1,
      reserves: [],
    }));
    const secondPage = [
      {
        id: "pool-200",
        fee_bp: 30,
        type: "constant_product",
        total_shares: "100.0000000",
        total_trustlines: 1,
        reserves: [],
      },
    ];

    const getSpy = jest
      .spyOn((client as any).axios, "get")
      .mockResolvedValueOnce({
        data: {
          _embedded: { records: firstPage },
          _links: { next: { href: "/liquidity_pools?cursor=next" } },
        },
      })
      .mockResolvedValueOnce({
        data: {
          _embedded: { records: secondPage },
          _links: { next: { href: "" } },
        },
      });

    const pools = await client.fetchAllPools();
    expect(pools).toHaveLength(201);
    expect(getSpy).toHaveBeenCalledTimes(2);
  });

  it("returns null on 404 in fetchPool", async () => {
    const client = new HorizonClient(mockConfig);
    jest.spyOn((client as any).axios, "get").mockRejectedValueOnce({
      response: { status: 404 },
    });

    await expect(client.fetchPool("missing-pool")).resolves.toBeNull();
  });

  it("stops fetchPoolTrades at the 24h cutoff timestamp", async () => {
    const client = new HorizonClient(mockConfig);
    const now = Date.now();
    const recentIso = new Date(now - 2 * 3600 * 1000).toISOString();
    const oldIso = new Date(now - 30 * 3600 * 1000).toISOString();

    jest.spyOn((client as any).axios, "get").mockResolvedValueOnce({
      data: {
        _embedded: {
          records: [
            { id: "t1", ledger_close_time: recentIso },
            { id: "t2", ledger_close_time: oldIso },
          ],
        },
        _links: { next: { href: "" } },
      },
    });

    const trades = await client.fetchPoolTrades("pool-1", 24);
    expect(trades).toHaveLength(1);
    expect(trades[0].id).toBe("t1");
  });
});

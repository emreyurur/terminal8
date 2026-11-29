import { TransactionType } from "./entities/transaction-history.entity";
import { parseLiquidityPoolOperation } from "./history-operation.parser";
import { HistoryService } from "./history.service";

const POOL_ID =
  "4cd1f6defba237eecbc5fefe259f89ebc4b5edd49116beb5536c4034fc48d63f";
const USER_KEY = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const OTHER_USER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

describe("History Operation Parser & HistoryService (4B)", () => {
  it("rejects failed tx, wrong pool, wrong user, and slippage-bound fallbacks (reserves_max / reserves_min)", () => {
    expect(
      parseLiquidityPoolOperation(
        {
          id: "op-failed",
          type: "liquidity_pool_deposit",
          transaction_successful: false,
          liquidity_pool_id: POOL_ID,
          source_account: USER_KEY,
          shares_received: "10",
          reserves_deposited: [
            { asset: "native", amount: "5" },
            { asset: "USDC:GISSUER", amount: "5" },
          ],
        },
        { expectedPoolId: POOL_ID, expectedUserPublicKey: USER_KEY },
      ),
    ).toBeNull();

    expect(
      parseLiquidityPoolOperation(
        {
          id: "op-wrong-pool",
          type: "liquidity_pool_deposit",
          transaction_successful: true,
          liquidity_pool_id: "other-pool",
          source_account: USER_KEY,
          shares_received: "10",
          reserves_deposited: [
            { asset: "native", amount: "5" },
            { asset: "USDC:GISSUER", amount: "5" },
          ],
        },
        { expectedPoolId: POOL_ID, expectedUserPublicKey: USER_KEY },
      ),
    ).toBeNull();

    expect(
      parseLiquidityPoolOperation(
        {
          id: "op-wrong-user",
          type: "liquidity_pool_deposit",
          transaction_successful: true,
          liquidity_pool_id: POOL_ID,
          source_account: OTHER_USER,
          shares_received: "10",
          reserves_deposited: [
            { asset: "native", amount: "5" },
            { asset: "USDC:GISSUER", amount: "5" },
          ],
        },
        { expectedPoolId: POOL_ID, expectedUserPublicKey: USER_KEY },
      ),
    ).toBeNull();

    // Must NOT use reserves_max when reserves_deposited is missing
    expect(
      parseLiquidityPoolOperation(
        {
          id: "op-max-only",
          type: "liquidity_pool_deposit",
          transaction_successful: true,
          liquidity_pool_id: POOL_ID,
          source_account: USER_KEY,
          shares_received: "10",
          reserves_max: [
            { asset: "native", amount: "999" },
            { asset: "USDC:GISSUER", amount: "999" },
          ],
        },
        { expectedPoolId: POOL_ID, expectedUserPublicKey: USER_KEY },
      ),
    ).toBeNull();

    // Must NOT use reserves_min when reserves_received is missing
    expect(
      parseLiquidityPoolOperation(
        {
          id: "op-min-only",
          type: "liquidity_pool_withdraw",
          transaction_successful: true,
          liquidity_pool_id: POOL_ID,
          source_account: USER_KEY,
          shares: "10",
          reserves_min: [
            { asset: "native", amount: "1" },
            { asset: "USDC:GISSUER", amount: "1" },
          ],
        },
        { expectedPoolId: POOL_ID, expectedUserPublicKey: USER_KEY },
      ),
    ).toBeNull();
  });

  it("syncSingleTransaction distinguishes retryable Horizon errors, invalid tx, and idempotent multi-op sync", async () => {
    const inserted = new Map<string, any>();
    const qb = {
      insert: jest.fn().mockReturnThis(),
      into: jest.fn().mockReturnThis(),
      values: jest.fn((rows: any[]) => {
        for (const r of rows) {
          if (!inserted.has(r.operationId)) inserted.set(r.operationId, r);
        }
        return qb;
      }),
      orIgnore: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({}),
    };
    const historyRepo = {
      createQueryBuilder: jest.fn(() => qb),
    } as any;

    const horizonClient = {
      fetchTransactionOperations: jest
        .fn()
        .mockRejectedValueOnce(new Error("Horizon 503"))
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce([
          {
            id: "op-1",
            type: "liquidity_pool_deposit",
            transaction_successful: true,
            liquidity_pool_id: POOL_ID,
            source_account: USER_KEY,
            created_at: "2026-11-29T00:00:00Z",
            transaction_hash: "tx-1",
            shares_received: "50",
            reserves_deposited: [
              { asset: "native", amount: "100" },
              { asset: "USDC:GISSUER", amount: "50" },
            ],
          },
          {
            id: "op-2",
            type: "liquidity_pool_deposit",
            transaction_successful: true,
            liquidity_pool_id: POOL_ID,
            source_account: USER_KEY,
            created_at: "2026-11-29T00:00:00Z",
            transaction_hash: "tx-1",
            shares_received: "25",
            reserves_deposited: [
              { asset: "native", amount: "50" },
              { asset: "USDC:GISSUER", amount: "25" },
            ],
          },
        ]),
    } as any;

    const service = new HistoryService(
      historyRepo,
      {} as any,
      {} as any,
      horizonClient,
      {} as any,
      {} as any,
    );

    const transient = await service.syncSingleTransaction(
      "tx-1",
      POOL_ID,
      USER_KEY,
    );
    expect(transient.status).toBe("retryable_error");

    const invalid = await service.syncSingleTransaction(
      "tx-missing",
      POOL_ID,
      USER_KEY,
    );
    expect(invalid.status).toBe("invalid");

    const synced = await service.syncSingleTransaction(
      "tx-1",
      POOL_ID,
      USER_KEY,
    );
    expect(synced).toEqual({ status: "synced", indexedCount: 2 });
    expect(inserted.size).toBe(2);
  });

  it("reconciles legacy estimated history records from realized Horizon operations", async () => {
    const legacyRow = {
      id: "row-1",
      operationId: "op-legacy",
      userPublicKey: USER_KEY,
      poolId: POOL_ID,
      type: TransactionType.DEPOSIT,
      amountA: "999", // old reserves_max estimate
      amountB: "999",
      sharesAmount: "10",
      tx: "tx-legacy",
    };

    const historyRepo = {
      find: jest.fn().mockResolvedValue([legacyRow]),
      save: jest.fn(async (r) => r),
    } as any;
    const horizonClient = {
      fetchTransactionOperations: jest.fn().mockResolvedValue([
        {
          id: "op-legacy",
          type: "liquidity_pool_deposit",
          transaction_successful: true,
          liquidity_pool_id: POOL_ID,
          source_account: USER_KEY,
          created_at: "2026-11-29T00:00:00Z",
          transaction_hash: "tx-legacy",
          shares_received: "10",
          reserves_deposited: [
            { asset: "native", amount: "120" },
            { asset: "USDC:GISSUER", amount: "60" },
          ],
        },
      ]),
    } as any;

    const service = new HistoryService(
      historyRepo,
      {} as any,
      {} as any,
      horizonClient,
      {} as any,
      {} as any,
    );

    const res = await service.reconcileEstimatedHistoryRecords(POOL_ID);
    expect(res).toEqual({ checked: 1, updated: 1 });
    expect(legacyRow.amountA).toBe("120");
    expect(legacyRow.amountB).toBe("60");
  });

  it("deduplicates concurrent batch history sync triggers", async () => {
    const activeJob = { getState: jest.fn().mockResolvedValue("active") };
    const indexerQueue = {
      getJob: jest
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(activeJob),
      add: jest.fn().mockResolvedValue({}),
    } as any;

    const service = new HistoryService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      indexerQueue,
    );

    const first = await service.enqueueSyncTransactions();
    const second = await service.enqueueSyncTransactions();
    expect(first).toEqual({
      queued: true,
      status: "queued",
      jobId: "manual-sync-transactions",
    });
    expect(second).toEqual({
      queued: false,
      status: "already_running",
      jobId: "manual-sync-transactions",
    });
    expect(indexerQueue.add).toHaveBeenCalledTimes(1);
  });
});

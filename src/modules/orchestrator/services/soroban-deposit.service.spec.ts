import { BadRequestException, NotFoundException } from "@nestjs/common";
import {
  Account,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  Transaction,
  xdr,
} from "@stellar/stellar-sdk";
import { getPoolCapabilities } from "../../../shared/pool-capabilities";
import { PreparedTransaction } from "../entities/prepared-transaction.entity";
import { TransactionAction } from "../dto/transaction-request.dto";
import {
  applySlippageFloor,
  parseDecimalToBaseUnits,
} from "./decimal-units.util";
import { SorobanDepositService } from "./soroban-deposit.service";

const KP_A = Keypair.random();
const WALLET_A = KP_A.publicKey();
const WALLET_B = Keypair.random().publicKey();
const TOKEN_A = "CAZRY5GSFBFXD7H6GAFBA5YGYQTDXU4QKWKMYFWBAZFUCURN3WKX6LF5";
const TOKEN_B = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const AQUA_POOL_ID = "CD3LFMMLBQ6RBJUD3Z2LFDFE6544WDRMWHEZYPI5YDVESYRSO2TT32BX";
const SORO_FACTORY = "CDP3HMUH6SMS3S7NPGNDJLULCOXXEPSHY4JKUKMBNQMATHDHWXRRJTBY";
const SORO_PAIR_ID = "CCS4VWLSV5MZNBBMHWEWSQ4VY3NNQOLEZ32U4L2QFN3PQ2DHLOQXEOHJ";

function buildMockConfig() {
  return {
    isMainnet: false,
    networkPassphrase: Networks.TESTNET,
    sorobanRpcUrl: "https://soroban-testnet.stellar.org:443",
    soroswapFactoryAddress: SORO_FACTORY,
    soroswapRouterAddress:
      "CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD",
    sorobanTxTtlSeconds: 300,
    defaultSlippageBps: 100,
    maxSlippageBps: 500,
  } as never;
}

class TestableSorobanDepositService extends SorobanDepositService {
  constructor(
    config: never,
    repo: never,
    sorobanRpc: never,
    private readonly mockServer: rpc.Server,
  ) {
    super(config, repo, sorobanRpc);
  }

  protected override createRpcServer(): rpc.Server {
    return this.mockServer;
  }
}

describe("SorobanDepositService & Capabilities", () => {
  let service: TestableSorobanDepositService;
  let store: Map<string, PreparedTransaction>;
  let mockServer: {
    getAccount: jest.Mock;
    simulateTransaction: jest.Mock;
    sendTransaction: jest.Mock;
    getTransaction: jest.Mock;
  };
  let mockSorobanRpc: { readContract: jest.Mock };
  let assembleSpy: jest.SpyInstance;

  beforeEach(() => {
    store = new Map<string, PreparedTransaction>();
    let seqId = 1;

    const mockRepo = {
      create: jest.fn((data: Partial<PreparedTransaction>) => ({
        id: `00000000-0000-4000-8000-00000000000${seqId++}`,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...data,
      })),
      save: jest.fn(async (entity: PreparedTransaction) => {
        const saved = { ...entity, updatedAt: new Date() };
        store.set(saved.id, saved);
        return saved;
      }),
      update: jest.fn(async (criteria, changes) => {
        const item = store.get(criteria.id);
        if (item?.status !== criteria.status) return { affected: 0 };
        store.set(criteria.id, { ...item!, ...changes, updatedAt: new Date() });
        return { affected: 1 };
      }),
      findOneByOrFail: jest.fn(async ({ id, txHash }) =>
        id
          ? store.get(id)!
          : [...store.values()].find((tx) => tx.txHash === txHash)!,
      ),
      createQueryBuilder: jest.fn(() => ({
        insert: jest.fn().mockReturnThis(),
        values: (item: PreparedTransaction) => ({
          orIgnore: () => ({
            execute: async () => {
              if (
                ![...store.values()].some((tx) => tx.txHash === item.txHash)
              ) {
                store.set(item.id, item);
              }
            },
          }),
        }),
      })),
      findOne: jest.fn(
        async ({
          where,
        }: {
          where: { id?: string; txHash?: string; userPublicKey?: string };
        }) => {
          if (where.id) {
            return store.get(where.id) ?? null;
          }
          for (const item of store.values()) {
            if (
              item.txHash === where.txHash &&
              item.userPublicKey === where.userPublicKey
            ) {
              return item;
            }
          }
          return null;
        },
      ),
    };

    mockServer = {
      getAccount: jest.fn().mockResolvedValue(new Account(WALLET_A, "10")),
      simulateTransaction: jest.fn(),
      sendTransaction: jest.fn(),
      getTransaction: jest.fn(),
    };

    mockSorobanRpc = {
      readContract: jest.fn((_address, method) =>
        Promise.resolve(method === "get_factory" ? SORO_FACTORY : SORO_PAIR_ID),
      ),
    };

    assembleSpy = jest.spyOn(rpc, "assembleTransaction").mockImplementation(
      (tx) =>
        ({
          build: () => tx,
        }) as never,
    );

    service = new TestableSorobanDepositService(
      buildMockConfig(),
      mockRepo as never,
      mockSorobanRpc as never,
      mockServer as never,
    );
  });

  afterEach(() => {
    assembleSpy.mockRestore();
  });

  it("converts decimal strings to integer base units without floating-point precision loss", () => {
    expect(parseDecimalToBaseUnits("1.2345678", 7)).toBe(12345678n);
    expect(parseDecimalToBaseUnits("0.000001", 6)).toBe(1n);
    expect(parseDecimalToBaseUnits("100", 18)).toBe(
      100_000_000_000_000_000_000n,
    );
    expect(() => parseDecimalToBaseUnits("1.12345678", 7)).toThrow(/precision/);
    expect(() => parseDecimalToBaseUnits("0", 7)).toThrow(/greater than zero/);
    expect(applySlippageFloor(10_000n, 100)).toBe(9_900n);
  });

  it("computes depositSupported, singleAssetDepositSupported, and withdrawSupported consistently", () => {
    expect(
      getPoolCapabilities(
        {
          network: "testnet",
          protocol: "classic",
          type: "constant_product",
          reserveA: "100",
          reserveB: "100",
        },
        "testnet",
      ),
    ).toEqual({
      depositSupported: true,
      singleAssetDepositSupported: true,
      withdrawSupported: true,
    });

    expect(
      getPoolCapabilities(
        {
          network: "testnet",
          protocol: "aquarius",
          assetCount: 2,
          type: "stable",
          sourcePoolId: AQUA_POOL_ID,
          assetAContractId: TOKEN_A,
          assetBContractId: TOKEN_B,
          reserveA: "100",
          reserveB: "100",
        },
        "testnet",
      ),
    ).toEqual({
      depositSupported: true,
      singleAssetDepositSupported: false,
      withdrawSupported: false,
    });

    expect(
      getPoolCapabilities(
        {
          network: "testnet",
          protocol: "aquarius",
          assetCount: 2,
          type: "concentrated",
          sourcePoolId: AQUA_POOL_ID,
          assetAContractId: TOKEN_A,
          assetBContractId: TOKEN_B,
          reserveA: "100",
          reserveB: "100",
        },
        "testnet",
      ),
    ).toEqual({
      depositSupported: false,
      singleAssetDepositSupported: false,
      withdrawSupported: false,
    });
  });

  it.each([3, null])(
    "blocks Aquarius stable deposits when the verified asset count is %s",
    (assetCount) => {
      expect(
        getPoolCapabilities(
          {
            network: "testnet",
            protocol: "aquarius",
            type: "stable",
            assetCount,
            sourcePoolId: AQUA_POOL_ID,
            assetAContractId: TOKEN_A,
            assetBContractId: TOKEN_B,
            reserveA: "100",
            reserveB: "100",
          },
          "testnet",
        ).depositSupported,
      ).toBe(false);
    },
  );

  it.each(["aquarius", "soroswap"])(
    "keeps %s deposit support disabled on Mainnet",
    (protocol) => {
      expect(
        getPoolCapabilities(
          {
            network: "mainnet",
            protocol,
            type: "constant_product",
            sourcePoolId: AQUA_POOL_ID,
            assetAContractId: TOKEN_A,
            assetBContractId: TOKEN_B,
            reserveA: "100",
            reserveB: "100",
          },
          "mainnet",
        ).depositSupported,
      ).toBe(false);
    },
  );

  it.each([501, 10_000, -1, 0.5])(
    "rejects invalid Soroban slippage (%s bps) before querying RPC",
    async (slippageBps) => {
      await expect(
        service.buildDeposit(
          WALLET_A,
          {
            id: AQUA_POOL_ID,
            network: "testnet",
            protocol: "aquarius",
            assetCount: 2,
            type: "constant_product",
            sourcePoolId: AQUA_POOL_ID,
            assetAContractId: TOKEN_A,
            assetBContractId: TOKEN_B,
            reserveA: "100",
            reserveB: "100",
          } as never,
          {
            poolId: AQUA_POOL_ID,
            action: TransactionAction.DEPOSIT,
            amountA: "1",
            amountB: "1",
            slippageBps,
          },
        ),
      ).rejects.toMatchObject({ response: { code: "INVALID_SLIPPAGE" } });
      expect(mockServer.getAccount).not.toHaveBeenCalled();
    },
  );

  it("rejects token amounts outside the contract integer range", async () => {
    await expect(
      service.buildDeposit(
        WALLET_A,
        {
          id: AQUA_POOL_ID,
          network: "testnet",
          protocol: "aquarius",
          type: "constant_product",
          assetCount: 2,
          sourcePoolId: AQUA_POOL_ID,
          assetAContractId: TOKEN_A,
          assetBContractId: TOKEN_B,
          reserveA: "100",
          reserveB: "100",
        } as never,
        {
          poolId: AQUA_POOL_ID,
          action: TransactionAction.DEPOSIT,
          amountA: "1",
          amountB: (1n << 127n).toString(),
        },
      ),
    ).rejects.toMatchObject({ response: { code: "INVALID_AMOUNT" } });
    expect(mockServer.getAccount).not.toHaveBeenCalled();
  });

  it("rejects wrong network, unsupported pool types, and Soroswap factory mismatches", async () => {
    await expect(
      service.buildDeposit(
        WALLET_A,
        {
          id: AQUA_POOL_ID,
          network: "mainnet",
          protocol: "aquarius",
          assetCount: 2,
          type: "constant_product",
          sourcePoolId: AQUA_POOL_ID,
          assetAContractId: TOKEN_A,
          assetBContractId: TOKEN_B,
          reserveA: "100",
          reserveB: "100",
        } as never,
        {
          poolId: AQUA_POOL_ID,
          action: TransactionAction.DEPOSIT,
          amountA: "1",
          amountB: "2",
        },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.buildDeposit(
        WALLET_A,
        {
          id: AQUA_POOL_ID,
          network: "testnet",
          protocol: "aquarius",
          assetCount: 2,
          type: "concentrated",
          sourcePoolId: AQUA_POOL_ID,
          assetAContractId: TOKEN_A,
          assetBContractId: TOKEN_B,
          reserveA: "100",
          reserveB: "100",
        } as never,
        {
          poolId: AQUA_POOL_ID,
          action: TransactionAction.DEPOSIT,
          amountA: "1",
          amountB: "2",
        },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    mockSorobanRpc.readContract
      .mockResolvedValueOnce(SORO_FACTORY)
      .mockResolvedValueOnce(AQUA_POOL_ID);
    await expect(
      service.buildDeposit(
        WALLET_A,
        {
          id: SORO_PAIR_ID,
          network: "testnet",
          protocol: "soroswap",
          type: "constant_product",
          sourcePoolId: SORO_PAIR_ID,
          assetAContractId: TOKEN_A,
          assetBContractId: TOKEN_B,
          assetACode: "TKN",
          assetADecimals: 7,
          assetBCode: "XLM",
          assetBDecimals: 7,
          reserveA: "100",
          reserveB: "100",
        } as never,
        {
          poolId: SORO_PAIR_ID,
          action: TransactionAction.DEPOSIT,
          amountA: "1",
          amountB: "2",
        },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("builds a proportional Soroswap deposit, prevents tampered/duplicate submits, and parses on-chain status", async () => {
    const simRetval = xdr.ScVal.scvVec([
      nativeToScVal(10_000_000n, { type: "i128" }),
      nativeToScVal(20_000_000n, { type: "i128" }),
      nativeToScVal(5_000_000n, { type: "i128" }),
    ]);
    mockServer.simulateTransaction.mockResolvedValue({
      id: "sim-1",
      latestLedger: 100,
      minResourceFee: "150000",
      transactionData: {} as never,
      result: { retval: simRetval, auth: [] },
      _parsed: true,
    });

    const built = await service.buildDeposit(
      WALLET_A,
      {
        id: SORO_PAIR_ID,
        network: "testnet",
        protocol: "soroswap",
        type: "constant_product",
        sourcePoolId: SORO_PAIR_ID,
        assetAContractId: TOKEN_A,
        assetBContractId: TOKEN_B,
        assetACode: "USDC",
        assetADecimals: 7,
        assetBCode: "XLM",
        assetBDecimals: 7,
        reserveA: "1000",
        reserveB: "2000",
      } as never,
      {
        poolId: SORO_PAIR_ID,
        action: TransactionAction.DEPOSIT,
        amountA: "1.0000000",
        amountB: "5.0000000",
        slippageBps: 100,
      },
    );

    expect(built.submissionMethod).toBe("rpc");
    expect(built.estimatedDepositA).toBe("1.0000000");
    expect(built.estimatedDepositB).toBe("2.0000000");
    expect(built.estimatedShares).toBe("0.5000000");

    expect(built.minShares).toBeUndefined();
    const envelope = TransactionBuilder.fromXDR(built.xdr, Networks.TESTNET);
    expect(envelope).toBeInstanceOf(Transaction);
    const operation = (envelope as Transaction).operations[0];
    if (
      operation.type !== "invokeHostFunction" ||
      !("invokeContract" in operation.func)
    ) {
      throw new Error("Expected a contract invocation");
    }
    const invocation = operation.func.invokeContract;
    expect(invocation.args.slice(4, 6).map(scValToNative)).toEqual([
      9_900_000n,
      19_800_000n,
    ]);

    // Sign with Wallet A
    const tx = TransactionBuilder.fromXDR(built.xdr, Networks.TESTNET);
    tx.sign(KP_A);
    const signedXdr = tx.toXDR();

    // Tampered XDR must be rejected
    const tamperedTx = TransactionBuilder.fromXDR(built.xdr, Networks.TESTNET);
    tamperedTx.sign(Keypair.random());
    // Change fee via new tx with different sequence so body differs
    const otherTx = new TransactionBuilder(new Account(WALLET_A, "999"), {
      fee: "100",
      networkPassphrase: Networks.TESTNET,
    })
      .setTimeout(30)
      .build();
    otherTx.sign(KP_A);

    await expect(
      service.submitPreparedTransaction(WALLET_A, {
        preparationId: built.preparationId!,
        signedXdr: otherTx.toXDR(),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    // Wallet B cannot submit Wallet A's preparation
    await expect(
      service.submitPreparedTransaction(WALLET_B, {
        preparationId: built.preparationId!,
        signedXdr,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);

    mockServer.sendTransaction.mockResolvedValueOnce({
      status: "TRY_AGAIN_LATER",
    });
    await expect(
      service.submitPreparedTransaction(WALLET_A, {
        preparationId: built.preparationId!,
        signedXdr,
      }),
    ).rejects.toMatchObject({
      response: { code: "RPC_SUBMISSION_RETRY", retryable: true },
    });

    // Valid submission -> status "pending" (never "success" on RPC accept)
    mockServer.sendTransaction.mockResolvedValueOnce({ status: "PENDING" });
    const submitted = await service.submitPreparedTransaction(WALLET_A, {
      preparationId: built.preparationId!,
      signedXdr,
    });
    expect(submitted.status).toBe("pending");

    // Idempotent duplicate submission does not call sendTransaction a second time
    const duplicate = await service.submitPreparedTransaction(WALLET_A, {
      preparationId: built.preparationId!,
      signedXdr,
    });
    expect(duplicate).toEqual(submitted);
    expect(mockServer.sendTransaction).toHaveBeenCalledTimes(2);
    expect(mockServer.sendTransaction.mock.calls[0][0].toXDR()).toBe(signedXdr);
    expect(mockServer.sendTransaction.mock.calls[1][0].toXDR()).toBe(signedXdr);

    // Wallet B cannot query Wallet A's transaction status
    await expect(
      service.getTransactionStatus(WALLET_B, submitted.hash),
    ).rejects.toBeInstanceOf(NotFoundException);

    // Transient RPC error returns retryable pending
    mockServer.getTransaction.mockRejectedValueOnce(new Error("RPC 503"));
    const retryableStatus = await service.getTransactionStatus(
      WALLET_A,
      submitted.hash,
    );
    expect(retryableStatus.status).toBe("pending");
    expect(retryableStatus.retryable).toBe(true);
    expect(retryableStatus.actualShares).toBeNull();

    // Ledger SUCCESS parses actual amounts & shares
    mockServer.getTransaction.mockResolvedValueOnce({
      status: rpc.Api.GetTransactionStatus.SUCCESS,
      returnValue: xdr.ScVal.scvVec([
        nativeToScVal(9_950_000n, { type: "i128" }),
        nativeToScVal(20_000_000n, { type: "i128" }),
        nativeToScVal(4_950_000n, { type: "i128" }),
      ]),
    });
    const finalStatus = await service.getTransactionStatus(
      WALLET_A,
      submitted.hash,
    );
    expect(finalStatus.status).toBe("success");
    expect(finalStatus.actualDepositA).toBe("0.9950000");
    expect(finalStatus.actualDepositB).toBe("2.0000000");
    expect(finalStatus.actualShares).toBe("0.4950000");
  });

  it("expires an unseen transaction only once the RPC ledger window covers its full lifetime", async () => {
    const hash = "a".repeat(64);
    store.set("expiry", {
      id: "expiry",
      txHash: hash,
      userPublicKey: WALLET_A,
      status: "pending",
      createdAt: new Date(1_000_000),
      updatedAt: new Date(1_000_000),
      expiresAt: new Date(1_300_000),
    } as PreparedTransaction);
    mockServer.getTransaction
      .mockResolvedValueOnce({
        status: rpc.Api.GetTransactionStatus.NOT_FOUND,
        oldestLedgerCloseTime: 990,
        latestLedgerCloseTime: 1_290,
      })
      .mockResolvedValueOnce({
        status: rpc.Api.GetTransactionStatus.NOT_FOUND,
        oldestLedgerCloseTime: 1_010,
        latestLedgerCloseTime: 1_310,
      })
      .mockResolvedValueOnce({
        status: rpc.Api.GetTransactionStatus.NOT_FOUND,
        oldestLedgerCloseTime: 990,
        latestLedgerCloseTime: 1_310,
      });

    expect((await service.getTransactionStatus(WALLET_A, hash)).status).toBe(
      "pending",
    );
    expect((await service.getTransactionStatus(WALLET_A, hash)).status).toBe(
      "pending",
    );
    expect((await service.getTransactionStatus(WALLET_A, hash)).status).toBe(
      "failed",
    );
  });

  it("does not return estimated amounts as actual amounts when ledger returnValue is absent", async () => {
    const builtTx = new TransactionBuilder(new Account(WALLET_A, "10"), {
      fee: "100",
      networkPassphrase: Networks.TESTNET,
    })
      .setTimeout(30)
      .build();

    const simulateDeposit = (rawShares: bigint) => ({
      id: "sim-aq",
      latestLedger: 100,
      minResourceFee: "120000",
      transactionData: {} as never,
      result: {
        retval: xdr.ScVal.scvVec([
          xdr.ScVal.scvVec([
            nativeToScVal(10_000_000n, { type: "u128" }),
            nativeToScVal(20_000_000n, { type: "u128" }),
          ]),
          nativeToScVal(rawShares, { type: "u128" }),
        ]),
        auth: [],
      },
      _parsed: true,
    });
    mockServer.simulateTransaction
      .mockResolvedValueOnce(simulateDeposit(5_000_000n))
      .mockResolvedValueOnce(simulateDeposit(5_100_000n));
    assembleSpy.mockImplementation(() => ({ build: () => builtTx }) as never);

    const built = await service.buildDeposit(
      WALLET_A,
      {
        id: AQUA_POOL_ID,
        network: "testnet",
        protocol: "aquarius",
        assetCount: 2,
        type: "constant_product",
        sourcePoolId: AQUA_POOL_ID,
        assetAContractId: TOKEN_A,
        assetBContractId: TOKEN_B,
        assetACode: "USDC",
        assetADecimals: 7,
        assetBCode: "XLM",
        assetBDecimals: 7,
        reserveA: "1000",
        reserveB: "2000",
      } as never,
      {
        poolId: AQUA_POOL_ID,
        action: TransactionAction.DEPOSIT,
        amountA: "1",
        amountB: "2",
      },
    );

    builtTx.sign(KP_A);
    mockServer.sendTransaction.mockResolvedValueOnce({ status: "PENDING" });
    const submitted = await service.submitPreparedTransaction(WALLET_A, {
      preparationId: built.preparationId!,
      signedXdr: builtTx.toXDR(),
    });

    mockServer.getTransaction.mockResolvedValueOnce({
      status: rpc.Api.GetTransactionStatus.SUCCESS,
      returnValue: undefined,
    });
    const status = await service.getTransactionStatus(WALLET_A, submitted.hash);
    expect(status.status).toBe("success");
    expect(status.actualDepositA).toBeNull();
    expect(status.actualDepositB).toBeNull();
    expect(status.actualShares).toBeNull();
    expect(status.estimatedShares).toBe("0.5100000");
    expect(built.minShares).toBe("0.4950000");
  });
});

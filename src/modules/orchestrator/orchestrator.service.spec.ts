import {
  Networks,
  Operation,
  Transaction,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { XdrBuilderService } from "./services/xdr-builder.service";
import { NotImplementedException } from "@nestjs/common";
import { TransactionAction } from "./dto/transaction-request.dto";
import { OrchestratorService } from "./orchestrator.service";
import { SingleAssetDepositService } from "./services/single-asset-deposit.service";

describe("Soroban Isolation from Classic Tx Builders (Fix #7)", () => {
  const config = {
    defaultSlippageBps: 100,
    maxSlippageBps: 500,
    horizonUrl: "https://horizon-testnet.stellar.org",
  } as any;

  it("rejects Aquarius and Soroswap pools in OrchestratorService.buildTransaction with 501", async () => {
    const scoutService = {
      getPool: jest.fn().mockResolvedValue({
        id: "hash-id",
        protocol: "aquarius",
        reserveA: "100",
        reserveB: "100",
        totalShares: "100",
      }),
    } as any;

    const orchestrator = new OrchestratorService(
      config,
      scoutService,
      {} as any,
      {} as any,
      {} as any,
    );

    await expect(
      orchestrator.buildTransaction("GPUBKEY", {
        poolId: "hash-id",
        action: TransactionAction.DEPOSIT,
        amountA: 10,
        amountB: 10,
      } as any),
    ).rejects.toThrow(NotImplementedException);
  });

  it("allows Classic pools in OrchestratorService.buildTransaction", async () => {
    const scoutService = {
      getPool: jest.fn().mockResolvedValue({
        id: "4cd1f6defba237eecbc5fefe259f89ebc4b5edd49116beb5536c4034fc48d63f",
        protocol: "classic",
        reserveA: "100",
        reserveB: "100",
        totalShares: "100",
      }),
    } as any;
    scoutService.fetchClassicDepositReserves = jest
      .fn()
      .mockResolvedValue({ reserveA: "100", reserveB: "100" });
    const xdrBuilder = {
      buildDepositXdr: jest.fn().mockResolvedValue("AAAA_XDR"),
    } as any;

    const orchestrator = new OrchestratorService(
      config,
      scoutService,
      {} as any,
      xdrBuilder,
      {} as any,
    );

    const res = await orchestrator.buildTransaction("GPUBKEY", {
      poolId:
        "4cd1f6defba237eecbc5fefe259f89ebc4b5edd49116beb5536c4034fc48d63f",
      action: TransactionAction.DEPOSIT,
      amountA: 10,
      amountB: 10,
    } as any);

    expect(res.xdr).toBe("AAAA_XDR");
    expect(xdrBuilder.buildDepositXdr).toHaveBeenCalledTimes(1);
  });

  it("builds deposit XDR with the fresh A/B reserve ratio", async () => {
    const poolId =
      "4cd1f6defba237eecbc5fefe259f89ebc4b5edd49116beb5536c4034fc48d63f";
    const publicKey =
      "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
    const scout = {
      getPool: jest.fn().mockResolvedValue({
        id: poolId,
        protocol: "classic",
        reserveA: "100",
        reserveB: "100",
      }),
      fetchClassicDepositReserves: jest.fn().mockResolvedValue({
        reserveA: "5900",
        reserveB: "3771",
      }),
    } as any;
    const testConfig = { ...config, networkPassphrase: Networks.TESTNET };
    const builder = new XdrBuilderService(testConfig, {
      fetchAccount: jest.fn().mockResolvedValue({
        sequence: "1",
        balances: [{ liquidity_pool_id: poolId }],
      }),
    } as any);
    const orchestrator = new OrchestratorService(
      testConfig,
      scout,
      {} as any,
      builder,
      {} as any,
    );

    const result = await orchestrator.buildTransaction(publicKey, {
      poolId,
      action: TransactionAction.DEPOSIT,
      amountA: 59,
      amountB: 37.71,
    });
    const tx = TransactionBuilder.fromXDR(
      result.xdr,
      Networks.TESTNET,
    ) as Transaction;
    const deposit = tx.operations[0] as Operation.LiquidityPoolDeposit;
    const ratio = 59 / 37.71;
    expect(scout.fetchClassicDepositReserves).toHaveBeenCalledWith(poolId);
    expect(deposit.type).toBe("liquidityPoolDeposit");
    expect(Number(deposit.minPrice)).toBeCloseTo(ratio * 0.99, 6);
    expect(Number(deposit.maxPrice)).toBeCloseTo(ratio * 1.01, 6);
  });

  it("rejects Soroban contract poolId in SingleAssetDepositService.build before calling Horizon", async () => {
    const service = new SingleAssetDepositService(config);
    const horizonSpy = jest.spyOn(service as any, "horizon");

    await expect(
      service.build("GPUBKEY", {
        poolId: "CD3LFMMLBQ6RBJUD3Z2LFDFE6544WDRMWHEZYPI5YDVESYRSO2TT32BX",
        sourceAsset: "XLM",
        amount: 10,
      } as any),
    ).rejects.toThrow(NotImplementedException);

    expect(horizonSpy).not.toHaveBeenCalled();
  });
});

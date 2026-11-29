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

import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigType } from "@nestjs/config";
import { InjectRepository } from "@nestjs/typeorm";
import {
  Account,
  Address,
  Contract,
  nativeToScVal,
  rpc,
  scValToNative,
  Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { Repository } from "typeorm";
import { appConfig } from "../../../config/app.config";
import {
  POOL_NETWORKS,
  POOL_PROTOCOLS,
  PoolNetwork,
} from "../../../core/database/pool-identity-backfill";
import { getPoolCapabilities } from "../../../shared/pool-capabilities";
import { LiquidityPool } from "../../scout/entities/liquidity-pool.entity";
import { formatRawAmount } from "../../scout/providers/decimal-amount.util";
import { SorobanRpcClient } from "../../scout/providers/soroban-rpc.client";
import {
  BuildTransactionDto,
  SubmitTransactionDto,
} from "../dto/transaction-request.dto";
import {
  BuiltTransactionDto,
  SubmitTransactionResponseDto,
  TransactionStatusResponseDto,
} from "../dto/transaction-response.dto";
import { PreparedTransaction } from "../entities/prepared-transaction.entity";
import {
  applySlippageFloor,
  parseDecimalToBaseUnits,
} from "./decimal-units.util";

const DEFAULT_LP_SHARE_DECIMALS = 7;
const MIN_SOROBAN_OUTPUT = 1n;
const MAX_TOKEN_AMOUNT = (1n << 127n) - 1n;
const MAX_PROTECTED_SLIPPAGE_BPS = 9_999;

interface SimulatedDepositOutcome {
  readonly assembledTx: Transaction;
  readonly estimatedDepositA: string;
  readonly estimatedDepositB: string;
  readonly estimatedShares: string;
  readonly minShares?: string;
  readonly resourceFee: string;
}

/**
 * Prepares, simulates, submits, and verifies Soroban dual-asset deposit
 * transactions for Aquarius (`pool.deposit`) and Soroswap (`router.add_liquidity`).
 */
@Injectable()
export class SorobanDepositService {
  private readonly logger = new Logger(SorobanDepositService.name);

  constructor(
    @Inject(appConfig.KEY)
    private readonly config: ConfigType<typeof appConfig>,
    @InjectRepository(PreparedTransaction)
    private readonly preparedRepo: Repository<PreparedTransaction>,
    private readonly sorobanRpc: SorobanRpcClient,
  ) {}

  protected createRpcServer(): rpc.Server {
    return new rpc.Server(this.config.sorobanRpcUrl);
  }

  /**
   * Builds and simulates an unsigned Soroban deposit XDR for Aquarius or Soroswap,
   * persisting a time-bounded preparation record for verified submission.
   */
  async buildDeposit(
    publicKey: string,
    pool: LiquidityPool,
    dto: BuildTransactionDto,
  ): Promise<BuiltTransactionDto> {
    const activeNetwork: PoolNetwork = this.config.isMainnet
      ? POOL_NETWORKS.MAINNET
      : POOL_NETWORKS.TESTNET;

    if (pool.network && pool.network !== activeNetwork) {
      throw new BadRequestException({
        message: `Pool network '${pool.network}' does not match active network '${activeNetwork}'.`,
        code: "POOL_NETWORK_MISMATCH",
      });
    }

    const capabilities = getPoolCapabilities(pool, activeNetwork);
    if (!capabilities.depositSupported) {
      throw new BadRequestException({
        message: `Deposit is not supported for ${pool.protocol} pool type '${pool.type}'.`,
        code: "UNSUPPORTED_POOL_TYPE",
      });
    }

    if (dto.amountA === undefined || dto.amountB === undefined) {
      throw new BadRequestException({
        message: "amountA and amountB are required for deposit.",
        code: "MISSING_DEPOSIT_AMOUNTS",
      });
    }

    const decimalsA = pool.assetADecimals ?? 7;
    const decimalsB = pool.assetBDecimals ?? 7;

    let amountADesired: bigint;
    let amountBDesired: bigint;
    try {
      amountADesired = parseDecimalToBaseUnits(dto.amountA, decimalsA);
      amountBDesired = parseDecimalToBaseUnits(dto.amountB, decimalsB);
      if (
        amountADesired > MAX_TOKEN_AMOUNT ||
        amountBDesired > MAX_TOKEN_AMOUNT
      ) {
        throw new Error(
          "Deposit amount exceeds the token contract integer limit.",
        );
      }
    } catch (err) {
      throw new BadRequestException({
        message: (err as Error).message,
        code: "INVALID_AMOUNT",
      });
    }

    const slippageBps =
      dto.slippageBps ?? this.config.defaultSlippageBps ?? 100;
    const maxSlippageBps = Math.min(
      this.config.maxSlippageBps,
      MAX_PROTECTED_SLIPPAGE_BPS,
    );
    if (
      !Number.isInteger(slippageBps) ||
      slippageBps < 0 ||
      !(slippageBps <= maxSlippageBps)
    ) {
      throw new BadRequestException({
        message: `slippageBps must be an integer between 0 and ${maxSlippageBps}.`,
        code: "INVALID_SLIPPAGE",
      });
    }

    const server = this.createRpcServer();
    let sourceAccount: Account;
    try {
      sourceAccount = await server.getAccount(publicKey);
    } catch (err) {
      throw new BadRequestException({
        message: `Unable to load Soroban source account ${publicKey}: ${(err as Error).message}`,
        code: "SOURCE_ACCOUNT_NOT_FOUND",
      });
    }

    let outcome: SimulatedDepositOutcome;
    if (pool.protocol === POOL_PROTOCOLS.AQUARIUS) {
      outcome = await this.buildAndSimulateAquariusDeposit(
        server,
        sourceAccount,
        publicKey,
        pool,
        amountADesired,
        amountBDesired,
        decimalsA,
        decimalsB,
        slippageBps,
      );
    } else if (pool.protocol === POOL_PROTOCOLS.SOROSWAP) {
      outcome = await this.buildAndSimulateSoroswapDeposit(
        server,
        sourceAccount,
        publicKey,
        pool,
        amountADesired,
        amountBDesired,
        decimalsA,
        decimalsB,
        slippageBps,
      );
    } else {
      throw new BadRequestException({
        message: `Unsupported Soroban protocol '${pool.protocol}'.`,
        code: "UNSUPPORTED_PROTOCOL",
      });
    }

    const txBodyXdr = Buffer.from(outcome.assembledTx.signatureBase()).toString(
      "base64",
    );
    const txHash = Buffer.from(outcome.assembledTx.hash()).toString("hex");
    const expiresAt = new Date(
      Number(outcome.assembledTx.timeBounds!.maxTime) * 1000,
    );

    const prepared = this.preparedRepo.create({
      userPublicKey: publicKey,
      network: activeNetwork,
      protocol: pool.protocol,
      poolId: pool.id,
      sourcePoolId: pool.sourcePoolId ?? pool.id,
      action: dto.action,
      txHash,
      txBodyXdr,
      assetACode: pool.assetACode,
      assetADecimals: decimalsA,
      assetBCode: pool.assetBCode,
      assetBDecimals: decimalsB,
      estimatedDepositA: outcome.estimatedDepositA,
      estimatedDepositB: outcome.estimatedDepositB,
      estimatedShares: outcome.estimatedShares,
      status: "prepared",
      actualDepositA: null,
      actualDepositB: null,
      actualShares: null,
      failureReason: null,
      expiresAt,
    });

    await this.preparedRepo
      .createQueryBuilder()
      .insert()
      .values(prepared)
      .orIgnore()
      .execute();
    const saved = await this.preparedRepo.findOneByOrFail({
      txHash,
      userPublicKey: publicKey,
      network: activeNetwork,
      poolId: pool.id,
    });

    return {
      xdr: outcome.assembledTx.toXDR(),
      networkPassphrase: this.config.networkPassphrase,
      submissionMethod: "rpc",
      preparationId: saved.id,
      expiresAt: saved.expiresAt.toISOString(),
      estimatedDepositA: saved.estimatedDepositA,
      estimatedDepositB: saved.estimatedDepositB,
      estimatedShares: saved.estimatedShares,
      ...(outcome.minShares !== undefined && { minShares: outcome.minShares }),
      resourceFee: outcome.resourceFee,
    };
  }

  /**
   * Verifies a client-signed envelope against the server-prepared transaction
   * body, wallet, network, and expiry, then submits it to Soroban RPC.
   */
  async submitPreparedTransaction(
    publicKey: string,
    dto: SubmitTransactionDto,
  ): Promise<SubmitTransactionResponseDto> {
    const prepared = await this.preparedRepo.findOne({
      where: { id: dto.preparationId },
    });

    if (!prepared || prepared.userPublicKey !== publicKey) {
      throw new NotFoundException({
        message: "Prepared transaction not found.",
        code: "PREPARATION_NOT_FOUND",
      });
    }

    // Idempotent re-submission: never dispatch a duplicate transaction
    if (prepared.status !== "prepared") {
      return {
        preparationId: prepared.id,
        hash: prepared.txHash,
        status: prepared.status,
      };
    }

    if (prepared.expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException({
        message: "Prepared transaction has expired. Please rebuild.",
        code: "PREPARATION_EXPIRED",
      });
    }

    let parsedTx: Transaction;
    try {
      const parsed = TransactionBuilder.fromXDR(
        dto.signedXdr,
        this.config.networkPassphrase,
      );
      if (!(parsed instanceof Transaction)) {
        throw new Error("FeeBumpTransaction is not supported");
      }
      parsedTx = parsed;
    } catch (err) {
      throw new BadRequestException({
        message: `Invalid signed XDR: ${(err as Error).message}`,
        code: "INVALID_SIGNED_XDR",
      });
    }

    if (!parsedTx.signatures || parsedTx.signatures.length === 0) {
      throw new BadRequestException({
        message: "Signed XDR must include at least one signature.",
        code: "MISSING_SIGNATURE",
      });
    }

    const submittedBodyXdr = Buffer.from(parsedTx.signatureBase()).toString(
      "base64",
    );
    const submittedHash = Buffer.from(parsedTx.hash()).toString("hex");
    if (
      submittedBodyXdr !== prepared.txBodyXdr ||
      submittedHash !== prepared.txHash
    ) {
      throw new BadRequestException({
        message:
          "Signed XDR does not match the prepared transaction body or network.",
        code: "TAMPERED_TRANSACTION_XDR",
      });
    }

    const server = this.createRpcServer();
    let sendResult: rpc.Api.SendTransactionResponse;
    try {
      sendResult = await server.sendTransaction(parsedTx);
    } catch (err) {
      this.logger.warn(
        `Soroban RPC sendTransaction failed for ${prepared.txHash}: ${(err as Error).message}`,
      );
      this.throwSubmissionRetry(prepared);
    }

    if (sendResult.status === "TRY_AGAIN_LATER") {
      this.throwSubmissionRetry(prepared);
    }

    if (sendResult.status === "ERROR") {
      throw new BadRequestException({
        message: "Soroban RPC rejected the signed transaction.",
        code: "RPC_SUBMISSION_REJECTED",
        hash: prepared.txHash,
      });
    }

    // Concurrent retries use the same ledger hash and must not overwrite a newer status.
    const update = await this.preparedRepo.update(
      { id: prepared.id, status: "prepared" },
      { status: "pending" },
    );
    const current = update.affected
      ? null
      : await this.preparedRepo.findOneByOrFail({ id: prepared.id });

    return {
      preparationId: prepared.id,
      hash: prepared.txHash,
      status:
        current?.status === "prepared"
          ? "pending"
          : (current?.status ?? "pending"),
    };
  }

  private throwSubmissionRetry(prepared: PreparedTransaction): never {
    throw new ServiceUnavailableException({
      message:
        "Soroban RPC could not confirm submission. Retry with the same signed XDR before expiration.",
      code: "RPC_SUBMISSION_RETRY",
      preparationId: prepared.id,
      hash: prepared.txHash,
      retryable: true,
    });
  }

  /**
   * Returns the ledger-verified status of a submitted transaction belonging to
   * the authenticated wallet, parsing realized deposit amounts and LP shares.
   */
  async getTransactionStatus(
    publicKey: string,
    hash: string,
  ): Promise<TransactionStatusResponseDto> {
    const prepared = await this.preparedRepo.findOne({
      where: { txHash: hash, userPublicKey: publicKey },
    });

    if (!prepared) {
      throw new NotFoundException({
        message: `Transaction ${hash} not found for this wallet.`,
        code: "TRANSACTION_NOT_FOUND",
      });
    }

    if (prepared.status === "success" || prepared.status === "failed") {
      return this.toStatusResponseDto(prepared);
    }

    const server = this.createRpcServer();
    let txInfo: rpc.Api.GetTransactionResponse;
    try {
      txInfo = await server.getTransaction(hash);
    } catch (err) {
      this.logger.warn(
        `Transient RPC error checking tx ${hash}: ${(err as Error).message}`,
      );
      return this.toStatusResponseDto(prepared, true);
    }

    if (txInfo.status === rpc.Api.GetTransactionStatus.NOT_FOUND) {
      const coversTransactionLifetime =
        txInfo.oldestLedgerCloseTime * 1000 <= prepared.createdAt.getTime() &&
        txInfo.latestLedgerCloseTime * 1000 > prepared.expiresAt.getTime();
      if (coversTransactionLifetime) {
        prepared.status = "failed";
        prepared.failureReason =
          "Transaction expired without appearing on the Stellar ledger.";
        return this.toStatusResponseDto(await this.preparedRepo.save(prepared));
      }
      return this.toStatusResponseDto(prepared);
    }

    if (txInfo.status === rpc.Api.GetTransactionStatus.FAILED) {
      prepared.status = "failed";
      prepared.failureReason = "Transaction failed on Stellar ledger.";
      const saved = await this.preparedRepo.save(prepared);
      return this.toStatusResponseDto(saved);
    }

    // Ledger SUCCESS: extract realized amounts & shares strictly from on-chain returnValue
    const parsedRealized = this.parseDepositReturnValue(
      txInfo.returnValue,
      prepared.protocol,
      prepared.assetADecimals,
      prepared.assetBDecimals,
    );

    prepared.status = "success";
    prepared.actualDepositA = parsedRealized?.amountA ?? null;
    prepared.actualDepositB = parsedRealized?.amountB ?? null;
    prepared.actualShares = parsedRealized?.shares ?? null;
    prepared.failureReason = null;

    const saved = await this.preparedRepo.save(prepared);
    return this.toStatusResponseDto(saved);
  }

  private async buildAndSimulateAquariusDeposit(
    server: rpc.Server,
    sourceAccount: Account,
    publicKey: string,
    pool: LiquidityPool,
    amountADesired: bigint,
    amountBDesired: bigint,
    decimalsA: number,
    decimalsB: number,
    slippageBps: number,
  ): Promise<SimulatedDepositOutcome> {
    const poolContractId = pool.sourcePoolId ?? pool.id;
    const contract = new Contract(poolContractId);

    const buildTx = (minShares: bigint, sequence: string) =>
      new TransactionBuilder(new Account(publicKey, sequence), {
        fee: "100",
        networkPassphrase: this.config.networkPassphrase,
      })
        .addOperation(
          contract.call(
            "deposit",
            new Address(publicKey).toScVal(),
            xdr.ScVal.scvVec([
              nativeToScVal(amountADesired, { type: "u128" }),
              nativeToScVal(amountBDesired, { type: "u128" }),
            ]),
            nativeToScVal(minShares, { type: "u128" }),
          ),
        )
        .setTimeout(this.config.sorobanTxTtlSeconds ?? 300)
        .build();

    const baseSeq = sourceAccount.sequenceNumber();
    const previewTx = buildTx(MIN_SOROBAN_OUTPUT, baseSeq);
    const previewSim = await server.simulateTransaction(previewTx);
    if (!rpc.Api.isSimulationSuccess(previewSim) || !previewSim.result) {
      this.throwSimulationFailure(previewSim, "Aquarius deposit");
    }

    const parsedPreview = this.parseDepositReturnValue(
      previewSim.result.retval,
      POOL_PROTOCOLS.AQUARIUS,
      decimalsA,
      decimalsB,
    );
    if (!parsedPreview) {
      throw new BadRequestException({
        message: "Unable to parse Aquarius deposit simulation preview.",
        code: "SOROBAN_SIMULATION_FAILED",
      });
    }

    const minSharesRaw = applySlippageFloor(
      parsedPreview.rawShares,
      slippageBps,
    );
    const finalTx = buildTx(minSharesRaw, baseSeq);
    const finalSim = await server.simulateTransaction(finalTx);
    if (!rpc.Api.isSimulationSuccess(finalSim) || !finalSim.result) {
      this.throwSimulationFailure(finalSim, "Aquarius deposit");
    }

    const finalQuote = this.parseDepositReturnValue(
      finalSim.result.retval,
      POOL_PROTOCOLS.AQUARIUS,
      decimalsA,
      decimalsB,
    );
    if (!finalQuote) {
      throw new BadRequestException({
        message: "Unable to parse protected Aquarius deposit simulation.",
        code: "SOROBAN_SIMULATION_FAILED",
      });
    }

    return {
      assembledTx: rpc.assembleTransaction(finalTx, finalSim).build(),
      estimatedDepositA: finalQuote.amountA,
      estimatedDepositB: finalQuote.amountB,
      estimatedShares: finalQuote.shares,
      minShares: formatRawAmount(
        minSharesRaw.toString(),
        DEFAULT_LP_SHARE_DECIMALS,
      ),
      resourceFee: String(finalSim.minResourceFee ?? "0"),
    };
  }

  private async buildAndSimulateSoroswapDeposit(
    server: rpc.Server,
    sourceAccount: Account,
    publicKey: string,
    pool: LiquidityPool,
    amountADesired: bigint,
    amountBDesired: bigint,
    decimalsA: number,
    decimalsB: number,
    slippageBps: number,
  ): Promise<SimulatedDepositOutcome> {
    const tokenA = pool.assetAContractId!;
    const tokenB = pool.assetBContractId!;
    const expectedPoolId = pool.sourcePoolId ?? pool.id;

    let factoryPair: string | null;
    try {
      const factory = await this.sorobanRpc.readContract<string>(
        this.config.soroswapRouterAddress,
        "get_factory",
      );
      if (factory !== this.config.soroswapFactoryAddress) {
        throw new Error("Router factory does not match the configured factory");
      }
      factoryPair = await this.sorobanRpc.readContract<string>(
        factory,
        "get_pair",
        [new Address(tokenA).toScVal(), new Address(tokenB).toScVal()],
      );
    } catch (err) {
      throw new BadRequestException({
        message: `Failed to verify Soroswap factory pair: ${(err as Error).message}`,
        code: "POOL_ROUTER_MISMATCH",
      });
    }

    if (!factoryPair || factoryPair !== expectedPoolId) {
      throw new BadRequestException({
        message: `Soroswap factory pair (${factoryPair ?? "null"}) does not match pool sourcePoolId (${expectedPoolId}).`,
        code: "POOL_ROUTER_MISMATCH",
      });
    }

    const ttl = this.config.sorobanTxTtlSeconds ?? 300;
    const deadline = Math.floor(Date.now() / 1000) + ttl;
    const router = new Contract(this.config.soroswapRouterAddress);
    const baseSeq = sourceAccount.sequenceNumber();
    const buildTx = (amountAMin: bigint, amountBMin: bigint) =>
      new TransactionBuilder(new Account(publicKey, baseSeq), {
        fee: "100",
        networkPassphrase: this.config.networkPassphrase,
        timebounds: { minTime: 0, maxTime: deadline },
      })
        .addOperation(
          router.call(
            "add_liquidity",
            new Address(tokenA).toScVal(),
            new Address(tokenB).toScVal(),
            nativeToScVal(amountADesired, { type: "i128" }),
            nativeToScVal(amountBDesired, { type: "i128" }),
            nativeToScVal(amountAMin, { type: "i128" }),
            nativeToScVal(amountBMin, { type: "i128" }),
            new Address(publicKey).toScVal(),
            nativeToScVal(BigInt(deadline), { type: "u64" }),
          ),
        )
        .build();

    const preview = await server.simulateTransaction(
      buildTx(MIN_SOROBAN_OUTPUT, MIN_SOROBAN_OUTPUT),
    );
    if (!rpc.Api.isSimulationSuccess(preview) || !preview.result) {
      this.throwSimulationFailure(preview, "Soroswap add_liquidity");
    }
    const quote = this.parseDepositReturnValue(
      preview.result.retval,
      POOL_PROTOCOLS.SOROSWAP,
      decimalsA,
      decimalsB,
    );
    if (!quote) {
      throw new BadRequestException({
        message: "Unable to parse Soroswap add_liquidity simulation preview.",
        code: "SOROBAN_SIMULATION_FAILED",
      });
    }

    const tx = buildTx(
      applySlippageFloor(quote.rawA, slippageBps),
      applySlippageFloor(quote.rawB, slippageBps),
    );
    const sim = await server.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) {
      this.throwSimulationFailure(sim, "Soroswap add_liquidity");
    }
    const finalQuote = this.parseDepositReturnValue(
      sim.result.retval,
      POOL_PROTOCOLS.SOROSWAP,
      decimalsA,
      decimalsB,
    );
    if (!finalQuote) {
      throw new BadRequestException({
        message: "Unable to parse protected Soroswap deposit simulation.",
        code: "SOROBAN_SIMULATION_FAILED",
      });
    }

    return {
      assembledTx: rpc.assembleTransaction(tx, sim).build(),
      estimatedDepositA: finalQuote.amountA,
      estimatedDepositB: finalQuote.amountB,
      estimatedShares: finalQuote.shares,
      resourceFee: String(sim.minResourceFee ?? "0"),
    };
  }

  private parseDepositReturnValue(
    retval: xdr.ScVal | undefined,
    protocol: string,
    decimalsA: number,
    decimalsB: number,
  ): {
    amountA: string;
    amountB: string;
    shares: string;
    rawA: bigint;
    rawB: bigint;
    rawShares: bigint;
  } | null {
    if (!retval) {
      return null;
    }

    try {
      const native = scValToNative(retval);
      if (!Array.isArray(native)) {
        return null;
      }

      let rawA: bigint;
      let rawB: bigint;
      let rawShares: bigint;

      if (
        protocol === POOL_PROTOCOLS.AQUARIUS &&
        Array.isArray(native[0]) &&
        native[0].length >= 2
      ) {
        rawA = BigInt(native[0][0]);
        rawB = BigInt(native[0][1]);
        rawShares = BigInt(native[1]);
      } else if (protocol === POOL_PROTOCOLS.SOROSWAP && native.length >= 3) {
        rawA = BigInt(native[0]);
        rawB = BigInt(native[1]);
        rawShares = BigInt(native[2]);
      } else {
        return null;
      }

      if (rawA <= 0n || rawB <= 0n || rawShares <= 0n) {
        return null;
      }

      return {
        amountA: formatRawAmount(rawA.toString(), decimalsA),
        amountB: formatRawAmount(rawB.toString(), decimalsB),
        shares: formatRawAmount(
          rawShares.toString(),
          DEFAULT_LP_SHARE_DECIMALS,
        ),
        rawA,
        rawB,
        rawShares,
      };
    } catch (err) {
      this.logger.warn(
        `Unable to decode ${protocol} deposit result: ${(err as Error).message}`,
      );
      return null;
    }
  }

  private throwSimulationFailure(
    sim: rpc.Api.SimulateTransactionResponse,
    label: string,
  ): never {
    const errorMessage = rpc.Api.isSimulationError(sim)
      ? sim.error
      : "Simulation failed";

    if (
      /Error\(Contract,\s*#13\)|trustline|allowance|auth/i.test(errorMessage)
    ) {
      throw new BadRequestException({
        message: `${label} requires wallet trustline, balance, or authorization (${errorMessage}).`,
        code: "AUTHORIZATION_OR_BALANCE_REQUIRED",
        details: errorMessage,
      });
    }

    throw new BadRequestException({
      message: `${label} simulation failed: ${errorMessage}`,
      code: "SOROBAN_SIMULATION_FAILED",
      details: errorMessage,
    });
  }

  private toStatusResponseDto(
    prepared: PreparedTransaction,
    retryable = false,
  ): TransactionStatusResponseDto {
    const status = prepared.status === "prepared" ? "pending" : prepared.status;
    return {
      hash: prepared.txHash,
      status,
      protocol: prepared.protocol,
      poolId: prepared.poolId,
      sourcePoolId: prepared.sourcePoolId,
      actualDepositA: prepared.actualDepositA,
      actualDepositB: prepared.actualDepositB,
      actualShares: prepared.actualShares,
      estimatedDepositA: prepared.estimatedDepositA,
      estimatedDepositB: prepared.estimatedDepositB,
      estimatedShares: prepared.estimatedShares,
      failureReason: prepared.failureReason,
      ...(retryable ? { retryable: true } : {}),
      updatedAt: prepared.updatedAt.toISOString(),
    };
  }
}

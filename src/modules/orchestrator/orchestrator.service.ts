import {
  Injectable,
  BadRequestException,
  Inject,
  NotImplementedException,
  Optional,
} from "@nestjs/common";
import { ConfigType } from "@nestjs/config";
import { appConfig } from "../../config/app.config";
import { POOL_PROTOCOLS } from "../../core/database/pool-identity-backfill";
import {
  BuildTransactionDto,
  TransactionAction,
} from "./dto/transaction-request.dto";
import { BuiltTransactionDto } from "./dto/transaction-response.dto";
import { ScoutService } from "../scout/scout.service";
import { RiskService } from "../risk/risk.service";
import { XdrBuilderService } from "./services/xdr-builder.service";
import { SlippageService } from "./services/slippage.service";
import { SorobanDepositService } from "./services/soroban-deposit.service";

@Injectable()
export class OrchestratorService {
  constructor(
    @Inject(appConfig.KEY) private config: ConfigType<typeof appConfig>,
    private readonly scoutService: ScoutService,
    private readonly riskService: RiskService,
    private readonly xdrBuilder: XdrBuilderService,
    private readonly slippageService: SlippageService,
    @Optional() private readonly sorobanDeposit?: SorobanDepositService,
  ) {}

  async buildTransaction(
    publicKey: string,
    dto: BuildTransactionDto,
  ): Promise<BuiltTransactionDto> {
    const cachedPool = await this.scoutService.getPool(dto.poolId);
    const pool =
      cachedPool ?? (await this.scoutService.forceFetchPool(dto.poolId));
    if (!pool) {
      throw new BadRequestException("Pool not found");
    }

    const protocol = pool.protocol ?? POOL_PROTOCOLS.CLASSIC;
    if (
      protocol === POOL_PROTOCOLS.AQUARIUS ||
      protocol === POOL_PROTOCOLS.SOROSWAP
    ) {
      if (dto.action !== TransactionAction.DEPOSIT) {
        throw new NotImplementedException(
          `Withdraw XDR builder does not yet support ${protocol} pools.`,
        );
      }
      if (!this.sorobanDeposit) {
        throw new NotImplementedException(
          `Soroban deposit builder is not configured for ${protocol} pools.`,
        );
      }
      return this.sorobanDeposit.buildDeposit(publicKey, pool, dto);
    }

    if (protocol !== POOL_PROTOCOLS.CLASSIC) {
      throw new NotImplementedException(
        `Deposit/withdraw XDR builder does not support ${protocol} pools.`,
      );
    }

    // Risk Check
    // const risk = await this.riskService.getRiskByPoolId(dto.poolId);
    //if (risk && risk.riskLevel === RISK_LEVELS.HIGH) {
    //  throw new BadRequestException('Cannot interact with HIGH risk pools');
    //}

    // Fiyatlama (Basit AMM kuralı üzerinden anlık fiyat tahmini)
    // Gerçekte bu, pool'un reserve'lerine bakarak hesaplanmalıdır.
    const reserves =
      cachedPool && dto.action === TransactionAction.DEPOSIT
        ? await this.scoutService.fetchClassicDepositReserves(
            pool.sourcePoolId ?? pool.id,
          )
        : pool;
    if (!reserves) {
      throw new BadRequestException("Pool reserves are unavailable");
    }

    const reserveA = Number(reserves.reserveA);
    const reserveB = Number(reserves.reserveB);
    const totalShares = parseFloat(pool.totalShares);

    if (
      !Number.isFinite(reserveA) ||
      reserveA <= 0 ||
      !Number.isFinite(reserveB) ||
      reserveB <= 0
    ) {
      throw new BadRequestException("Pool is empty");
    }

    let xdr: string;

    if (dto.action === TransactionAction.DEPOSIT) {
      if (!dto.amountA || !dto.amountB) {
        throw new BadRequestException(
          "amountA and amountB required for deposit",
        );
      }

      // Stellar compares the deposited amount of asset A divided by asset B.
      const currentPrice = reserveA / reserveB;
      const slippageBps =
        dto.slippageBps || this.config.defaultSlippageBps || 100;
      const slippageFactor = slippageBps / 10000;

      const minPrice = currentPrice * (1 - slippageFactor);
      const maxPrice = currentPrice * (1 + slippageFactor);

      const amountA = Number(dto.amountA);
      const amountB = Number(dto.amountB);
      if (
        !Number.isFinite(amountA) ||
        amountA <= 0 ||
        !Number.isFinite(amountB) ||
        amountB <= 0
      ) {
        throw new BadRequestException(
          "amountA and amountB must be positive numbers for deposit",
        );
      }

      xdr = await this.xdrBuilder.buildDepositXdr(
        publicKey,
        pool,
        amountA,
        amountB,
        minPrice,
        maxPrice,
      );
    } else {
      // WITHDRAW
      if (!dto.shareAmount) {
        throw new BadRequestException("shareAmount required for withdraw");
      }

      // Pool'daki payın oranı
      const shareRatio = dto.shareAmount / totalShares;
      const expectedA = reserveA * shareRatio;
      const expectedB = reserveB * shareRatio;

      const { minA, minB } = this.slippageService.calculateMinAmounts(
        expectedA,
        expectedB,
        dto.slippageBps,
      );

      xdr = await this.xdrBuilder.buildWithdrawXdr(
        publicKey,
        pool,
        dto.shareAmount,
        minA,
        minB,
      );
    }

    return {
      xdr,
      networkPassphrase: this.config.networkPassphrase,
    };
  }
}

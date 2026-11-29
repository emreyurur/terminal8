import { Module, OnModuleInit, Inject } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { BullModule, InjectQueue } from "@nestjs/bullmq";
import { ConfigType } from "@nestjs/config";
import { Queue } from "bullmq";
import { appConfig } from "../../config/app.config";
import { POOL_PROTOCOLS } from "../../core/database/pool-identity-backfill";
import { ApyCalculator } from "../risk/scorers/apy.calculator";
import { LiquidityPool } from "./entities/liquidity-pool.entity";
import { PoolSnapshot } from "./entities/pool-snapshot.entity";
import { HorizonClient } from "./horizon/horizon.client";
import { PoolMetricsService } from "./metrics/pool-metrics.service";
import { AquariusPoolProvider } from "./providers/aquarius-pool.provider";
import { ClassicPoolProvider } from "./providers/classic-pool.provider";
import { SorobanRpcClient } from "./providers/soroban-rpc.client";
import { SoroswapPoolProvider } from "./providers/soroswap-pool.provider";
import { ScoutController } from "./scout.controller";
import { ScoutProcessor } from "./scout.processor";
import { ScoutService } from "./scout.service";

const DEFAULT_RETRY_OPTIONS = {
  attempts: 3,
  backoff: { type: "exponential" as const, delay: 5000 },
  removeOnComplete: 20,
  removeOnFail: 50,
};

@Module({
  imports: [
    TypeOrmModule.forFeature([LiquidityPool, PoolSnapshot]),
    BullModule.registerQueue({
      name: "scout",
    }),
  ],
  controllers: [ScoutController],
  providers: [
    HorizonClient,
    SorobanRpcClient,
    ClassicPoolProvider,
    AquariusPoolProvider,
    SoroswapPoolProvider,
    ApyCalculator,
    PoolMetricsService,
    ScoutService,
    ScoutProcessor,
  ],
  exports: [ScoutService, HorizonClient, PoolMetricsService, SorobanRpcClient],
})
export class ScoutModule implements OnModuleInit {
  constructor(
    @InjectQueue("scout") private readonly scoutQueue: Queue,
    @Inject(appConfig.KEY) private config: ConfigType<typeof appConfig>,
  ) {}

  async onModuleInit() {
    for (const protocol of [
      POOL_PROTOCOLS.CLASSIC,
      POOL_PROTOCOLS.AQUARIUS,
      POOL_PROTOCOLS.SOROSWAP,
    ]) {
      await this.scoutQueue.add(
        `sync-pools:${protocol}`,
        { protocol },
        {
          jobId: `repeat-sync-${protocol}`,
          repeat: { every: this.config.poolSyncIntervalMs },
          ...DEFAULT_RETRY_OPTIONS,
        },
      );

      await this.scoutQueue.add(
        `sync-pools:${protocol}`,
        { protocol },
        {
          jobId: `initial-sync-${protocol}`,
          delay: 2000,
          ...DEFAULT_RETRY_OPTIONS,
        },
      );
    }

    await this.scoutQueue.add(
      "daily-snapshot",
      {},
      {
        jobId: "repeat-daily-snapshot",
        repeat: { pattern: "0 0 * * *" },
        ...DEFAULT_RETRY_OPTIONS,
      },
    );

    await this.scoutQueue.add(
      "daily-snapshot",
      {},
      {
        delay: 180_000,
        ...DEFAULT_RETRY_OPTIONS,
      },
    );
  }
}

import { Processor, WorkerHost, OnWorkerEvent } from "@nestjs/bullmq";
import { Logger } from "@nestjs/common";
import { Job } from "bullmq";
import {
  POOL_PROTOCOLS,
  PoolProtocol,
} from "../../core/database/pool-identity-backfill";
import { ScoutService } from "./scout.service";

@Processor("scout", { concurrency: 3 })
export class ScoutProcessor extends WorkerHost {
  private readonly logger = new Logger(ScoutProcessor.name);

  constructor(private readonly scoutService: ScoutService) {
    super();
  }

  @OnWorkerEvent("active")
  onActive(job: Job) {
    this.logger.debug(`Processing job ${job.name} (id: ${job.id})...`);
  }

  async process(job: Job): Promise<unknown> {
    switch (job.name) {
      case "sync-pools:classic":
        return this.runProviderSync(POOL_PROTOCOLS.CLASSIC);
      case "sync-pools:aquarius":
        return this.runProviderSync(POOL_PROTOCOLS.AQUARIUS);
      case "sync-pools:soroswap":
        return this.runProviderSync(POOL_PROTOCOLS.SOROSWAP);
      case "sync-pools":
        return this.scoutService.syncLiquidityPools();
      case "daily-snapshot":
        return this.scoutService.takeDailySnapshots();
      default:
        this.logger.warn(`Unknown job name: ${job.name}`);
        return null;
    }
  }

  private async runProviderSync(protocol: PoolProtocol) {
    const result = await this.scoutService.syncProtocolPools(protocol);
    if (result.error) {
      throw new Error(`${protocol} sync failed: ${result.error}`);
    }
    return result;
  }
}

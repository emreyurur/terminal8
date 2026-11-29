import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { RiskModule } from "../risk/risk.module";
import { ScoutModule } from "../scout/scout.module";
import { PreparedTransaction } from "./entities/prepared-transaction.entity";
import { OrchestratorController } from "./orchestrator.controller";
import { OrchestratorService } from "./orchestrator.service";
import { SingleAssetDepositService } from "./services/single-asset-deposit.service";
import { SlippageService } from "./services/slippage.service";
import { SorobanDepositService } from "./services/soroban-deposit.service";
import { XdrBuilderService } from "./services/xdr-builder.service";

@Module({
  imports: [
    TypeOrmModule.forFeature([PreparedTransaction]),
    ScoutModule,
    RiskModule,
  ],
  controllers: [OrchestratorController],
  providers: [
    OrchestratorService,
    XdrBuilderService,
    SlippageService,
    SingleAssetDepositService,
    SorobanDepositService,
  ],
  exports: [SorobanDepositService],
})
export class OrchestratorModule {}

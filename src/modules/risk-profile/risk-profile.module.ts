import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { UserRiskProfile } from "./entities/user-risk-profile.entity";
import { RiskProfileController } from "./risk-profile.controller";
import { RiskProfileService } from "./risk-profile.service";

/**
 * Module providing investor risk profiling and personalized pool recommendations.
 */
@Module({
  imports: [TypeOrmModule.forFeature([UserRiskProfile])],
  controllers: [RiskProfileController],
  providers: [RiskProfileService],
  exports: [RiskProfileService],
})
export class RiskProfileModule {}

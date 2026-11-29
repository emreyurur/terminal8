import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Param,
  NotFoundException,
  Query,
  UseGuards,
} from "@nestjs/common";

import {
  ApiBearerAuth,
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiQuery,
} from "@nestjs/swagger";
import { JwtAuthGuard } from "../../core/auth/auth.guard";
import { ScoutService } from "./scout.service";
import { ListPoolsQueryDto } from "./dto/list-pools-query.dto";
import {
  PaginatedPoolsResponseDto,
  PoolResponseDto,
} from "./dto/pool-response.dto";

@ApiTags("pools")
@Controller("api/v1/pools")
export class ScoutController {
  constructor(private readonly scoutService: ScoutService) {}

  @Get()
  @ApiOperation({
    summary:
      "Get active liquidity pools with SQL filtering, sorting, and pagination",
  })
  @ApiResponse({
    status: 200,
    description:
      "Paginated list of pools across Classic, Aquarius, and Soroswap",
    type: PaginatedPoolsResponseDto,
  })
  async getPools(
    @Query() query: ListPoolsQueryDto,
  ): Promise<PaginatedPoolsResponseDto> {
    return this.scoutService.getPools(query);
  }

  @Get("recommended/:pubkey")
  @ApiOperation({
    summary: "Get recommended pools based on user's token balances",
  })
  @ApiQuery({
    name: "page",
    required: false,
    type: Number,
    description: "Page number (default: 1)",
  })
  @ApiQuery({
    name: "limit",
    required: false,
    type: Number,
    description: "Items per page (default: 50)",
  })
  @ApiResponse({
    status: 200,
    description: "Paginated and ranked list of pools",
  })
  async getRecommendedPools(
    @Param("pubkey") pubkey: string,
    @Query("page") page?: string,
    @Query("limit") limit?: string,
  ) {
    const pageNumber = page ? parseInt(page, 10) : 1;
    const limitNumber = limit ? parseInt(limit, 10) : 50;
    return this.scoutService.getRecommendedPools(
      pubkey,
      pageNumber,
      limitNumber,
    );
  }

  @Get("sources/status")
  @ApiOperation({
    summary:
      "Get last sync status, timestamp, and error state for each pool source",
  })
  @ApiResponse({ status: 200, description: "Per-source sync status" })
  async getSourceStatuses() {
    return this.scoutService.getSourceStatuses();
  }

  @Get(":id")
  @ApiOperation({ summary: "Get a specific pool by ID" })
  @ApiResponse({
    status: 200,
    description: "Pool details",
    type: PoolResponseDto,
  })
  @ApiResponse({ status: 404, description: "Pool not found" })
  async getPool(@Param("id") id: string): Promise<PoolResponseDto> {
    const pool = await this.scoutService.getPool(id);
    if (!pool) {
      throw new NotFoundException(`Pool ${id} not found`);
    }
    return this.scoutService.toPoolResponseDto(pool);
  }

  @Get(":id/dashboard")
  @ApiOperation({
    summary: "Get vault overview and dashboard data for a specific pool",
  })
  @ApiResponse({ status: 200, description: "Vault dashboard data" })
  @ApiResponse({ status: 404, description: "Pool not found" })
  async getPoolDashboard(@Param("id") id: string) {
    const dashboard = await this.scoutService.getPoolDashboard(id);
    if (!dashboard) {
      throw new NotFoundException(`Pool ${id} not found`);
    }
    return dashboard;
  }

  @Post("snapshot")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: "Queue a deduplicated snapshot job for all active pools",
  })
  @ApiResponse({
    status: 202,
    description: "Snapshot job queued or already running",
  })
  async triggerSnapshot() {
    return this.scoutService.enqueueDailySnapshot();
  }
}

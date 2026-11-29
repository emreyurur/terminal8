import { ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from "class-validator";

export const ALLOWED_PROTOCOLS = ["classic", "aquarius", "soroswap"] as const;
export const ALLOWED_SORT_FIELDS = [
  "tvlUsd",
  "estimatedApy",
  "healthScore",
  "feeBp",
  "lastSyncedAt",
] as const;
export const ALLOWED_SORT_ORDERS = ["asc", "desc"] as const;

export type PoolSortField = (typeof ALLOWED_SORT_FIELDS)[number];
export type SortOrder = (typeof ALLOWED_SORT_ORDERS)[number];

export class ListPoolsQueryDto {
  @ApiPropertyOptional({
    enum: ALLOWED_PROTOCOLS,
    example: "aquarius",
    description: "Filter pools by protocol",
  })
  @IsOptional()
  @IsIn(ALLOWED_PROTOCOLS)
  protocol?: (typeof ALLOWED_PROTOCOLS)[number];

  @ApiPropertyOptional({
    example: "USDC",
    description: "Case-insensitive asset code filter",
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  search?: string;

  @ApiPropertyOptional({
    example: 1000,
    minimum: 0,
    description: "Minimum TVL in USD",
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  minTvlUsd?: number;

  @ApiPropertyOptional({
    minimum: 0,
    description: "Maximum TVL in USD",
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  maxTvlUsd?: number;

  @ApiPropertyOptional({
    example: 0.02,
    minimum: 0,
    maximum: 100,
    description: "Minimum estimated APY as a ratio (e.g. 0.05 = 5%)",
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  minApy?: number;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 100,
    description: "Maximum estimated APY as a ratio (e.g. 0.50 = 50%)",
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  maxApy?: number;

  @ApiPropertyOptional({
    example: 50,
    minimum: 0,
    maximum: 100,
    description: "Minimum health score (0-100)",
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  minHealthScore?: number;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 100,
    description: "Maximum health score (0-100)",
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  maxHealthScore?: number;

  @ApiPropertyOptional({
    enum: ALLOWED_SORT_FIELDS,
    example: "tvlUsd",
    description: "Metric or timestamp field to sort by",
  })
  @IsOptional()
  @IsIn(ALLOWED_SORT_FIELDS)
  sortBy?: PoolSortField;

  @ApiPropertyOptional({
    enum: ALLOWED_SORT_ORDERS,
    example: "desc",
    description: "Sort direction (missing metrics always sort last)",
  })
  @IsOptional()
  @IsIn(ALLOWED_SORT_ORDERS)
  sortOrder?: SortOrder;

  @ApiPropertyOptional({
    example: 1,
    default: 1,
    minimum: 1,
    description: "Page number (1-indexed)",
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({
    example: 20,
    default: 50,
    minimum: 1,
    maximum: 100,
    description: "Number of pools per page",
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

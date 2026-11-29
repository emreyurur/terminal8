import { ApiProperty } from "@nestjs/swagger";

export class PoolResponseDto {
  @ApiProperty({
    example: "CD3LFMMLBQ6RBJUD3Z2LFDFE6544WDRMWHEZYPI5YDVESYRSO2TT32BX",
    description: "Internal catalog pool ID",
  })
  id: string;

  @ApiProperty({
    example: "aquarius",
    enum: ["classic", "aquarius", "soroswap"],
    description: "AMM protocol",
  })
  protocol: string;

  @ApiProperty({
    example: "testnet",
    enum: ["testnet", "mainnet"],
    description: "Stellar network",
  })
  network: string;

  @ApiProperty({
    example: "CD3LFMMLBQ6RBJUD3Z2LFDFE6544WDRMWHEZYPI5YDVESYRSO2TT32BX",
    description: "Protocol-native pool or contract ID",
  })
  sourcePoolId: string;

  @ApiProperty({ example: 30, description: "Fee in basis points" })
  feeBp: number;

  @ApiProperty({
    example: "constant_product",
    description: "Pool type (e.g., constant_product, stable)",
  })
  type: string;

  @ApiProperty({
    example: "14746.7123612",
    description: "Total LP shares of the pool",
  })
  totalShares: string;

  @ApiProperty({ example: "USDC", description: "Asset A Code" })
  assetACode: string;

  @ApiProperty({
    example: null,
    nullable: true,
    required: false,
    description: "Asset A Issuer (Classic only)",
  })
  assetAIssuer: string | null;

  @ApiProperty({
    example: "CAZRY5GSFBFXD7H6GAFBA5YGYQTDXU4QKWKMYFWBAZFUCURN3WKX6LF5",
    nullable: true,
    required: false,
    description: "Asset A Soroban Contract ID",
  })
  assetAContractId: string | null;

  @ApiProperty({ example: 7, description: "Asset A decimals" })
  assetADecimals: number;

  @ApiProperty({ example: "4187.2008941", description: "Asset A Reserve" })
  reserveA: string;

  @ApiProperty({ example: "XLM", description: "Asset B Code" })
  assetBCode: string;

  @ApiProperty({
    example: null,
    nullable: true,
    required: false,
    description: "Asset B Issuer (Classic only)",
  })
  assetBIssuer: string | null;

  @ApiProperty({
    example: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    nullable: true,
    required: false,
    description: "Asset B Soroban Contract ID",
  })
  assetBContractId: string | null;

  @ApiProperty({ example: 7, description: "Asset B decimals" })
  assetBDecimals: number;

  @ApiProperty({ example: "52611.7788151", description: "Asset B Reserve" })
  reserveB: string;

  @ApiProperty({
    example: null,
    nullable: true,
    description: "Total trustlines (Classic only; null for Soroban pools)",
  })
  totalTrustlines: number | null;

  @ApiProperty({
    example: "125430.50",
    nullable: true,
    description:
      "Total Value Locked in USD (decimal string, or null if unpriced)",
  })
  tvlUsd: string | null;

  @ApiProperty({
    example: "4500.00",
    nullable: true,
    description:
      "Single-sided 24h swap volume in USD (decimal string, or null)",
  })
  volume24hUsd: string | null;

  @ApiProperty({
    example: 0.0393,
    nullable: true,
    description:
      "Estimated annualized APY as a ratio (0.0393 = 3.93%), or null when unavailable",
  })
  estimatedApy: number | null;

  @ApiProperty({
    example: null,
    nullable: true,
    description: "Separate verified reward APY ratio, or null",
  })
  rewardApy: number | null;

  @ApiProperty({
    example: 74.5,
    nullable: true,
    description: "Composite health score (0-100), or null when not yet scored",
  })
  healthScore: number | null;

  @ApiProperty({
    example: "fresh",
    enum: ["fresh", "stale", "missing_price", "incomplete"],
    description:
      "APY/volume metric freshness and valuation completeness status (derived from metricsObservedAt)",
  })
  dataStatus: string;

  @ApiProperty({
    example: "fresh",
    enum: ["fresh", "stale"],
    description:
      "Reserve sync freshness status (derived from lastSyncedAt, independent of APY observation)",
  })
  reserveDataStatus: string;

  @ApiProperty({
    example: "aquarius-api+rpc",
    nullable: true,
    description: "Metric and catalog data source",
  })
  metricsSource: string | null;

  @ApiProperty({
    example: "2026-11-29T04:28:13.000Z",
    nullable: true,
    description:
      "Timestamp when 24h swap volume and APY metrics were last observed",
  })
  metricsObservedAt: Date | null;

  @ApiProperty({
    example: 86400,
    description: "Observation window in seconds for APY/volume metrics",
  })
  observationWindowSeconds: number;

  @ApiProperty({
    example: "2026-11-29T04:28:13.000Z",
    description: "Last successful reserve/catalog sync timestamp",
  })
  lastSyncedAt: Date;

  @ApiProperty({ example: true })
  isActive: boolean;

  @ApiProperty({
    example: true,
    description:
      "Whether dual-asset deposit is supported for this pool on the active network",
  })
  depositSupported: boolean;

  @ApiProperty({
    example: true,
    description:
      "Whether single-asset swap+deposit is supported for this pool on the active network",
  })
  singleAssetDepositSupported: boolean;

  @ApiProperty({
    example: true,
    description:
      "Whether withdrawal is supported for this pool on the active network",
  })
  withdrawSupported: boolean;
}

export class PaginatedPoolsResponseDto {
  @ApiProperty({ type: [PoolResponseDto] })
  data: PoolResponseDto[];

  @ApiProperty({ example: 42 })
  total: number;

  @ApiProperty({ example: 1 })
  page: number;

  @ApiProperty({ example: 20 })
  limit: number;

  @ApiProperty({ example: 3 })
  totalPages: number;
}

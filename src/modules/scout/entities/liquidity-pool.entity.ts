import { Entity, Column, PrimaryColumn, OneToMany, Index } from "typeorm";
import { PoolSnapshot } from "./pool-snapshot.entity";
import { decimalTransformer } from "../../../shared/utils/decimal.transformer";
import {
  POOL_NETWORKS,
  POOL_PROTOCOLS,
  PoolNetwork,
  PoolProtocol,
} from "../../../core/database/pool-identity-backfill";

@Entity("liquidity_pools")
@Index(
  "UQ_liquidity_pools_network_protocol_source_pool_id",
  ["network", "protocol", "sourcePoolId"],
  {
    unique: true,
    where:
      '"network" IS NOT NULL AND "protocol" IS NOT NULL AND "sourcePoolId" IS NOT NULL',
  },
)
export class LiquidityPool {
  @PrimaryColumn("varchar", { length: 64 })
  id: string;

  @Column("varchar", {
    length: 16,
    nullable: true,
    default: POOL_NETWORKS.TESTNET,
  })
  network: PoolNetwork | null;

  @Column("varchar", {
    length: 24,
    nullable: true,
    default: POOL_PROTOCOLS.CLASSIC,
  })
  protocol: PoolProtocol | null;

  @Column("varchar", { length: 128, nullable: true })
  sourcePoolId: string | null;

  @Column("smallint")
  feeBp: number;

  @Column("varchar", { length: 20, default: "constant_product" })
  type: string;

  @Column("smallint", { nullable: true })
  assetCount: number | null;

  @Column("decimal", {
    precision: 48,
    scale: 18,
    transformer: decimalTransformer,
  })
  totalShares: string;

  @Column("varchar", { length: 12 })
  assetACode: string;

  @Column("varchar", { length: 56, nullable: true })
  assetAIssuer: string | null;

  @Column("varchar", { length: 56, nullable: true })
  assetAContractId: string | null;

  @Column("smallint", { default: 7 })
  assetADecimals: number;

  @Column("decimal", {
    precision: 48,
    scale: 18,
    transformer: decimalTransformer,
  })
  reserveA: string;

  @Column("varchar", { length: 12 })
  assetBCode: string;

  @Column("varchar", { length: 56, nullable: true })
  assetBIssuer: string | null;

  @Column("varchar", { length: 56, nullable: true })
  assetBContractId: string | null;

  @Column("smallint", { default: 7 })
  assetBDecimals: number;

  @Column("decimal", {
    precision: 48,
    scale: 18,
    transformer: decimalTransformer,
  })
  reserveB: string;

  @Column("int", { nullable: true })
  totalTrustlines: number | null;

  @Column("decimal", {
    precision: 20,
    scale: 2,
    nullable: true,
    transformer: decimalTransformer,
  })
  tvlUsd: string | null;

  @Column("decimal", {
    precision: 20,
    scale: 2,
    nullable: true,
    transformer: decimalTransformer,
  })
  volume24hUsd: string | null;

  @Column("real", { nullable: true })
  estimatedApy: number | null;

  @Column("real", { nullable: true })
  rewardApy: number | null;

  @Column("real", { nullable: true })
  healthScore: number | null;

  @Column("varchar", { length: 24, default: "fresh" })
  dataStatus: string;

  @Column("varchar", { length: 64, nullable: true })
  metricsSource: string | null;

  @Column("timestamptz", { nullable: true })
  metricsObservedAt: Date | null;

  @Column("timestamptz")
  lastSyncedAt: Date;

  @Column("boolean", { default: true })
  isActive: boolean;

  @OneToMany(() => PoolSnapshot, (s) => s.pool)
  snapshots: PoolSnapshot[];
}

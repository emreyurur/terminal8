import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from "typeorm";

export type PreparedTransactionStatus =
  | "prepared"
  | "pending"
  | "success"
  | "failed";

/**
 * Tracks prepared Soroban deposit transactions across build, signed submit,
 * and on-chain status verification so tampered XDRs, cross-wallet access,
 * and duplicate submissions are rejected.
 */
@Entity("prepared_transactions")
export class PreparedTransaction {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Index()
  @Column({ type: "varchar", length: 56 })
  userPublicKey: string;

  @Column({ type: "varchar", length: 16 })
  network: string;

  @Column({ type: "varchar", length: 16 })
  protocol: string;

  @Column({ type: "varchar", length: 128 })
  poolId: string;

  @Column({ type: "varchar", length: 128 })
  sourcePoolId: string;

  @Column({ type: "varchar", length: 16 })
  action: string;

  @Index({ unique: true })
  @Column({ type: "varchar", length: 64 })
  txHash: string;

  @Column({ type: "text" })
  txBodyXdr: string;

  @Column({ type: "varchar", length: 32 })
  assetACode: string;

  @Column({ type: "smallint" })
  assetADecimals: number;

  @Column({ type: "varchar", length: 32 })
  assetBCode: string;

  @Column({ type: "smallint" })
  assetBDecimals: number;

  @Column({ type: "varchar", length: 80 })
  estimatedDepositA: string;

  @Column({ type: "varchar", length: 80 })
  estimatedDepositB: string;

  @Column({ type: "varchar", length: 80 })
  estimatedShares: string;

  @Column({ type: "varchar", length: 16, default: "prepared" })
  status: PreparedTransactionStatus;

  @Column({ type: "varchar", length: 80, nullable: true })
  actualDepositA: string | null;

  @Column({ type: "varchar", length: 80, nullable: true })
  actualDepositB: string | null;

  @Column({ type: "varchar", length: 80, nullable: true })
  actualShares: string | null;

  @Column({ type: "text", nullable: true })
  failureReason: string | null;

  @Column({ type: "timestamptz" })
  expiresAt: Date;

  @CreateDateColumn({ type: "timestamptz" })
  createdAt: Date;

  @UpdateDateColumn({ type: "timestamptz" })
  updatedAt: Date;
}

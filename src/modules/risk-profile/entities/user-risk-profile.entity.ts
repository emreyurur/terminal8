import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from "typeorm";
import { RiskProfileLevel, SubmittedAnswer } from "../risk-questionnaire";

/**
 * Persisted investor risk profile for a single Stellar wallet.
 * Stores the questionnaire version, submitted answers, computed score/level,
 * and an optional user-tightened preferred risk level.
 */
@Entity("user_risk_profiles")
export class UserRiskProfile {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Index({ unique: true })
  @Column({ type: "varchar", length: 56 })
  userPublicKey: string;

  @Column({ type: "varchar", length: 16 })
  questionnaireVersion: string;

  @Column({ type: "jsonb" })
  answers: SubmittedAnswer[];

  @Column({ type: "smallint" })
  calculatedScore: number;

  @Column({ type: "varchar", length: 16 })
  calculatedLevel: RiskProfileLevel;

  @Column({ type: "varchar", length: 16 })
  preferredLevel: RiskProfileLevel;

  @CreateDateColumn({ type: "timestamptz" })
  createdAt: Date;

  @UpdateDateColumn({ type: "timestamptz" })
  updatedAt: Date;
}

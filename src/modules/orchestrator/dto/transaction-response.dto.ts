import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { PreparedTransactionStatus } from "../entities/prepared-transaction.entity";

export class BuiltTransactionDto {
  @ApiProperty({ description: "Unsigned Base64 encoded XDR" })
  xdr: string;

  @ApiProperty({ description: "Stellar network passphrase to sign with" })
  networkPassphrase: string;

  @ApiPropertyOptional({
    description: "Submission target for the signed XDR",
    enum: ["horizon", "rpc"],
    example: "rpc",
  })
  submissionMethod?: "horizon" | "rpc";

  @ApiPropertyOptional({
    description:
      "Server-tracked preparation ID (present for Soroban transactions; pass to POST /transactions/submit)",
    example: "2b38c6e0-9f5c-4c31-9c7e-52f8b8f0a4f1",
  })
  preparationId?: string;

  @ApiPropertyOptional({
    description:
      "UTC ISO-8601 expiration timestamp of the prepared transaction",
    example: "2026-11-29T19:00:00.000Z",
  })
  expiresAt?: string;

  @ApiPropertyOptional({
    description: "Simulated estimated Asset A deposit amount (decimal string)",
    example: "4.8071430",
  })
  estimatedDepositA?: string;

  @ApiPropertyOptional({
    description: "Simulated estimated Asset B deposit amount (decimal string)",
    example: "60.0000000",
  })
  estimatedDepositB?: string;

  @ApiPropertyOptional({
    description: "Simulated estimated LP shares minted (decimal string)",
    example: "16.8706190",
  })
  estimatedShares?: string;

  @ApiPropertyOptional({
    description:
      "Aquarius minimum LP shares enforced by the contract (decimal string)",
    example: "16.7019128",
  })
  minShares?: string;

  @ApiPropertyOptional({
    description: "Simulated Soroban resource fee in stroops",
    example: "212500",
  })
  resourceFee?: string;
}

export class ConfirmTransactionDto {
  @ApiProperty({ description: "Signed Base64 encoded XDR" })
  signedXdr: string;
}

export class SubmitTransactionResponseDto {
  @ApiProperty({ example: "2b38c6e0-9f5c-4c31-9c7e-52f8b8f0a4f1" })
  preparationId: string;

  @ApiProperty({
    description: "Transaction hash",
    example: "4f3c9d1b...",
  })
  hash: string;

  @ApiProperty({
    description:
      "Current transaction lifecycle status (RPC acceptance is 'pending', never 'success')",
    enum: ["pending", "success", "failed"],
    example: "pending",
  })
  status: Exclude<PreparedTransactionStatus, "prepared">;
}

export class TransactionStatusResponseDto {
  @ApiProperty({ example: "4f3c9d1b..." })
  hash: string;

  @ApiProperty({
    enum: ["pending", "success", "failed"],
    example: "success",
  })
  status: Exclude<PreparedTransactionStatus, "prepared">;

  @ApiProperty({ example: "aquarius" })
  protocol: string;

  @ApiProperty({
    example: "CD3LFMMLBQ6RBJUD3Z2LFDFE6544WDRMWHEZYPI5YDVESYRSO2TT32BX",
  })
  poolId: string;

  @ApiProperty({
    example: "CD3LFMMLBQ6RBJUD3Z2LFDFE6544WDRMWHEZYPI5YDVESYRSO2TT32BX",
  })
  sourcePoolId: string;

  @ApiProperty({
    nullable: true,
    description:
      "On-chain verified Asset A deposited amount (null until ledger success)",
    example: "4.8071430",
  })
  actualDepositA: string | null;

  @ApiProperty({
    nullable: true,
    description:
      "On-chain verified Asset B deposited amount (null until ledger success)",
    example: "60.0000000",
  })
  actualDepositB: string | null;

  @ApiProperty({
    nullable: true,
    description:
      "On-chain verified LP shares minted (null until ledger success)",
    example: "16.8706190",
  })
  actualShares: string | null;

  @ApiProperty({ example: "4.8071430" })
  estimatedDepositA: string;

  @ApiProperty({ example: "60.0000000" })
  estimatedDepositB: string;

  @ApiProperty({ example: "16.8706190" })
  estimatedShares: string;

  @ApiProperty({ nullable: true, example: null })
  failureReason: string | null;

  @ApiPropertyOptional({
    description:
      "True when a transient RPC error occurred and polling should continue",
    example: false,
  })
  retryable?: boolean;

  @ApiProperty({ example: "2026-11-29T19:01:00.000Z" })
  updatedAt: string;
}

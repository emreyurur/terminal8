import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  registerDecorator,
  ValidationOptions,
} from "class-validator";

export enum TransactionAction {
  DEPOSIT = "DEPOSIT",
  WITHDRAW = "WITHDRAW",
}

function IsPositiveAmount(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: "isPositiveAmount",
      target: object.constructor,
      propertyName,
      options: {
        message: `${propertyName} must be a positive number or decimal string`,
        ...validationOptions,
      },
      validator: {
        validate(value: unknown) {
          if (typeof value === "number") {
            return Number.isFinite(value) && value > 0;
          }
          if (typeof value === "string") {
            const trimmed = value.trim();
            return /^\d+(?:\.\d+)?$/.test(trimmed) && Number(trimmed) > 0;
          }
          return false;
        },
      },
    });
  };
}

export class BuildTransactionDto {
  @ApiProperty({
    description: "Terminal8 internal catalog Pool ID",
    example: "CD3LFMMLBQ6RBJUD3Z2LFDFE6544WDRMWHEZYPI5YDVESYRSO2TT32BX",
  })
  @IsString()
  @IsNotEmpty()
  poolId: string;

  @ApiProperty({ enum: TransactionAction, example: TransactionAction.DEPOSIT })
  @IsEnum(TransactionAction)
  action: TransactionAction;

  @ApiPropertyOptional({
    description:
      "Amount for Asset A (number or decimal string for full token precision)",
    oneOf: [{ type: "number" }, { type: "string" }],
    example: "1.5000000",
  })
  @IsPositiveAmount()
  @IsOptional()
  amountA?: number | string;

  @ApiPropertyOptional({
    description:
      "Amount for Asset B (number or decimal string for full token precision)",
    oneOf: [{ type: "number" }, { type: "string" }],
    example: "12.0000000",
  })
  @IsPositiveAmount()
  @IsOptional()
  amountB?: number | string;

  @ApiPropertyOptional({ description: "Amount of shares (if withdraw)" })
  @IsNumber()
  @IsOptional()
  shareAmount?: number;

  @ApiPropertyOptional({
    description: "Slippage tolerance in basis points (100 = 1%)",
    example: 100,
  })
  @IsNumber()
  @IsOptional()
  slippageBps?: number;
}

export class SubmitTransactionDto {
  @ApiProperty({
    description: "Preparation ID returned by POST /api/v1/transactions/build",
    example: "2b38c6e0-9f5c-4c31-9c7e-52f8b8f0a4f1",
  })
  @IsUUID()
  preparationId: string;

  @ApiProperty({
    description: "Client-signed Base64 transaction envelope XDR",
    example: "AAAAAgAAAAD...",
  })
  @IsString()
  @IsNotEmpty()
  signedXdr: string;
}

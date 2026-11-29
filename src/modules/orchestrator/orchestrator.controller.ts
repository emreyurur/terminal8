import { Body, Controller, Get, Param, Post, UseGuards } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { JwtAuthGuard } from "../../core/auth/auth.guard";
import { CurrentUserPublicKey } from "../../shared/decorators/public-key.decorator";
import { BuildSingleAssetDepositDto } from "./dto/single-asset-request.dto";
import {
  BuildTransactionDto,
  SubmitTransactionDto,
} from "./dto/transaction-request.dto";
import {
  BuiltTransactionDto,
  SubmitTransactionResponseDto,
  TransactionStatusResponseDto,
} from "./dto/transaction-response.dto";
import { OrchestratorService } from "./orchestrator.service";
import { SingleAssetDepositService } from "./services/single-asset-deposit.service";
import { SorobanDepositService } from "./services/soroban-deposit.service";

@ApiTags("transactions")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller("api/v1/transactions")
export class OrchestratorController {
  constructor(
    private readonly orchestratorService: OrchestratorService,
    private readonly singleAssetDeposit: SingleAssetDepositService,
    private readonly sorobanDeposit: SorobanDepositService,
  ) {}

  @Post("build")
  @ApiOperation({
    summary:
      "Build an unsigned XDR for Classic, Aquarius, or Soroswap deposit (or Classic withdrawal)",
    description:
      "Resolves pool protocol & network server-side. Classic returns `{ xdr, networkPassphrase }`; Aquarius and Soroswap return an RPC-simulated XDR with `submissionMethod: 'rpc'`, `preparationId`, `expiresAt`, and simulated deposit/LP share previews.",
  })
  @ApiResponse({
    status: 201,
    description: "Base64 unsigned XDR and optional Soroban simulation metadata",
    type: BuiltTransactionDto,
    schema: {
      oneOf: [
        {
          example: {
            xdr: "AAAAAgAAAAD...",
            networkPassphrase: "Test SDF Network ; September 2015",
          },
        },
        {
          example: {
            xdr: "AAAAAgAAAAD...",
            networkPassphrase: "Test SDF Network ; September 2015",
            submissionMethod: "rpc",
            preparationId: "2b38c6e0-9f5c-4c31-9c7e-52f8b8f0a4f1",
            expiresAt: "2026-11-29T19:00:00.000Z",
            estimatedDepositA: "4.8071430",
            estimatedDepositB: "60.0000000",
            estimatedShares: "16.8706190",
            minShares: "16.7019128",
            resourceFee: "212500",
          },
        },
      ],
    },
  })
  @ApiBadRequestResponse({
    description:
      "Unsupported pool type, network mismatch, router/pool mismatch, or failed Soroban simulation.",
    schema: {
      example: {
        statusCode: 400,
        message: "Soroban simulation failed: ...",
        code: "SOROBAN_SIMULATION_FAILED",
      },
    },
  })
  @ApiUnauthorizedResponse({ description: "Missing or invalid JWT token." })
  async buildTransaction(
    @CurrentUserPublicKey() publicKey: string,
    @Body() dto: BuildTransactionDto,
  ): Promise<BuiltTransactionDto> {
    return this.orchestratorService.buildTransaction(publicKey, dto);
  }

  @Post("submit")
  @ApiOperation({
    summary: "Verify and submit a client-signed Soroban transaction",
    description:
      "Validates ownership, expiration, and envelope body match against the server-prepared transaction before forwarding to Soroban RPC. Idempotent on duplicate submissions.",
  })
  @ApiResponse({
    status: 201,
    description: "Accepted by Soroban RPC (`pending`) or existing status",
    type: SubmitTransactionResponseDto,
  })
  @ApiBadRequestResponse({
    description:
      "Expired preparation (`PREPARATION_EXPIRED`), tampered envelope (`TAMPERED_TRANSACTION_XDR`), or RPC rejection.",
  })
  @ApiNotFoundResponse({
    description: "Preparation ID not found for the authenticated wallet.",
  })
  @ApiUnauthorizedResponse({ description: "Missing or invalid JWT token." })
  @ApiServiceUnavailableResponse({
    description:
      "RPC submission was not confirmed (RPC_SUBMISSION_RETRY). Retry with the same signed XDR before expiration.",
  })
  async submitTransaction(
    @CurrentUserPublicKey() publicKey: string,
    @Body() dto: SubmitTransactionDto,
  ): Promise<SubmitTransactionResponseDto> {
    return this.sorobanDeposit.submitPreparedTransaction(publicKey, dto);
  }

  @Get(":hash/status")
  @ApiOperation({
    summary:
      "Get on-chain status and realized deposit amounts for a transaction",
    description:
      "Queries Soroban RPC for ledger finality. Returns `pending`, `success` (with ledger-verified `actualDepositA`, `actualDepositB`, `actualShares`), or `failed`.",
  })
  @ApiParam({ name: "hash", description: "64-character hex transaction hash" })
  @ApiOkResponse({
    description: "Verified transaction status",
    type: TransactionStatusResponseDto,
  })
  @ApiNotFoundResponse({
    description: "Transaction hash not found for the authenticated wallet.",
  })
  @ApiUnauthorizedResponse({ description: "Missing or invalid JWT token." })
  async getTransactionStatus(
    @CurrentUserPublicKey() publicKey: string,
    @Param("hash") hash: string,
  ): Promise<TransactionStatusResponseDto> {
    return this.sorobanDeposit.getTransactionStatus(publicKey, hash);
  }

  @Post("single-asset-deposit")
  @ApiOperation({
    summary:
      "Build one XDR that swaps part of a single asset and deposits into the pool",
    description:
      "For users holding only one pool asset. Returns the unsigned XDR (trustlines if needed, strict-receive swap, LP deposit) and a plan describing the swap. All operations are atomic.",
  })
  async buildSingleAssetDeposit(
    @CurrentUserPublicKey() publicKey: string,
    @Body() dto: BuildSingleAssetDepositDto,
  ) {
    return this.singleAssetDeposit.build(publicKey, dto);
  }
}

import { TransactionType } from "./entities/transaction-history.entity";

export interface ParsedPoolOperation {
  readonly operationId: string;
  readonly occurredAt: Date;
  readonly sharesAmount: string;
  readonly userPublicKey: string;
  readonly poolId: string;
  readonly type: TransactionType;
  readonly assetA: string;
  readonly amountA: string;
  readonly assetB: string;
  readonly amountB: string;
  readonly tx: string;
}

export interface ParseOperationOptions {
  readonly expectedPoolId: string;
  readonly expectedUserPublicKey?: string;
  readonly allowSwaps?: boolean;
}

function normalizeAssetCode(asset: string | undefined): string {
  if (!asset || asset === "native") {
    return "XLM";
  }
  return asset.includes(":") ? asset.split(":")[0] : asset;
}

/**
 * Parses a Horizon operation into a normalized TransactionHistory record.
 * Strictly uses realized reserve amounts (reserves_deposited / reserves_received)
 * and never falls back to slippage bounds (reserves_max / reserves_min).
 */
export function parseLiquidityPoolOperation(
  op: Record<string, any>,
  options: ParseOperationOptions,
): ParsedPoolOperation | null {
  if (op.transaction_successful === false) {
    return null;
  }

  if (
    options.expectedUserPublicKey &&
    op.source_account !== options.expectedUserPublicKey
  ) {
    return null;
  }

  if (op.type === "liquidity_pool_deposit") {
    if (op.liquidity_pool_id !== options.expectedPoolId) {
      return null;
    }
    const reserves = op.reserves_deposited;
    if (
      !Array.isArray(reserves) ||
      reserves.length !== 2 ||
      !op.shares_received
    ) {
      return null;
    }

    return {
      operationId: String(op.id),
      occurredAt: new Date(op.created_at),
      sharesAmount: String(op.shares_received),
      userPublicKey: String(op.source_account),
      poolId: options.expectedPoolId,
      type: TransactionType.DEPOSIT,
      assetA: normalizeAssetCode(reserves[0].asset),
      amountA: String(reserves[0].amount),
      assetB: normalizeAssetCode(reserves[1].asset),
      amountB: String(reserves[1].amount),
      tx: String(op.transaction_hash),
    };
  }

  if (op.type === "liquidity_pool_withdraw") {
    if (op.liquidity_pool_id !== options.expectedPoolId) {
      return null;
    }
    const reserves = op.reserves_received;
    if (!Array.isArray(reserves) || reserves.length !== 2 || !op.shares) {
      return null;
    }

    return {
      operationId: String(op.id),
      occurredAt: new Date(op.created_at),
      sharesAmount: String(op.shares),
      userPublicKey: String(op.source_account),
      poolId: options.expectedPoolId,
      type: TransactionType.WITHDRAW,
      assetA: normalizeAssetCode(reserves[0].asset),
      amountA: String(reserves[0].amount),
      assetB: normalizeAssetCode(reserves[1].asset),
      amountB: String(reserves[1].amount),
      tx: String(op.transaction_hash),
    };
  }

  if (
    options.allowSwaps &&
    (op.type === "path_payment_strict_send" ||
      op.type === "path_payment_strict_receive")
  ) {
    const assetA =
      op.source_asset_type === "native"
        ? "XLM"
        : normalizeAssetCode(op.source_asset_code);
    const assetB =
      op.asset_type === "native" ? "XLM" : normalizeAssetCode(op.asset_code);

    return {
      operationId: String(op.id),
      occurredAt: new Date(op.created_at),
      sharesAmount: "0",
      userPublicKey: String(op.source_account),
      poolId: options.expectedPoolId,
      type: TransactionType.SWAP,
      assetA,
      amountA: String(op.source_amount ?? "0"),
      assetB,
      amountB: String(op.amount ?? "0"),
      tx: String(op.transaction_hash),
    };
  }

  return null;
}

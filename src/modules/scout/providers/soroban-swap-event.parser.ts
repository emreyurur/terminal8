import { formatRawAmount } from "./decimal-amount.util";
import { NormalizedPoolRecord } from "./pool-provider.types";
import { SorobanEventRecord } from "./soroban-rpc.client";

export interface ParsedSwapVolume {
  readonly usdVolume: number | null;
  readonly unparseable: boolean;
  readonly missingPrice: boolean;
}

function toBigIntOrNull(val: unknown): bigint | null {
  if (typeof val === "bigint") return val;
  if (typeof val === "number" && Number.isFinite(val)) return BigInt(val);
  if (typeof val === "string" && /^-?\d+$/.test(val)) return BigInt(val);
  return null;
}

function toHumanAmount(raw: bigint, decimals: number): number {
  return Number(formatRawAmount(raw, decimals));
}

/**
 * Parses an Aquarius AMM swap/trade event into single-sided USD volume.
 */
export function parseAquariusSwapEvent(
  event: SorobanEventRecord,
  pool: NormalizedPoolRecord,
  priceAUsd: number | null,
  priceBUsd: number | null,
): ParsedSwapVolume {
  const val = event.value as Record<string, unknown> | unknown[] | null;
  let tokenIn: string | null = null;
  let tokenOut: string | null = null;
  let amountIn: bigint | null = null;
  let amountOut: bigint | null = null;

  if (val && typeof val === "object" && !Array.isArray(val)) {
    tokenIn = typeof val.token_in === "string" ? val.token_in : null;
    tokenOut = typeof val.token_out === "string" ? val.token_out : null;
    amountIn = toBigIntOrNull(val.amount_in);
    amountOut = toBigIntOrNull(val.amount_out);
  } else if (Array.isArray(val) && val.length >= 4) {
    // [token_in, token_out, amount_in, amount_out] or [caller, token_in, token_out, amount_in, amount_out]
    const offset = val.length >= 5 ? 1 : 0;
    const inCandidate = val[offset];
    const outCandidate = val[offset + 1];
    tokenIn = typeof inCandidate === "string" ? inCandidate : null;
    tokenOut = typeof outCandidate === "string" ? outCandidate : null;
    amountIn = toBigIntOrNull(val[offset + 2]);
    amountOut = toBigIntOrNull(val[offset + 3]);
  }

  if (!tokenIn || !tokenOut || amountIn === null || amountOut === null) {
    return { usdVolume: null, unparseable: true, missingPrice: false };
  }

  return valueSingleSideSwap(
    tokenIn,
    amountIn,
    tokenOut,
    amountOut,
    pool,
    priceAUsd,
    priceBUsd,
  );
}

/**
 * Parses a Soroswap Pair swap event into single-sided USD volume.
 */
export function parseSoroswapSwapEvent(
  event: SorobanEventRecord,
  pool: NormalizedPoolRecord,
  priceAUsd: number | null,
  priceBUsd: number | null,
): ParsedSwapVolume {
  const val = event.value as Record<string, unknown> | unknown[] | null;
  let amount0In: bigint | null = null;
  let amount1In: bigint | null = null;
  let amount0Out: bigint | null = null;
  let amount1Out: bigint | null = null;

  if (val && typeof val === "object" && !Array.isArray(val)) {
    amount0In = toBigIntOrNull(val.amount_0_in ?? val.amount0In);
    amount1In = toBigIntOrNull(val.amount_1_in ?? val.amount1In);
    amount0Out = toBigIntOrNull(val.amount_0_out ?? val.amount0Out);
    amount1Out = toBigIntOrNull(val.amount_1_out ?? val.amount1Out);
  } else if (Array.isArray(val) && val.length >= 4) {
    amount0In = toBigIntOrNull(val[0]);
    amount1In = toBigIntOrNull(val[1]);
    amount0Out = toBigIntOrNull(val[2]);
    amount1Out = toBigIntOrNull(val[3]);
  }

  if (
    amount0In === null ||
    amount1In === null ||
    amount0Out === null ||
    amount1Out === null
  ) {
    return { usdVolume: null, unparseable: true, missingPrice: false };
  }

  const assetAKey = pool.assetA.contractId ?? pool.assetA.assetKey;
  const assetBKey = pool.assetB.contractId ?? pool.assetB.assetKey;

  if (amount0In > 0n) {
    return valueSingleSideSwap(
      assetAKey,
      amount0In,
      assetBKey,
      amount1Out,
      pool,
      priceAUsd,
      priceBUsd,
    );
  }

  if (amount1In > 0n) {
    return valueSingleSideSwap(
      assetBKey,
      amount1In,
      assetAKey,
      amount0Out,
      pool,
      priceAUsd,
      priceBUsd,
    );
  }

  return { usdVolume: 0, unparseable: false, missingPrice: false };
}

function valueSingleSideSwap(
  tokenIn: string,
  amountIn: bigint,
  tokenOut: string,
  amountOut: bigint,
  pool: NormalizedPoolRecord,
  priceAUsd: number | null,
  priceBUsd: number | null,
): ParsedSwapVolume {
  const keyA = pool.assetA.contractId ?? pool.assetA.assetKey;
  const keyB = pool.assetB.contractId ?? pool.assetB.assetKey;

  if (tokenIn === keyA && priceAUsd !== null) {
    return {
      usdVolume: toHumanAmount(amountIn, pool.assetA.decimals) * priceAUsd,
      unparseable: false,
      missingPrice: false,
    };
  }
  if (tokenIn === keyB && priceBUsd !== null) {
    return {
      usdVolume: toHumanAmount(amountIn, pool.assetB.decimals) * priceBUsd,
      unparseable: false,
      missingPrice: false,
    };
  }
  if (tokenOut === keyA && priceAUsd !== null) {
    return {
      usdVolume: toHumanAmount(amountOut, pool.assetA.decimals) * priceAUsd,
      unparseable: false,
      missingPrice: false,
    };
  }
  if (tokenOut === keyB && priceBUsd !== null) {
    return {
      usdVolume: toHumanAmount(amountOut, pool.assetB.decimals) * priceBUsd,
      unparseable: false,
      missingPrice: false,
    };
  }

  return { usdVolume: null, unparseable: false, missingPrice: true };
}

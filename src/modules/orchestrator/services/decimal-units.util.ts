const BPS_DENOMINATOR = 10_000n;

/**
 * Converts a positive decimal string or number into integer base units without
 * floating-point rounding.
 */
export function parseDecimalToBaseUnits(
  value: string | number,
  decimals: number,
): bigint {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
    throw new Error(`Invalid token decimals: ${decimals}`);
  }

  const raw = typeof value === "number" ? value.toString() : value.trim();
  if (!/^\d+(?:\.\d+)?$/.test(raw)) {
    throw new Error(`Invalid positive decimal amount: ${value}`);
  }

  const [wholePart, fracPart = ""] = raw.split(".");
  if (fracPart.length > decimals) {
    throw new Error(
      `Amount '${raw}' exceeds token precision (${decimals} decimals).`,
    );
  }

  const paddedFrac = fracPart.padEnd(decimals, "0");
  const combined = `${wholePart}${paddedFrac}`.replace(/^0+(?=\d)/, "");
  const baseUnits = BigInt(combined || "0");
  if (baseUnits <= 0n) {
    throw new Error("Amount must be greater than zero.");
  }

  return baseUnits;
}

/**
 * Applies basis-point slippage tolerance to a positive integer base-unit amount.
 */
export function applySlippageFloor(
  amount: bigint,
  slippageBps: number,
): bigint {
  if (amount <= 0n) {
    return 0n;
  }
  const boundedBps = Math.max(0, Math.min(9_999, Math.trunc(slippageBps)));
  const floored =
    (amount * (BPS_DENOMINATOR - BigInt(boundedBps))) / BPS_DENOMINATOR;
  return floored > 0n ? floored : 1n;
}

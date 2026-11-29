/**
 * Formats an integer base-unit amount (e.g. stroops) into a fixed-point decimal string
 * without floating-point precision loss.
 */
export function formatRawAmount(
  rawAmount: bigint | string | number,
  decimals: number,
): string {
  const value = BigInt(rawAmount);
  if (decimals <= 0) {
    return value.toString();
  }

  const isNegative = value < 0n;
  const abs = isNegative ? -value : value;
  const divisor = 10n ** BigInt(decimals);
  const whole = abs / divisor;
  const fraction = (abs % divisor).toString().padStart(decimals, "0");

  return `${isNegative ? "-" : ""}${whole.toString()}.${fraction}`;
}

/**
 * Parses a decimal string into a non-negative finite number, returning null if invalid.
 */
export function parsePositiveDecimal(
  value: string | null | undefined,
): number | null {
  if (!value) {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

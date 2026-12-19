/**
 * Parse tire pressure input in bar, supporting omitted-decimal shorthand:
 * - Decimal inputs (e.g. "1.30", "0.82") are treated as bar directly.
 * - Pure integer inputs >= 10 or with a leading zero (e.g. "130" -> 1.30,
 *   "180" -> 1.80, "85" -> 0.85, "05" -> 0.05) are converted from hundredths
 *   of a bar (centibar / kPa) to bar.
 * - Single-digit integers "0"-"9" are treated as bar directly.
 */
export function parseTirePressureBar(raw: string): number {
  const trimmed = raw.trim();
  if (trimmed === "") return Number.NaN;
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return Number.NaN;
  if (/^\d+$/.test(trimmed) && (num >= 10 || trimmed.startsWith("0"))) {
    return Number((num / 100).toFixed(2));
  }
  return num;
}

import type { MeasurementLog } from "../../types/telemetry";

export const SORT_COLUMNS = [
  "dateTime",
  "trackName",
  "sessionName",
  "tyreSetCode",
  "ambientTempC",
  "trackTempC",
] as const;

export type SortColumn = (typeof SORT_COLUMNS)[number];
export type SortDir = "asc" | "desc";

export function normalizeSortColumn(value: string | null | undefined): SortColumn {
  return value && (SORT_COLUMNS as readonly string[]).includes(value)
    ? (value as SortColumn)
    : "dateTime";
}

export function normalizeSortDir(value: string | null | undefined): SortDir {
  return value === "asc" ? "asc" : "desc";
}

function compareText(a: string | null | undefined, b: string | null | undefined): number {
  const sa = a ?? "";
  const sb = b ?? "";
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

function compareNullableNumber(
  a: number | null | undefined,
  b: number | null | undefined
): number {
  const aMissing = !(typeof a === "number" && Number.isFinite(a));
  const bMissing = !(typeof b === "number" && Number.isFinite(b));
  if (aMissing && bMissing) return 0;
  if (aMissing) return -1;
  if (bMissing) return 1;
  return (a as number) - (b as number);
}

/**
 * Mirrors the backend `build_order_by_clause` for the legacy fallback path:
 * same whitelist, same direction default, and an `id` tie-break in the same
 * direction. NULL numbers sort first ASC / last DESC like SQLite.
 */
export function sortLogsClientSide(
  logs: MeasurementLog[],
  sortByRaw: string | null | undefined,
  sortDirRaw: string | null | undefined
): MeasurementLog[] {
  const sortBy = normalizeSortColumn(sortByRaw);
  const dir = normalizeSortDir(sortDirRaw) === "asc" ? 1 : -1;

  return [...logs].sort((a, b) => {
    let cmp = 0;
    switch (sortBy) {
      case "trackName":
        cmp = compareText(a.trackName, b.trackName);
        break;
      case "sessionName":
        cmp = compareText(a.sessionName, b.sessionName);
        break;
      case "tyreSetCode":
        cmp = compareText(a.tyreSetCode, b.tyreSetCode);
        break;
      case "ambientTempC":
        cmp = compareNullableNumber(a.ambientTempC, b.ambientTempC);
        break;
      case "trackTempC":
        cmp = compareNullableNumber(a.trackTempC, b.trackTempC);
        break;
      case "dateTime":
      default:
        cmp = compareText(a.logDate, b.logDate);
        if (cmp === 0) cmp = compareText(a.logTime, b.logTime);
        break;
    }
    if (cmp !== 0) return cmp * dir;
    return (a.id - b.id) * dir;
  });
}

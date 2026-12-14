import { max, min, subDays } from "date-fns";

export type InstanceStats = {
  pvMaxPowerKw?: number;
  loadpointMaxPowerKw?: number;
  siteVersion?: string;
};

export const FULL_EXTRACTION_LOOKBACK_DAYS = 30;
export const INCREMENTAL_EXTRACTION_OVERLAP_DAYS = 2;

/**
 * Merge newly queried short-window stats into persisted instance stats.
 * `pvMaxPowerKw` is a peak-capacity estimate, so it only ever increases
 * (a cloudy recent window must not overwrite a higher historical peak).
 */
export function mergeInstanceStats(
  existing: {
    pvMaxPowerKw: number | null;
    loadpointMaxPowerKw: number | null;
    siteVersion: string | null;
  },
  recent: InstanceStats,
): InstanceStats {
  const merged: InstanceStats = {};

  if (recent.pvMaxPowerKw !== undefined) {
    merged.pvMaxPowerKw =
      existing.pvMaxPowerKw !== null
        ? Math.max(existing.pvMaxPowerKw, recent.pvMaxPowerKw)
        : recent.pvMaxPowerKw;
  }

  if (recent.loadpointMaxPowerKw !== undefined) {
    merged.loadpointMaxPowerKw = recent.loadpointMaxPowerKw;
  }

  if (recent.siteVersion !== undefined) {
    merged.siteVersion = recent.siteVersion;
  }

  return merged;
}

/**
 * Compute the Flux query start time for charging-session extraction.
 *
 * - Full scans (or first-time extraction with no `lastExtractedDataAt`) look back 30 days.
 * - Incremental scans start 2 days before `lastExtractedDataAt` (clamped to the last 30 days)
 *   so multi-day sessions that were still open during the previous run are not missed.
 */
export function computeExtractionStartTime(
  lastExtractedDataAt: Date | null,
  now: Date,
  incremental: boolean,
): Date {
  const fullWindowStart = subDays(now, FULL_EXTRACTION_LOOKBACK_DAYS);

  if (!incremental || !lastExtractedDataAt) {
    return fullWindowStart;
  }

  const incrementalStart = subDays(
    lastExtractedDataAt,
    INCREMENTAL_EXTRACTION_OVERLAP_DAYS,
  );

  return max([fullWindowStart, incrementalStart]);
}

/**
 * Compute the next `lastExtractedDataAt` watermark for an instance.
 *
 * - Never advances past `earliestOpenSessionStart`, because a session is only
 *   closed and emitted when the next plug-in resets `chargeDuration`. Without
 *   holding the watermark back, any idle gap longer than
 *   `INCREMENTAL_EXTRACTION_OVERLAP_DAYS` would drop the open session's start.
 * - Caps at `lastReceivedDataAt` when the instance's clock lags behind the
 *   server clock, so subsequent incremental runs don't skip the instance.
 */
export function computeNextExtractionWatermark({
  runStartedAt,
  lastReceivedDataAt,
  earliestOpenSessionStart,
}: {
  runStartedAt: Date;
  lastReceivedDataAt: Date | null;
  earliestOpenSessionStart: number | null;
}): Date {
  const candidates: Date[] = [runStartedAt];

  if (lastReceivedDataAt) {
    candidates.push(lastReceivedDataAt);
  }

  if (earliestOpenSessionStart !== null) {
    candidates.push(new Date(earliestOpenSessionStart));
  }

  return min(candidates);
}

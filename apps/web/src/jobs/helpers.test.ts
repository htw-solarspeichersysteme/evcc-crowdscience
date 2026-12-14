import { describe, expect, test } from "bun:test";

import {
  computeExtractionStartTime,
  computeNextExtractionWatermark,
  mergeInstanceStats,
} from "./helpers";

describe("mergeInstanceStats", () => {
  test("should keep higher historical pvMaxPowerKw when recent peak is lower", () => {
    const merged = mergeInstanceStats(
      { pvMaxPowerKw: 9.8, loadpointMaxPowerKw: 11, siteVersion: "0.300.0" },
      { pvMaxPowerKw: 2.1, loadpointMaxPowerKw: 11, siteVersion: "0.301.0" },
    );

    expect(merged).toEqual({
      pvMaxPowerKw: 9.8,
      loadpointMaxPowerKw: 11,
      siteVersion: "0.301.0",
    });
  });

  test("should update pvMaxPowerKw when recent peak exceeds stored value", () => {
    const merged = mergeInstanceStats(
      { pvMaxPowerKw: 5.5, loadpointMaxPowerKw: null, siteVersion: null },
      { pvMaxPowerKw: 8.2 },
    );

    expect(merged).toEqual({ pvMaxPowerKw: 8.2 });
  });

  test("should set pvMaxPowerKw when no historical value exists", () => {
    const merged = mergeInstanceStats(
      { pvMaxPowerKw: null, loadpointMaxPowerKw: null, siteVersion: null },
      { pvMaxPowerKw: 4.3, loadpointMaxPowerKw: 16, siteVersion: "0.302.0" },
    );

    expect(merged).toEqual({
      pvMaxPowerKw: 4.3,
      loadpointMaxPowerKw: 16,
      siteVersion: "0.302.0",
    });
  });

  test("should omit fields absent from the recent window", () => {
    const merged = mergeInstanceStats(
      { pvMaxPowerKw: 7.0, loadpointMaxPowerKw: 11, siteVersion: "0.301.0" },
      {},
    );

    expect(merged).toEqual({});
  });
});

describe("computeExtractionStartTime", () => {
  const now = new Date("2026-12-14T10:23:00.000Z");

  test("should scan 30 days when incremental is false", () => {
    const lastExtracted = new Date("2026-12-14T09:23:00.000Z");
    const start = computeExtractionStartTime(lastExtracted, now, false);

    expect(start.toISOString()).toBe("2026-11-14T10:23:00.000Z");
  });

  test("should scan 30 days on first incremental run when lastExtractedDataAt is null", () => {
    const start = computeExtractionStartTime(null, now, true);

    expect(start.toISOString()).toBe("2026-11-14T10:23:00.000Z");
  });

  test("should scan from 2 days before lastExtractedDataAt on subsequent incremental runs", () => {
    const lastExtracted = new Date("2026-12-14T09:23:00.000Z");
    const start = computeExtractionStartTime(lastExtracted, now, true);

    expect(start.toISOString()).toBe("2026-12-12T09:23:00.000Z");
  });

  test("should clamp incremental scan to 30 days when lastExtractedDataAt is older", () => {
    const lastExtracted = new Date("2026-10-01T00:00:00.000Z");
    const start = computeExtractionStartTime(lastExtracted, now, true);

    expect(start.toISOString()).toBe("2026-11-14T10:23:00.000Z");
  });
});

describe("computeNextExtractionWatermark", () => {
  const runStartedAt = new Date("2026-12-14T10:23:00.000Z");

  test("should hold watermark at earliest open session start across multi-day gaps", () => {
    const mondayStart = new Date("2026-12-10T18:00:00.000Z");
    const watermark = computeNextExtractionWatermark({
      runStartedAt,
      lastReceivedDataAt: new Date("2026-12-14T10:22:00.000Z"),
      earliestOpenSessionStart: mondayStart.getTime(),
    });

    expect(watermark.toISOString()).toBe(mondayStart.toISOString());
    // Next scan starts 2 days before the open session start, preserving both
    // the pre-drop baseline and the opening drop until the next plug-in.
    const nextScanStart = computeExtractionStartTime(
      watermark,
      new Date("2026-12-15T18:23:00.000Z"),
      true,
    );
    expect(nextScanStart.toISOString()).toBe("2026-12-08T18:00:00.000Z");
  });

  test("should cap watermark at lastReceivedDataAt when instance clock lags behind server", () => {
    const laggedDataAt = new Date("2026-12-14T08:00:00.000Z");
    const watermark = computeNextExtractionWatermark({
      runStartedAt,
      lastReceivedDataAt: laggedDataAt,
      earliestOpenSessionStart: null,
    });

    expect(watermark.toISOString()).toBe(laggedDataAt.toISOString());
  });

  test("should cap watermark at runStartedAt when instance clock is ahead of server", () => {
    const aheadDataAt = new Date("2026-12-14T12:00:00.000Z");
    const watermark = computeNextExtractionWatermark({
      runStartedAt,
      lastReceivedDataAt: aheadDataAt,
      earliestOpenSessionStart: null,
    });

    expect(watermark.toISOString()).toBe(runStartedAt.toISOString());
  });

  test("should fall back to runStartedAt when no open session and no lastReceivedDataAt", () => {
    const watermark = computeNextExtractionWatermark({
      runStartedAt,
      lastReceivedDataAt: null,
      earliestOpenSessionStart: null,
    });

    expect(watermark.toISOString()).toBe(runStartedAt.toISOString());
  });
});

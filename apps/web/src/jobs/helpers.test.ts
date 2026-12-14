import { describe, expect, test } from "bun:test";

import { computeExtractionStartTime, mergeInstanceStats } from "./helpers";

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

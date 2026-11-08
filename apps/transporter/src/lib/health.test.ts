import { describe, expect, test } from "bun:test";

import { type InfluxWriterStatus } from "~/clients/influxdb";
import { healthcheckResponse } from "./health";

const NOW = 1_800_000_000_000;
const influxOk: InfluxWriterStatus = {
  bufferedLines: 0,
  lastSuccessfulWriteAt: NOW - 1000,
  lastError: null,
  failingSince: null,
  droppedLines: 0,
  rejectedLines: 0,
};

describe("healthcheckResponse", () => {
  test("should return 200 when mqtt is connected and writes succeed", async () => {
    const response = healthcheckResponse(true, influxOk, NOW);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      status: "ok",
      mqtt: "connected",
      influx: { status: "ok" },
    });
  });

  test("should return 503 when mqtt is disconnected", async () => {
    const response = healthcheckResponse(false, influxOk, NOW);

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ mqtt: "disconnected" });
  });

  test("should stay healthy during a short InfluxDB outage", () => {
    const response = healthcheckResponse(
      true,
      { ...influxOk, lastError: "503", failingSince: NOW - 60_000 },
      NOW,
    );

    expect(response.status).toBe(200);
  });

  test("should return 503 when InfluxDB writes have failed for over 10 minutes", async () => {
    const response = healthcheckResponse(
      true,
      { ...influxOk, lastError: "401", failingSince: NOW - 11 * 60_000 },
      NOW,
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      influx: { status: "failing", lastError: "401" },
    });
  });
});

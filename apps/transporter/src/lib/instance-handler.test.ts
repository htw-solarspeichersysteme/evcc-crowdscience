import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import { influxWriter } from "~/clients/influxdb";
import { type FailedTopicLogger } from "./failed-topic-logger";
import {
  appendToInfluxBuffer,
  collectMessage,
  forgetInactiveInstances,
  handleInstanceUpdate,
} from "./instance-handler";

const originalAddLines = influxWriter.addLines.bind(influxWriter);

afterEach(() => {
  influxWriter.addLines = originalAddLines;
});

const noopLogger = { log: () => undefined } as unknown as FailedTopicLogger;

describe("appendToInfluxBuffer", () => {
  test("writes numeric zero values instead of dropping them", () => {
    const addLines = mock(() => undefined);
    influxWriter.addLines = addLines;

    appendToInfluxBuffer({
      instanceId: "test-instance",
      items: [{ topic: "site/grid/power", message: "0" }],
      timestamp: "1234567890",
      failedTopicLogger: noopLogger,
    });

    expect(addLines).toHaveBeenCalledTimes(1);
    expect(addLines).toHaveBeenCalledWith([
      "grid,instance=test-instance power=0 1234567890",
    ]);
  });

  test("should skip values that cannot be stored", () => {
    const addLines = mock(() => undefined);
    influxWriter.addLines = addLines;

    appendToInfluxBuffer({
      instanceId: "test-instance",
      items: [
        { topic: "site/grid/power", message: "null" },
        { topic: "site/grid/power", message: "" },
        { topic: "site/grid/power", message: "NaN" },
      ],
      timestamp: "1234567890",
      failedTopicLogger: noopLogger,
    });

    expect(addLines).not.toHaveBeenCalled();
  });

  test("should report unparseable topics relative to the instance", () => {
    const addLines = mock(() => undefined);
    influxWriter.addLines = addLines;
    const log = mock(() => undefined);

    appendToInfluxBuffer({
      instanceId: "test-instance",
      items: [{ topic: "unknown/topic", message: "1" }],
      timestamp: "1234567890",
      failedTopicLogger: { log } as unknown as FailedTopicLogger,
    });

    expect(log).toHaveBeenCalledWith("test-instance", "unknown/topic");
    expect(addLines).not.toHaveBeenCalled();
  });
});

describe("handleInstanceUpdate", () => {
  const HOUR = 60 * 60 * 1000;
  const START = 1_800_000_000_000;
  let written: string[];
  let instanceId: string;

  beforeEach(() => {
    written = [];
    influxWriter.addLines = (lines) => {
      written.push(...lines);
    };
    // module state is shared between tests, so each test uses its own instance
    instanceId = crypto.randomUUID();
  });

  function update(timestamp: string, now: number) {
    collectMessage(instanceId, "updated", timestamp);
    handleInstanceUpdate(instanceId, timestamp, noopLogger, HOUR, now);
  }

  function fieldLines(field: string) {
    return written.filter((line) => line.includes(` ${field}=`));
  }

  test("should write a value the first time it is received", () => {
    collectMessage(instanceId, "site/homePower", "1500");
    update("100", START);

    expect(fieldLines("homePower")).toEqual([
      `site,instance=${instanceId} homePower=1500 100`,
    ]);
  });

  test("should skip an unchanged value received again within the interval", () => {
    collectMessage(instanceId, "site/homePower", "1500");
    update("100", START);
    collectMessage(instanceId, "site/homePower", "1500");
    update("110", START + 10_000);

    expect(fieldLines("homePower")).toHaveLength(1);
  });

  test("should write a changed value immediately", () => {
    collectMessage(instanceId, "site/homePower", "1500");
    update("100", START);
    collectMessage(instanceId, "site/homePower", "1600");
    update("110", START + 10_000);

    expect(fieldLines("homePower")).toEqual([
      `site,instance=${instanceId} homePower=1500 100`,
      `site,instance=${instanceId} homePower=1600 110`,
    ]);
  });

  test("should rewrite a value that is not published again once the interval has passed", () => {
    collectMessage(instanceId, "loadpoints/1/minCurrent", "6");
    update("100", START);
    update("2000", START + HOUR / 2);
    update("3700", START + HOUR + 1);

    const lines = fieldLines("minCurrent");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toEndWith(" minCurrent=6 3700");
  });

  test("should restart the interval after a rewrite", () => {
    collectMessage(instanceId, "loadpoints/1/minCurrent", "6");
    update("100", START);
    update("3700", START + HOUR + 1);
    update("5000", START + HOUR + 1 + HOUR / 2);

    expect(fieldLines("minCurrent")).toHaveLength(2);
  });

  test("should not rewrite values of other instances", () => {
    const otherInstance = crypto.randomUUID();
    collectMessage(otherInstance, "site/homePower", "1500");
    handleInstanceUpdate(otherInstance, "100", noopLogger, HOUR, START);
    written = [];

    update("3700", START + HOUR + 1);

    expect(written.some((line) => line.includes(otherInstance))).toBe(false);
  });

  test("should keep a message that arrives after an update for the next update", () => {
    update("100", START);
    collectMessage(instanceId, "site/homePower", "1500");
    update("110", START + 10_000);

    expect(fieldLines("homePower")).toEqual([
      `site,instance=${instanceId} homePower=1500 110`,
    ]);
  });

  test("should keep topics containing characters that are special in storage keys", () => {
    collectMessage(instanceId, "vehicles/Car: A?/soc", "80");
    update("100", START);

    expect(fieldLines("soc")).toHaveLength(1);
  });

  test("should forget an instance after it has been inactive", () => {
    collectMessage(instanceId, "loadpoints/1/minCurrent", "6", START);
    update("100", START);

    expect(forgetInactiveInstances(7 * 24 * HOUR, START + 1)).toBe(0);
    forgetInactiveInstances(7 * 24 * HOUR, START + 8 * 24 * HOUR);
    written = [];
    update("3700", START + 8 * 24 * HOUR + 1);

    expect(fieldLines("minCurrent")).toEqual([]);
  });

  test("should forget messages of an instance that never sends updated", () => {
    collectMessage(instanceId, "loadpoints/1/minCurrent", "6", START);
    forgetInactiveInstances(7 * 24 * HOUR, START + 8 * 24 * HOUR);
    update("100", START + 8 * 24 * HOUR);

    expect(fieldLines("minCurrent")).toEqual([]);
  });
});

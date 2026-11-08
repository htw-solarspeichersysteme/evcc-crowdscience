import { describe, expect, mock, test } from "bun:test";

import { InfluxWriter, toLineProtocol } from "./influxdb";

describe("toLineProtocol", () => {
  describe("basic line protocol generation", () => {
    test("generates line with measurement, instance tag, and numeric value", () => {
      const metric = {
        measurement: "loadpoints",
        field: "chargePower",
        tags: { componentId: "1" },
      };
      const result = toLineProtocol({
        metric,
        value: "500",
        instanceId: "019f547a-re3b6-7000-b65b-0347fa593d64",
        timestamp: "1762170321",
      });

      expect(result).toBe(
        'loadpoints,instance=019f547a-re3b6-7000-b65b-0347fa593d64,componentId=1 chargePower="500" 1762170321',
      );
    });

    test("generates line with site measurement", () => {
      const metric = {
        measurement: "site",
        field: "battery",
        tags: {},
      };
      const result = toLineProtocol({
        metric,
        value: "3",
        instanceId: "019f547a-re3b6-7000-b65b-0347fa593d64",
        timestamp: "1762170321",
      });

      expect(result).toBe(
        'site,instance=019f547a-re3b6-7000-b65b-0347fa593d64 battery="3" 1762170321',
      );
    });

    test("generates line with battery measurement", () => {
      const metric = {
        measurement: "battery",
        field: "soc",
        tags: { componentId: "1" },
      };
      const result = toLineProtocol({
        metric,
        value: "50",
        instanceId: "019f547a-re3b6-7000-b65b-0347fa593d64",
        timestamp: "1762170321",
      });

      expect(result).toBe(
        'battery,instance=019f547a-re3b6-7000-b65b-0347fa593d64,componentId=1 soc="50" 1762170321',
      );
    });
  });

  describe("string vs numeric value handling", () => {
    test("quotes string values", () => {
      const metric = {
        measurement: "loadpoints",
        field: "mode",
        tags: { componentId: "1" },
      };
      const result = toLineProtocol({
        metric,
        value: "pv",
        instanceId: "019f547a-re3b6-7000-b65b-0347fa593d64",
        timestamp: "1762170321",
      });

      expect(result).toContain('mode="pv"');
    });

    test("handles numeric string values as numbers", () => {
      const metric = {
        measurement: "battery",
        field: "power",
        tags: { componentId: "1" },
      };
      const result = toLineProtocol({
        metric,
        value: 2000,
        instanceId: "019f547a-re3b6-7000-b65b-0347fa593d64",
        timestamp: "1762170321",
      });

      expect(result).toContain("power=2000");
      expect(result).not.toContain('"2000"');
    });

    test("handles boolean-like strings", () => {
      const metric = {
        measurement: "battery",
        field: "controllable",
        tags: { componentId: "1" },
      };
      const result = toLineProtocol({
        metric,
        value: "true",
        instanceId: "019f547a-re3b6-7000-b65b-0347fa593d64",
        timestamp: "1762170321",
      });

      expect(result).toContain('controllable="true"');
    });
  });

  describe("multiple tags handling", () => {
    test("includes all tags except field", () => {
      const metric = {
        measurement: "loadpoints",
        field: "chargePower",
        tags: { componentId: "1", vehicleId: "456" },
      };
      const result = toLineProtocol({
        metric,
        value: "500",
        instanceId: "019f547a-re3b6-7000-b65b-0347fa593d64",
        timestamp: "1762170321",
      });

      expect(result).toContain("instance=");
      expect(result).toContain("componentId=1");
      expect(result).toContain("vehicleId=456");
      expect(result).toContain("chargePower=");
    });

    test("does not include value or field in tags section", () => {
      const metric = {
        measurement: "site",
        field: "battery",
        tags: { value: "shouldIgnore" },
      };
      const result = toLineProtocol({
        metric,
        value: "3",
        instanceId: "019f547a-re3b6-7000-b65b-0347fa593d64",
        timestamp: "1762170321",
      });

      expect(result).not.toContain("value=");
    });
  });

  describe("complex scenarios", () => {
    test("handles PV metrics from real MQTT output", () => {
      const metric = {
        measurement: "pv",
        field: "power",
        tags: { componentId: "1" },
      };
      const result = toLineProtocol({
        metric,
        value: "200",
        instanceId: "019f547a-re3b6-7000-b65b-0347fa593d64",
        timestamp: "1762170321",
      });

      expect(result).toBe(
        'pv,instance=019f547a-re3b6-7000-b65b-0347fa593d64,componentId=1 power="200" 1762170321',
      );
    });

    test("handles updated signal", () => {
      const metric = {
        measurement: "updated",
        field: "updated",
        tags: {},
      };
      const result = toLineProtocol({
        metric,
        value: "1762170351",
        instanceId: "019f547a-re3b6-7000-b65b-0347fa593d64",
        timestamp: "1762170351",
      });

      expect(result).toContain("updated=");
      expect(result).toContain("1762170351");
    });

    test("handles grid metrics", () => {
      const metric = {
        measurement: "grid",
        field: "power",
        tags: {},
      };
      const result = toLineProtocol({
        metric,
        value: "300",
        instanceId: "019f547a-re3b6-7000-b65b-0347fa593d64",
        timestamp: "1762170321",
      });

      expect(result).toBe(
        'grid,instance=019f547a-re3b6-7000-b65b-0347fa593d64 power="300" 1762170321',
      );
    });
  });

  describe("values that cannot be stored", () => {
    const metric = { measurement: "site", field: "battery", tags: {} };

    test("should return null for undefined, null and non-finite numbers", () => {
      for (const value of [undefined, null, NaN, Infinity, -Infinity]) {
        expect(
          toLineProtocol({ metric, value, instanceId: "i", timestamp: "1" }),
        ).toBeNull();
      }
    });

    test("should return null without a field name", () => {
      expect(
        toLineProtocol({
          metric: { measurement: "site", field: "", tags: {} },
          value: 1,
          instanceId: "i",
          timestamp: "1",
        }),
      ).toBeNull();
    });
  });

  describe("escaping", () => {
    test("should escape quotes and backslashes in string values", () => {
      const result = toLineProtocol({
        metric: { measurement: "vehicles", field: "name", tags: {} },
        value: 'my "car" C:\\',
        instanceId: "i",
        timestamp: "1",
      });

      expect(result).toBe('vehicles,instance=i name="my \\"car\\" C:\\\\" 1');
    });

    test("should escape spaces, commas and equals signs in keys and tags", () => {
      const result = toLineProtocol({
        metric: {
          measurement: "my site,x",
          field: "a b",
          tags: { period: "this year=1" },
        },
        value: 1,
        instanceId: "i",
        timestamp: "1",
      });

      expect(result).toBe(
        "my\\ site\\,x,instance=i,period=this\\ year\\=1 a\\ b=1 1",
      );
    });

    test("should skip empty tag values", () => {
      const result = toLineProtocol({
        metric: {
          measurement: "pv",
          field: "power",
          tags: { componentId: "" },
        },
        value: 1,
        instanceId: "i",
        timestamp: "1",
      });

      expect(result).toBe("pv,instance=i power=1 1");
    });
  });

  describe("object and array value handling", () => {
    test("returns null for plain object values", () => {
      const metric = {
        measurement: "loadpoints",
        field: "plan",
        tags: { componentId: "1" },
      };
      const result = toLineProtocol({
        metric,
        value: { soc: 80, time: "2024-01-01T00:00:00Z" },
        instanceId: "019f547a-re3b6-7000-b65b-0347fa593d64",
        timestamp: "1762170321",
      });

      expect(result).toBeNull();
    });

    test("returns null for array values", () => {
      const metric = {
        measurement: "loadpoints",
        field: "plan",
        tags: { componentId: "1" },
      };
      const result = toLineProtocol({
        metric,
        value: [
          { soc: 80, time: "2024-01-01T00:00:00Z" },
          { soc: 90, time: "2024-01-02T00:00:00Z" },
        ],
        instanceId: "019f547a-re3b6-7000-b65b-0347fa593d64",
        timestamp: "1762170321",
      });

      expect(result).toBeNull();
    });
  });

  describe("timestamp formatting", () => {
    test("includes correct timestamp", () => {
      const metric = {
        measurement: "battery",
        field: "soc",
        tags: { componentId: "1" },
      };
      const result = toLineProtocol({
        metric,
        value: "50",
        instanceId: "test-instance",
        timestamp: "1234567890",
      });

      expect(result!.endsWith("1234567890")).toBe(true);
    });

    test("handles different timestamp formats", () => {
      const metric = {
        measurement: "site",
        field: "power",
        tags: {},
      };
      const result = toLineProtocol({
        metric,
        value: "100",
        instanceId: "test-instance",
        timestamp: "9999999999999",
      });

      expect(result!.endsWith("9999999999999")).toBe(true);
    });
  });
});

describe("InfluxWriter", () => {
  type Send = (body: string) => Promise<Response>;

  function createWriter(
    send: Send,
    options?: {
      flushThreshold?: number;
      maxBatchLines?: number;
      maxBufferedLines?: number;
    },
  ) {
    const writer = new InfluxWriter("http://localhost:8086", "t", "o", "b", {
      // no periodic flush, so tests are deterministic
      flushIntervalMs: 1_000_000,
      flushThreshold: 1_000_000,
      ...options,
    });
    const sendMock = mock(send);
    writer.send = sendMock;
    return { writer, sendMock };
  }

  const ok = () => Promise.resolve(new Response(null, { status: 204 }));
  const status = (code: number, body = "{}") =>
    Promise.resolve(new Response(body, { status: code }));
  const sentLines = (sendMock: { mock: { calls: [string][] } }) =>
    sendMock.mock.calls.map(([body]) => body.trimEnd().split("\n"));

  test("should buffer lines until flushed", async () => {
    const { writer, sendMock } = createWriter(ok);
    writer.addLines(["a", "b"]);
    expect(sendMock).not.toHaveBeenCalled();

    await writer.flush();

    expect(sendMock).toHaveBeenCalledWith("a\nb\n");
    expect(writer.bufferedLineCount).toBe(0);
    await writer.close(0);
  });

  test("should flush when the threshold is reached", async () => {
    const { writer, sendMock } = createWriter(ok, { flushThreshold: 2 });
    writer.addLines(["a", "b"]);
    await writer.flush();

    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(writer.bufferedLineCount).toBe(0);
    await writer.close(0);
  });

  test("should write in batches of at most maxBatchLines", async () => {
    const { writer, sendMock } = createWriter(ok, { maxBatchLines: 2 });
    writer.addLines(["a", "b", "c", "d", "e"]);
    await writer.flush();

    expect(sentLines(sendMock)).toEqual([["a", "b"], ["c", "d"], ["e"]]);
    await writer.close(0);
  });

  test("should run only one write at a time", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const { writer } = createWriter(
      async () => {
        maxInFlight = Math.max(maxInFlight, ++inFlight);
        await Bun.sleep(5);
        inFlight--;
        return new Response(null, { status: 204 });
      },
      { flushThreshold: 1, maxBatchLines: 1 },
    );

    for (let i = 0; i < 10; i++) writer.addLines([`line${i}`]);
    await writer.flush();

    expect(maxInFlight).toBe(1);
    expect(writer.bufferedLineCount).toBe(0);
    await writer.close(0);
  });

  test("should drop only the rejected line when InfluxDB returns 400", async () => {
    const { writer, sendMock } = createWriter((body) =>
      body.includes("bad") ? status(400) : ok(),
    );
    writer.addLines(["a", "b", "bad", "c"]);
    await writer.flush();

    const written = sentLines(sendMock)
      .filter((lines) => !lines.includes("bad"))
      .flat();
    expect(written.sort()).toEqual(["a", "b", "c"]);
    expect(writer.status.rejectedLines).toBe(1);
    expect(writer.bufferedLineCount).toBe(0);
    await writer.close(0);
  });

  test("should not retry a partial write (422)", async () => {
    const { writer, sendMock } = createWriter(() => status(422));
    writer.addLines(["a", "b"]);
    await writer.flush();

    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(writer.bufferedLineCount).toBe(0);
    await writer.close(0);
  });

  for (const code of [401, 403, 404, 429, 500, 503]) {
    test(`should keep the lines for a retry when InfluxDB returns ${code}`, async () => {
      const { writer } = createWriter(() => status(code));
      writer.addLines(["a", "b"]);
      await writer.flush();

      expect(writer.bufferedLineCount).toBe(2);
      expect(writer.status.lastError).toContain(String(code));
      await writer.close(0);
    });
  }

  test("should keep the lines for a retry on a network error", async () => {
    const { writer } = createWriter(() =>
      Promise.reject(new Error("connection refused")),
    );
    writer.addLines(["a", "b"]);
    await writer.flush();

    expect(writer.bufferedLineCount).toBe(2);
    await writer.close(0);
  });

  test("should keep the original order after a failed write", async () => {
    let fail = true;
    const { writer, sendMock } = createWriter(
      () => (fail ? status(503) : ok()),
      { maxBatchLines: 2 },
    );
    writer.addLines(["a", "b", "c"]);
    await writer.flush();
    writer.addLines(["d"]);
    fail = false;
    await writer.close(Date.now() + 5_000);

    expect(sentLines(sendMock).slice(1).flat()).toEqual(["a", "b", "c", "d"]);
  });

  test("should wait for the backoff before retrying", async () => {
    const { writer, sendMock } = createWriter(() => status(503));
    writer.addLines(["a"]);
    await writer.flush();
    await writer.flush();

    expect(sendMock).toHaveBeenCalledTimes(1);
    await writer.close(0);
  });

  test("should drop the oldest lines when the buffer is full", async () => {
    const { writer } = createWriter(ok, { maxBufferedLines: 3 });
    writer.addLines(["a", "b", "c", "d", "e"]);

    expect(writer.bufferedLineCount).toBe(3);
    expect(writer.status.droppedLines).toBe(2);
    await writer.close(0);
  });

  test("should handle more lines than fit in a function call", async () => {
    const { writer } = createWriter(ok, { flushThreshold: 3_000_000 });
    writer.addLines(Array.from({ length: 2_000_000 }, () => "x"));

    expect(writer.bufferedLineCount).toBe(1_000_000);
    await writer.close(0);
  });

  test("close should retry until the buffer is empty", async () => {
    let attempts = 0;
    const { writer } = createWriter(() =>
      ++attempts < 3 ? status(503) : ok(),
    );
    writer.addLines(["a"]);

    await writer.close(Date.now() + 10_000);

    expect(attempts).toBe(3);
    expect(writer.bufferedLineCount).toBe(0);
  });

  test("close should give up at the deadline", async () => {
    const { writer } = createWriter(() => status(503));
    writer.addLines(["a"]);

    const start = Date.now();
    await writer.close(start + 300);

    expect(Date.now() - start).toBeLessThan(1_000);
    expect(writer.bufferedLineCount).toBe(1);
  });
});

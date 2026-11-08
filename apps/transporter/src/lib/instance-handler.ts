import { destr } from "destr";

import { influxWriter, toLineProtocol } from "~/clients/influxdb";
import { parseEvccTopic } from "~/lib/evcc-topic-parser";
import { type FailedTopicLogger } from "~/lib/failed-topic-logger";

interface WrittenValue {
  value: unknown;
  lastWrite: number;
}

/** Raw messages received since the instance's last `updated`, keyed by instance-relative topic. */
const pendingByInstance = new Map<string, Map<string, string>>();
/** Last value written to InfluxDB per instance-relative topic. */
const writtenByInstance = new Map<string, Map<string, WrittenValue>>();

/** Store an incoming MQTT message until the instance's next `updated`. `topic` is relative to `evcc/<instanceId>/`. */
export function collectMessage(
  instanceId: string,
  topic: string,
  message: string,
): void {
  let pending = pendingByInstance.get(instanceId);
  if (!pending) {
    pending = new Map();
    pendingByInstance.set(instanceId, pending);
  }
  pending.set(topic, message);
}

/**
 * Write changed values to InfluxDB, plus every known value of the instance
 * that has not been written for `rewriteUnchangedAfterMs`.
 *
 * evcc only publishes a topic when its value changes, so without the rewrite
 * a static value (e.g. a configured current limit) appears in InfluxDB only
 * once and is missing from any time window that starts later.
 */
export function handleInstanceUpdate(
  instanceId: string,
  timestamp: string,
  failedTopicLogger: FailedTopicLogger,
  rewriteUnchangedAfterMs: number,
  now = Date.now(),
): void {
  const pending =
    pendingByInstance.get(instanceId) ?? new Map<string, string>();
  pendingByInstance.delete(instanceId);

  let written = writtenByInstance.get(instanceId);
  if (!written) {
    written = new Map();
    writtenByInstance.set(instanceId, written);
  }

  const isDue = (entry: WrittenValue) =>
    now - entry.lastWrite > rewriteUnchangedAfterMs;
  const itemsToWrite: { topic: string; value: unknown }[] = [];

  for (const [topic, message] of pending) {
    const value = destr(message);
    const previous = written.get(topic);
    if (previous && previous.value === value && !isDue(previous)) continue;

    written.set(topic, { value, lastWrite: now });
    itemsToWrite.push({ topic, value });
  }

  for (const [topic, entry] of written) {
    if (pending.has(topic) || !isDue(entry)) continue;

    entry.lastWrite = now;
    itemsToWrite.push({ topic, value: entry.value });
  }

  appendToInfluxBuffer({
    instanceId,
    items: itemsToWrite,
    timestamp,
    failedTopicLogger,
  });
}

export function appendToInfluxBuffer({
  instanceId,
  items,
  timestamp,
  failedTopicLogger,
}: {
  instanceId: string;
  items: { topic: string; value: unknown }[];
  timestamp: string;
  failedTopicLogger: FailedTopicLogger;
}) {
  if (items.length === 0) return;

  let parseFailures = 0;
  const lines = items
    .map(({ topic, value }) => {
      const metric = parseEvccTopic(topic);
      if (!metric) {
        parseFailures++;
        failedTopicLogger.log(instanceId, topic);
        return null;
      }

      if (
        value === null ||
        value === undefined ||
        (typeof value === "number" && isNaN(value)) ||
        (typeof value === "string" && value.trim() === "")
      ) {
        return null;
      }

      return toLineProtocol({ metric, value, instanceId, timestamp });
    })
    .filter((line): line is string => line !== null);

  if (lines.length === 0) return;

  influxWriter.addLines(lines);
  console.log(
    `[influx-buffer] ${lines.length} items for instance ${instanceId} (buffer: ${influxWriter.bufferedLineCount})` +
      (parseFailures > 0 ? ` (${parseFailures} topics failed to parse)` : ""),
  );
}

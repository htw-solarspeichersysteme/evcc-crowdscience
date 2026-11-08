import { influxWriter, toLineProtocol } from "~/clients/influxdb";
import { decodeValue } from "~/lib/decode-value";
import { parseEvccTopic } from "~/lib/evcc-topic-parser";
import { type FailedTopicLogger } from "~/lib/failed-topic-logger";

interface WrittenValue {
  message: string;
  lastWrite: number;
}

/** Raw messages received since the instance's last `updated`, keyed by instance-relative topic. */
const pendingByInstance = new Map<string, Map<string, string>>();
/** Last message written to InfluxDB per instance-relative topic. */
const writtenByInstance = new Map<string, Map<string, WrittenValue>>();
/** Time of the instance's last `updated`, or of its first message if it has not sent one yet. */
const lastActivityByInstance = new Map<string, number>();

/** Store an incoming MQTT message until the instance's next `updated`. `topic` is relative to `evcc/<instanceId>/`. */
export function collectMessage(
  instanceId: string,
  topic: string,
  message: string,
  now = Date.now(),
): void {
  let pending = pendingByInstance.get(instanceId);
  if (!pending) {
    pending = new Map();
    pendingByInstance.set(instanceId, pending);
  }
  pending.set(topic, message);
  if (!lastActivityByInstance.has(instanceId)) {
    lastActivityByInstance.set(instanceId, now);
  }
}

/** Drop all state of instances without an `updated` for `maxIdleMs`. Returns the number of instances dropped. */
export function forgetInactiveInstances(
  maxIdleMs: number,
  now = Date.now(),
): number {
  let forgotten = 0;
  for (const [instanceId, lastActivity] of lastActivityByInstance) {
    if (now - lastActivity <= maxIdleMs) continue;
    lastActivityByInstance.delete(instanceId);
    pendingByInstance.delete(instanceId);
    writtenByInstance.delete(instanceId);
    forgotten++;
  }
  return forgotten;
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
  lastActivityByInstance.set(instanceId, now);

  let written = writtenByInstance.get(instanceId);
  if (!written) {
    written = new Map();
    writtenByInstance.set(instanceId, written);
  }

  const isDue = (entry: WrittenValue) =>
    now - entry.lastWrite > rewriteUnchangedAfterMs;
  const itemsToWrite: { topic: string; message: string }[] = [];

  for (const [topic, message] of pending) {
    const previous = written.get(topic);
    if (previous?.message === message && !isDue(previous)) continue;

    written.set(topic, { message, lastWrite: now });
    itemsToWrite.push({ topic, message });
  }

  for (const [topic, entry] of written) {
    if (pending.has(topic) || !isDue(entry)) continue;

    entry.lastWrite = now;
    itemsToWrite.push({ topic, message: entry.message });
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
  items: { topic: string; message: string }[];
  timestamp: string;
  failedTopicLogger: FailedTopicLogger;
}) {
  if (items.length === 0) return;

  let parseFailures = 0;
  const lines = items
    .map(({ topic, message }) => {
      const metric = parseEvccTopic(topic);
      if (!metric) {
        parseFailures++;
        failedTopicLogger.log(instanceId, topic);
        return null;
      }

      const value = decodeValue(metric.field, message);
      if (value === null) return null;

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

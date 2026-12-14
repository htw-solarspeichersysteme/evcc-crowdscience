import { influxWriter } from "~/clients/influxdb";
import { mqttClient } from "~/clients/mqtt";
import { FailedTopicLogger } from "~/lib/failed-topic-logger";
import { filterTopic } from "~/lib/filtering";
import { healthcheckResponse } from "~/lib/health";
import {
  collectMessage,
  forgetInactiveInstances,
  handleInstanceUpdate,
} from "~/lib/instance-handler";
import { InstanceValidator } from "~/lib/instance-validator";

const REWRITE_UNCHANGED_AFTER_MS = 1000 * 60 * 10;
const FORGET_INACTIVE_INSTANCES_AFTER_MS = 1000 * 60 * 60 * 24 * 7;
const FILTER_INSTANCE_IDS = Bun.env.FILTER_INSTANCE_IDS !== "false";
const UPDATE_DELAY_MS = 1000;
// stays below Docker's default 10s grace period before SIGKILL
const SHUTDOWN_TIMEOUT_MS = 9000;
const UNIX_SECONDS = /^\d+$/;

const failedTopicLogger = new FailedTopicLogger();

const instanceValidator = new InstanceValidator(FILTER_INSTANCE_IDS);

const HEALTHCHECK_PORT = 3000;

const healthServer = Bun.serve({
  port: HEALTHCHECK_PORT,
  routes: {
    "/healthcheck": {
      GET: () => healthcheckResponse(mqttClient.connected, influxWriter.status),
    },
  },
  fetch() {
    return new Response("Not Found", { status: 404 });
  },
});

console.log(`[healthcheck] listening on ${healthServer.url.toString()}`);

/** Updates waiting for UPDATE_DELAY_MS, so they can be run right away on shutdown. */
const scheduledUpdates = new Set<() => void>();

function scheduleUpdate(instanceId: string, timestamp: string) {
  const run = () => {
    clearTimeout(timer);
    scheduledUpdates.delete(run);
    try {
      handleInstanceUpdate(
        instanceId,
        timestamp,
        failedTopicLogger,
        REWRITE_UNCHANGED_AFTER_MS,
      );
    } catch (error) {
      console.error(
        `[instance-update] failed for ${instanceId}:`,
        error instanceof Error ? error.message : error,
      );
    }
  };
  const timer = setTimeout(run, UPDATE_DELAY_MS);
  scheduledUpdates.add(run);
}

setInterval(
  () => {
    const forgotten = forgetInactiveInstances(
      FORGET_INACTIVE_INSTANCES_AFTER_MS,
    );
    if (forgotten > 0) {
      console.log(`[instance-update] forgot ${forgotten} inactive instances`);
    }
  },
  1000 * 60 * 60,
).unref();

mqttClient.on("connect", () => {
  console.log("[mqtt] connected");
});

mqttClient.subscribe("evcc/#");
mqttClient.on("message", (topic, rawMessage, packet) => {
  try {
    const message = rawMessage.toString();
    if (filterTopic(topic)) return;

    const [, instanceId, ...rest] = topic.split("/");
    if (!instanceId || rest.length === 0) return;
    if (!instanceValidator.isValid(instanceId)) return;

    const instanceTopic = rest.join("/");
    if (instanceTopic === "updated") {
      const timestamp = message.trim();
      if (!UNIX_SECONDS.test(timestamp)) {
        if (!packet.retain) {
          console.warn(
            `[mqtt] ignoring invalid updated timestamp for ${instanceId}: ${JSON.stringify(message)}`,
          );
        }
        return;
      }

      collectMessage(instanceId, instanceTopic, timestamp);

      // Retained messages carry the last known value of each topic after a
      // (re)connect. They are only written with the instance's next live
      // `updated`, so offline instances don't get points at the current time.
      if (!packet.retain) {
        scheduleUpdate(instanceId, timestamp);
      }
      return;
    }

    collectMessage(instanceId, instanceTopic, message);
  } catch (error) {
    console.error(
      "[mqtt] failed to process message:",
      error instanceof Error ? error.message : error,
    );
  }
});

let shuttingDown = false;

async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[shutdown] received ${signal}, shutting down gracefully...`);
  const deadline = Date.now() + SHUTDOWN_TIMEOUT_MS;
  setTimeout(() => {
    console.warn("[shutdown] timed out, forcing exit");
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS + 500).unref();

  await healthServer.stop(true);
  await Promise.race([
    new Promise<void>((resolve) => mqttClient.end(false, {}, () => resolve())),
    Bun.sleep(1000),
  ]);
  console.log("[shutdown] mqtt disconnected");

  for (const run of scheduledUpdates) run();
  await influxWriter.close(deadline - 500);
  const { bufferedLines } = influxWriter.status;
  if (bufferedLines > 0) {
    console.error(`[shutdown] lost ${bufferedLines} unwritten lines`);
  }

  const failedTopics = failedTopicLogger.getSeenFailedTopics();
  console.log(
    `[failed-topics] ${failedTopics.length} unknown shapes\n${failedTopics.join("\n")}`,
  );
  const invalidInstanceIds = instanceValidator.getInvalidInstanceIds();
  console.log(
    `[invalid-instance-ids] ${invalidInstanceIds.length} ids\n${invalidInstanceIds.join("\n")}`,
  );

  process.exit(bufferedLines > 0 ? 1 : 0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

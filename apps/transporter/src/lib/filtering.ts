export function filterTopic(topic: string): boolean {
  // Filter configuration and metadata topics
  const configPrefixes = [
    "site/config",
    "site/database",
    "site/eebus",
    "site/hems",
    "site/influx",
    "site/messaging",
    "site/modbusproxy",
    "site/mqtt",
    "site/network",
    "site/ocpp",
    "site/shm",
    "site/sponsor",
    "site/tariffs",
    "site/authProviders",
    // remote access status, including names of the user's devices
    "site/remote",
    "site/ocppforwarder",
    "site/messagingEvents",
    "site/deviceColors",
    "site/optimizerChargingStrategies",
  ];
  const topicSuffix = topic.replace(/^evcc\/[^/]+\//, "");
  if (
    configPrefixes.some(
      (prefix) =>
        topicSuffix === prefix || topicSuffix.startsWith(`${prefix}/`),
    )
  )
    return true;

  // commands sent to evcc, not state published by it
  if (topicSuffix.endsWith("/set")) return true;

  // Filter invalid substrings
  const invalidSubstrings = [
    "title",
    "vehicleodometer",
    "tariffprice",
    "tariffco2",
    "forecast",
    "evopt",
  ];
  if (
    invalidSubstrings.some((substring) =>
      topic.toLowerCase().includes(substring),
    )
  )
    return true;

  return false;
}

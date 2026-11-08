import { type InfluxWriterStatus } from "~/clients/influxdb";

const INFLUX_FAILING_AFTER_MS = 10 * 60 * 1000;

export function healthcheckResponse(
  mqttConnected: boolean,
  influx: InfluxWriterStatus,
  now = Date.now(),
): Response {
  const influxFailing =
    influx.failingSince !== null &&
    now - influx.failingSince > INFLUX_FAILING_AFTER_MS;
  const healthy = mqttConnected && !influxFailing;

  return Response.json(
    {
      status: healthy ? "ok" : "unhealthy",
      mqtt: mqttConnected ? "connected" : "disconnected",
      influx: {
        status: influxFailing ? "failing" : "ok",
        ...influx,
      },
    },
    { status: healthy ? 200 : 503 },
  );
}

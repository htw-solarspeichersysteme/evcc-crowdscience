import mqtt, { type IClientOptions } from "mqtt";

const protocol = (Bun.env.MQTT_PROTOCOL || "wss") as NonNullable<
  IClientOptions["protocol"]
>;
const isWebSocket = protocol === "ws" || protocol === "wss";

export const mqttClient = mqtt.connect({
  forceNativeWebSocket: isWebSocket,
  protocol,
  host: Bun.env.MQTT_HOST,
  port: Number(Bun.env.MQTT_PORT),
  username: Bun.env.MQTT_USERNAME,
  password: Bun.env.MQTT_PASSWORD,
});

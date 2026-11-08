/**
 * Fields that hold free text. Their values are always written as strings,
 * even when a value looks like a number (e.g. a vehicle named "1" or a numeric
 * RFID identity), because InfluxDB fixes a field's type per shard and rejects
 * every point of the other type for the rest of that shard.
 */
const STRING_FIELDS = new Set([
  "availableVersion",
  "chargerIcon",
  "chargerStatusReason",
  "country",
  "currency",
  "gridConnection",
  "icon",
  "name",
  "parent",
  "system",
  "timezone",
  "vehicleIdentity",
  "vehicleName",
  "version",
]);

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

/**
 * Decode an evcc MQTT payload into an InfluxDB field value.
 * Returns null for values that cannot be stored: empty, null, non-finite
 * numbers and JSON objects or arrays.
 */
export function decodeValue(
  field: string,
  message: string,
): string | number | boolean | null {
  const trimmed = message.trim();
  if (trimmed === "" || trimmed === "null") return null;
  if (STRING_FIELDS.has(field)) return message;

  if (trimmed === "true") return true;
  if (trimmed === "false") return false;

  if (NUMBER.test(trimmed)) {
    const number = Number(trimmed);
    return Number.isFinite(number) ? number : null;
  }
  if (/^[+-]?(inf|infinity|nan)$/i.test(trimmed)) return null;
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) return null;

  return message;
}

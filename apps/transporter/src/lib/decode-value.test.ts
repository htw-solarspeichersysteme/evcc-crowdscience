import { describe, expect, test } from "bun:test";

import { decodeValue } from "./decode-value";

describe("decodeValue", () => {
  test("should decode numbers", () => {
    expect(decodeValue("power", "1500")).toBe(1500);
    expect(decodeValue("power", "-12.5")).toBe(-12.5);
    expect(decodeValue("power", "1e3")).toBe(1000);
    expect(decodeValue("power", "0")).toBe(0);
  });

  test("should decode numbers too large for an integer as floats", () => {
    expect(decodeValue("pvEnergy", "13479351221236730231737286656")).toBe(
      1.347935122123673e28,
    );
  });

  test("should decode booleans", () => {
    expect(decodeValue("charging", "true")).toBe(true);
    expect(decodeValue("charging", "false")).toBe(false);
  });

  test("should return null for values that cannot be stored", () => {
    for (const message of [
      "",
      "  ",
      "null",
      "NaN",
      "Infinity",
      "-Infinity",
      "+Inf",
      '{"soc":80}',
      "[1,2]",
    ]) {
      expect(decodeValue("power", message)).toBeNull();
    }
  });

  test("should keep other text as a string", () => {
    expect(decodeValue("mode", "pv")).toBe("pv");
    expect(decodeValue("planTime", "2026-11-08T10:00:00Z")).toBe(
      "2026-11-08T10:00:00Z",
    );
  });

  test("should keep text fields as strings when they look like numbers", () => {
    expect(decodeValue("vehicleIdentity", "0012345678")).toBe("0012345678");
    expect(decodeValue("name", "1")).toBe("1");
    expect(decodeValue("vehicleName", "true")).toBe("true");
  });

  test("should return null for an empty text field", () => {
    expect(decodeValue("name", "")).toBeNull();
  });
});

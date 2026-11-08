import { describe, expect, test } from "bun:test";

import { parseEvccTopic } from "./evcc-topic-parser";

describe("parseEvccTopic", () => {
  test("should parse consumer meters", () => {
    expect(parseEvccTopic("site/consumers/heatpump/power")).toEqual({
      measurement: "consumers",
      field: "power",
      tags: { componentId: Bun.hash("heatpump", 4321).toString() },
    });
  });

  test("should parse aux meters", () => {
    expect(parseEvccTopic("site/aux/1/energy")).toMatchObject({
      measurement: "aux",
      field: "energy",
    });
  });
});

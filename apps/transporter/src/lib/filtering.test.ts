import { describe, expect, test } from "bun:test";

import { filterTopic } from "./filtering";

describe("filterTopic", () => {
  describe("returns true for invalid topics", () => {
    test("filters topics containing 'forecast'", () => {
      expect(
        filterTopic(
          "evcc/019a4a4f-474e-7000-95fa-abe87e05a515/site/forecast/hourly",
        ),
      ).toBe(true);
      expect(filterTopic("FORECAST")).toBe(true);
      expect(filterTopic("forecast")).toBe(true);
    });

    test("filters topics containing 'title'", () => {
      expect(
        filterTopic("evcc/019a4a4f-474e-7000-95fa-abe87e05a515/site/title"),
      ).toBe(true);
      expect(filterTopic("TITLE")).toBe(true);
      expect(filterTopic("title")).toBe(true);
    });

    test("filters topics containing 'vehicleodometer'", () => {
      expect(filterTopic("evcc/vehicles/123/vehicleodometer")).toBe(true);
      expect(filterTopic("VEHICLEODOMETER")).toBe(true);
      expect(filterTopic("vehicleodometer")).toBe(true);
    });

    test("filters topics containing 'tariffprice'", () => {
      expect(
        filterTopic(
          "evcc/019a4a4f-474e-7000-95fa-abe87e05a515/site/tariffprice",
        ),
      ).toBe(true);
      expect(filterTopic("TARIFFPRICE")).toBe(true);
      expect(filterTopic("tariffprice")).toBe(true);
    });

    test("filters topics containing 'tariffco2'", () => {
      expect(
        filterTopic("evcc/019a4a4f-474e-7000-95fa-abe87e05a515/site/tariffco2"),
      ).toBe(true);
      expect(filterTopic("TARIFFCO2")).toBe(true);
      expect(filterTopic("tariffco2")).toBe(true);
    });

    test("case insensitive filtering", () => {
      expect(filterTopic("evcc/FoRecast/hourly")).toBe(true);
      expect(filterTopic("evcc/TiTlE")).toBe(true);
      expect(filterTopic("evcc/TaRiFfPrIcE")).toBe(true);
      expect(filterTopic("evcc/TaRiFfCo2")).toBe(true);
    });

    test("filters topics with multiple occurrences", () => {
      expect(filterTopic("forecast/forecast/forecast")).toBe(true);
      expect(filterTopic("title/something/title")).toBe(true);
    });
  });

  describe("filters config prefix topics", () => {
    test("filters site/config with instance id prefix", () => {
      expect(
        filterTopic("evcc/019a4a4f-474e-7000-95fa-abe87e05a515/site/config"),
      ).toBe(true);
      expect(filterTopic("site/config")).toBe(true);
    });

    test("filters site/database with instance id prefix", () => {
      expect(
        filterTopic("evcc/019a4a4f-474e-7000-95fa-abe87e05a515/site/database"),
      ).toBe(true);
      expect(filterTopic("site/database")).toBe(true);
    });

    test("filters site/mqtt with instance id prefix", () => {
      expect(
        filterTopic(
          "evcc/019a4a4f-474e-7000-95fa-abe87e05a515/site/mqtt/password",
        ),
      ).toBe(true);
      expect(filterTopic("site/mqtt/password")).toBe(true);
    });

    test("filters site/network with instance id prefix", () => {
      expect(
        filterTopic(
          "evcc/019a4a4f-474e-7000-95fa-abe87e05a515/site/network/ip",
        ),
      ).toBe(true);
      expect(filterTopic("site/network/ip")).toBe(true);
    });
  });

  describe("filters private and control topics", () => {
    const id = "019a4a4f-474e-7000-95fa-abe87e05a515";

    test("should filter remote access topics", () => {
      expect(filterTopic(`evcc/${id}/site/remote`)).toBe(true);
      expect(filterTopic(`evcc/${id}/site/remote/status/lastSeen/iPhone`)).toBe(
        true,
      );
      expect(filterTopic(`evcc/${id}/site/remote/status/uRL`)).toBe(true);
    });

    test("should filter messaging, ocpp forwarder and color topics", () => {
      expect(filterTopic(`evcc/${id}/site/messagingEvents`)).toBe(true);
      expect(
        filterTopic(`evcc/${id}/site/messagingEvents/suggestion/msg`),
      ).toBe(true);
      expect(filterTopic(`evcc/${id}/site/ocppforwarder`)).toBe(true);
      expect(filterTopic(`evcc/${id}/site/ocppforwarder/status`)).toBe(true);
      expect(filterTopic(`evcc/${id}/site/deviceColors`)).toBe(true);
      expect(filterTopic(`evcc/${id}/site/optimizerChargingStrategies`)).toBe(
        true,
      );
      expect(
        filterTopic(`evcc/${id}/site/optimizerChargingStrategies/lp1`),
      ).toBe(true);
    });

    test("should filter commands sent to evcc", () => {
      expect(filterTopic(`evcc/${id}/loadpoints/1/mode/set`)).toBe(true);
      expect(filterTopic(`evcc/${id}/loadpoints/1/limitSoc/set`)).toBe(true);
    });

    test("should not filter topics that only contain 'set'", () => {
      expect(filterTopic(`evcc/${id}/loadpoints/1/setupComplete`)).toBe(false);
    });
  });

  describe("returns false for valid topics", () => {
    test("allows loadpoints topics", () => {
      expect(
        filterTopic(
          "evcc/019a4a4f-474e-7000-95fa-abe87e05a515/loadpoints/1/chargePower",
        ),
      ).toBe(false);
      expect(filterTopic("loadpoints/1/power")).toBe(false);
    });

    test("allows site topics", () => {
      expect(
        filterTopic("evcc/019a4a4f-474e-7000-95fa-abe87e05a515/site/battery"),
      ).toBe(false);
      expect(filterTopic("site/pvPower")).toBe(false);
    });

    test("allows battery topics", () => {
      expect(
        filterTopic("evcc/019a4a4f-474e-7000-95fa-abe87e05a515/battery/1/soc"),
      ).toBe(false);
      expect(filterTopic("battery/1/power")).toBe(false);
    });

    test("allows pv topics", () => {
      expect(
        filterTopic("evcc/019a4a4f-474e-7000-95fa-abe87e05a515/pv/1/power"),
      ).toBe(false);
      expect(filterTopic("pv/2/power")).toBe(false);
    });

    test("allows vehicle topics", () => {
      expect(
        filterTopic(
          "evcc/019a4a4f-474e-7000-95fa-abe87e05a515/vehicles/123/soc",
        ),
      ).toBe(false);
      expect(filterTopic("vehicles/abc/power")).toBe(false);
    });

    test("allows grid topics", () => {
      expect(
        filterTopic("evcc/019a4a4f-474e-7000-95fa-abe87e05a515/grid/power"),
      ).toBe(false);
      expect(filterTopic("grid/power")).toBe(false);
    });

    test("allows updated topics", () => {
      expect(
        filterTopic("evcc/019a4a4f-474e-7000-95fa-abe87e05a515/updated"),
      ).toBe(false);
      expect(filterTopic("updated")).toBe(false);
    });

    test("allows mixed valid topics", () => {
      expect(
        filterTopic(
          "evcc/019f547a-re3b6-7000-b65b-0347fa593d64/loadpoints/1/effectiveMaxCurrent",
        ),
      ).toBe(false);
      expect(
        filterTopic(
          "evcc/019f547a-re3b6-7000-b65b-0347fa593d64/site/homePower",
        ),
      ).toBe(false);
    });
  });

  describe("edge cases", () => {
    test("empty string returns false", () => {
      expect(filterTopic("")).toBe(false);
    });

    test("single character topics return false", () => {
      expect(filterTopic("a")).toBe(false);
      expect(filterTopic("f")).toBe(false);
    });

    test("partial matches don't filter", () => {
      expect(
        filterTopic("evcc/019a4a4f-474e-7000-95fa-abe87e05a515/site/something"),
      ).toBe(false);
      expect(filterTopic("mytopic")).toBe(false);
    });
  });
});

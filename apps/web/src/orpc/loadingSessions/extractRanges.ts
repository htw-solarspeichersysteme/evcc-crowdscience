import { differenceInMinutes, subSeconds } from "date-fns";
import z from "zod";

import { env } from "~/env";
import { timeRangeInputSchema } from "~/lib/globalSchemas";
import { buildFluxQuery, queryInflux } from "~/lib/influx-query";
import { authedProcedure } from "../middleware";
import {
  extractedSessionRangeSchema,
  type ExtractedSessionRange,
} from "./types";

export const interestingSessionFields = {
  max: [
    "chargePower",
    "chargedEnergy",
    "sessionEnergy",
    "phasesActive",
    "vehicleSoc",
    "vehicleRange",
    "sessionPrice",
  ],
  last: [
    "mode",
    "chargedEnergy",
    "chargeDuration",
    "sessionEnergy",
    "vehicleSoc",
    "vehicleRange",
    "vehicleIdentity",
    "sessionSolarPercentage",
    "sessionPrice",
    "sessionCo2PerKWh",
  ],
  first: ["vehicleSoc", "vehicleRange", "vehicleLimitSoc"],
} as const;

export type ScanSessionRangesResult = {
  ranges: ExtractedSessionRange[];
  /** Earliest startTime (ms) of any session still open at the end of the window, or null. */
  earliestOpenSessionStart: number | null;
};

export async function scanSessionRanges(input: {
  instanceId: string;
  timeRange: { start: Date; end: Date };
}): Promise<ScanSessionRangesResult> {
  const rowSchema = z.object({
    _value: z.number(),
    _time: z.coerce.date(),
    componentId: z.string(),
  });

  const query = buildFluxQuery(
    `from(bucket: {{bucket}})
        |> range(start: {{start}}, stop: {{end}})
        |> filter(fn: (r) => r["_measurement"] == "loadpoints")
        |> filter(fn: (r) => r["_field"] == "chargeDuration")
        |> filter(fn: (r) => r["instance"] == {{instanceId}})
        |> yield(name: "chargeDuration")`,
    {
      bucket: env.INFLUXDB_BUCKET,
      start: input.timeRange.start,
      end: input.timeRange.end,
      instanceId: input.instanceId,
    },
  );

  const extractedSessionRanges: ExtractedSessionRange[] = [];

  const results = new Map<
    string,
    {
      startTime?: number;
      endTime?: number;
      duration: number;
    }
  >();

  await queryInflux(query, rowSchema, (row) => {
    const activeSession = results.get(row.componentId);

    if (!activeSession) {
      results.set(row.componentId, {
        duration: row._value,
      });

      return;
    }

    if (row._value < activeSession.duration) {
      if (activeSession.startTime && activeSession.endTime) {
        extractedSessionRanges.push({
          componentId: row.componentId,
          startTime: activeSession.startTime,
          endTime: activeSession.endTime,
          instanceId: input.instanceId,
        });
        results.delete(row.componentId);
      }

      if (row._value < 300) {
        results.set(row.componentId, {
          duration: row._value,
          startTime: subSeconds(row._time, row._value).getTime(),
          endTime: row._time.getTime(),
        });
        return;
      }
    }

    if (row._value > activeSession.duration) {
      activeSession.duration = row._value;
      activeSession.endTime = row._time.getTime();
      return;
    }
  });

  let earliestOpenSessionStart: number | null = null;
  for (const session of results.values()) {
    if (session.startTime === undefined) continue;
    if (
      earliestOpenSessionStart === null ||
      session.startTime < earliestOpenSessionStart
    ) {
      earliestOpenSessionStart = session.startTime;
    }
  }

  return {
    ranges: extractedSessionRanges.filter(
      (r) => differenceInMinutes(r.endTime, r.startTime) >= 5,
    ),
    earliestOpenSessionStart,
  };
}

export const extractSessionRanges = authedProcedure
  .route({
    tags: ["Loading Sessions"],
    summary: "Extract session time ranges",
    description:
      "Analyzes time series data to identify charging session time ranges from charge duration patterns",
  })
  .input(
    z
      .object({
        instanceId: z.string().describe("Instance ID to extract sessions from"),
        timeRange: timeRangeInputSchema,
      })
      .meta({
        examples: [
          {
            instanceId: "018f3d4a-5b6c-7d8e-af01-23456789abcd",
            timeRange: { start: 1704067200000, end: 1704153600000 },
          },
        ],
      }),
  )
  .output(z.array(extractedSessionRangeSchema))
  .handler(async ({ input }) => {
    const { ranges } = await scanSessionRanges(input);
    return ranges;
  })
  .callable({ context: { internal: true, session: {} } });

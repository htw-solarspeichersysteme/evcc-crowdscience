import { eq, inArray } from "drizzle-orm";
import * as z from "zod";

import { sqliteDb } from "~/db/client";
import { instances } from "~/db/schema";
import { env } from "~/env";
import { buildFluxQuery, queryInflux } from "~/lib/influx-query";
import { generatePublicName } from "~/lib/publicNameGenerator";
import { mergeInstanceStats, type InstanceStats } from "./helpers";

type InfluxDbInstance = {
  lastUpdate?: number;
};

async function getRecentInfluxDbLastUpdates() {
  const lastUpdates = new Map<string, InfluxDbInstance>();

  const query = buildFluxQuery(
    `from(bucket: {{bucket}})
      |> range(start: -1d)
      |> filter(fn: (r) => r["_measurement"] == "updated")
      |> last()`,
    { bucket: env.INFLUXDB_BUCKET },
  );

  await queryInflux(
    query,
    z.object({ _value: z.coerce.number(), instance: z.string() }),
    (row) => lastUpdates.set(row.instance, { lastUpdate: row._value * 1000 }),
  );

  return lastUpdates;
}

const STATS_LOOKBACK = "-2d";

async function getInfluxDbInstanceStats(lookback = STATS_LOOKBACK) {
  const stats = new Map<string, InstanceStats>();

  const updateStat = (
    instanceId: string,
    updater: (instance: InstanceStats) => void,
  ) => {
    const instance = stats.get(instanceId) ?? {};
    updater(instance);
    stats.set(instanceId, instance);
  };

  // Run each short-window query sequentially to keep InfluxDB memory and CPU spikes low.
  await queryInflux(
    buildFluxQuery(
      `from(bucket: {{bucket}})
        |> range(start: {{lookback}})
        |> filter(fn: (r) => r["_measurement"] == "site")
        |> filter(fn: (r) => r["_field"] == "version")
        |> last()`,
      { bucket: env.INFLUXDB_BUCKET, lookback },
    ),
    z.object({ _value: z.string(), instance: z.string() }),
    (row) =>
      updateStat(row.instance, (instance) => {
        instance.siteVersion = row._value;
      }),
  );

  await queryInflux(
    buildFluxQuery(
      `from(bucket: {{bucket}})
        |> range(start: {{lookback}})
        |> filter(fn: (r) => r["_measurement"] == "pv")
        |> filter(fn: (r) => r["_field"] == "power")
        |> max()
        |> group(columns: ["instance"])
        |> sum()`,
      { bucket: env.INFLUXDB_BUCKET, lookback },
    ),
    z.object({ _value: z.number(), instance: z.string() }),
    (row) =>
      updateStat(row.instance, (instance) => {
        instance.pvMaxPowerKw = Math.max(
          instance.pvMaxPowerKw ?? 0,
          row._value / 1000,
        );
      }),
  );

  await queryInflux(
    buildFluxQuery(
      `from(bucket: {{bucket}})
        |> range(start: {{lookback}})
        |> filter(fn: (r) => r["_measurement"] == "site")
        |> filter(fn: (r) => r["_field"] == "pvPower")
        |> max()`,
      { bucket: env.INFLUXDB_BUCKET, lookback },
    ),
    z.object({ _value: z.number(), instance: z.string() }),
    (row) =>
      updateStat(row.instance, (instance) => {
        instance.pvMaxPowerKw = Math.max(
          instance.pvMaxPowerKw ?? 0,
          row._value / 1000,
        );
      }),
  );

  await queryInflux(
    buildFluxQuery(
      `from(bucket: {{bucket}})
        |> range(start: {{lookback}})
        |> filter(fn: (r) => r["_measurement"] == "loadpoints")
        |> filter(fn: (r) => r["_field"] == "effectiveMaxCurrent")
        |> last()
        |> group(columns: ["instance"])
        |> sum()`,
      { bucket: env.INFLUXDB_BUCKET, lookback },
    ),
    z.object({ _value: z.number(), instance: z.string() }),
    (row) =>
      updateStat(row.instance, (instance) => {
        instance.loadpointMaxPowerKw = row._value;
      }),
  );

  return stats;
}

async function createInstance(id: string, influxDbInstance: InfluxDbInstance) {
  return await sqliteDb
    .insert(instances)
    .values({
      id,
      publicName: generatePublicName(),
      lastReceivedDataAt: influxDbInstance.lastUpdate
        ? new Date(influxDbInstance.lastUpdate)
        : null,
    })
    .returning()
    .then((instances) => instances[0]);
}

async function setFirstReceivedDataAt(instanceId: string) {
  const query = buildFluxQuery(
    `from(bucket: {{bucket}})
      |> range(start: -5y)
      |> filter(fn: (r) => r["_measurement"] == "updated")
      |> filter(fn: (r) => r["instance"] == {{instanceId}})
      |> first()`,
    {
      bucket: env.INFLUXDB_BUCKET,
      instanceId,
    },
  );

  const rows = await queryInflux(query, z.object({ _value: z.number() }));
  const row = rows[0];

  if (row) {
    const firstReceivedDataAt = new Date(row._value * 1000);
    await sqliteDb
      .update(instances)
      .set({ firstReceivedDataAt })
      .where(eq(instances.id, instanceId));
  }
}

/**
 * Synchronize Metadata (like last update, public name) to the sqlite database
 */
export async function enrichInstancesMetadata() {
  // persist the active influxdb instances to the sqlite database
  const influxDbInstances = await getRecentInfluxDbLastUpdates().then(
    (instances) => Array.from(instances.entries()),
  );

  for (const [id, influxDbInstance] of influxDbInstances) {
    // find matching instance in the sqlite database
    let sqliteInstance = await sqliteDb.query.instances.findFirst({
      where: eq(instances.id, id),
    });

    // create the instance in the sqlite database if it doesn't exist
    if (!sqliteInstance) {
      sqliteInstance = await createInstance(id, influxDbInstance);
      console.log(
        `[SQLITE] created instance "${id}" with public name "${sqliteInstance.publicName}"`,
      );
    }

    // set a public name if not already set
    if (sqliteInstance.publicName === null) {
      const publicName = generatePublicName();
      await sqliteDb
        .update(instances)
        .set({ publicName })
        .where(eq(instances.id, id));
      console.log(
        `[SQLITE] set public name "${publicName}" for instance "${id}"`,
      );
    }

    // set the last received data
    if (influxDbInstance.lastUpdate) {
      await sqliteDb
        .update(instances)
        .set({ lastReceivedDataAt: new Date(influxDbInstance.lastUpdate) })
        .where(eq(instances.id, id));
    }

    // try setting the first received data at if not already set
    if (influxDbInstance.lastUpdate && !sqliteInstance.firstReceivedDataAt) {
      await setFirstReceivedDataAt(id);
      console.log(
        `[SQLITE] set first received data at for instance "${id}" to "${new Date(influxDbInstance.lastUpdate).toISOString()}"`,
      );
    }
  }
}

/**
 * Persist recent PV/loadpoint stats and site version into SQLite.
 * Queries a short window so InfluxDB only reads hot shards, while preserving
 * historical PV maxima already recorded in SQLite.
 */
export async function enrichInstancesStats() {
  const stats = await getInfluxDbInstanceStats();
  if (stats.size === 0) return;

  const existingInstances = await sqliteDb.query.instances.findMany({
    columns: {
      id: true,
      pvMaxPowerKw: true,
      loadpointMaxPowerKw: true,
      siteVersion: true,
    },
    where: inArray(instances.id, Array.from(stats.keys())),
  });

  for (const existing of existingInstances) {
    const recent = stats.get(existing.id);
    if (!recent) continue;

    const merged = mergeInstanceStats(existing, recent);
    if (Object.keys(merged).length === 0) continue;

    await sqliteDb
      .update(instances)
      .set(merged)
      .where(eq(instances.id, existing.id));
  }
}

if (import.meta.main) {
  void enrichInstancesMetadata();
}

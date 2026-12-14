import { internalOrpcClient } from "../orpc/internalClient";
import { baker } from "./baker";
import {
  enrichInstancesMetadata,
  enrichInstancesStats,
} from "./enrichInstancesMetadata";

export { baker };

baker.add({
  name: "enrich-instances-metadata",
  cron: "@every_minute",
  start: true,
  // immediate: true,
  overrunProtection: true,
  callback: enrichInstancesMetadata,
  persist: true,
});

// Stagger hourly InfluxDB jobs away from :00 (Coolify's hourly scheduler and
// quarter-hour healthchecks) and from each other so they don't pile onto InfluxDB.
baker.add({
  name: "enrich-instances-stats",
  cron: "0 7 * * * *",
  start: true,
  overrunProtection: true,
  callback: enrichInstancesStats,
  persist: true,
});

baker.add({
  name: "extract-sessions",
  cron: "0 23 * * * *",
  start: true,
  overrunProtection: true,
  callback: async () => {
    await internalOrpcClient.jobs.extractAndSaveSessions({
      incremental: true,
    });
  },
  persist: true,
});

if (import.meta.main) {
  console.log("Starting jobs");
  void baker.bakeAll();
  setInterval(() => {
    void baker.saveState();
  }, 60 * 1000);
}

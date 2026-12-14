import { format, subDays } from "date-fns";
import { and, eq, gt, gte, inArray, isNull, or } from "drizzle-orm";
import * as z from "zod";

import { sqliteDb } from "~/db/client";
import { extractedLoadingSessions, instances } from "~/db/schema";
import {
  computeExtractionStartTime,
  computeNextExtractionWatermark,
  FULL_EXTRACTION_LOOKBACK_DAYS,
} from "~/jobs/helpers";
import { scanSessionRanges } from "../loadingSessions/extractRanges";
import { generateSessionRangeHash } from "../loadingSessions/helpers";
import { loadingSessionsRouter } from "../loadingSessions/router";
import type { ExtractedSessionRange } from "../loadingSessions/types";
import { adminProcedure } from "../middleware";

const extractSessionsInputSchema = z
  .object({
    instanceIds: z
      .array(z.string())
      .optional()
      .describe(
        "Optional array of instance IDs to process. If not provided, processes all instances.",
      ),
    incremental: z
      .boolean()
      .optional()
      .default(false)
      .describe(
        "When true, only processes instances with new data since their last extraction and scans from 2 days before lastExtractedDataAt.",
      ),
  })
  .meta({
    examples: [{ instanceIds: ["018f3d4a-5b6c-7d8e-af01-23456789abcd"] }, {}],
  });

function printSessionRangeOverview(range: ExtractedSessionRange) {
  return `${range.instanceId} ${range.componentId} ${format(range.startTime, "yyyy-MM-dd HH:mm:ss")} - ${format(range.endTime, "yyyy-MM-dd HH:mm:ss")}`;
}

export const jobsRouter = {
  extractAndSaveSessions: adminProcedure
    .route({
      tags: ["Jobs"],
      summary: "Extract and save sessions",
      description:
        "Background job that extracts loading sessions from time series data and saves them to the database. Requires admin privileges.",
    })
    .input(extractSessionsInputSchema)
    .output(z.void().describe("No return value - job completes asynchronously"))
    .handler(async ({ input }) => {
      const runStartedAt = new Date();
      const activeCutoff = subDays(runStartedAt, FULL_EXTRACTION_LOOKBACK_DAYS);

      const conditions = [isNull(instances.deletedAt)];
      if (input.instanceIds) {
        conditions.push(inArray(instances.id, input.instanceIds));
      }
      if (input.incremental) {
        conditions.push(gte(instances.lastReceivedDataAt, activeCutoff));
        conditions.push(
          or(
            isNull(instances.lastExtractedDataAt),
            gt(instances.lastReceivedDataAt, instances.lastExtractedDataAt),
          )!,
        );
      }

      const targetInstances = await sqliteDb.query.instances.findMany({
        columns: {
          id: true,
          lastExtractedDataAt: true,
          lastReceivedDataAt: true,
        },
        where: and(...conditions),
      });

      console.log(
        `[jobs] Extracting sessions for ${targetInstances.length} instance(s)` +
          (input.incremental ? " (incremental)" : ""),
      );

      for (const instance of targetInstances) {
        const instanceId = instance.id;
        const savedRanges =
          await sqliteDb.query.extractedLoadingSessions.findMany({
            columns: { sessionRangeHash: true },
            where: eq(extractedLoadingSessions.instanceId, instanceId),
          });
        const savedRangeHashes = new Set(
          savedRanges.map((r) => r.sessionRangeHash),
        );

        const startTime = computeExtractionStartTime(
          instance.lastExtractedDataAt,
          runStartedAt,
          input.incremental,
        );

        const { ranges: extractedRanges, earliestOpenSessionStart } =
          await scanSessionRanges({
            instanceId,
            timeRange: {
              start: startTime,
              end: runStartedAt,
            },
          });

        for (const range of extractedRanges) {
          const sessionRangeHash = generateSessionRangeHash(range);
          if (savedRangeHashes.has(sessionRangeHash)) {
            continue;
          }

          const result =
            await loadingSessionsRouter.extractSessionDetails(range);

          if (!result) {
            console.log(
              `[jobs] No session details: ${printSessionRangeOverview(range)}`,
            );
            continue;
          }

          console.log(
            `[jobs] Extracted session details: ${printSessionRangeOverview(range)}`,
          );

          await sqliteDb.insert(extractedLoadingSessions).values({
            ...result,
            sessionRangeHash,
            instanceId,
            startTime: new Date(range.startTime),
            endTime: new Date(range.endTime),
            componentId: range.componentId,
          });
        }

        const nextWatermark = computeNextExtractionWatermark({
          runStartedAt,
          lastReceivedDataAt: instance.lastReceivedDataAt,
          earliestOpenSessionStart,
        });

        await sqliteDb
          .update(instances)
          .set({ lastExtractedDataAt: nextWatermark })
          .where(eq(instances.id, instanceId));
      }
    }),
};

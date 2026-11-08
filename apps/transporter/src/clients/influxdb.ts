import type { Metric } from "~/lib/topic-parser";

const DEFAULT_FLUSH_INTERVAL_MS = 10_000;
const DEFAULT_FLUSH_THRESHOLD = 5_000;
const DEFAULT_MAX_BATCH_LINES = 5_000;
const DEFAULT_MAX_BUFFERED_LINES = 1_000_000;
const REQUEST_TIMEOUT_MS = 30_000;
const MIN_RETRY_DELAY_MS = 1_000;
const MAX_RETRY_DELAY_MS = 60_000;

export class InfluxWriteError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
    readonly retryAfterMs: number | null,
  ) {
    super(`InfluxDB write failed (${status}): ${body}`);
  }
}

export interface InfluxWriterStatus {
  bufferedLines: number;
  lastSuccessfulWriteAt: number | null;
  lastError: string | null;
  /** When the current run of failed writes started, null while writes succeed. */
  failingSince: number | null;
  droppedLines: number;
  rejectedLines: number;
}

/**
 * Buffers line protocol and writes it to InfluxDB in batches.
 *
 * - 400/413: the batch is split in half until the bad lines are isolated;
 *   only those are dropped.
 * - 422: InfluxDB stored the valid points and rejected the rest (e.g. a field
 *   type conflict), so nothing is retried.
 * - Anything else (network errors, timeouts, 401/403/404, 429, 5xx): the
 *   batch stays buffered and is retried with exponential backoff.
 *
 * While InfluxDB is unreachable the buffer is capped at `maxBufferedLines`;
 * beyond that the oldest lines are dropped.
 */
export class InfluxWriter {
  private buffer: string[] = [];
  private draining: Promise<void> | null = null;
  private retryDelayMs = 0;
  private retryAt = 0;
  private readonly interval: ReturnType<typeof setInterval>;
  private readonly flushThreshold: number;
  private readonly maxBatchLines: number;
  private readonly maxBufferedLines: number;
  private droppedSinceLastLog = 0;
  private lastSuccessfulWriteAt: number | null = null;
  private lastError: string | null = null;
  private failingSince: number | null = null;
  private droppedLines = 0;
  private rejectedLines = 0;

  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly org: string,
    private readonly bucket: string,
    options?: {
      flushIntervalMs?: number;
      flushThreshold?: number;
      maxBatchLines?: number;
      maxBufferedLines?: number;
    },
  ) {
    this.flushThreshold = options?.flushThreshold ?? DEFAULT_FLUSH_THRESHOLD;
    this.maxBatchLines = options?.maxBatchLines ?? DEFAULT_MAX_BATCH_LINES;
    this.maxBufferedLines =
      options?.maxBufferedLines ?? DEFAULT_MAX_BUFFERED_LINES;
    this.interval = setInterval(() => {
      this.logDroppedLines();
      void this.flush();
    }, options?.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS);
    this.interval.unref();
  }

  addLines(lines: string[]): void {
    for (const line of lines) this.buffer.push(line);

    const overflow = this.buffer.length - this.maxBufferedLines;
    if (overflow > 0) {
      this.buffer.splice(0, overflow);
      this.droppedLines += overflow;
      this.droppedSinceLastLog += overflow;
    }

    if (this.buffer.length >= this.flushThreshold) void this.flush();
  }

  /**
   * Write buffered lines until the buffer is empty or a write fails with a
   * retryable error. Does nothing while waiting for the next retry. Never rejects.
   */
  flush(): Promise<void> {
    this.draining ??= this.drain().finally(() => {
      this.draining = null;
    });
    return this.draining;
  }

  /** Stop the periodic flush and keep writing, ignoring the backoff, until the buffer is empty or `deadline` (epoch ms) has passed. */
  async close(deadline: number): Promise<void> {
    clearInterval(this.interval);
    while (this.buffer.length > 0 && Date.now() < deadline) {
      await this.flush();
      if (this.buffer.length > 0) {
        await Bun.sleep(Math.min(MIN_RETRY_DELAY_MS, deadline - Date.now()));
        this.retryAt = 0;
      }
    }
    this.logDroppedLines();
  }

  get bufferedLineCount(): number {
    return this.buffer.length;
  }

  get status(): InfluxWriterStatus {
    return {
      bufferedLines: this.buffer.length,
      lastSuccessfulWriteAt: this.lastSuccessfulWriteAt,
      lastError: this.lastError,
      failingSince: this.failingSince,
      droppedLines: this.droppedLines,
      rejectedLines: this.rejectedLines,
    };
  }

  private async drain(): Promise<void> {
    while (this.buffer.length > 0 && Date.now() >= this.retryAt) {
      const batch = this.buffer.splice(0, this.maxBatchLines);
      try {
        await this.writeBatch(batch);
        this.retryDelayMs = 0;
        this.lastSuccessfulWriteAt = Date.now();
        this.lastError = null;
        this.failingSince = null;
        console.log(
          `[influx-batch] flushed ${batch.length} lines (buffer: ${this.buffer.length})`,
        );
      } catch (error) {
        this.buffer = batch.concat(this.buffer);
        this.retryDelayMs = Math.min(
          Math.max(this.retryDelayMs * 2, MIN_RETRY_DELAY_MS),
          MAX_RETRY_DELAY_MS,
        );
        const retryAfterMs =
          error instanceof InfluxWriteError ? error.retryAfterMs : null;
        this.retryAt =
          Date.now() + Math.max(this.retryDelayMs, retryAfterMs ?? 0);
        this.lastError = error instanceof Error ? error.message : String(error);
        this.failingSince ??= Date.now();
        console.error(
          `[influx-batch] write failed, retrying in ${this.retryAt - Date.now()} ms (buffer: ${this.buffer.length}): ${this.lastError}`,
        );
        return;
      }
    }
  }

  private async writeBatch(lines: string[]): Promise<void> {
    const response = await this.send(lines.join("\n") + "\n");
    if (response.ok) return;

    const body = await response.text().catch(() => "(unreadable)");
    if (response.status === 422) {
      console.warn(`[influx-batch] partial write: ${body}`);
      return;
    }
    if (response.status === 400 || response.status === 413) {
      if (lines.length === 1) {
        this.rejectedLines++;
        console.error(
          `[influx-batch] dropping rejected line: ${lines[0]} (${body})`,
        );
        return;
      }
      const middle = Math.ceil(lines.length / 2);
      await this.writeBatch(lines.slice(0, middle));
      await this.writeBatch(lines.slice(middle));
      return;
    }

    const retryAfter = Number(response.headers.get("retry-after"));
    throw new InfluxWriteError(
      response.status,
      body,
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : null,
    );
  }

  private logDroppedLines(): void {
    if (this.droppedSinceLastLog === 0) return;
    console.error(
      `[influx-batch] buffer full, dropped ${this.droppedSinceLastLog} oldest lines (total: ${this.droppedLines})`,
    );
    this.droppedSinceLastLog = 0;
  }

  /** POST line protocol to InfluxDB. Replaced in tests. */
  send(lineProtocol: string): Promise<Response> {
    const url = new URL("/api/v2/write", this.baseUrl);
    url.search = new URLSearchParams({
      org: this.org,
      bucket: this.bucket,
      precision: "s",
    }).toString();
    return fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Token ${this.token}`,
        "Content-Type": "text/plain; charset=utf-8",
        Accept: "application/json",
      },
      body: lineProtocol,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  }
}

// InfluxDB keeps backslashes in names and tags literally, so only string field values escape them
const escapeMeasurement = (s: string) => s.replace(/([, ])/g, "\\$1");
const escapeKey = (s: string) => s.replace(/([,= ])/g, "\\$1");
const escapeString = (s: string) => s.replace(/(["\\])/g, "\\$1");

/** Build one line of line protocol, or null if the value cannot be stored. */
export function toLineProtocol({
  metric,
  value,
  instanceId,
  timestamp,
}: {
  metric: Metric;
  value: unknown;
  instanceId: string;
  timestamp: string;
}): string | null {
  let fieldValue: string;
  if (typeof value === "string") {
    fieldValue = `"${escapeString(value)}"`;
  } else if (typeof value === "number" && Number.isFinite(value)) {
    fieldValue = String(value);
  } else if (typeof value === "boolean") {
    fieldValue = String(value);
  } else {
    return null;
  }
  if (!metric.measurement || !metric.field) return null;

  let line = `${escapeMeasurement(metric.measurement)},instance=${escapeKey(instanceId)}`;
  for (const [key, tagValue] of Object.entries(metric.tags)) {
    if (key === "field" || key === "value" || tagValue === "") continue;
    line += `,${escapeKey(key)}=${escapeKey(tagValue)}`;
  }

  return `${line} ${escapeKey(metric.field)}=${fieldValue} ${timestamp}`;
}

export const influxWriter = new InfluxWriter(
  Bun.env.INFLUXDB_URL!,
  Bun.env.INFLUXDB_TOKEN!,
  Bun.env.INFLUXDB_ORG!,
  Bun.env.INFLUXDB_BUCKET!,
  {
    maxBufferedLines: Number(Bun.env.INFLUXDB_MAX_BUFFERED_LINES) || undefined,
  },
);

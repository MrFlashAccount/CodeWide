import { afterEach, describe, expect, it, vi } from "vitest";

import {
  configureTelemetryTransport,
  flushTelemetry,
  recordOperationalTelemetryEvent,
  recordTelemetryEvent,
  resetTelemetryForTests,
  setTelemetryEnabled,
  type TelemetryBatch,
} from "../src/data/telemetry";
import {
  recordThreadHistoryTelemetry,
  recordThreadOpeningMeasure,
  reportThreadHistoryLoadFailure,
} from "../src/data/thread-history-telemetry";
import { appLogger } from "../src/observability/logger";

describe("telemetry batching", () => {
  afterEach(() => {
    vi.useRealTimers();
    resetTelemetryForTests();
  });

  it("can be disabled and sends structured batches without content", async () => {
    const batches: TelemetryBatch[] = [];
    configureTelemetryTransport(async (_connectionId, batch) => {
      batches.push(batch);
    });
    setTelemetryEnabled(false);
    recordTelemetryEvent("server", {
      name: "stream.react_commit",
      tags: { content: "must-not-be-a-field" },
    });
    await flushTelemetry();
    expect(batches).toEqual([]);

    setTelemetryEnabled(true);
    recordTelemetryEvent("server", {
      name: "stream.react_commit",
      requestId: "request-1",
      tags: { source: "react" },
      values: { latencyMs: 12 },
    });
    await flushTelemetry();

    expect(batches).toHaveLength(1);
    expect(batches[0]).toMatchObject({
      events: [
        {
          connectionId: "server",
          name: "stream.react_commit",
          requestId: "request-1",
          values: { latencyMs: 12 },
        },
      ],
      version: 1,
    });
    expect(JSON.stringify(batches[0])).not.toContain('"content"');
  });

  it("retries a failed batch without losing events", async () => {
    let attempts = 0;
    const delivered: TelemetryBatch[] = [];
    configureTelemetryTransport(async (_connectionId, batch) => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error("offline");
      }
      delivered.push(batch);
    });
    setTelemetryEnabled(true);
    recordTelemetryEvent("server", { name: "sync.rpc", requestId: "request-1" });

    await flushTelemetry();
    expect(delivered).toEqual([]);
    await flushTelemetry();
    expect(delivered).toHaveLength(1);
    expect(delivered[0]?.events[0]?.requestId).toBe("request-1");
  });

  it("delivers low-volume operational events when performance telemetry is disabled", async () => {
    const batches: TelemetryBatch[] = [];
    configureTelemetryTransport(async (_connectionId, batch) => {
      batches.push(batch);
    });
    setTelemetryEnabled(false);

    recordOperationalTelemetryEvent("server", {
      name: "connection.attempt_started",
      tags: { source: "native" },
      values: { attempt: 1 },
    });
    await flushTelemetry();

    expect(batches[0]?.events[0]).toMatchObject({
      connectionId: "server",
      name: "connection.attempt_started",
      tags: { source: "native" },
      values: { attempt: 1 },
    });
  });

  it("flushes no more than 64 events per batch", async () => {
    vi.useFakeTimers();
    const batches: TelemetryBatch[] = [];
    configureTelemetryTransport(async (_connectionId, batch) => {
      batches.push(batch);
    });
    setTelemetryEnabled(true);
    for (let index = 0; index < 70; index += 1) {
      recordTelemetryEvent("server", { name: "stream.delta", values: { index } });
    }
    await flushTelemetry();
    await flushTelemetry();
    expect(batches.map((batch) => batch.events.length)).toEqual([64, 6]);
  });

  it("adds stable connection and thread dimensions to history diagnostics", async () => {
    const batches: TelemetryBatch[] = [];
    configureTelemetryTransport(async (_connectionId, batch) => {
      batches.push(batch);
    });
    setTelemetryEnabled(true);

    recordThreadHistoryTelemetry("connection-1", "thread-1", "chat.history.load_started", {
      tags: { direction: "older" },
      turnId: "turn-1",
      values: { historyEpoch: 4 },
    });
    await flushTelemetry();

    expect(batches[0]?.events[0]).toMatchObject({
      connectionId: "connection-1",
      name: "chat.history.load_started",
      tags: { direction: "older" },
      threadId: "thread-1",
      turnId: "turn-1",
      values: { historyEpoch: 4 },
    });
  });
});

describe("opening diagnostics", () => {
  afterEach(resetTelemetryForTests);
  it("correlates opening stages without enabling render profiling", async () => {
    const batches: TelemetryBatch[] = [];
    configureTelemetryTransport(async (_connectionId, batch) => {
      batches.push(batch);
    });
    setTelemetryEnabled(false);
    recordThreadOpeningMeasure("connection-1", "thread-1", "cache_read", 12);
    recordThreadOpeningMeasure("connection-1", "thread-1", "hydrate", 450);
    recordThreadOpeningMeasure("connection-1", "thread-1", "open", 470);
    recordThreadOpeningMeasure("connection-1", "", "open", 20);
    recordThreadHistoryTelemetry("connection-1", "thread-1", "chat.render");
    await flushTelemetry();
    const events = batches.flatMap((batch) => batch.events);
    expect(events).toHaveLength(3);
    expect(events).toEqual([
      expect.objectContaining({
        connectionId: "connection-1",
        name: "chat.window.open_stage",
        tags: { stage: "cache_read" },
        threadId: "thread-1",
        values: { durationMs: 12 },
      }),
      expect.objectContaining({
        tags: { stage: "hydrate" },
        threadId: "thread-1",
        values: { durationMs: 450 },
      }),
      expect.objectContaining({
        tags: { stage: "open" },
        threadId: "thread-1",
        values: { durationMs: 470 },
      }),
    ]);
  });
});

describe("history load failures", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetTelemetryForTests();
  });

  it("reports the cause without enabling render profiling", async () => {
    const batches: TelemetryBatch[] = [];
    configureTelemetryTransport(async (_connectionId, batch) => {
      batches.push(batch);
    });
    setTelemetryEnabled(false);
    const warnCaught = vi.spyOn(appLogger, "warnCaught").mockImplementation(() => undefined);
    const error = new Error("Companion returned an invalid history summary page");

    reportThreadHistoryLoadFailure({
      connectionId: "connection-1",
      direction: "older",
      error,
      historyEpoch: 3,
      threadId: "thread-1",
    });
    await flushTelemetry();

    expect(batches.flatMap((batch) => batch.events)).toEqual([
      expect.objectContaining({
        connectionId: "connection-1",
        name: "chat.history.load_failed",
        tags: { direction: "older", errorKind: "Error" },
        threadId: "thread-1",
        values: { historyEpoch: 3 },
      }),
    ]);
    expect(warnCaught).toHaveBeenCalledWith({
      error,
      event: "chat.history.load_failed",
      fields: {
        connectionId: "connection-1",
        direction: "older",
        historyEpoch: 3,
        threadId: "thread-1",
      },
    });
  });
});

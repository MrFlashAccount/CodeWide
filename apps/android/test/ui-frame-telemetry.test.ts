import { afterEach, describe, expect, it, vi } from "vitest";

import {
  configureTelemetryTransport,
  flushTelemetry,
  resetTelemetryForTests,
  setTelemetryEnabled,
  type TelemetryBatch,
} from "../src/data/telemetry";
import {
  publishFrameIncidents,
  recordFrameContext,
  recordJsSchedulingDelay,
  resetFrameContextsForTests,
} from "../src/data/ui-frame-telemetry";
import { parseWindowFrameReport } from "../src/data/window-frame-report";

function frameWindow(start: number, end: number) {
  return {
    droppedMetricReports: 1,
    frameCount: 20,
    jankFrameCount: 2,
    jankFrameTotalMs: 85,
    maxDrawMs: 10,
    maxFrameMs: 60,
    maxGpuMs: 5,
    maxLayoutMs: 20,
    maxOverrunMs: 44,
    maxUiDelayMs: 25,
    missedVsyncEstimate: 5,
    overrunTotalMs: 53,
    windowEndUnixMs: end,
    windowStartUnixMs: start,
  };
}

describe("operational frame telemetry", () => {
  it("exports only bounded numeric reports and enum surface labels from offline storage", () => {
    const sample = {
      ...frameWindow(100, 200),
      activity: "scroll",
      appBuild: 145,
      content: "secret",
      surface: "ports",
    };
    const parsed = parseWindowFrameReport(
      JSON.stringify({
        version: 1,
        evictedWindows: 7,
        unobservedWindows: 1,
        windows: [sample, { ...sample, surface: "/private/path" }, { ...sample, frameCount: -1 }],
      }),
    );
    expect(parsed?.windows).toHaveLength(1);
    expect(parsed).toMatchObject({
      evictedWindows: 7,
      unobservedWindows: 1,
      windows: [{ activity: "scroll", appBuild: 145, surface: "ports" }],
    });
    expect(JSON.stringify(parsed)).not.toContain("secret");
    expect(parseWindowFrameReport("invalid")).toBeNull();
    expect(parseWindowFrameReport(" ".repeat(1_048_577))).toBeNull();
  });

  it("ships healthy scroll windows separately from generic frame incidents", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(100);
    const batches: TelemetryBatch[] = [];
    configureTelemetryTransport(async (_connectionId, batch) => {
      batches.push(batch);
    });
    recordFrameContext("server", "chat", "navigation");
    publishFrameIncidents({
      droppedWindows: 0,
      windows: [
        {
          ...frameWindow(200, 300),
          activity: "scroll",
          appBuild: 145,
          jankFrameCount: 0,
          surface: "folders",
        },
      ],
    });
    await flushTelemetry();
    expect(batches[0]?.events[0]).toMatchObject({
      name: "ui.scroll_window",
      tags: { activity: "scroll", surface: "folders" },
      values: { appBuild: 145, frameCount: 20, jankFrameCount: 0 },
    });
  });
  afterEach(() => {
    resetFrameContextsForTests();
    resetTelemetryForTests();
    vi.useRealTimers();
  });

  it("exports delayed native incidents with their original selection while diagnostics are off", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const batches: TelemetryBatch[] = [];
    configureTelemetryTransport(async (_connectionId, batch) => {
      batches.push(batch);
    });
    setTelemetryEnabled(false);
    recordFrameContext("server-a", "chat-a", "navigation-a");
    vi.setSystemTime(2000);
    recordFrameContext("server-b", "chat-b", "navigation-b");
    vi.setSystemTime(5000);
    publishFrameIncidents({
      droppedWindows: 0,
      windows: [frameWindow(1100, 1300), frameWindow(2100, 2400)],
    });
    await flushTelemetry();
    const events = batches.flatMap((batch) => batch.events);
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      connectionId: "server-a",
      name: "ui.frame_incident",
      requestId: "navigation-a",
      threadId: "chat-a",
      values: {
        deliveryDelayMs: 3700,
        droppedMetricReports: 1,
        jankFrameCount: 2,
        windowEndUnixMs: 1300,
        windowStartUnixMs: 1100,
      },
    });
    expect(events[1]).toMatchObject({
      connectionId: "server-b",
      requestId: "navigation-b",
      threadId: "chat-b",
    });
  });

  it("rejects malformed native input and never forwards unapproved payload fields", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(100);
    const batches: TelemetryBatch[] = [];
    configureTelemetryTransport(async (_connectionId, batch) => {
      batches.push(batch);
    });
    recordFrameContext("server", "chat", "navigation");
    publishFrameIncidents({
      droppedWindows: 3,
      windows: [
        null,
        {},
        { ...frameWindow(200, 300), maxFrameMs: Number.NaN },
        { ...frameWindow(200, 300), content: "secret", url: "secret" },
      ],
    });
    await flushTelemetry();
    const events = batches.flatMap((batch) => batch.events);
    expect(events).toHaveLength(2);
    expect(events[0]?.name).toBe("ui.frame_incident");
    expect(events[0]?.values?.["maxFrameMs"]).toBe(60);
    expect(events[1]).toMatchObject({ name: "ui.frame_reports_dropped", values: { windows: 3 } });
    expect(JSON.stringify(events)).not.toContain("secret");
  });

  it("records large JS scheduling delays separately from frame metrics", async () => {
    const batches: TelemetryBatch[] = [];
    configureTelemetryTransport(async (_connectionId, batch) => {
      batches.push(batch);
    });
    recordFrameContext("server", "chat", "navigation");
    recordJsSchedulingDelay(12);
    recordJsSchedulingDelay(250);
    await flushTelemetry();
    expect(batches[0]?.events).toEqual([
      expect.objectContaining({ name: "ui.js_scheduling_delay", values: { delayMs: 250 } }),
    ]);
  });
});

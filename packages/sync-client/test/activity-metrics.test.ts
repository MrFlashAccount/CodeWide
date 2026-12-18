import { describe, expect, it } from "vitest";
import {
  activityRange,
  parseActivityMetrics,
  projectedActivityMetrics,
  projectedItemActivityRange,
} from "../src/activity-metrics";
import { applyThreadEvent } from "../src/thread-events";
import type { Thread } from "@codewide/codex-protocol/v0.155.1/v2";

const footprint = {
  basis: "approxBytesPerToken",
  bytes: 4,
  estimatedInputCostUsd: 0.125,
  estimatedTokens: 137,
  version: 1,
};
const summary = { count: 58, kinds: ["commandExecution"], outputFootprint: footprint };
const metrics = {
  commands: { z: footprint },
  ranges: [{ firstItemId: "a", lastItemId: "z", summary }],
  total: summary,
  version: 1,
};

describe("server activity figures", () => {
  it("validates and selects an exact range without recomputing figures", () => {
    const parsed = parseActivityMetrics(metrics);
    expect(parsed?.total).toEqual(summary);
    expect(activityRange(parsed, "a", "z")).toEqual(summary);
    expect(activityRange(parsed, "a", "unknown")).toBeNull();
    expect(
      projectedItemActivityRange({ codewideActivityRanges: metrics.ranges, id: "a" }, "z"),
    ).toEqual(summary);
  });
  it("rejects missing, malformed and nonfinite figures", () => {
    for (const value of [
      null,
      {},
      { ...metrics, version: 2 },
      { ...metrics, total: { ...summary, count: -1 } },
      {
        ...metrics,
        total: { ...summary, outputFootprint: { ...footprint, estimatedInputCostUsd: Infinity } },
      },
    ]) {
      expect(parseActivityMetrics(value)).toBeNull();
    }
    expect(
      projectedActivityMetrics({ items: [{ aggregatedOutput: "do not count me" }] }),
    ).toBeNull();
  });
  it("replays authoritative live patches and preserves figures at completion", () => {
    const thread: Thread = {
      agentNickname: null,
      agentRole: null,
      canAcceptDirectInput: true,
      cliVersion: "0.155.1",
      createdAt: 0,
      cwd: "/workspace",
      daybreakEnabled: null,
      environments: null,
      ephemeral: false,
      extra: null,
      forkedFromId: null,
      gitInfo: null,
      historyMode: "paginated",
      id: "thread",
      model: null,
      modelProvider: "openai",
      name: null,
      originator: null,
      parentThreadId: null,
      path: null,
      preview: "",
      projectId: null,
      reasoningEffort: null,
      recencyAt: 0,
      section: null,
      sectionEnteredAt: null,
      sessionId: "thread",
      source: "appServer",
      status: { activeFlags: [], type: "active" },
      threadSource: null,
      turns: [
        {
          completedAt: null,
          durationMs: null,
          error: null,
          id: "turn",
          items: [],
          itemsView: "full",
          startedAt: 0,
          status: "inProgress",
        },
      ],
      updatedAt: 0,
    };
    const event = {
      codewideThreadPatch: {
        operation: { activityMetrics: metrics, kind: "itemUpsert" },
        threadId: "thread",
        version: 1,
      },
      method: "item/completed",
      params: {
        item: { aggregatedOutput: "x", id: "z", type: "commandExecution" },
        threadId: "thread",
        turnId: "turn",
      },
    };
    expect(applyThreadEvent(thread, event)).toBe(true);
    expect(projectedActivityMetrics(thread.turns[0]!)?.total).toEqual(summary);
    applyThreadEvent(thread, {
      params: {
        codewideOutputFootprint: footprint,
        delta: "",
        itemId: "z",
        threadId: "thread",
        turnId: "turn",
      },
      codewideThreadPatch: {
        operation: {
          activityMetrics: { ...metrics, commands: {} },
          itemType: "commandExecution",
          kind: "itemTextDelta",
        },
        threadId: "thread",
        version: 1,
      },
    });
    expect(thread.turns[0]?.items[0]).toMatchObject({ codewideOutputFootprint: footprint });
    const next = { ...metrics, total: { ...summary, count: 59 } };
    applyThreadEvent(thread, {
      params: { turn: { id: "turn", items: [], itemsView: "full", status: "completed" } },
      codewideThreadPatch: {
        operation: { activityMetrics: next, kind: "turnCompleted" },
        threadId: "thread",
        version: 1,
      },
    });
    expect(projectedActivityMetrics(thread.turns[0]!)?.total.count).toBe(59);
    applyThreadEvent(thread, {
      params: { turnId: "turn" },
      codewideThreadPatch: {
        operation: { activityMetrics: null, kind: "tokenUsage" },
        threadId: "thread",
        version: 1,
      },
    });
    expect(projectedActivityMetrics(thread.turns[0]!)).toBeNull();
  });
});

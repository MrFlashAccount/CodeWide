import { describe, expect, it } from "vitest";

import { serializeNavigationSpeedscopeProfile } from "../src/data/navigation-speedscope-profile";
import type { ThreadNavigationProfile } from "../src/data/thread-navigation-metrics";

describe("navigation Speedscope projection", () => {
  it("exports sequential stages and measured work using Speedscope's standard format", () => {
    const result = JSON.parse(serializeNavigationSpeedscopeProfile(profile())) as {
      $schema: string;
      profiles: Array<Record<string, unknown>>;
      shared: { frames: Array<{ file?: string; name: string }> };
    };

    expect(result.$schema).toBe("https://www.speedscope.app/file-format-schema.json");
    expect(result.profiles).toHaveLength(3);
    expect(result.profiles[0]).toMatchObject({
      endValue: 950.01,
      events: [
        { at: 0, frame: 0, type: "O" },
        { at: 100, frame: 0, type: "C" },
        { at: 100, frame: 1, type: "O" },
        { at: 900, frame: 1, type: "C" },
      ],
      name: "Navigation stages",
      startValue: 0,
      type: "evented",
    });
    expect(result.profiles[1]).toMatchObject({
      endValue: 16.5,
      name: "Measured work",
      samples: [[2]],
      type: "sampled",
      weights: [16.5],
    });
    expect(result.shared.frames[2]?.name).toBe("db_materialize_sealed_turns");
    expect(result.shared.frames[2]?.file?.split(" · ")).toEqual(
      expect.arrayContaining([
        "durationMs=16.5",
        "completedAtMs=210",
        "rowCount=258",
        "cache=miss",
      ]),
    );
    expect(result.profiles[2]).toMatchObject({
      endValue: 950.01,
      events: [
        { at: 950, frame: 3, type: "O" },
        { at: 950.01, frame: 3, type: "C" },
      ],
      name: "Visible UI states",
      startValue: 0,
      type: "evented",
    });
    expect(result.shared.frames[3]).toEqual({
      file: "status=loading-history",
      name: "suspense_fallback_visible",
    });
  });

  it("serializes same-commit UI markers as an ordered non-overlapping event stack", () => {
    const input: ThreadNavigationProfile = {
      ...profile(),
      visualEvents: [
        { elapsedMs: 10, name: "first", tags: {}, values: {} },
        { elapsedMs: 10.001, name: "second", tags: {}, values: {} },
        { elapsedMs: 9.999, name: "third", tags: {}, values: {} },
      ],
    };
    const result = JSON.parse(serializeNavigationSpeedscopeProfile(input)) as {
      profiles: Array<{ events?: Array<{ at: number; type: "O" | "C" }>; name: string }>;
    };
    const events = result.profiles.find(({ name }) => name === "Visible UI states")?.events ?? [];
    expect(events).toHaveLength(6);
    expect(events.every((event, index) => index === 0 || event.at >= events[index - 1]!.at)).toBe(
      true,
    );
    expect(events.map(({ type }) => type)).toEqual(["O", "C", "O", "C", "O", "C"]);
  });
});

function profile(): ThreadNavigationProfile {
  return {
    bottleneckMs: 800,
    bottleneckStage: "timeline_model_ready",
    connectionId: "connection-1",
    currentStage: "timeline_model_ready",
    frames: null,
    id: "navigation-1",
    measures: [
      {
        durationMs: 16.5,
        elapsedMs: 210,
        name: "db_materialize_sealed_turns",
        tags: { cache: "miss" },
        values: { rowCount: 258 },
      },
    ],
    rowCommits: 1,
    stages: [
      { elapsedMs: 100, sincePreviousMs: 100, stage: "scope_commit", tags: {}, values: {} },
      { elapsedMs: 900, sincePreviousMs: 800, stage: "timeline_model_ready", tags: {}, values: {} },
    ],
    startedAtMs: 0,
    status: "completed",
    threadId: "thread-1",
    totalMs: 900,
    trigger: "thread_list",
    uniqueRowsCommitted: 1,
    visualEvents: [
      {
        elapsedMs: 950,
        name: "suspense_fallback_visible",
        tags: { status: "loading-history" },
        values: {},
      },
    ],
  };
}

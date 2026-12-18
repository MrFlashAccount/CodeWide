import { describe, expect, it } from "vitest";
import { liveActivityChangeFromPatch } from "../src/live-activity";
import { threadProjectionPatchFromEvent, type ThreadProjectionPatchV1 } from "../src/thread-events";

function patch(operation: Record<string, unknown>): ThreadProjectionPatchV1 {
  const parsed = threadProjectionPatchFromEvent({
    codewideThreadPatch: {
      operation: { kind: "itemUpsert", ...operation },
      threadId: "thread",
      version: 1,
    },
    method: "item/started",
    params: { item: { id: "item", type: "webSearch" }, threadId: "thread", turnId: "turn" },
  });
  if (parsed === null) {
    throw new Error("patch must parse");
  }
  return parsed;
}

describe("live activity patch field", () => {
  it("reads every published activity kind", () => {
    const activities = [
      { kind: "reasoning", title: "Inspecting tests" },
      { kind: "planStep", step: "Fixing the parser" },
      { command: "cargo test", kind: "command" },
      { kind: "fileEdit", more: 2, path: "src/vcs.rs" },
      { kind: "tool", server: "github", tool: "search" },
      { kind: "tool", server: null, tool: "Read" },
      { kind: "webSearch" },
      { kind: "compacting" },
    ];
    for (const activity of activities) {
      expect(liveActivityChangeFromPatch(patch({ liveActivity: activity }))).toEqual({
        activity,
        type: "set",
      });
    }
  });

  it("distinguishes a cleared activity from an unchanged one", () => {
    expect(liveActivityChangeFromPatch(patch({ liveActivity: null }))).toEqual({ type: "cleared" });
    expect(liveActivityChangeFromPatch(patch({}))).toBeNull();
  });

  it("clears instead of keeping a stale label when the value is unreadable", () => {
    for (const value of [
      { kind: "future" },
      { command: " ", kind: "command" },
      { kind: "fileEdit", more: -1, path: "a" },
      "text",
    ]) {
      expect(liveActivityChangeFromPatch(patch({ liveActivity: value }))).toEqual({
        type: "cleared",
      });
    }
  });
});

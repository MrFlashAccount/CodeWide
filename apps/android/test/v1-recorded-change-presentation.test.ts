import { describe, expect, it } from "vitest";
import {
  recordedTurnChangeDiff,
  recordedTurnResourcesValue,
} from "../src/features/changes/changePresentation";
import { turnItemChanges } from "../src/rendering/turn-changes";

const target = { connectionId: "server", threadId: "thread", turnId: "turn" };

describe("recorded change presentation", () => {
  it("aggregates each file while retaining the recorded patch order and terminal deletion", () => {
    const files = turnItemChanges([
      {
        changes: [{ diff: "one\ntwo\n", kind: { type: "add" }, path: "/repo/a.ts" }],
        id: "first",
        status: "completed",
        type: "fileChange",
      },
      {
        changes: [{ diff: "one\ntwo\n", kind: { type: "delete" }, path: "/repo/a.ts" }],
        id: "second",
        status: "completed",
        type: "fileChange",
      },
      {
        changes: [{ diff: "three\n", kind: { type: "add" }, path: "/repo/b.ts" }],
        id: "other",
        status: "completed",
        type: "fileChange",
      },
    ]);
    const resources = recordedTurnResourcesValue(target, files);
    expect(resources.threadId).toBe(target.threadId);
    expect(resources.changeScope).toBe("lastTurn");
    expect(resources.changes).toEqual([
      {
        additions: 2,
        availability: "deleted",
        deletions: 2,
        itemId: "second",
        kind: "delete",
        path: "/repo/a.ts",
        turnId: "turn",
      },
      {
        additions: 1,
        availability: "unavailable",
        deletions: 0,
        itemId: "other",
        kind: "add",
        path: "/repo/b.ts",
        turnId: "turn",
      },
    ]);
    const diff = recordedTurnChangeDiff(target, files, "/repo/a.ts");
    expect(diff.patches.map((patch) => patch.itemId)).toEqual(["first", "second"]);
    expect(diff.patches.map((patch) => patch.diff)).toEqual(
      files.filter((file) => file.path === "/repo/a.ts").map((file) => file.patch),
    );
    expect(files[0]?.kind).toBe("add");
    expect(recordedTurnChangeDiff(target, files, "/repo/missing.ts").patches).toEqual([]);
  });
});

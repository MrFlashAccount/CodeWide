import { describe, expect, it } from "vitest";
import {
  mergeThreadResources,
  parseThreadChangeDiff,
  parseThreadResourcesPatch,
} from "../src/data/thread-resource-response";

const change = {
  additions: 2.8,
  deletions: -3,
  itemId: "item",
  kind: "update",
  path: "src/file.ts",
  turnId: "turn",
};
const attachment = {
  itemId: "item",
  key: "file",
  kind: "file",
  name: "notes.txt",
  origin: "user",
  path: "/notes.txt",
  turnId: "turn",
  url: null,
};

describe("V1 thread resource response boundary", () => {
  it("validates identity, filters malformed entries and preserves bounded semantic fields", () => {
    const patch = parseThreadResourcesPatch(
      {
        attachments: [false, attachment],
        changes: [null, change],
        revision: "r1",
        threadId: "thread",
      },
      "thread",
      "all",
    );
    const value = mergeThreadResources(null, patch);
    expect(value.changes).toEqual([
      { ...change, additions: 2, availability: "unknown", binary: false, deletions: 0 },
    ]);
    expect(value.attachments).toEqual([attachment]);
    expect(value.changeScope).toBe("session");
    expect(() =>
      parseThreadResourcesPatch({ revision: "r1", threadId: "other" }, "thread", "all"),
    ).toThrow("invalid thread resources");
  });

  it("keeps untouched attachment identity when a changes-only response is merged", () => {
    const previous = mergeThreadResources(
      null,
      parseThreadResourcesPatch(
        { attachments: [attachment], revision: "r1", threadId: "thread" },
        "thread",
        "all",
      ),
    );
    const patch = parseThreadResourcesPatch(
      {
        changes: [change],
        changeScope: "staged",
        changeScopes: ["session", "session", "invalid"],
        revision: "r2",
        threadId: "thread",
      },
      "thread",
      "changes",
    );
    const next = mergeThreadResources(previous, patch);
    expect(next.attachments).toBe(previous.attachments);
    expect(next.changeScopes).toEqual(["staged", "session"]);
    expect(next.changes).toHaveLength(1);
  });

  it("preserves the VCS identity of the exact changes snapshot", () => {
    const patch = parseThreadResourcesPatch(
      {
        changes: [change],
        changeScope: "branch",
        revision: "git-r1",
        threadId: "thread",
        vcs: { branch: "feature/current", provider: "git" },
      },
      "thread",
      "changes",
    );

    expect(mergeThreadResources(null, patch).vcs).toEqual({
      branch: "feature/current",
      provider: "git",
    });
  });

  it("validates the session origin used to distinguish a removed new file", () => {
    const patch = parseThreadResourcesPatch(
      {
        changes: [
          { ...change, createdInScope: true, kind: "delete" },
          { ...change, createdInScope: "true", path: "src/other.ts" },
        ],
        changeScope: "session",
        revision: "r2",
        threadId: "thread",
      },
      "thread",
      "changes",
    );
    expect(patch.changes?.[0]?.createdInScope).toBe(true);
    expect(patch.changes?.[1]?.createdInScope).toBeUndefined();
  });

  it("bounds resource entries and diff patches at the retained protocol limits", () => {
    // These limits belong to the response adapter and protect bounded materialization.
    const raw = {
      changes: Array.from({ length: 5001 }, () => change),
      revision: "r1",
      threadId: "thread",
    };
    expect(parseThreadResourcesPatch(raw, "thread", "changes").changes).toHaveLength(5000);
    const diff = {
      patches: Array.from({ length: 10_001 }, () => ({
        diff: "patch",
        itemId: "item",
        kind: "update",
        turnId: "turn",
      })),
      path: "src/file.ts",
      threadId: "thread",
      truncated: true,
    };
    expect(parseThreadChangeDiff(diff, "thread", "src/file.ts").patches).toHaveLength(10_000);
  });

  it("rejects mismatched diff path and scope while accepting the qualified path", () => {
    const diff = {
      changeScope: "uncommitted",
      patches: [{ diff: "patch", itemId: "item", kind: "update", turnId: "turn" }],
      path: "/workspace/src/file.ts",
      threadId: "thread",
      truncated: false,
    };
    expect(
      parseThreadChangeDiff(diff, "thread", "src/file.ts", "uncommitted").patches[0]?.diff,
    ).toBe("patch");
    expect(() => parseThreadChangeDiff(diff, "thread", "different.ts", "uncommitted")).toThrow(
      "different path",
    );
    expect(() => parseThreadChangeDiff(diff, "thread", "src/file.ts", "unstaged")).toThrow(
      "different change scope",
    );
  });
});

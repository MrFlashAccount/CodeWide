import { describe, expect, it } from "vitest";
import { turnChangedFiles, turnItemChanges } from "../src/rendering/turn-changes";
import {
  loadRecordedTurnChanges,
  recordedTurnChangeDiff,
} from "../src/features/changes/changePresentation";

describe("historical turn changes", () => {
  it("loads recorded additions lazily without reading today's worktree and excludes rejected edits", () => {
    expect(
      turnItemChanges([
        {
          changes: [{ diff: "first\nsecond\n", kind: { type: "add" }, path: "/project/new.ts" }],
          id: "created",
          status: "completed",
          type: "fileChange",
        },
        {
          changes: [{ diff: "no\n", kind: { type: "delete" }, path: "/project/no.ts" }],
          id: "rejected",
          status: "declined",
          type: "fileChange",
        },
        {
          changes: [{ diff: "pending\n", kind: { type: "add" }, path: "/project/pending.ts" }],
          id: "pending",
          status: "inProgress",
          type: "fileChange",
        },
      ]),
    ).toEqual([
      {
        additions: 2,
        deletions: 0,
        itemId: "created",
        kind: "add",
        patch: "+first\n+second",
        path: "/project/new.ts",
      },
    ]);
  });
  it("keeps exact turn patches and counts changed lines without file headers", () => {
    const first =
      "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-before\n+after\n";
    const second =
      "diff --git a/gone.txt b/gone.txt\n--- a/gone.txt\n+++ /dev/null\n@@ -1 +0,0 @@\n-removed\n";
    expect(turnChangedFiles(first + second)).toEqual([
      {
        additions: 1,
        deletions: 1,
        itemId: "recorded-diff:0",
        kind: "update",
        patch: first,
        path: "a.ts",
      },
      {
        additions: 0,
        deletions: 1,
        itemId: "recorded-diff:1",
        kind: "delete",
        patch: second,
        path: "gone.txt",
      },
    ]);
  });
  it("does not invent changes when a turn has no recorded diff", () => {
    expect(turnChangedFiles("")).toEqual([]);
  });
  it("loads full recorded patches when a turn-wide diff preview ends inside a hunk", async () => {
    const target = { connectionId: "server", threadId: "thread", turnId: "turn" };
    const preview =
      "diff --git a/file.ts b/file.ts\n--- a/file.ts\n+++ b/file.ts\n@@ -1,2 +1,2 @@\n-old\n… [25000 bytes; full content available]\n+new\n";
    expect(turnChangedFiles(preview)).toEqual([]);
    const full = turnItemChanges([
      {
        changes: [
          {
            diff: "--- a/file.ts\n+++ b/file.ts\n@@ -1 +1 @@\n-old\n+new\n",
            kind: { type: "update" },
            path: "file.ts",
          },
        ],
        id: "edit",
        status: "completed",
        type: "fileChange",
      },
    ]);
    const files = await loadRecordedTurnChanges({
      knownFiles: turnChangedFiles(preview),
      loadTurnChanges: async () => full,
      target,
    });
    expect(recordedTurnChangeDiff(target, files, "file.ts").patches).toEqual([
      expect.objectContaining({
        diff: "--- a/file.ts\n+++ b/file.ts\n@@ -1 +1 @@\n-old\n+new\n",
      }),
    ]);
  });
  it("keeps a complete turn-wide diff when edits have no fileChange items", async () => {
    const target = { connectionId: "server", threadId: "thread", turnId: "turn" };
    const knownFiles = turnChangedFiles(
      "diff --git a/file.ts b/file.ts\n--- a/file.ts\n+++ b/file.ts\n@@ -1 +1 @@\n-old\n+new\n",
    );
    expect(
      await loadRecordedTurnChanges({
        knownFiles,
        loadTurnChanges: async () => [],
        target,
      }),
    ).toEqual(knownFiles);
    expect(
      turnChangedFiles("diff --git a/file.ts b/file.ts\n… [earlier live output omitted] …\n"),
    ).toEqual([]);
    expect(
      await loadRecordedTurnChanges({
        knownFiles,
        loadTurnChanges: async () => {
          throw new Error("offline");
        },
        target,
      }),
    ).toEqual(knownFiles);
  });
});

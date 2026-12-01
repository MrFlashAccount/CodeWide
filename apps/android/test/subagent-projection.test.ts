import { describe, expect, it } from "vitest";

import {
  subagentActivityTargetThreadId,
  SubagentListProjection,
  subagentDisplayName,
  subagentsForThread,
} from "../src/data/subagent-projection";
import {
  threadSummaryDescendantKeys,
  threadSummaryKey,
} from "../src/data/thread-summary-projection";
import type { StoredThreadSummary } from "../src/data/thread-summary-types";

function summary(
  id: string,
  parentThreadId: string | null,
  recencyAt: number,
  overrides: Partial<StoredThreadSummary> = {},
): StoredThreadSummary {
  return {
    agentNickname: null,
    agentRole: null,
    archived: false,
    connectionId: "server",
    cwd: "/workspace",
    deleteCommandId: null,
    lastSeenCursor: 0,
    latestActivityCursor: 0,
    name: null,
    parentThreadId,
    pendingRequestCount: 0,
    pinned: false,
    preview: "",
    recencyAt,
    remoteThreadId: id,
    status: { type: "idle" },
    unread: 0,
    updatedAt: recencyAt,
    ...overrides,
  };
}

describe("subagent projection", () => {
  it("keeps subagents out of the root projection and sorts them by recency", () => {
    const projection = new SubagentListProjection();
    const values = [summary("root", null, 4), summary("old", "root", 1), summary("new", "root", 3)];

    expect(projection.project(values).map((row) => row.remoteThreadId)).toEqual(["new", "old"]);
    expect(projection.project(values)).toBe(projection.project(values));
  });

  it("does not freeze an initially empty projection when a live-query array mutates in place", () => {
    const projection = new SubagentListProjection();
    const values = [summary("root", null, 1)];

    expect(projection.project(values)).toEqual([]);
    values.push(summary("spawned", "root", 2));

    expect(projection.project(values).map((row) => row.remoteThreadId)).toEqual(["spawned"]);
  });

  it("includes nested descendants without leaking a sibling tree", () => {
    const values = [
      summary("direct", "root", 2),
      summary("nested", "direct", 4),
      summary("sibling", "other-root", 9),
    ];

    expect(subagentsForThread(values, "root").map((row) => row.remoteThreadId)).toEqual([
      "nested",
      "direct",
    ]);
  });

  it("uses authoritative root membership when ancestry is missing or cyclic", () => {
    const values = [
      summary("orphan", "missing", 4, { subagentRootThreadId: "root" }),
      summary("cycle-a", "cycle-b", 3, { subagentRootThreadId: "root" }),
      summary("cycle-b", "cycle-a", 2, { subagentRootThreadId: "root" }),
      summary("other", "missing", 9, { subagentRootThreadId: "other-root" }),
    ];

    expect(subagentsForThread(values, "root").map((row) => row.remoteThreadId)).toEqual([
      "orphan",
      "cycle-a",
      "cycle-b",
    ]);
    expect(threadSummaryDescendantKeys(values, "root")).toEqual(
      new Set([
        threadSummaryKey("server", "orphan"),
        threadSummaryKey("server", "cycle-a"),
        threadSummaryKey("server", "cycle-b"),
      ]),
    );
  });

  it("walks a reverse-ordered deep tree once and terminates cycles without including the root", () => {
    let parentReads = 0;
    const descendants = Array.from({ length: 128 }, (_, index) => {
      const parent = index === 0 ? "root" : `child-${index - 1}`;
      return {
        ...summary(`child-${index}`, parent, index),
        get parentThreadId() {
          parentReads += 1;
          return parent;
        },
      };
    }).reverse();
    const rows = [
      ...descendants,
      summary("root", "child-127", -1),
      summary("orphan", "missing", 500),
    ];
    parentReads = 0;
    expect(subagentsForThread(rows, "root").map((row) => row.remoteThreadId)).toEqual(
      descendants.map((row) => row.remoteThreadId),
    );
    // The performance contract is one parent read per input row, independent
    // of tree depth; the two uninstrumented rows do not contribute reads.
    expect(parentReads).toBe(descendants.length);
    parentReads = 0;
    expect(threadSummaryDescendantKeys(rows, "root")).toEqual(
      new Set(descendants.map((row) => threadSummaryKey("server", row.remoteThreadId))),
    );
    expect(parentReads).toBe(descendants.length);
  });

  it("uses the app-server nickname as the visible title", () => {
    const value = summary("agent", "root", 1, {
      agentNickname: "frontend_taste",
      agentRole: "frontend",
      name: "Fallback",
    });
    expect(subagentDisplayName(value)).toBe("frontend_taste");
  });

  it("resolves a concrete subagent navigation target without guessing among several receivers", () => {
    expect(
      subagentActivityTargetThreadId({
        agentPath: "/root/child",
        agentThreadId: "child",
        id: "activity",
        kind: "started",
        type: "subAgentActivity",
      }),
    ).toBe("child");
    expect(
      subagentActivityTargetThreadId({
        agentsStates: {},
        id: "spawn",
        model: null,
        prompt: null,
        reasoningEffort: null,
        receiverThreadIds: ["child"],
        senderThreadId: "root",
        status: "completed",
        tool: "spawnAgent",
        type: "collabAgentToolCall",
      }),
    ).toBe("child");
    expect(
      subagentActivityTargetThreadId({
        agentsStates: {},
        id: "wait",
        model: null,
        prompt: null,
        reasoningEffort: null,
        receiverThreadIds: ["first", "second"],
        senderThreadId: "root",
        status: "completed",
        tool: "wait",
        type: "collabAgentToolCall",
      }),
    ).toBeNull();
  });
});

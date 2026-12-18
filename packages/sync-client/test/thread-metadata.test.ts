import type { Thread } from "@codewide/codex-protocol/v0.155.1/v2";
import { describe, expect, it } from "vitest";

import { restoreSubagentParent } from "../src/thread-metadata.js";

describe("restoreSubagentParent", () => {
  it("restores the parent omitted by an unscoped subagent thread/list response", () => {
    const summary = thread({
      parentThreadId: null,
      source: {
        subAgent: {
          thread_spawn: {
            agent_nickname: "Curie",
            agent_path: "/root/audit",
            agent_role: null,
            depth: 1,
            parent_thread_id: "root-thread",
          },
        },
      },
    });

    expect(restoreSubagentParent(summary)).toEqual({ ...summary, parentThreadId: "root-thread" });
  });

  it("does not replace an explicit parent or infer one for non-spawn sources", () => {
    const explicit = thread({
      parentThreadId: "explicit-parent",
      source: {
        subAgent: {
          thread_spawn: {
            agent_nickname: null,
            agent_path: null,
            agent_role: null,
            depth: 1,
            parent_thread_id: "source-parent",
          },
        },
      },
    });
    const review = thread({ parentThreadId: null, source: { subAgent: "review" } });

    expect(restoreSubagentParent(explicit)).toBe(explicit);
    expect(restoreSubagentParent(review)).toBe(review);
  });
});

function thread(overrides: Partial<Thread>): Thread {
  return {
    agentNickname: null,
    agentRole: null,
    canAcceptDirectInput: null,
    cliVersion: "0.155.1",
    createdAt: 1,
    cwd: "/workspace",
    daybreakEnabled: null,
    environments: null,
    ephemeral: false,
    extra: null,
    forkedFromId: null,
    gitInfo: null,
    historyMode: "paginated",
    id: "subagent-thread",
    model: null,
    modelProvider: "openai",
    name: null,
    originator: null,
    parentThreadId: null,
    path: null,
    preview: "",
    projectId: null,
    reasoningEffort: null,
    recencyAt: 1,
    section: null,
    sectionEnteredAt: null,
    sessionId: "subagent-thread",
    source: "appServer",
    status: { type: "notLoaded" },
    threadSource: null,
    turns: [],
    updatedAt: 1,
    ...overrides,
  };
}

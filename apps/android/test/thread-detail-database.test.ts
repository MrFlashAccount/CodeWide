import type { Thread, Turn } from "@codewide/codex-protocol/v0.155.1/v2";
import { describe, expect, it } from "vitest";
import { projectAgentArtifacts } from "../src/rendering/agent-artifacts";

import {
  compactCompletedTurnForStorage,
  authoritativeTimelineRowId,
  materializePendingTimeline,
  materializeThreadDetails,
  materializeThreadTurns,
  mergePendingTimelineOverlays,
  mergePendingTimelineEntry,
  normalizeConversationTurn,
  pendingTimelineRowId,
  planPendingDeliveryProjectionCleanup,
  planQueuedMoveMutation,
  projectAuthoritativeHistoryEpoch,
  projectAuthoritativeTurnOrdinals,
  projectPrependedTurnOrdinals,
  reconcileAuthoritativeThread,
  reconcileAuthoritativeThreadDetailRow,
  reusableTurnOrdinal,
  shouldApplyLiveThreadRow,
  shouldWriteAuthoritativeThreadDetailRow,
  shouldWriteHydratedActivityRow,
  shouldWriteThreadDetailRow,
  type ThreadDetailRow,
} from "../src/data/thread-detail-projection";

const status = { type: "idle" } as const;

function row(overrides: Partial<ThreadDetailRow>): ThreadDetailRow {
  return {
    activityItems: null,
    connectionId: "server",
    historyEpoch: 0,
    id: "row",
    kind: "turn",
    lastOpenedAt: 0,
    ordinal: 0,
    remoteThreadId: "thread",
    remoteTurnId: "turn",
    sealed: true,
    sessionId: null,
    thread: null,
    turn: null,
    turnMetadata: null,
    ...overrides,
  };
}

function turn(): Turn {
  return {
    completedAt: 2,
    id: "turn",
    items: [],
    startedAt: 1,
    status: "completed",
  } as unknown as Turn;
}

describe("thread detail projection", () => {
  it("keeps generated images visible after storing a completed turn without its activity", () => {
    const full: Turn = {
      ...turn(),
      items: [
        {
          id: "image",
          result: "opaque image bytes",
          revisedPrompt: null,
          savedPath: "/tmp/output.png",
          status: "completed",
          type: "imageGeneration",
        },
        {
          delivery: null,
          id: "answer",
          memoryCitation: null,
          phase: "final_answer",
          questions: null,
          text: "Done",
          type: "agentMessage",
        },
      ],
      itemsView: "full",
    };
    const compact = compactCompletedTurnForStorage(full);
    expect(compact.itemsView).toBe("summary");
    expect(compact.items.map((item) => item.type)).toEqual(["agentMessage"]);
    expect(projectAgentArtifacts(compact)).toEqual(projectAgentArtifacts(full));
    expect(projectAgentArtifacts(compact)).toHaveLength(1);
    const persisted = JSON.stringify(compact);
    expect(persisted).not.toContain("opaque image bytes");
    expect(projectAgentArtifacts(JSON.parse(persisted))).toEqual(projectAgentArtifacts(full));
  });
  it("keeps optimistic rows and tombstones atomic over an older SQLite window", () => {
    const stalePending = row({ id: "client", kind: "pending", remoteTurnId: null, sealed: false });
    const optimisticPending = row({ ...stalePending, lastOpenedAt: 2 });
    const otherThread = row({ id: "other", remoteThreadId: "other-thread" });

    expect(
      mergePendingTimelineOverlays(
        [stalePending],
        [{ connectionId: "server", key: "client", row: optimisticPending, threadId: "thread" }],
        "server",
        "thread",
      ),
    ).toEqual([optimisticPending]);
    expect(
      mergePendingTimelineOverlays(
        [stalePending, otherThread],
        [{ connectionId: "server", key: "client", row: null, threadId: "thread" }],
        "server",
        "thread",
      ),
    ).toEqual([otherThread]);
  });

  it("lets an authoritative stable-client-id turn win over a pending overlay", () => {
    const authoritative = row({ id: "client", kind: "turn", ordinal: 7 });
    const optimistic = row({
      id: "client",
      kind: "pending",
      ordinal: 1_000_000,
      remoteTurnId: null,
      sealed: false,
    });

    expect(
      mergePendingTimelineOverlays(
        [authoritative],
        [{ connectionId: "server", key: "client", row: optimistic, threadId: "thread" }],
        "server",
        "thread",
      ),
    ).toEqual([authoritative]);
    expect(reusableTurnOrdinal(optimistic, 0)).toBeNull();
    expect(reusableTurnOrdinal(authoritative, 0)).toBe(7);
  });

  it("extends global ordinals from an overlapping authoritative tail page", () => {
    const existing = [
      row({ ordinal: 0, remoteTurnId: "turn-0" }),
      row({ ordinal: 1, remoteTurnId: "turn-1" }),
      row({ ordinal: 2, remoteTurnId: "turn-2" }),
      row({ ordinal: 3, remoteTurnId: "turn-3" }),
      row({ ordinal: 4, remoteTurnId: "turn-4" }),
      row({ ordinal: 5, remoteTurnId: "turn-5" }),
    ];

    expect(
      Array.from(
        projectAuthoritativeTurnOrdinals(existing, ["turn-4", "turn-5", "turn-6", "turn-7"]),
      ),
    ).toEqual([
      ["turn-4", 4],
      ["turn-5", 5],
      ["turn-6", 6],
      ["turn-7", 7],
    ]);
  });

  it("appends an authoritative tail after the persisted maximum when no turn overlaps", () => {
    const existing = [
      row({ ordinal: 20, remoteTurnId: "old-20" }),
      row({ ordinal: 21, remoteTurnId: "old-21" }),
    ];

    expect(Array.from(projectAuthoritativeTurnOrdinals(existing, ["new-1", "new-2"]))).toEqual([
      ["new-1", 22],
      ["new-2", 23],
    ]);
  });

  it("isolates a disconnected authoritative tail and prepends cursor pages inside its epoch", () => {
    const oldIsland = [
      row({ historyEpoch: 0, id: "meta", kind: "thread", ordinal: -1, remoteTurnId: null }),
      ...Array.from({ length: 6 }, (_, index) =>
        row({
          historyEpoch: 0,
          id: `old-${index}`,
          ordinal: index,
          remoteTurnId: `old-${index}`,
        }),
      ),
    ];
    const tailIds = Array.from({ length: 6 }, (_, index) => `new-${index + 15}`);
    const nextEpoch = projectAuthoritativeHistoryEpoch(oldIsland, tailIds);
    expect(nextEpoch).toBe(1);

    const tailOrdinals = projectAuthoritativeTurnOrdinals([], tailIds);
    const withTail = [
      ...oldIsland,
      ...tailIds.map((turnId) =>
        row({
          id: turnId,
          remoteTurnId: turnId,
          historyEpoch: nextEpoch,
          ordinal: tailOrdinals.get(turnId),
        }),
      ),
    ];
    const firstOlderIds = Array.from({ length: 12 }, (_, index) => `new-${index + 3}`);
    const firstOlderOrdinals = projectPrependedTurnOrdinals(withTail, nextEpoch, firstOlderIds);
    expect(firstOlderIds.map((turnId) => firstOlderOrdinals.get(turnId))).toEqual(
      Array.from({ length: 12 }, (_, index) => index - 12),
    );

    const withFirstOlder = [
      ...withTail,
      ...firstOlderIds.map((turnId) =>
        row({
          id: turnId,
          remoteTurnId: turnId,
          historyEpoch: nextEpoch,
          ordinal: firstOlderOrdinals.get(turnId),
        }),
      ),
    ];
    const secondOlderIds = [
      ...Array.from({ length: 6 }, (_, index) => `old-${index}`),
      "new-0",
      "new-1",
      "new-2",
    ];
    const secondOlderOrdinals = projectPrependedTurnOrdinals(
      withFirstOlder,
      nextEpoch,
      secondOlderIds,
    );
    expect(secondOlderIds.map((turnId) => secondOlderOrdinals.get(turnId))).toEqual(
      Array.from({ length: 9 }, (_, index) => index - 21),
    );

    const migratedRows = new Map<string, ThreadDetailRow>();
    for (const candidate of [...withTail, ...withFirstOlder]) {
      if (candidate.remoteTurnId !== null) {
        migratedRows.set(candidate.remoteTurnId, candidate);
      }
    }
    for (const turnId of secondOlderIds) {
      migratedRows.set(
        turnId,
        row({
          id: turnId,
          remoteTurnId: turnId,
          historyEpoch: nextEpoch,
          ordinal: secondOlderOrdinals.get(turnId),
        }),
      );
    }
    expect(
      [...migratedRows.values()]
        .filter((candidate) => candidate.historyEpoch === nextEpoch)
        .sort((left, right) => left.ordinal - right.ordinal)
        .map((candidate) => candidate.remoteTurnId),
    ).toEqual([...secondOlderIds, ...firstOlderIds, ...tailIds]);
  });

  it("starts a new epoch when a lone live overlap would collide with older ordinals", () => {
    const existing = [
      row({ historyEpoch: 4, id: "meta", kind: "thread", ordinal: -1, remoteTurnId: null }),
      row({ historyEpoch: 4, ordinal: 0, remoteTurnId: "old-0" }),
      row({ historyEpoch: 4, ordinal: 1, remoteTurnId: "old-1" }),
      row({ historyEpoch: 4, ordinal: 2, remoteTurnId: "live-edge" }),
    ];

    expect(projectAuthoritativeHistoryEpoch(existing, ["missed-0", "missed-1", "live-edge"])).toBe(
      5,
    );
  });

  it("never rewrites a sealed ordinal in the same history epoch", () => {
    const content = turn();
    const previous = row({ ordinal: 0, sealed: true, turn: content });
    const next = row({ ordinal: 6, sealed: true, turn: content });

    expect(reconcileAuthoritativeThreadDetailRow(previous, next)).toBe(previous);
    expect(shouldWriteAuthoritativeThreadDetailRow(previous, next)).toBe(false);
  });

  it("does not let a late native receipt regress App Server acceptance", () => {
    const acceptedByAppServer = {
      attachments: [],
      attempts: 1,
      commandId: "command",
      createdAt: 10,
      lastError: null,
      method: "turn/steer" as const,
      order: 10,
      presentation: "delivery" as const,
      state: "appServerAccepted" as const,
      text: "already sent",
      updatedAt: 20,
    };

    expect(
      mergePendingTimelineEntry(acceptedByAppServer, {
        ...acceptedByAppServer,
        state: "companionAccepted",
        updatedAt: 21,
      }),
    ).toMatchObject({ state: "appServerAccepted", updatedAt: 20 });
  });

  it("advances Companion acceptance across Android and host clock skew", () => {
    const acceptedByCompanion = {
      attachments: [],
      attempts: 1,
      commandId: "command",
      createdAt: 10,
      lastError: null,
      method: "turn/steer" as const,
      order: 10,
      presentation: "delivery" as const,
      state: "companionAccepted" as const,
      text: "already sent",
      updatedAt: 21,
    };

    expect(
      mergePendingTimelineEntry(acceptedByCompanion, {
        ...acceptedByCompanion,
        state: "appServerAccepted",
        updatedAt: 5,
      }),
    ).toMatchObject({ state: "appServerAccepted", updatedAt: 5 });
  });

  it("still lets an explicit retry leave a failed state", () => {
    const failed = {
      attachments: [],
      attempts: 1,
      commandId: "command",
      createdAt: 10,
      lastError: "offline",
      method: "turn/steer" as const,
      order: 10,
      presentation: "delivery" as const,
      state: "failed" as const,
      text: "retry me",
      updatedAt: 20,
    };

    expect(
      mergePendingTimelineEntry(failed, {
        ...failed,
        attempts: 2,
        lastError: null,
        state: "sending",
        updatedAt: 21,
      }).state,
    ).toBe("sending");
  });

  it("plans a queue move as one atomic two-row mutation", () => {
    const pending = (commandId: string, order: number) =>
      row({
        id: commandId,
        kind: "pending",
        pending: {
          attachments: [],
          attempts: 0,
          commandId,
          createdAt: order,
          lastError: null,
          method: "turn/start",
          order,
          presentation: "queue",
          state: "queued",
          text: commandId,
          updatedAt: order,
        },
        remoteTurnId: null,
        sealed: false,
      });
    const mutation = planQueuedMoveMutation(
      [pending("a", 1), pending("b", 2), pending("c", 3)],
      "b",
      -1,
      10,
    );
    expect(
      mutation?.upserts.map((entry) => [entry.pending?.commandId, entry.pending?.order]),
    ).toEqual([
      ["b", 1],
      ["a", 2],
    ]);
    expect(mutation?.beforeCommandId).toBe("a");
    expect(mutation?.deletes).toEqual([]);
  });

  it("uses one stable row identity from optimistic send through authoritative turn", () => {
    const commandId = "android-command-42";
    const authoritative = {
      ...turn(),
      id: "remote-turn-9",
      items: [
        {
          clientId: commandId,
          content: [{ text: "hello", text_elements: [], type: "text" }],
          id: "user-9",
          type: "userMessage",
        },
      ],
    } as Turn;
    expect(authoritativeTimelineRowId("server", "thread", authoritative)).toBe(
      pendingTimelineRowId("server", "thread", commandId),
    );
  });

  it("normalizes a metadata-only turn inside the Conversation projection", () => {
    const incomplete = {
      ...turn(),
      id: "metadata-only",
      items: undefined,
      itemsView: undefined,
    } as unknown as Turn;

    const normalized = normalizeConversationTurn(incomplete);

    expect(normalized).toMatchObject({ id: "metadata-only", items: [], itemsView: "notLoaded" });
    expect(authoritativeTimelineRowId("server", "thread", incomplete)).toBe(
      "server\u0000thread\u0000turn\u0000metadata-only",
    );
  });

  it("projects pending delivery and queue entries from the thread collection only", () => {
    const delivery = {
      attachments: [],
      attempts: 1,
      commandId: "delivery",
      createdAt: 20,
      lastError: null,
      method: "turn/start" as const,
      order: 20,
      presentation: "delivery" as const,
      state: "accepted" as const,
      text: "send now",
      updatedAt: 21,
    };
    const queued = {
      ...delivery,
      commandId: "queue",
      createdAt: 10,
      order: 1,
      presentation: "queue" as const,
      text: "later",
    };
    expect(
      materializePendingTimeline([
        row({
          id: "delivery",
          kind: "pending",
          pending: delivery,
          remoteTurnId: null,
          sealed: false,
        }),
        row({ id: "queue", kind: "pending", pending: queued, remoteTurnId: null, sealed: false }),
        row({ id: "turn", kind: "turn", pending: null, turn: turn() }),
      ]),
    ).toEqual([queued, delivery]);
  });

  it("drops the local entry structurally when the same row becomes authoritative", () => {
    const id = pendingTimelineRowId("server", "thread", "command");
    const authoritative = row({
      id,
      kind: "turn",
      pending: null,
      remoteTurnId: "remote",
      turn: { ...turn(), id: "remote" },
    });
    expect(materializePendingTimeline([authoritative])).toEqual([]);
    expect(materializeThreadTurns([authoritative]).map((entry) => entry.id)).toEqual(["remote"]);
  });

  it("removes only direct deliveries with a canonical replacement", () => {
    const pending = (commandId: string, presentation: "delivery" | "queue") =>
      row({
        id: commandId,
        kind: "pending",
        pending: {
          attachments: [],
          attempts: 1,
          commandId,
          createdAt: 1,
          lastError: null,
          method: "turn/start",
          order: 1,
          presentation,
          state: "delivered",
          text: commandId,
          updatedAt: 2,
        },
        remoteTurnId: null,
        sealed: false,
      });

    expect(
      planPendingDeliveryProjectionCleanup(
        [
          pending("still-native", "delivery"),
          pending("retired", "delivery"),
          pending("absent-from-ledger", "delivery"),
          pending("queued", "queue"),
          row({
            turn: {
              ...turn(),
              items: [
                {
                  clientId: "retired",
                  content: [{ text: "retired", text_elements: [], type: "text" }],
                  id: "user",
                  type: "userMessage",
                },
              ],
            },
          }),
        ],
        new Set(["still-native"]),
      ),
    ).toEqual({
      deletes: ["retired"],
      upserts: [],
    });
  });

  it("does not treat an absent native receipt as a canonical replacement", () => {
    const commandId = "retired";
    const pending = row({
      id: "stale-pending-row",
      kind: "pending",
      pending: {
        attachments: [],
        attempts: 1,
        commandId,
        createdAt: 1,
        lastError: null,
        method: "turn/start",
        order: 1,
        presentation: "delivery",
        state: "delivered",
        text: "hello",
        updatedAt: 2,
      },
      remoteTurnId: null,
      sealed: false,
    });
    expect(planPendingDeliveryProjectionCleanup([pending], new Set())).toEqual({
      deletes: [],
      upserts: [],
    });
  });

  it("compacts completed activity without losing its collapsed index or chat boundary", () => {
    const user = {
      content: [{ text: "run", type: "text" }],
      id: "user",
      type: "userMessage",
    } as Turn["items"][number];
    const tool = {
      command: "pnpm test",
      id: "tool",
      status: "completed",
      type: "commandExecution",
    } as Turn["items"][number];
    const intermediate = {
      id: "intermediate",
      text: "working",
      type: "agentMessage",
    } as Turn["items"][number];
    const reasoning = {
      id: "reasoning",
      summary: ["checking"],
      type: "reasoning",
    } as Turn["items"][number];
    const final = { id: "final", text: "done", type: "agentMessage" } as Turn["items"][number];
    const compacted = compactCompletedTurnForStorage({
      ...turn(),
      codewide: { activity: { count: 17, kinds: ["commandExecution"] } },
      items: [user, tool, intermediate, reasoning, final],
      itemsView: "full",
    } as Turn);

    expect(compacted.itemsView).toBe("summary");
    expect(compacted.items.map((item) => item.id)).toEqual(["user", "final"]);
    expect(
      (compacted as Turn & { codewide?: { activity?: { count: number; kinds: string[] } } })
        .codewide?.activity,
    ).toEqual({
      count: 17,
      kinds: ["commandExecution"],
    });
  });

  it("does not let an empty terminal placeholder replace streamed agent text", () => {
    const user = {
      content: [{ text: "run", type: "text" }],
      id: "user",
      type: "userMessage",
    } as Turn["items"][number];
    const streamed = {
      id: "streamed",
      phase: "commentary",
      text: "Visible streamed answer",
      type: "agentMessage",
    } as Turn["items"][number];
    const emptyTerminal = {
      id: "terminal",
      phase: "final_answer",
      text: "",
      type: "agentMessage",
    } as Turn["items"][number];

    const compacted = compactCompletedTurnForStorage({
      ...turn(),
      items: [user, streamed, emptyTerminal],
      itemsView: "full",
    });

    expect(compacted.items.map((item) => item.id)).toEqual(["user", "streamed"]);
  });

  it("keeps command output footprint when completed activity is compacted", () => {
    const user = {
      content: [{ text: "run", type: "text" }],
      id: "user",
      type: "userMessage",
    } as Turn["items"][number];
    const tool = {
      codewideOutputFootprint: {
        basis: "approxBytesPerToken",
        bytes: 4000,
        estimatedTokens: 1000,
        version: 1,
      },
      command: "pnpm test",
      id: "tool",
      status: "completed",
      type: "commandExecution",
    } as unknown as Turn["items"][number];
    const final = { id: "final", text: "done", type: "agentMessage" } as Turn["items"][number];

    const compacted = compactCompletedTurnForStorage({
      ...turn(),
      codewide: {
        activity: {
          count: 1,
          kinds: ["commandExecution"],
          outputFootprint: {
            basis: "approxBytesPerToken",
            bytes: 8000,
            estimatedTokens: 2000,
            version: 1,
          },
        },
      },
      items: [user, tool, final],
      itemsView: "full",
    } as Turn);

    expect(
      (compacted as Turn & { codewide?: { activity?: { outputFootprint?: unknown } } }).codewide
        ?.activity?.outputFootprint,
    ).toEqual({
      basis: "approxBytesPerToken",
      bytes: 8000,
      estimatedTokens: 2000,
      version: 1,
    });
  });

  it("never rewrites sealed content from a late live event", () => {
    const previous = row({ sealed: true, turn: turn() });
    expect(
      shouldApplyLiveThreadRow(
        previous,
        row({
          sealed: true,
          turn: { ...turn(), items: [{ text: "late", type: "agentMessage" }] } as Turn,
        }),
      ),
    ).toBe(false);
  });

  it("replaces a mutable turn once and seals the authoritative result", () => {
    const mutable = row({
      sealed: false,
      turn: { ...turn(), completedAt: null, durationMs: null, status: "inProgress" },
    });
    const authoritative = row({ sealed: true, turn: turn() });

    const reconciled = reconcileAuthoritativeThreadDetailRow(mutable, authoritative);

    expect(reconciled).toBe(authoritative);
    expect(reconciled.sealed).toBe(true);
    expect(shouldWriteAuthoritativeThreadDetailRow(mutable, reconciled)).toBe(true);
  });

  it("keeps sealed history and hydrated activity immutable across authoritative refreshes", () => {
    expect(
      shouldWriteThreadDetailRow(
        row({ sealed: true, turn: turn() }),
        row({ sealed: true, turn: { ...turn(), durationMs: 99 } }),
      ),
    ).toBe(false);
    expect(
      shouldWriteThreadDetailRow(
        row({ activityItems: [{ text: "cached", type: "agentMessage" }], kind: "activity" }),
        row({ activityItems: [{ text: "replacement", type: "agentMessage" }], kind: "activity" }),
      ),
    ).toBe(false);
  });

  it("replaces a stale private asset during explicit activity recovery", () => {
    const staleId = "a".repeat(64);
    const freshId = "b".repeat(64);
    const activity = (assetId: string) =>
      row({
        activityItems: [
          {
            codewideAsset: { byteLength: 100, contentType: "image/png", id: assetId, version: 1 },
            id: "image",
            type: "image",
          },
        ] as unknown as Turn["items"],
        kind: "activity",
      });

    expect(shouldWriteThreadDetailRow(activity(staleId), activity(freshId))).toBe(false);
    expect(shouldWriteHydratedActivityRow(activity(staleId), activity(freshId))).toBe(true);
    expect(shouldWriteHydratedActivityRow(activity(freshId), activity(freshId))).toBe(false);
  });

  it("does not repair missing content after a turn is sealed", () => {
    const agent = { id: "agent", text: "answer", type: "agentMessage" } as Turn["items"][number];
    const user = {
      clientId: "client",
      content: [],
      id: "user",
      type: "userMessage",
    } as Turn["items"][number];
    const previous = row({ sealed: true, turn: { ...turn(), items: [agent] } });
    const complete = row({
      sealed: true,
      turn: { ...turn(), items: [user, agent], itemsView: "summary" },
    });

    expect(shouldApplyLiveThreadRow(previous, complete)).toBe(false);
    expect(reconcileAuthoritativeThreadDetailRow(previous, complete)).toBe(previous);
    expect(shouldWriteAuthoritativeThreadDetailRow(previous, complete)).toBe(false);
    expect(shouldWriteAuthoritativeThreadDetailRow(complete, complete)).toBe(false);
  });

  it("does not replace a sealed agent boundary", () => {
    const user = {
      clientId: "client",
      content: [],
      id: "user",
      type: "userMessage",
    } as Turn["items"][number];
    const intermediate = {
      id: "progress",
      text: "Working…",
      type: "agentMessage",
    } as Turn["items"][number];
    const final = { id: "final", text: "Done", type: "agentMessage" } as Turn["items"][number];
    const previous = row({
      sealed: true,
      turn: { ...turn(), items: [user, intermediate], itemsView: "summary" },
    });
    const authoritative = row({
      sealed: true,
      turn: { ...turn(), items: [user, final], itemsView: "summary" },
    });

    const reconciled = reconcileAuthoritativeThreadDetailRow(previous, authoritative);
    expect(reconciled).toBe(previous);
    expect(reconciled.turn?.items.map((item) => item.id)).toEqual(["user", "progress"]);
    expect(shouldWriteAuthoritativeThreadDetailRow(previous, reconciled)).toBe(false);
  });

  it("does not mutate sealed same-id streamed commentary", () => {
    const user = {
      clientId: "client",
      content: [],
      id: "user",
      type: "userMessage",
    } as Turn["items"][number];
    const partial = {
      id: "agent",
      phase: "commentary",
      text: "Almost",
      type: "agentMessage",
    } as Turn["items"][number];
    const final = {
      id: "agent",
      phase: "final_answer",
      text: "Almost done",
      type: "agentMessage",
    } as Turn["items"][number];
    const previous = row({
      sealed: true,
      turn: { ...turn(), items: [user, partial], itemsView: "summary" },
    });
    const authoritative = row({
      sealed: true,
      turn: { ...turn(), items: [user, final], itemsView: "summary" },
    });

    const reconciled = reconcileAuthoritativeThreadDetailRow(previous, authoritative);
    expect(reconciled).toBe(previous);
    expect(reconciled.turn?.items).toEqual([user, partial]);
    expect(shouldWriteAuthoritativeThreadDetailRow(previous, reconciled)).toBe(false);
  });

  it("leaves a full sealed boundary immutable", () => {
    const user = {
      clientId: "client",
      content: [],
      id: "user",
      type: "userMessage",
    } as Turn["items"][number];
    const tool = { command: "test", id: "tool", type: "commandExecution" } as Turn["items"][number];
    const intermediate = {
      id: "progress",
      text: "Working…",
      type: "agentMessage",
    } as Turn["items"][number];
    const final = { id: "final", text: "Done", type: "agentMessage" } as Turn["items"][number];
    const previous = row({
      sealed: true,
      turn: { ...turn(), items: [user, tool, intermediate], itemsView: "full" },
    });
    const authoritative = row({
      sealed: true,
      turn: { ...turn(), items: [user, final], itemsView: "summary" },
    });

    const reconciled = reconcileAuthoritativeThreadDetailRow(previous, authoritative);
    expect(reconciled).toBe(previous);
    expect(reconciled.turn?.items.map((item) => item.id)).toEqual(["user", "tool", "progress"]);
    expect(reconciled.turn?.itemsView).toBe("full");
  });

  it("does not reconcile rotated ids after the row is sealed", () => {
    const cachedUser = {
      clientId: "command",
      content: [{ text: "Run", text_elements: [], type: "text" }],
      id: "live-user",
      type: "userMessage",
    } as Turn["items"][number];
    const cachedAgent = {
      id: "live-agent",
      phase: "final_answer",
      text: "Done",
      type: "agentMessage",
    } as Turn["items"][number];
    const historyUser = {
      clientId: null,
      content: [{ text: "Run", text_elements: [], type: "text" }],
      id: "history-user",
      type: "userMessage",
    } as Turn["items"][number];
    const historyAgent = {
      id: "history-agent",
      phase: "final_answer",
      text: "Done",
      type: "agentMessage",
    } as Turn["items"][number];
    const previous = row({
      sealed: true,
      turn: { ...turn(), items: [cachedUser, cachedAgent], itemsView: "summary" },
    });
    const authoritative = row({
      sealed: true,
      turn: { ...turn(), items: [historyUser, historyAgent], itemsView: "summary" },
    });

    const reconciled = reconcileAuthoritativeThreadDetailRow(previous, authoritative);

    expect(reconciled.turn?.items).toHaveLength(2);
    expect(reconciled).toBe(previous);
    expect(reconciled.turn?.items[0]).toMatchObject({ clientId: "command", id: "live-user" });
    expect(reconciled.turn?.items[1]).toMatchObject({ id: "live-agent", text: "Done" });
  });

  it("does not rewrite an already sealed persisted summary", () => {
    const user = {
      clientId: "command",
      content: [{ text: "Run", text_elements: [], type: "text" }],
      id: "user",
      type: "userMessage",
    } as Turn["items"][number];
    const duplicateUser = {
      ...user,
      clientId: null,
      id: "duplicate-user",
    } as Turn["items"][number];
    const final = {
      id: "final",
      phase: "final_answer",
      text: "Done",
      type: "agentMessage",
    } as Turn["items"][number];
    const duplicateFinal = { ...final, id: "duplicate-final" };
    const previous = row({
      sealed: true,
      turn: {
        ...turn(),
        items: [user, duplicateUser, duplicateFinal, final],
        itemsView: "summary",
      },
    });
    const authoritative = row({
      sealed: true,
      turn: { ...turn(), items: [user, final], itemsView: "summary" },
    });

    expect(shouldWriteAuthoritativeThreadDetailRow(previous, authoritative)).toBe(false);
    expect(reconcileAuthoritativeThreadDetailRow(previous, authoritative)).toBe(previous);
  });

  it("never erases a persisted final answer when a later summary is incomplete", () => {
    const user = {
      clientId: "command",
      content: [],
      id: "user",
      type: "userMessage",
    } as Turn["items"][number];
    const final = {
      id: "final",
      phase: "final_answer",
      text: "Done",
      type: "agentMessage",
    } as Turn["items"][number];
    const previous = row({
      sealed: true,
      turn: { ...turn(), items: [user, final], itemsView: "summary" },
    });
    const incomplete = row({
      sealed: true,
      turn: { ...turn(), items: [user], itemsView: "summary" },
    });

    const reconciled = reconcileAuthoritativeThreadDetailRow(previous, incomplete);
    expect(reconciled.turn?.items).toEqual([user, final]);
    expect(shouldWriteAuthoritativeThreadDetailRow(previous, reconciled)).toBe(false);
  });

  it("materializes one turn for repeated delivery of the same client command", () => {
    const prompt = (id: string) =>
      ({
        clientId: "android-command",
        content: [{ text: "Run", text_elements: [], type: "text" }],
        id: `${id}-user`,
        type: "userMessage",
      }) as Turn["items"][number];
    const rows = [
      row({
        id: "original-row",
        ordinal: 1,
        remoteTurnId: "original",
        turn: { ...turn(), id: "original", items: [prompt("original")], itemsView: "summary" },
      }),
      row({
        id: "retry-row",
        ordinal: 2,
        remoteTurnId: "retry",
        turn: { ...turn(), id: "retry", items: [prompt("retry")], itemsView: "summary" },
      }),
    ];

    expect(materializeThreadTurns(rows).map(({ id }) => id)).toEqual(["original"]);
  });

  it("keeps sealed lifecycle and message content immutable", () => {
    const previousTurn = {
      ...turn(),
      durationMs: 10,
      items: [{ id: "agent", text: "kept", type: "agentMessage" }],
    } as Turn;
    const incomingTurn = {
      ...previousTurn,
      durationMs: 99,
      items: [{ id: "agent", text: "stale copy", type: "agentMessage" }],
    } as Turn;
    const previous = row({ sealed: true, turn: previousTurn });
    const reconciled = reconcileAuthoritativeThreadDetailRow(
      previous,
      row({ sealed: true, turn: incomingTurn }),
    );

    expect(reconciled).toBe(previous);
    expect(reconciled.turn?.durationMs).toBe(10);
    expect(reconciled.turn?.items).toBe(previousTurn.items);
    expect(shouldWriteAuthoritativeThreadDetailRow(previous, reconciled)).toBe(false);
  });

  it("never reopens a terminal turn from a stale authoritative response", () => {
    const previous = row({ sealed: true, turn: turn() });
    const stale = row({
      sealed: false,
      turn: { ...turn(), completedAt: null, durationMs: null, status: "inProgress" },
    });
    const reconciled = reconcileAuthoritativeThreadDetailRow(previous, stale);

    expect(reconciled.sealed).toBe(true);
    expect(reconciled.turn?.status).toBe("completed");
    expect(shouldWriteAuthoritativeThreadDetailRow(previous, reconciled)).toBe(false);
  });

  it("drops an abandoned mutable head unless an event arrived during the refresh", () => {
    const active = {
      ...turn(),
      completedAt: null,
      durationMs: null,
      id: "active",
      status: "inProgress",
    } as Turn;
    const incoming = { id: "thread", turns: [] } as unknown as Thread;
    const current = { id: "thread", turns: [active] } as unknown as Thread;

    expect(reconcileAuthoritativeThread(incoming, current, false).turns).toEqual([]);
    expect(reconcileAuthoritativeThread(incoming, current, true).turns).toEqual([active]);
  });

  it("keeps small late metadata reactive after content is sealed", () => {
    const previous = row({ kind: "turnMeta", sealed: false });
    expect(
      shouldApplyLiveThreadRow(
        previous,
        row({ kind: "turnMeta", turnMetadata: { diff: "late diff" } }),
      ),
    ).toBe(true);
  });

  it("materializes immutable content, mutable metadata, and separately hydrated activity", () => {
    const thread = {
      cwd: "/repo",
      ephemeral: false,
      id: "thread",
      name: "Thread",
      preview: "preview",
      status,
      turns: [],
      updatedAt: 2,
    } as unknown as Thread;
    const rows = [
      row({ id: "meta", kind: "thread", remoteTurnId: null, sessionId: "current", thread }),
      row({ id: "content", ordinal: 4, turn: turn() }),
      row({ id: "metadata", kind: "turnMeta", ordinal: 4, turnMetadata: { diff: "final diff" } }),
      row({
        activityItems: [{ text: "full answer", type: "agentMessage" }],
        id: "activity",
        kind: "activity",
        ordinal: 0,
      }),
    ];

    const snapshot = materializeThreadDetails(rows, "current")[0];

    expect(snapshot?.fresh).toBe(true);
    expect(snapshot?.thread.turns[0]?.itemsView).toBe("full");
    expect(snapshot?.thread.turns[0]?.items).toEqual([
      { text: "full answer", type: "agentMessage" },
    ]);
    expect(
      (snapshot?.thread.turns[0] as Turn & { codewide?: { diff?: string } }).codewide?.diff,
    ).toBe("final diff");
  });

  it("does not let an incomplete activity overlay hide the summary user prompt", () => {
    const thread = {
      cwd: "/repo",
      ephemeral: false,
      id: "thread",
      name: "Thread",
      preview: "preview",
      status,
      turns: [],
      updatedAt: 2,
    } as unknown as Thread;
    const user = {
      clientId: "client",
      content: [],
      id: "user",
      type: "userMessage",
    } as Turn["items"][number];
    const agent = { id: "agent", text: "answer", type: "agentMessage" } as Turn["items"][number];
    const rows = [
      row({ id: "meta", kind: "thread", remoteTurnId: null, sessionId: "current", thread }),
      row({ id: "content", turn: { ...turn(), items: [user, agent], itemsView: "summary" } }),
      row({ activityItems: [agent], id: "activity", kind: "activity" }),
    ];

    expect(
      materializeThreadDetails(rows, "current")[0]?.thread.turns[0]?.items.map((item) => item.type),
    ).toEqual(["userMessage", "agentMessage"]);
  });

  it("does not duplicate chat boundaries when hydrated activity uses different item ids", () => {
    const thread = {
      cwd: "/repo",
      ephemeral: false,
      id: "thread",
      name: "Thread",
      preview: "preview",
      status,
      turns: [],
      updatedAt: 2,
    } as unknown as Thread;
    const summaryUser = {
      clientId: "command",
      content: [{ text: "Run", text_elements: [], type: "text" }],
      id: "summary-user",
      type: "userMessage",
    } as Turn["items"][number];
    const summaryAgent = {
      id: "summary-agent",
      phase: "final_answer",
      text: "Done",
      type: "agentMessage",
    } as Turn["items"][number];
    const activityUser = {
      clientId: null,
      content: [{ text: "Run", text_elements: [], type: "text" }],
      id: "activity-user",
      type: "userMessage",
    } as Turn["items"][number];
    const activityAgent = {
      id: "activity-agent",
      phase: "final_answer",
      text: "Done",
      type: "agentMessage",
    } as Turn["items"][number];
    const rows = [
      row({ id: "meta", kind: "thread", remoteTurnId: null, sessionId: "current", thread }),
      row({
        id: "content",
        turn: { ...turn(), items: [summaryUser, summaryAgent], itemsView: "summary" },
      }),
      row({ activityItems: [activityUser, activityAgent], id: "activity", kind: "activity" }),
    ];

    const items = materializeThreadDetails(rows, "current")[0]?.thread.turns[0]?.items;

    expect(items).toHaveLength(2);
    expect(items?.[0]).toMatchObject({ clientId: "command", id: "summary-user" });
    expect(items?.[1]).toMatchObject({ id: "summary-agent", text: "Done" });
  });

  it("orders retained history by immutable server time when page ordinals overlap", () => {
    const thread = {
      cwd: "/repo",
      ephemeral: false,
      id: "thread",
      name: "Thread",
      preview: "preview",
      status,
      turns: [],
      updatedAt: 3,
    } as unknown as Thread;
    const older = { ...turn(), id: "older", startedAt: 1 };
    const newer = { ...turn(), id: "newer", startedAt: 2 };
    const rows = [
      row({ id: "meta", kind: "thread", remoteTurnId: null, sessionId: "current", thread }),
      row({ id: "newer-row", ordinal: 0, remoteTurnId: "newer", turn: newer }),
      row({ id: "older-row", ordinal: 0, remoteTurnId: "older", turn: older }),
    ];

    expect(
      materializeThreadDetails(rows, "current")[0]?.thread.turns.map((entry) => entry.id),
    ).toEqual(["older", "newer"]);
  });

  it("preserves static turn identity when only another turn changes", () => {
    const thread = {
      cwd: "/repo",
      ephemeral: false,
      id: "thread",
      name: "Thread",
      preview: "preview",
      status,
      turns: [],
      updatedAt: 3,
    } as unknown as Thread;
    const completed = { ...turn(), id: "completed" };
    const active = { ...turn(), id: "active", status: "inProgress" } as Turn;
    const rows = [
      row({ id: "meta", kind: "thread", remoteTurnId: null, sessionId: "current", thread }),
      row({ id: "completed-row", ordinal: 0, remoteTurnId: "completed", turn: completed }),
      row({ id: "active-row", ordinal: 1, remoteTurnId: "active", sealed: false, turn: active }),
    ];

    const first = materializeThreadDetails(rows, "current")[0]!.thread.turns;
    const second = materializeThreadDetails(
      [
        rows[0]!,
        rows[1]!,
        row({
          id: "active-row",
          ordinal: 1,
          remoteTurnId: "active",
          sealed: false,
          turn: { ...active, items: [{ text: "delta", type: "agentMessage" }] } as Turn,
        }),
      ],
      "current",
    )[0]!.thread.turns;

    expect(second[0]).toBe(first[0]);
    expect(second[1]).not.toBe(first[1]);
  });

  it("materializes a sealed history partition independently from the live head", () => {
    const sealed = { ...turn(), id: "sealed" };
    const active = { ...turn(), id: "active", status: "inProgress" } as Turn;
    const sealedRows = [
      row({ id: "sealed-content", ordinal: 0, remoteTurnId: "sealed", sealed: true, turn: sealed }),
      row({
        id: "sealed-meta",
        kind: "turnMeta",
        ordinal: 0,
        remoteTurnId: "sealed",
        sealed: true,
        turnMetadata: { diff: "stable" },
      }),
    ];

    const first = materializeThreadTurns(sealedRows);
    const second = materializeThreadTurns(sealedRows);
    const live = materializeThreadTurns([
      row({
        id: "active-content",
        ordinal: 1,
        remoteTurnId: "active",
        sealed: false,
        turn: active,
      }),
    ]);

    expect(first[0]).toBe(second[0]);
    expect(first.map((entry) => entry.id)).toEqual(["sealed"]);
    expect(live.map((entry) => entry.id)).toEqual(["active"]);
  });

  it("reuses a materialized turn while activity and metadata overlays are unchanged", () => {
    const thread = {
      cwd: "/repo",
      ephemeral: false,
      id: "thread",
      name: "Thread",
      preview: "preview",
      status,
      turns: [],
      updatedAt: 3,
    } as unknown as Thread;
    const content = turn();
    const metadata = { diff: "stable diff" };
    const activity = [{ text: "full answer", type: "agentMessage" }] as Turn["items"];
    const rows = [
      row({ id: "meta", kind: "thread", remoteTurnId: null, sessionId: "current", thread }),
      row({ id: "content", turn: content }),
      row({ id: "metadata", kind: "turnMeta", turnMetadata: metadata }),
      row({ activityItems: activity, id: "activity", kind: "activity" }),
    ];

    const first = materializeThreadDetails(rows, "current")[0]!.thread.turns[0];
    const second = materializeThreadDetails([...rows], "current")[0]!.thread.turns[0];

    expect(second).toBe(first);
  });
});

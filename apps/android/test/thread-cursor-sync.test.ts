import type { Turn } from "@codewide/codex-protocol/v0.155.1/v2";
import { describe, expect, it } from "vitest";
import {
  preserveProjectedTurnMetadata,
  projectedThreadExecutionSettings,
  projectedTurnMetadata,
  seedThreadExecutionSettings,
} from "@codewide/sync-client";

import {
  ThreadSyncCatchUp,
  ThreadSyncLane,
  assertThreadSyncReachedHead,
  hydrateThreadSyncActiveText,
  latestSealedTurnId,
  materializeThreadSync,
  parseThreadSyncResponse,
} from "../src/data/thread-cursor-sync";

describe("thread cursor sync", () => {
  it("accepts the deployed v3 history contract without inventing Fast settings", () => {
    const response = parseThreadSyncResponse({
      readModelVersion: 3,
      throughCursor: 17,
      thread: thread([]),
      activeTurn: null,
      history: {
        hasMore: false,
        headTurnId: "received",
        kind: "reset",
        olderCursor: null,
        turns: [turn("received")],
      },
    });
    const result = materializeThreadSync(null, response, null);
    expect(result.thread.turns.map(({ id }) => id)).toEqual(["received"]);
    expect(projectedThreadExecutionSettings(result.thread)).toBeNull();
  });

  it("preserves reset and its cursor through subsequent catch-up pages", () => {
    const catchUp = new ThreadSyncCatchUp(thread([turn("obsolete")]), "old-cursor", "old-source");
    catchUp.accept({
      readModelVersion: 4,
      executionSettings: null,
      throughCursor: 1,
      thread: thread([]),
      activeTurn: null,
      history: {
        hasMore: true,
        headTurnId: "b",
        kind: "reset",
        olderCursor: "new-cursor",
        sourceWitness: "new-source",
        turns: [turn("a")],
      },
    });
    const result = catchUp.accept({
      readModelVersion: 4,
      executionSettings: null,
      throughCursor: 2,
      thread: thread([]),
      activeTurn: null,
      history: {
        hasMore: false,
        headTurnId: "b",
        kind: "delta",
        olderCursor: null,
        sourceWitness: "new-checkpoint",
        turns: [turn("b")],
      },
    });
    expect(catchUp.mode).toBe("reset");
    expect(catchUp.sourceWitness).toBe("new-checkpoint");
    expect(result.historyCursor).toBe("new-cursor");
    expect(result.thread.turns.map(({ id }) => id)).toEqual(["a", "b"]);
  });

  it("does not preserve text from an invalidated source during reset", () => {
    const prior = turn("live", "inProgress");
    prior.items = [
      {
        delivery: null,
        id: "answer",
        memoryCitation: null,
        phase: null,
        questions: null,
        text: "new obsolete suffix",
        type: "agentMessage",
      },
    ];
    const next = turn("live", "inProgress");
    next.items = [
      {
        delivery: null,
        id: "answer",
        memoryCitation: null,
        phase: null,
        questions: null,
        text: "new",
        type: "agentMessage",
      },
    ];
    next.itemsView = "summary";
    const result = materializeThreadSync(
      thread([prior]),
      {
        readModelVersion: 4,
        executionSettings: null,
        throughCursor: 2,
        thread: thread([]),
        activeTurn: next,
        history: { hasMore: false, headTurnId: null, kind: "reset", olderCursor: null, turns: [] },
      },
      undefined,
    );
    expect(result.thread.turns[0]?.items).toEqual(next.items);
  });
  it("rejects oversized source checkpoints on authoritative sync", () => {
    expect(() =>
      parseThreadSyncResponse({
        readModelVersion: 4,
        executionSettings: null,
        throughCursor: 0,
        thread: thread([]),
        activeTurn: null,
        history: {
          kind: "current",
          headTurnId: null,
          turns: [],
          hasMore: false,
          olderCursor: null,
          sourceWitness: "x".repeat(8192),
        },
      }),
    ).toThrow("invalid response");
  });

  it("keeps current server model through parsing and sync even when history and local settings are older", () => {
    const cached = Object.assign(thread([turn("a")]), {
      model: "gpt-5.6-sol",
      reasoningEffort: "medium",
    });
    const response = parseThreadSyncResponse({
      readModelVersion: 4,
      executionSettings: {
        approvalPolicy: "never",
        effort: "high",
        model: "gpt-6-astra",
        permissions: null,
        sandboxPolicy: "dangerFullAccess",
        serviceTier: "priority",
      },
      throughCursor: 0,
      thread: { ...thread([]), model: "gpt-6-astra", reasoningEffort: "high" },
      history: { hasMore: false, headTurnId: "a", kind: "current", olderCursor: null, turns: [] },
      activeTurn: null,
    });
    const result = materializeThreadSync(cached, response, null);
    expect(result.thread.turns.map((item) => item.id)).toEqual(["a"]);
    expect(projectedThreadExecutionSettings(result.thread)).toMatchObject({
      effort: "high",
      model: "gpt-6-astra",
      serviceTier: "priority",
    });
  });

  it("keeps a matching Fast snapshot authoritative when its settings event arrived first", () => {
    const cached = seedThreadExecutionSettings(thread([]), executionSettings("priority"));
    const response = parseThreadSyncResponse({
      readModelVersion: 4,
      executionSettings: executionSettings("priority"),
      throughCursor: 1,
      thread: thread([]),
      history: { hasMore: false, headTurnId: null, kind: "current", olderCursor: null, turns: [] },
      activeTurn: null,
    });
    const synchronized = materializeThreadSync(cached, response, null).thread;
    const merged = preserveProjectedTurnMetadata(synchronized, cached);
    expect(projectedThreadExecutionSettings(merged)).toEqual(executionSettings("priority"));
  });

  it("lets a later settings event replace an explicit default snapshot", () => {
    const response = parseThreadSyncResponse({
      readModelVersion: 4,
      executionSettings: executionSettings("default"),
      throughCursor: 1,
      thread: thread([]),
      history: { hasMore: false, headTurnId: null, kind: "current", olderCursor: null, turns: [] },
      activeTurn: null,
    });
    const synchronized = materializeThreadSync(null, response, null).thread;
    seedThreadExecutionSettings(synchronized, executionSettings("priority"));
    expect(projectedThreadExecutionSettings(synchronized)).toEqual(executionSettings("priority"));
  });

  it("materializes execution settings for idle and active thread snapshots", () => {
    for (const activeTurn of [null, turn("active", "inProgress")]) {
      const shell = thread(activeTurn === null ? [] : [activeTurn]);
      shell.turns = [];
      const response = parseThreadSyncResponse({
        readModelVersion: 4,
        executionSettings: executionSettings("priority"),
        throughCursor: 1,
        thread: shell,
        history: {
          hasMore: false,
          headTurnId: null,
          kind: "current",
          olderCursor: null,
          turns: [],
        },
        activeTurn,
      });
      expect(
        projectedThreadExecutionSettings(materializeThreadSync(null, response, null).thread),
      ).toEqual(executionSettings("priority"));
    }
  });

  it("keeps immutable cache rows and appends only the server delta", () => {
    const cached = thread([turn("a"), turn("b"), turn("stale-active", "inProgress")]);
    const result = materializeThreadSync(
      cached,
      {
        readModelVersion: 4,
        executionSettings: null,
        throughCursor: 0,
        thread: thread([]),
        history: {
          hasMore: false,
          headTurnId: "d",
          kind: "delta",
          olderCursor: null,
          turns: [turn("c"), turn("d")],
        },
        activeTurn: turn("live", "inProgress"),
      },
      "older",
    );

    expect(result.thread.turns.map(({ id }) => id)).toEqual(["a", "b", "c", "d", "live"]);
    expect(result.historyCursor).toBe("older");
  });

  it("does not turn an unknown older-history cursor into an exhausted cursor", () => {
    const cached = thread([turn("a")]);
    const result = materializeThreadSync(
      cached,
      {
        readModelVersion: 4,
        executionSettings: null,
        throughCursor: 0,
        thread: thread([]),
        history: {
          hasMore: false,
          headTurnId: "a",
          kind: "current",
          olderCursor: null,
          turns: [],
        },
        activeTurn: null,
      },
      undefined,
    );

    expect(result.historyCursor).toBeUndefined();
  });

  it("replaces a disconnected cache with the bounded server reset", () => {
    const result = materializeThreadSync(
      thread([turn("wrong")]),
      {
        readModelVersion: 4,
        executionSettings: null,
        throughCursor: 0,
        thread: thread([]),
        history: {
          hasMore: false,
          headTurnId: "b",
          kind: "reset",
          olderCursor: "older-reset",
          turns: [turn("a"), turn("b")],
        },
        activeTurn: null,
      },
      "ignored",
    );

    expect(result.thread.turns.map(({ id }) => id)).toEqual(["a", "b"]);
    expect(result.historyCursor).toBe("older-reset");
  });

  it("settles each snapshot without waiting for later invalidations to stop", async () => {
    const lane = new ThreadSyncLane<number>();
    const snapshots = [
      Promise.withResolvers<number>(),
      Promise.withResolvers<number>(),
      Promise.withResolvers<number>(),
    ];
    let calls = 0;
    const synchronize = async (): Promise<number> => {
      const snapshot = snapshots[calls];
      calls += 1;
      if (snapshot === undefined) {
        throw new Error("Unexpected extra snapshot request");
      }
      return snapshot.promise;
    };
    const first = lane.run("server/thread", synchronize);
    const next = lane.run("server/thread", synchronize, "afterCurrent");
    expect(next).not.toBe(first);
    expect(lane.run("server/thread", synchronize, "afterCurrent")).toBe(next);
    snapshots[0]?.resolve(1);
    await expect(first).resolves.toBe(1);

    // More events arrive while the next snapshot is pending. They must not
    // extend either of the already requested snapshots' completion boundary.
    const latest = lane.run("server/thread", synchronize, "afterCurrent");
    expect(latest).not.toBe(next);
    snapshots[1]?.resolve(2);
    await expect(next).resolves.toBe(2);
    snapshots[2]?.resolve(3);
    await expect(latest).resolves.toBe(3);
    expect(calls).toBe(3);
  });

  it("does not accept a pre-background snapshot as the foreground refresh", async () => {
    const lane = new ThreadSyncLane<string>();
    const oldSnapshot = Promise.withResolvers<string>();
    const freshSnapshot = Promise.withResolvers<string>();
    const oldRead = lane.run("server/thread", async () => oldSnapshot.promise);
    let refreshed = false;
    const foreground = lane.run(
      "server/thread",
      async () => {
        refreshed = true;
        return freshSnapshot.promise;
      },
      "afterCurrent",
    );
    expect(refreshed).toBe(false);
    oldSnapshot.resolve("before sleep");
    await expect(oldRead).resolves.toBe("before sleep");
    expect(refreshed).toBe(true);
    freshSnapshot.resolve("from another device");
    await expect(foreground).resolves.toBe("from another device");
  });

  it("runs a requested fresh snapshot even if the preceding request fails", async () => {
    const lane = new ThreadSyncLane<number>();
    const pending = Promise.withResolvers<number>();
    const first = lane.run("server/thread", async () => pending.promise);
    const failure = expect(first).rejects.toThrow("connection lost");
    const next = lane.run("server/thread", async () => 2, "afterCurrent");
    pending.reject(new Error("connection lost"));
    await failure;
    await expect(next).resolves.toBe(2);
  });

  it("reports a failed follow-up without rejecting an already applied snapshot", async () => {
    const lane = new ThreadSyncLane<number>();
    const pending = Promise.withResolvers<number>();
    const first = lane.run("server/thread", async () => pending.promise);
    const next = lane.run(
      "server/thread",
      async () => {
        throw new Error("refresh failed");
      },
      "afterCurrent",
    );
    const failure = expect(next).rejects.toThrow("refresh failed");
    pending.resolve(1);
    await expect(first).resolves.toBe(1);
    await failure;
    await expect(lane.run("server/thread", async () => 3)).resolves.toBe(3);
  });

  it("does not block other threads or connections behind a pending snapshot", async () => {
    const lane = new ThreadSyncLane<number>();
    const pending = Promise.withResolvers<number>();
    const first = lane.run("server/thread", async () => pending.promise);
    await expect(lane.run("server/other-thread", async () => 2)).resolves.toBe(2);
    await expect(lane.run("other-server/thread", async () => 3)).resolves.toBe(3);
    pending.resolve(1);
    await expect(first).resolves.toBe(1);
  });

  it("coalesces concurrent readers without scheduling an unnecessary second sync", async () => {
    let resolve: ((value: number) => void) | undefined;
    let calls = 0;
    const lane = new ThreadSyncLane<number>();
    const synchronize = async (): Promise<number> =>
      new Promise<number>((currentResolve) => {
        calls += 1;
        resolve = currentResolve;
      });

    const first = lane.run("server/thread", synchronize);
    const second = lane.run("server/thread", synchronize);
    expect(first).toBe(second);
    resolve?.(1);

    await expect(first).resolves.toBe(1);
    expect(calls).toBe(1);
  });

  it("preserves an authoritative completed turn without a final-answer phase", () => {
    const unphased = {
      ...turn("unphased"),
      items: [
        {
          id: "agent-unphased",
          phase: null,
          text: "done",
          type: "agentMessage" as const,
        },
      ],
    };
    const result = materializeThreadSync(
      thread([unphased]),
      {
        readModelVersion: 4,
        executionSettings: null,
        throughCursor: 0,
        thread: thread([]),
        history: {
          hasMore: false,
          headTurnId: "unphased",
          kind: "current",
          olderCursor: null,
          turns: [],
        },
        activeTurn: null,
      },
      null,
    );

    expect(result.thread.turns).toEqual([unphased]);
  });

  it("rejects a malformed transport response before it reaches projection code", () => {
    expect(() =>
      parseThreadSyncResponse({
        activeTurn: null,
        executionSettings: null,
        history: {
          hasMore: false,
          headTurnId: null,
          kind: "current",
          olderCursor: null,
          turns: [],
        },
        readModelVersion: 4,
        thread: { cwd: "/workspace", id: "thread", status: { type: "idle" } },
        throughCursor: 0,
      }),
    ).toThrow("invalid response");
  });

  it("rejects a version-four snapshot without explicit execution settings availability", () => {
    expect(() =>
      parseThreadSyncResponse({
        readModelVersion: 4,
        throughCursor: 0,
        thread: thread([]),
        history: {
          hasMore: false,
          headTurnId: null,
          kind: "current",
          olderCursor: null,
          turns: [],
        },
        activeTurn: null,
      }),
    ).toThrow("invalid response");
  });

  it("materializes metadata-only recovery turns at the Conversation boundary", () => {
    const response = parseThreadSyncResponse({
      readModelVersion: 4,
      executionSettings: null,
      throughCursor: 0,
      thread: thread([]),
      history: {
        hasMore: false,
        headTurnId: "legacy",
        kind: "reset",
        olderCursor: null,
        turns: [
          {
            completedAt: 2,
            durationMs: 1,
            error: null,
            id: "legacy",
            startedAt: 1,
            status: "interrupted",
          },
        ],
      },
      activeTurn: null,
    });

    expect(response.history.turns).toEqual([
      {
        completedAt: 2,
        durationMs: 1,
        error: null,
        id: "legacy",
        items: [],
        itemsView: "notLoaded",
        startedAt: 1,
        status: "interrupted",
      },
    ]);
  });

  it("materializes a size-bounded active turn at the Conversation boundary", () => {
    const contentReference = {
      fields: {},
      version: 1 as const,
      whole: {
        byteLength: 311_730,
        contentType: "application/json",
        id: "content-digest",
      },
    };
    const response = parseThreadSyncResponse({
      readModelVersion: 4,
      executionSettings: null,
      throughCursor: 0,
      thread: thread([]),
      history: {
        hasMore: false,
        headTurnId: null,
        kind: "current",
        olderCursor: null,
        turns: [],
      },
      activeTurn: {
        codewideContent: contentReference,
        completedAt: null,
        durationMs: null,
        error: null,
        id: "active",
        itemsView: "full",
        startedAt: 1,
        status: "inProgress",
      },
    });

    const result = materializeThreadSync(null, response, null);

    expect(result.thread.turns).toEqual([
      {
        codewideContent: contentReference,
        completedAt: null,
        durationMs: null,
        error: null,
        id: "active",
        items: [],
        itemsView: "notLoaded",
        startedAt: 1,
        status: "inProgress",
      },
    ]);
  });

  it("hydrates externalized active agent text before merging the recovery checkpoint", async () => {
    const reference = {
      byteLength: 24_000,
      contentType: "text/markdown; charset=utf-8",
      id: "a".repeat(64),
    };
    const response = parseThreadSyncResponse({
      readModelVersion: 4,
      executionSettings: null,
      throughCursor: 0,
      thread: thread([]),
      history: { hasMore: false, headTurnId: null, kind: "current", olderCursor: null, turns: [] },
      activeTurn: {
        ...turn("active", "inProgress"),
        items: [
          {
            codewideContent: { fields: { "/text": reference }, version: 1 },
            delivery: null,
            id: "active-agent",
            memoryCitation: null,
            phase: null,
            questions: null,
            text: "bounded preview",
            type: "agentMessage",
          },
        ],
      },
    });

    const hydrated = await hydrateThreadSyncActiveText(response, async (received) => {
      expect(received).toEqual({ ...reference, encoding: "utf8" });
      return "complete active response";
    });

    expect(hydrated.activeTurn?.items).toMatchObject([{ text: "complete active response" }]);
    expect(hydrated.activeTurn?.items[0]).not.toHaveProperty([
      "codewideContent",
      "fields",
      "/text",
    ]);
    expect(response.activeTurn?.items[0]).toHaveProperty(
      ["codewideContent", "fields", "/text"],
      reference,
    );
  });

  it("repairs an empty cached active turn from sync without clearing sealed history", () => {
    const sealed = turn("sealed");
    const emptyActive = turn("active", "inProgress", false);
    emptyActive.itemsView = "notLoaded";
    const live = turn("active", "inProgress");
    live.itemsView = "full";
    const response = parseThreadSyncResponse({
      readModelVersion: 4,
      executionSettings: null,
      throughCursor: 0,
      thread: thread([]),
      history: {
        hasMore: false,
        headTurnId: "sealed",
        kind: "current",
        olderCursor: null,
        turns: [],
      },
      activeTurn: live,
    });

    const result = materializeThreadSync(thread([sealed, emptyActive]), response, "older");

    expect(result.thread.turns).toEqual([sealed, live]);
    expect(result.thread.turns[0]).toBe(sealed);
    expect(result.thread.turns[1]?.items).toEqual(live.items);
    expect(result.historyCursor).toBe("older");
  });

  it("merges a bounded active checkpoint without discarding streamed activity", () => {
    const sealed = turn("sealed");
    const cachedActive: Turn = {
      completedAt: null,
      durationMs: null,
      error: null,
      id: "active",
      items: [
        {
          clientId: "client",
          content: [{ text: "Run", text_elements: [], type: "text" }],
          id: "user",
          type: "userMessage",
        },
        {
          aggregatedOutput: "passed",
          command: "pnpm test",
          commandActions: [],
          cwd: "/workspace",
          durationMs: 10,
          exitCode: 0,
          id: "command",
          pluginId: null,
          processId: null,
          scriptPath: null,
          source: "agent",
          status: "completed",
          type: "commandExecution",
        },
        {
          delivery: null,
          id: "agent",
          memoryCitation: null,
          phase: null,
          questions: null,
          text: "Still working",
          type: "agentMessage",
        },
      ],
      itemsView: "full",
      startedAt: 2,
      status: "inProgress",
    };
    const cachedWithMetadata = Object.assign(cachedActive, {
      codewide: {
        activity: { count: 1, kinds: ["commandExecution"] },
        diff: "locally streamed diff",
      },
    });
    const checkpoint: Turn = {
      ...cachedWithMetadata,
      codewide: {
        activity: { count: 2, kinds: ["commandExecution", "agentMessage"] },
      },
      items: [
        {
          clientId: "client",
          content: [{ text: "Run", text_elements: [], type: "text" }],
          id: "user",
          type: "userMessage",
        },
        {
          delivery: null,
          id: "agent",
          memoryCitation: null,
          phase: null,
          questions: null,
          text: "Still working on the final answer",
          type: "agentMessage",
        },
      ],
      itemsView: "summary",
    };

    const result = materializeThreadSync(
      thread([sealed, cachedWithMetadata]),
      {
        readModelVersion: 4,
        executionSettings: null,
        throughCursor: 0,
        thread: thread([]),
        history: {
          hasMore: false,
          headTurnId: "sealed",
          kind: "current",
          olderCursor: null,
          turns: [],
        },
        activeTurn: checkpoint,
      },
      "older",
    );

    expect(result.thread.turns[0]).toBe(sealed);
    expect(result.thread.turns[1]).toMatchObject({ id: "active", itemsView: "full" });
    expect(result.thread.turns[1]?.items).toMatchObject([
      { id: "user" },
      { aggregatedOutput: "passed", id: "command" },
      { id: "agent", text: "Still working on the final answer" },
    ]);
    expect(projectedTurnMetadata(result.thread.turns[1]!)).toMatchObject({
      activity: { count: 2, kinds: ["commandExecution", "agentMessage"] },
      diff: "locally streamed diff",
    });
  });

  it("keeps the observed active transcript when a foreground full checkpoint is shorter", () => {
    const sealed = turn("sealed");
    const cachedActive: Turn = {
      completedAt: null,
      durationMs: null,
      error: null,
      id: "active",
      items: [
        {
          clientId: "client",
          content: [{ text: "Run", text_elements: [], type: "text" }],
          id: "user",
          type: "userMessage",
        },
        {
          delivery: null,
          id: "progress-before-compaction",
          memoryCitation: null,
          phase: "commentary",
          questions: null,
          text: "First update",
          type: "agentMessage",
        },
        {
          aggregatedOutput: "passed",
          command: "pnpm test",
          commandActions: [],
          cwd: "/workspace",
          durationMs: 10,
          exitCode: 0,
          id: "command",
          pluginId: null,
          processId: null,
          scriptPath: null,
          source: "agent",
          status: "completed",
          type: "commandExecution",
        },
        { codewideLifecyclePhase: "completed", id: "compaction", type: "contextCompaction" },
        {
          delivery: null,
          id: "latest",
          memoryCitation: null,
          phase: "commentary",
          questions: null,
          text: "Latest update",
          type: "agentMessage",
        },
      ],
      itemsView: "full",
      startedAt: 2,
      status: "inProgress",
    };
    const foregroundCheckpoint: Turn = {
      ...cachedActive,
      items: [
        { id: "compaction", type: "contextCompaction" },
        {
          delivery: null,
          id: "latest",
          memoryCitation: null,
          phase: "commentary",
          questions: null,
          text: "Latest update",
          type: "agentMessage",
        },
      ],
    };

    const result = materializeThreadSync(
      thread([sealed, cachedActive]),
      {
        readModelVersion: 4,
        executionSettings: null,
        throughCursor: 0,
        thread: thread([]),
        history: {
          hasMore: false,
          headTurnId: "sealed",
          kind: "current",
          olderCursor: null,
          turns: [],
        },
        activeTurn: foregroundCheckpoint,
      },
      null,
    );

    expect(result.thread.turns[0]).toBe(sealed);
    expect(result.thread.turns[1]).toMatchObject({ id: "active", itemsView: "full" });
    expect(result.thread.turns[1]?.items.map(({ id }) => id)).toEqual([
      "user",
      "progress-before-compaction",
      "command",
      "compaction",
      "latest",
    ]);
    expect(result.thread.turns[1]?.items.find(({ id }) => id === "compaction")).toEqual(
      expect.objectContaining({ codewideLifecyclePhase: "completed" }),
    );
  });

  it("replaces an offline partial active turn with its sealed checkpoint", () => {
    const partial = turn("active", "inProgress");
    const completed = turn("active", "completed");
    const result = materializeThreadSync(
      thread([partial]),
      {
        readModelVersion: 4,
        executionSettings: null,
        throughCursor: 0,
        thread: thread([]),
        history: {
          hasMore: false,
          headTurnId: "active",
          kind: "reset",
          olderCursor: null,
          turns: [completed],
        },
        activeTurn: null,
      },
      "stale",
    );

    expect(result.thread.turns).toEqual([completed]);
    expect(result.thread.turns[0]?.status).toBe("completed");
  });

  it("keeps an unreferenced malformed active turn as a Conversation sync failure", () => {
    expect(() =>
      parseThreadSyncResponse({
        readModelVersion: 4,
        executionSettings: null,
        throughCursor: 0,
        thread: thread([]),
        history: {
          hasMore: false,
          headTurnId: null,
          kind: "current",
          olderCursor: null,
          turns: [],
        },
        activeTurn: { id: "active", status: "inProgress" },
      }),
    ).toThrow("invalid response");
  });

  it("rejects a terminal delta that did not reach the server head", () => {
    expect(() => {
      assertThreadSyncReachedHead(
        {
          readModelVersion: 4,
          executionSettings: null,
          throughCursor: 0,
          thread: thread([]),
          history: {
            hasMore: false,
            headTurnId: "missing-head",
            kind: "delta",
            olderCursor: null,
            turns: [turn("partial")],
          },
          activeTurn: null,
        },
        "cached",
      );
    }).toThrow("advertised history head");
  });

  it("accepts current, delta, and reset responses only after reaching their head", () => {
    expect(() => {
      assertThreadSyncReachedHead(
        {
          readModelVersion: 4,
          executionSettings: null,
          throughCursor: 0,
          thread: thread([]),
          history: {
            hasMore: false,
            headTurnId: "cached",
            kind: "current",
            olderCursor: null,
            turns: [],
          },
          activeTurn: null,
        },
        "cached",
      );
    }).not.toThrow();
    expect(() => {
      assertThreadSyncReachedHead(
        {
          readModelVersion: 4,
          executionSettings: null,
          throughCursor: 0,
          thread: thread([]),
          history: {
            hasMore: false,
            headTurnId: "new",
            kind: "delta",
            olderCursor: null,
            turns: [turn("new")],
          },
          activeTurn: null,
        },
        "cached",
      );
    }).not.toThrow();
    expect(() => {
      assertThreadSyncReachedHead(
        {
          readModelVersion: 4,
          executionSettings: null,
          throughCursor: 0,
          thread: thread([]),
          history: {
            hasMore: false,
            headTurnId: "tail",
            kind: "reset",
            olderCursor: "older",
            turns: [turn("tail")],
          },
          activeTurn: null,
        },
        "disconnected",
      );
    }).not.toThrow();
  });

  it("uses the latest completed turn as the stable cursor", () => {
    expect(latestSealedTurnId([turn("a"), turn("b"), turn("live", "inProgress")])).toBe("b");
    expect(latestSealedTurnId([turn("live", "inProgress")])).toBeNull();
  });

  it("does not anchor after a completed turn whose final text is still missing", () => {
    expect(latestSealedTurnId([turn("stable"), { ...turn("incomplete"), items: [] }])).toBe(
      "stable",
    );
    expect(latestSealedTurnId([{ ...turn("incomplete"), items: [] }])).toBeNull();
    expect(latestSealedTurnId([turn("interrupted", "interrupted", false)])).toBe("interrupted");
  });

  it("does not treat non-empty commentary as a final cursor boundary", () => {
    const commentary = turn("commentary");
    const agent = commentary.items[0] as Extract<Turn["items"][number], { type: "agentMessage" }>;
    agent.phase = "commentary";

    expect(latestSealedTurnId([turn("stable"), commentary])).toBe("stable");
  });

  it("does not trust an unphased live completion as a stable cursor", () => {
    const unphased = turn("unphased");
    const agent = unphased.items[0] as Extract<Turn["items"][number], { type: "agentMessage" }>;
    agent.phase = null;

    expect(latestSealedTurnId([unphased])).toBeNull();
  });
});

function turn(id: string, status: Turn["status"] = "completed", withAgent = true): Turn {
  return {
    completedAt: status === "inProgress" ? null : 2,
    durationMs: status === "inProgress" ? null : 1,
    error: null,
    id,
    items: withAgent
      ? [
          {
            delivery: null,
            id: `${id}-agent`,
            memoryCitation: null,
            phase: "final_answer",
            questions: null,
            text: "done",
            type: "agentMessage",
          },
        ]
      : [],
    itemsView: "summary",
    startedAt: 1,
    status,
  };
}

function thread(turns: Turn[]): import("@codewide/codex-protocol/v0.155.1/v2").Thread {
  return {
    agentNickname: null,
    agentRole: null,
    cliVersion: "test",
    createdAt: 1,
    cwd: "/workspace",
    daybreakEnabled: null,
    environments: null,
    gitInfo: null,
    id: "thread",
    model: null,
    modelProvider: "openai",
    name: null,
    originator: null,
    path: null,
    preview: "",
    projectId: null,
    reasoningEffort: null,
    source: "appServer",
    status: { type: turns.some(({ status }) => status === "inProgress") ? "active" : "idle" },
    turns,
    updatedAt: 1,
  };
}

function executionSettings(serviceTier: "default" | "priority") {
  return {
    approvalPolicy: "on-request",
    effort: "high",
    model: "gpt-5.6-sol",
    modelLabel: null,
    permissions: ":workspace",
    sandboxPolicy: "workspaceWrite",
    serviceTier,
  } as const;
}

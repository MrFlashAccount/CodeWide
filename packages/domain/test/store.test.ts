import { performance } from "node:perf_hooks";

import type { Thread } from "@codewide/codex-protocol/v0.155.1/v2";
import { createLargeFixtureThread } from "@codewide/fixtures";
import { describe, expect, it } from "vitest";

import { connectionId, DomainStore, normalizeThread } from "../src/index.js";

const minimalThread = (id: string, updatedAt: number): Thread => ({
  agentNickname: null,
  agentRole: null,
  canAcceptDirectInput: null,
  cliVersion: "0.155.1",
  createdAt: updatedAt,
  cwd: "/workspace",
  daybreakEnabled: null,
  environments: null,
  ephemeral: false,
  extra: null,
  forkedFromId: null,
  gitInfo: null,
  historyMode: "paginated",
  id,
  model: null,
  modelProvider: "openai",
  name: null,
  originator: null,
  parentThreadId: null,
  path: null,
  preview: "preview",
  projectId: null,
  reasoningEffort: null,
  recencyAt: updatedAt,
  section: null,
  sectionEnteredAt: null,
  sessionId: `session-${id}`,
  source: "cli",
  status: { type: "idle" },
  threadSource: null,
  turns: [],
  updatedAt,
});

describe("DomainStore", () => {
  it("isolates identical remote thread ids across connections", () => {
    const first = connectionId("first");
    const second = connectionId("second");
    const store = new DomainStore();
    store.upsertConnection({
      displayName: "First",
      emoji: "🚀",
      enabled: true,
      endpoint: "wss://first.invalid",
      id: first,
      lastSeenAt: null,
      sortOrder: 0,
      state: "live",
      syncCursor: null,
    });
    store.upsertConnection({
      displayName: "Second",
      emoji: "🧪",
      enabled: true,
      endpoint: "wss://second.invalid",
      id: second,
      lastSeenAt: null,
      sortOrder: 1,
      state: "live",
      syncCursor: null,
    });
    store.upsertThread(first, minimalThread("same-id", 1));
    store.upsertThread(second, minimalThread("same-id", 2));

    expect(store.aggregatedThreads().map((thread) => thread.connectionId)).toEqual([second, first]);
    expect(store.getThread(first, "same-id")?.key).not.toBe(
      store.getThread(second, "same-id")?.key,
    );
  });

  it("normalizes a large deterministic fixture without dropping items", () => {
    const fixture = createLargeFixtureThread(1000);
    const server = connectionId("fixture");
    const started = performance.now();
    const normalized = normalizeThread(server, fixture);
    const elapsedMs = performance.now() - started;
    const items = normalized.turns.flatMap((turn) => turn.items);

    expect(items).toHaveLength(2000);
    expect(new Set(items.map((item) => item.type))).toEqual(
      new Set(["userMessage", "agentMessage"]),
    );
    expect(items.filter((item) => item.unknown)).toEqual([]);
    expect(elapsedMs).toBeLessThan(2000);
  });

  it("preserves unknown future items as safe fallback payloads", () => {
    const raw = minimalThread("future", 1);
    raw.turns = [
      {
        completedAt: 2,
        durationMs: 1,
        error: null,
        id: "turn",
        items: [{ id: "future-item", payload: 42, type: "futureRichThing" } as never],
        itemsView: "full",
        startedAt: 1,
        status: "completed",
      },
    ];
    const normalized = normalizeThread(connectionId("server"), raw);
    expect(normalized.turns[0]?.items[0]).toEqual(
      expect.objectContaining({
        payload: { id: "future-item", payload: 42, type: "futureRichThing" },
        type: "futureRichThing",
        unknown: true,
      }),
    );
  });
});

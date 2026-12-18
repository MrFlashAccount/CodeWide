import type { Thread } from "@codewide/codex-protocol/v0.155.1/v2";
import { describe, expect, it } from "vitest";

import {
  projectResidentThreadTimeline,
  protocolTimestampMs,
  type ProjectedThreadChatDelivery,
} from "../src/data/thread-chat-timeline";
import { applyThreadSummaryMetadata } from "../src/data/thread-metadata-projection";
import type { StoredThreadSummary } from "../src/data/thread-summary-types";

type Turn = Thread["turns"][number];

function turn(id: string, startedAt: number, clientId?: string): Turn {
  return {
    id,
    items: clientId === undefined ? [] : [{ clientId, content: [], type: "userMessage" }],
    startedAt,
  } as unknown as Turn;
}

function delivery(commandId: string, createdAt: number): ProjectedThreadChatDelivery {
  return {
    attachments: [],
    attempts: 1,
    commandId,
    connectionId: "server",
    createdAt,
    lastError: "offline",
    method: "turn/start",
    state: "failed",
    targetCommandId: null,
    text: commandId,
    threadId: "thread",
    updatedAt: createdAt,
  };
}

function canonicalTextTurn(
  id: string,
  text: string,
  startedAt: number,
  clientId: string | null = null,
): Turn {
  return {
    ...turn(id, startedAt),
    items: [
      {
        clientId,
        content: [{ text, text_elements: [], type: "text" }],
        id: `${id}-user`,
        type: "userMessage",
      },
    ],
    status: "inProgress",
  } as unknown as Turn;
}

describe("thread chat timeline projection", () => {
  it.each(["full", "summary", "notLoaded"] as const)(
    "keeps %s lifecycle-only heads behind canonical user-message handoff",
    (itemsView) => {
      const pending = {
        ...delivery("client-start", 12_000),
        lastError: null,
        state: "sending" as const,
      };
      const shell: Turn = {
        completedAt: null,
        durationMs: null,
        error: null,
        id: "started",
        items: [
          { content: [" "], id: "reasoning", summary: [], type: "reasoning" },
          {
            delivery: null,
            id: "agent",
            memoryCitation: null,
            phase: null,
            questions: null,
            text: "",
            type: "agentMessage",
          },
        ],
        itemsView,
        startedAt: null,
        status: "inProgress",
      };
      const range = { includesEarliest: true, includesLatest: true };
      expect(projectResidentThreadTimeline([shell], [pending], range)).toEqual([
        { delivery: pending, kind: "delivery" },
      ]);
      const canonical: Turn = {
        ...shell,
        items: [
          {
            clientId: pending.commandId,
            content: [{ text: pending.text, text_elements: [], type: "text" }],
            id: "user",
            type: "userMessage",
          },
          ...shell.items,
        ],
      };
      expect(projectResidentThreadTimeline([canonical], [pending], range)).toEqual([
        { kind: "turn", turn: canonical },
      ]);
    },
  );

  it("preserves real reasoning and tool activity while another prompt is sending", () => {
    const pending = { ...delivery("client-start", 12_000), state: "sending" as const };
    const active: Turn = {
      completedAt: null,
      durationMs: null,
      error: null,
      id: "active",
      items: [
        { content: [], id: "reasoning", summary: ["Checking the result"], type: "reasoning" },
      ],
      itemsView: "full",
      startedAt: 1,
      status: "inProgress",
    };
    const range = { includesEarliest: true, includesLatest: true };
    expect(projectResidentThreadTimeline([active], [pending], range)).toContainEqual({
      kind: "turn",
      turn: active,
    });
    const tool: Turn = { ...active, items: [{ id: "compaction", type: "contextCompaction" }] };
    expect(projectResidentThreadTimeline([tool], [pending], range)).toContainEqual({
      kind: "turn",
      turn: tool,
    });
    const failed: Turn = { ...active, items: [], status: "failed" };
    expect(projectResidentThreadTimeline([failed], [pending], range)).toContainEqual({
      kind: "turn",
      turn: failed,
    });
  });

  it.each([null, 1, 20])(
    "does not put an empty started turn ahead of a pending send (server time %s)",
    (startedAt) => {
      const pending = {
        ...delivery("client-start", 12_000),
        lastError: null,
        state: "sending" as const,
      };
      const started: Turn = {
        completedAt: null,
        durationMs: null,
        error: null,
        id: "started",
        items: [],
        itemsView: "full",
        startedAt,
        status: "inProgress",
      };
      const range = { includesEarliest: true, includesLatest: true };
      expect(projectResidentThreadTimeline([started], [pending], range)).toEqual([
        { delivery: pending, kind: "delivery" },
      ]);
      // The same projection commit hands off to the canonical user row; only
      // then can its otherwise-empty response surface show Thinking / Running.
      const canonical: Turn = {
        ...started,
        items: [
          {
            clientId: pending.commandId,
            content: [{ text: pending.text, text_elements: [], type: "text" }],
            id: "user",
            type: "userMessage",
          },
        ],
      };
      expect(projectResidentThreadTimeline([canonical], [pending], range)).toEqual([
        { kind: "turn", turn: canonical },
      ]);
      expect(started.items).toEqual([]);
    },
  );

  it("does not confuse unloaded running content with an empty started turn", () => {
    const unloaded: Turn = {
      completedAt: null,
      durationMs: null,
      error: null,
      id: "unloaded",
      items: [],
      itemsView: "notLoaded",
      startedAt: 1,
      status: "inProgress",
    };
    expect(
      projectResidentThreadTimeline([unloaded], [], {
        includesEarliest: true,
        includesLatest: true,
      }),
    ).toEqual([{ kind: "turn", turn: unloaded }]);
    const pending = { ...delivery("starting", 12_000), state: "companionAccepted" as const };
    expect(
      projectResidentThreadTimeline([unloaded], [pending], {
        includesEarliest: true,
        includesLatest: true,
      }),
    ).toEqual([{ delivery: pending, kind: "delivery" }]);
    const canonical = canonicalTextTurn("canonical", pending.text, 2, pending.commandId);
    expect(
      projectResidentThreadTimeline([unloaded, canonical], [pending], {
        includesEarliest: true,
        includesLatest: true,
      }),
    ).toEqual([
      { kind: "turn", turn: unloaded },
      { kind: "turn", turn: canonical },
    ]);
  });

  it.each([false, true])(
    "shows a sending prompt before any server event even when tail coverage is %s",
    (includesLatest) => {
      const pending = {
        ...delivery("sending-now", 12_000),
        lastError: null,
        state: "queued" as const,
      };
      const range = { includesEarliest: false, includesLatest };
      const history = [turn("history", 10)];
      const initial = projectResidentThreadTimeline(history, [pending], range);
      expect(initial).toContainEqual(
        expect.objectContaining({ delivery: pending, kind: "delivery" }),
      );
      const responding: Turn = {
        ...turn("responding", 13),
        items: [
          {
            delivery: null,
            id: "answer",
            memoryCitation: null,
            phase: "commentary",
            questions: null,
            text: "Streaming answer",
            type: "agentMessage",
          },
        ],
        status: "inProgress",
      };
      const streaming = projectResidentThreadTimeline([...history, responding], [pending], range);
      expect(streaming).toContainEqual(
        expect.objectContaining({ delivery: pending, kind: "delivery" }),
      );
      expect(streaming).toContainEqual(expect.objectContaining({ kind: "turn", turn: responding }));
      const canonical = canonicalTextTurn("responding", pending.text, 13, pending.commandId);
      const reconciled = projectResidentThreadTimeline([...history, canonical], [pending], range);
      expect(reconciled.some((entry) => entry.kind === "delivery")).toBe(false);
      expect(
        reconciled.filter((entry) => entry.kind === "turn" && entry.turn.id === canonical.id),
      ).toHaveLength(1);
    },
  );

  it.each(["queued", "sending", "companionAccepted", "appServerAccepted", "uncertain"] as const)(
    "does not compare local pending visibility to the server clock: %s",
    (state) => {
      const pending = { ...delivery("local-clock-behind", 1000), lastError: null, state };
      expect(
        projectResidentThreadTimeline([turn("server-clock-ahead", 10)], [pending], {
          includesEarliest: false,
          includesLatest: true,
        }),
      ).toContainEqual(expect.objectContaining({ delivery: pending, kind: "delivery" }));
    },
  );

  it("orders delivery rows at their creation time inside the resident flow", () => {
    const timeline = projectResidentThreadTimeline(
      [turn("before", 1), turn("after", 3)],
      [delivery("local", 2000)],
      { includesEarliest: true, includesLatest: true },
    );

    expect(
      timeline.map((entry) => (entry.kind === "turn" ? entry.turn.id : entry.delivery.commandId)),
    ).toEqual(["before", "local", "after"]);
  });

  it("does not inject an old failed delivery into an unrelated resident tail", () => {
    const timeline = projectResidentThreadTimeline(
      [turn("tail-1", 10), turn("tail-2", 11)],
      [delivery("old-failure", 2000), delivery("new-failure", 12_000)],
      { includesEarliest: false, includesLatest: true },
    );

    expect(
      timeline.map((entry) => (entry.kind === "turn" ? entry.turn.id : entry.delivery.commandId)),
    ).toEqual(["tail-1", "tail-2", "new-failure"]);
  });

  it("lets the authoritative turn replace the matching client-id delivery", () => {
    const timeline = projectResidentThreadTimeline(
      [turn("authoritative", 2, "client-42")],
      [delivery("client-42", 2000)],
      { includesEarliest: true, includesLatest: true },
    );

    expect(timeline).toHaveLength(1);
    expect(timeline[0]).toMatchObject({ kind: "turn", turn: { id: "authoritative" } });
  });

  it("does not discard a delivery based only on matching legacy canonical text", () => {
    const timeline = projectResidentThreadTimeline(
      [canonicalTextTurn("authoritative", "Test", 2)],
      [
        {
          ...delivery("client-42", 2000),
          lastError: null,
          state: "appServerAccepted",
          text: "Test",
        },
      ],
      { includesEarliest: true, includesLatest: true },
    );

    expect(timeline).toHaveLength(2);
    expect(timeline).toContainEqual(expect.objectContaining({ kind: "turn" }));
    expect(timeline).toContainEqual(
      expect.objectContaining({
        delivery: expect.objectContaining({ commandId: "client-42" }),
        kind: "delivery",
      }),
    );
  });

  it("normalizes protocol seconds without changing millisecond timestamps", () => {
    expect(protocolTimestampMs(1_786_647_000)).toBe(1_786_647_000_000);
    expect(protocolTimestampMs(1_786_647_000_123)).toBe(1_786_647_000_123);
    expect(protocolTimestampMs(null)).toBeNull();
  });

  it("keeps authored text that quotes or discusses an environment context block", () => {
    const quoted = {
      ...turn("quoted", 2),
      items: [
        {
          clientId: null,
          content: [
            {
              text: "'''<environment_context>internal</environment_context>''' вот такая штука видна",
              text_elements: [],
              type: "text",
            },
          ],
          id: "quoted-message",
          type: "userMessage",
        },
      ],
      status: "completed",
    } as unknown as Turn;

    expect(
      projectResidentThreadTimeline([quoted], [], {
        includesEarliest: true,
        includesLatest: true,
      })[0],
    ).toMatchObject({ kind: "turn", turn: { id: "quoted" } });
  });
});

describe("thread chat metadata projection", () => {
  it("updates mutable metadata without replacing sealed turn content", () => {
    const turns = [
      { id: "turn", items: [{ text: "immutable", type: "agentMessage" }], status: "completed" },
    ];
    const thread = {
      agentNickname: null,
      agentRole: null,
      cwd: "/old",
      id: "thread",
      name: "Old name",
      parentThreadId: null,
      preview: "Old preview",
      recencyAt: 1,
      status: { type: "idle" },
      turns,
      updatedAt: 1,
    } as unknown as Thread;
    const summary = {
      agentNickname: "worker",
      agentRole: "explorer",
      connectionId: "server",
      cwd: "/new",
      name: "Renamed",
      parentThreadId: "parent",
      preview: "Fresh preview",
      recencyAt: 6,
      remoteThreadId: "thread",
      status: { activeFlags: [], type: "active" },
      updatedAt: 5,
    } as StoredThreadSummary;

    const result = applyThreadSummaryMetadata(thread, summary);

    expect(result).toMatchObject({
      agentNickname: "worker",
      agentRole: "explorer",
      cwd: "/new",
      name: "Renamed",
      parentThreadId: "parent",
      preview: "Fresh preview",
      recencyAt: 6,
      status: { type: "idle" },
      updatedAt: 5,
    });
    expect(result.turns).toBe(thread.turns);
    expect(applyThreadSummaryMetadata(thread, summary)).toBe(result);
    expect(applyThreadSummaryMetadata(thread, { ...summary })).toBe(result);
  });

  it("does not apply metadata from another thread", () => {
    const thread = { id: "thread", turns: [] } as unknown as Thread;
    const summary = { remoteThreadId: "other" } as StoredThreadSummary;

    expect(applyThreadSummaryMetadata(thread, summary)).toBe(thread);
  });
});

import { describe, expect, it, vi } from "vitest";

import {
  isAgentMessageStillStreaming,
  LIVE_ACTIVITY_WINDOW,
  selectTurnRenderWindow,
} from "../src/rendering/thread-render-window";
import { turnProjectionTopologyRevision } from "../src/rendering/turn-projection-cache";

type FakeItem = {
  codewidePreTurn?: boolean;
  id: string;
  phase?: "commentary" | "final_answer" | null;
  text?: string;
  type: "userMessage" | "agentMessage" | "commandExecution" | "reasoning" | "contextCompaction";
};

function turn(items: FakeItem[], status: "inProgress" | "completed" = "inProgress") {
  return {
    id: "turn",
    items: items.map((item) =>
      item.type === "agentMessage"
        ? { ...item, phase: item.phase ?? null, text: item.text ?? item.id }
        : item,
    ),
    status,
  } as Parameters<typeof selectTurnRenderWindow>[0];
}

describe("thread render window", () => {
  it("keeps every item of a turn without a user message in the response, even with stale pre-turn markers", () => {
    const items: FakeItem[] = [
      { codewidePreTurn: true, id: "first", type: "commandExecution" },
      { id: "second", type: "commandExecution" },
      { id: "answer", phase: "final_answer", type: "agentMessage" },
    ];

    const completed = selectTurnRenderWindow(turn(items, "completed"));
    expect(completed.preTurnActivityIndexes).toEqual([]);
    expect(completed.collapsedActivityIndexes).toEqual([0, 1]);
    expect(completed.latestAgentIndex).toBe(2);

    const active = selectTurnRenderWindow(turn(items, "inProgress"));
    expect(active.preTurnActivityIndexes).toEqual([]);
    expect(active.liveActivityIndexes).toEqual([0, 1, 2]);
  });

  it("keeps pre-turn compaction outside the bubble while projecting other pre-turn activity into it", () => {
    const items: FakeItem[] = [
      { id: "compaction", type: "contextCompaction" },
      { id: "preflight", type: "commandExecution" },
      { id: "user", type: "userMessage" },
      { id: "tool", type: "commandExecution" },
      { id: "agent", type: "agentMessage" },
    ];

    const active = selectTurnRenderWindow(turn(items));
    expect(active.leadCompactionIndexes).toEqual([0]);
    expect(active.preTurnActivityIndexes).toEqual([1]);
    expect(active.liveActivityIndexes).toEqual([3, 4]);
    expect(active.collapsedActivityIndexes).toEqual([]);

    const completed = selectTurnRenderWindow(turn(items, "completed"));
    expect(completed.leadCompactionIndexes).toEqual([0]);
    expect(completed.preTurnActivityIndexes).toEqual([1]);
    expect(completed.collapsedActivityIndexes).toEqual([3]);
  });

  it("makes a compaction during a running response its work, and a lifecycle line once it finished", () => {
    const items: FakeItem[] = [
      { id: "user", type: "userMessage" },
      { id: "tool-before", type: "commandExecution" },
      { id: "compaction", type: "contextCompaction" },
      { id: "tool-after", type: "commandExecution" },
      { id: "agent", type: "agentMessage" },
    ];

    const active = selectTurnRenderWindow(turn(items));
    expect(active.leadCompactionIndexes).toEqual([]);
    expect(active.liveActivityIndexes).toEqual([1, 2, 3, 4]);

    const completed = selectTurnRenderWindow(turn(items, "completed"));
    expect(completed.leadCompactionIndexes).toEqual([2]);
    expect(completed.collapsedActivityIndexes).toEqual([1, 3]);
  });

  it("keeps a turn that only compacted the context out of the response", () => {
    for (const items of [
      [{ id: "compaction", type: "contextCompaction" }],
      [
        { id: "user", type: "userMessage" },
        { id: "compaction", type: "contextCompaction" },
      ],
    ] satisfies FakeItem[][]) {
      for (const status of ["inProgress", "completed"] as const) {
        const window = selectTurnRenderWindow(turn(items, status));
        expect(window.leadCompactionIndexes).toEqual([items.length - 1]);
        expect(window.liveActivityIndexes).toEqual([]);
        expect(window.collapsedActivityIndexes).toEqual([]);
        expect(window.latestAgentIndex).toBe(-1);
      }
    }
  });

  it("keeps a compaction explicitly marked as pre-turn outside after canonical reordering", () => {
    const window = selectTurnRenderWindow(
      turn([
        { id: "user", type: "userMessage" },
        { id: "tool", type: "commandExecution" },
        { codewidePreTurn: true, id: "compaction", type: "contextCompaction" },
        { id: "agent", type: "agentMessage" },
      ]),
    );

    expect(window.leadCompactionIndexes).toEqual([2]);
    expect(window.liveActivityIndexes).toEqual([1, 3]);
  });

  it("keeps projected pre-turn state outside activity when canonical ordering moves it after the user", () => {
    const window = selectTurnRenderWindow(
      turn([
        { id: "user", type: "userMessage" },
        { codewidePreTurn: true, id: "preflight", type: "commandExecution" },
        { id: "tool", type: "commandExecution" },
      ]),
    );

    expect(window.preTurnActivityIndexes).toEqual([1]);
    expect(window.leadCompactionIndexes).toEqual([]);
    expect(window.liveActivityIndexes).toEqual([2]);
  });

  it("invalidates a component-local empty agent boundary when history fills its final text", () => {
    const empty = turn(
      [
        { id: "user", type: "userMessage" },
        { id: "agent", text: "", type: "agentMessage" },
      ],
      "completed",
    );
    const populated = turn(
      [
        { id: "user", type: "userMessage" },
        { id: "agent", text: "Recovered final answer", type: "agentMessage" },
      ],
      "completed",
    );

    expect(selectTurnRenderWindow(empty).latestAgentIndex).toBe(-1);
    expect(turnProjectionTopologyRevision(populated)).not.toBe(
      turnProjectionTopologyRevision(empty),
    );
    expect(selectTurnRenderWindow(populated).latestAgentIndex).toBe(1);
  });

  it("keeps every active progress message visible while bounding activity cards", () => {
    const items: FakeItem[] = [
      { id: "user", type: "userMessage" },
      ...Array.from({ length: 20 }, (_, index) => ({
        id: `before-${index}`,
        type: "commandExecution" as const,
      })),
      { id: "progress", type: "agentMessage" },
      ...Array.from({ length: 30 }, (_, index) => ({
        id: `after-${index}`,
        type: "commandExecution" as const,
      })),
    ];

    const window = selectTurnRenderWindow(turn(items));

    expect(window.userItemIndexes).toEqual([0]);
    expect(window.latestAgentIndex).toBe(21);
    expect(window.liveActivityIndexes).toHaveLength(LIVE_ACTIVITY_WINDOW + 1);
    expect(window.liveActivityIndexes).toContain(21);
    expect(window.liveActivityIndexes.at(-1)).toBe(items.length - 1);
    expect(window.collapsedActivityIndexes).toHaveLength(34);
  });

  it("keeps progress messages between the actions they describe", () => {
    const items: FakeItem[] = [
      { id: "user", type: "userMessage" },
      { id: "tool-1", type: "commandExecution" },
      { id: "progress-1", type: "agentMessage" },
      { id: "tool-2", type: "commandExecution" },
      { id: "progress-2", type: "agentMessage" },
      { id: "tool-3", type: "commandExecution" },
    ];

    const window = selectTurnRenderWindow(turn(items));

    expect(window.latestAgentIndex).toBe(4);
    expect(window.collapsedActivityIndexes).toEqual([]);
    expect(window.liveActivityIndexes).toEqual([1, 2, 3, 4, 5]);
  });

  it("stops treating an agent update as streaming once later activity starts", () => {
    const value = turn([
      { id: "user", type: "userMessage" },
      { id: "progress", text: "This fix will ship.", type: "agentMessage" },
      { id: "build", type: "commandExecution" },
    ]);

    expect(isAgentMessageStillStreaming(value, "progress")).toBe(false);
    expect(isAgentMessageStillStreaming(value, "missing")).toBe(false);
  });

  it("keeps only the trailing agent update mutable while its turn is active", () => {
    const value = turn([
      { id: "user", type: "userMessage" },
      { id: "progress", text: "First update.", type: "agentMessage" },
      { id: "current", text: "Still stream", type: "agentMessage" },
    ]);

    expect(isAgentMessageStillStreaming(value, "progress")).toBe(false);
    expect(isAgentMessageStillStreaming(value, "current")).toBe(true);
    expect(
      isAgentMessageStillStreaming(turn(value.items as FakeItem[], "completed"), "current"),
    ).toBe(false);
  });

  it("streams a phased final answer before the turn completes", () => {
    const items: FakeItem[] = [
      { id: "user", type: "userMessage" },
      { id: "tool", type: "commandExecution" },
      { id: "progress", phase: "commentary", type: "agentMessage" },
      { id: "final", phase: "final_answer", type: "agentMessage" },
    ];

    const window = selectTurnRenderWindow(turn(items));

    expect(window.latestAgentIndex).toBe(3);
    expect(window.liveActivityIndexes).toEqual([1, 2, 3]);
  });

  it("hides a matching rollout placeholder while the canonical agent item is live", () => {
    const items: FakeItem[] = [
      { id: "user", type: "userMessage" },
      { id: "turn:agent", text: "Fresh progress", type: "agentMessage" },
      { id: "tool-1", type: "commandExecution" },
      { id: "live-agent", text: "Fresh progress", type: "agentMessage" },
      { id: "tool-2", type: "commandExecution" },
    ];

    const window = selectTurnRenderWindow(turn(items));

    expect(window.latestAgentIndex).toBe(3);
    expect(window.liveActivityIndexes).toEqual([2, 3, 4]);
  });

  it("keeps repeated canonical agent messages visible", () => {
    const items: FakeItem[] = [
      { id: "user", type: "userMessage" },
      { id: "first", text: "Again", type: "agentMessage" },
      { id: "second", text: "Again", type: "agentMessage" },
    ];

    expect(selectTurnRenderWindow(turn(items)).liveActivityIndexes).toEqual([1, 2]);
  });

  it("keeps intermediate agent messages inside completed Activity", () => {
    const items: FakeItem[] = [
      { id: "user", type: "userMessage" },
      { id: "tool", type: "commandExecution" },
      { id: "draft", type: "agentMessage" },
      { id: "tool-2", type: "commandExecution" },
      { id: "final", type: "agentMessage" },
    ];

    const window = selectTurnRenderWindow(turn(items, "completed"));

    expect(window.latestAgentIndex).toBe(4);
    expect(window.liveActivityIndexes).toEqual([]);
    expect(window.collapsedActivityIndexes).toEqual([1, 2, 3]);
  });

  it("keeps text-only intermediate commentary recoverable in Activity", () => {
    const items: FakeItem[] = [
      { id: "user", type: "userMessage" },
      { id: "commentary", type: "agentMessage" },
      { id: "final", type: "agentMessage" },
    ];

    const window = selectTurnRenderWindow(turn(items, "completed"));

    expect(window.latestAgentIndex).toBe(2);
    expect(window.collapsedActivityIndexes).toEqual([1]);
  });

  it("uses the explicit final answer after completion even if commentary follows it", () => {
    const items: FakeItem[] = [
      { id: "user", type: "userMessage" },
      { id: "final", phase: "final_answer", type: "agentMessage" },
      { id: "late-progress", phase: "commentary", type: "agentMessage" },
    ];

    const window = selectTurnRenderWindow(turn(items, "completed"));

    expect(window.latestAgentIndex).toBe(1);
    expect(window.collapsedActivityIndexes).toEqual([2]);
  });

  it("bounds rich projection work for a very long streaming turn", () => {
    const items: FakeItem[] = [
      { id: "user", type: "userMessage" },
      ...Array.from({ length: 20_000 }, (_, index) => ({
        id: `tool-${index}`,
        type: "commandExecution" as const,
      })),
    ];
    const project = vi.fn((index: number) => items[index]);
    const window = selectTurnRenderWindow(turn(items));

    window.liveActivityIndexes.map(project);

    expect(project).toHaveBeenCalledTimes(LIVE_ACTIVITY_WINDOW);
    expect(window.collapsedActivityIndexes).toHaveLength(20_000 - LIVE_ACTIVITY_WINDOW);
  });

  it("shows Thinking only while it is the latest item in an active turn", () => {
    const thinkingLast: FakeItem[] = [
      { id: "user", type: "userMessage" },
      { id: "tool", type: "commandExecution" },
      { id: "thinking", type: "reasoning" },
    ];
    expect(selectTurnRenderWindow(turn(thinkingLast)).liveActivityIndexes).toEqual([1, 2]);

    const toolAfterThinking: FakeItem[] = [
      ...thinkingLast,
      { id: "next-tool", type: "commandExecution" },
    ];
    const active = selectTurnRenderWindow(turn(toolAfterThinking));
    expect(active.liveActivityIndexes).toEqual([1, 3]);
    expect(active.collapsedActivityIndexes).toEqual([]);

    const completed = selectTurnRenderWindow(turn(thinkingLast, "completed"));
    expect(completed.collapsedActivityIndexes).toEqual([1]);
  });
});

it("keeps async question messages out of final-response selection and streaming placeholders", () => {
  const question = {
    delivery: "async" as const,
    id: "question",
    memoryCitation: null,
    phase: "final_answer" as const,
    questions: [{ options: ["A", "B"], title: "Choose" }],
    text: "Choose",
    type: "agentMessage" as const,
  };
  const rawTurn: import("@codewide/codex-protocol/v0.155.1/v2").Turn = {
    completedAt: null,
    durationMs: null,
    error: null,
    id: "turn",
    items: [
      { clientId: null, content: [], id: "user", type: "userMessage" },
      { ...question, delivery: null, id: "turn:agent", questions: null, text: "Actual answer" },
      question,
    ],
    itemsView: "full",
    startedAt: null,
    status: "inProgress",
  };
  expect(selectTurnRenderWindow(rawTurn).latestAgentIndex).toBe(1);
  expect(selectTurnRenderWindow(rawTurn).liveActivityIndexes).toEqual([1]);
  expect(isAgentMessageStillStreaming(rawTurn, question.id)).toBe(false);
  expect(selectTurnRenderWindow({ ...rawTurn, status: "completed" }).latestAgentIndex).toBe(1);
});

describe("provider-initiated (wake) turn without a user message", () => {
  // A Claude background task can start a turn by itself. Its items arrive with
  // the projected pre-turn flag because no user boundary ever materializes;
  // without a user message the whole turn is the response.
  const wakeItems: FakeItem[] = [
    { codewidePreTurn: true, id: "tool", type: "commandExecution" },
    { codewidePreTurn: true, id: "commentary", phase: "commentary", type: "agentMessage" },
    { codewidePreTurn: true, id: "tool-2", type: "commandExecution" },
    { codewidePreTurn: true, id: "answer", phase: "final_answer", type: "agentMessage" },
  ];

  it("streams the whole wake turn as the response while it is active", () => {
    const active = selectTurnRenderWindow(turn(wakeItems));
    expect(active.userItemIndexes).toEqual([]);
    expect(active.liveActivityIndexes).toEqual([0, 1, 2, 3]);
    expect(active.preTurnActivityIndexes).toEqual([]);
    expect(active.latestAgentIndex).toBe(3);
  });

  it("renders the final answer exactly once after the wake turn completes", () => {
    const completed = selectTurnRenderWindow(turn(wakeItems, "completed"));
    const rendered = [
      ...completed.preTurnActivityIndexes,
      ...completed.collapsedActivityIndexes,
      ...completed.leadCompactionIndexes,
      completed.latestAgentIndex,
    ];
    expect(completed.latestAgentIndex).toBe(3);
    expect(rendered.toSorted((left, right) => left - right)).toEqual([0, 1, 2, 3]);
    expect(new Set(rendered).size).toBe(rendered.length);
  });
});

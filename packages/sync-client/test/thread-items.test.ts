import type { ThreadItem } from "@codewide/codex-protocol/v0.155.1/v2";
import { describe, expect, it } from "vitest";

import { reconcileActiveTurnItems, reconcileTurnItems } from "../src/thread-items";

function user(id: string, clientId: string | null): ThreadItem {
  return {
    clientId,
    content: [{ text: "Hello", text_elements: [], type: "text" }],
    id,
    type: "userMessage",
  };
}

function agent(id: string, text = "Done"): ThreadItem {
  return {
    delivery: null,
    id,
    memoryCitation: null,
    phase: "final_answer",
    questions: null,
    text,
    type: "agentMessage",
  };
}

describe("turn item reconciliation", () => {
  it("retains async questions separately from final answers and replayed questions", () => {
    const question: ThreadItem = {
      delivery: "async",
      id: "question",
      memoryCitation: null,
      phase: "final_answer",
      questions: [{ options: ["Test", "Production"], title: "Which environment?" }],
      text: "Which environment?",
      type: "agentMessage",
    };
    const repeatedQuestion: ThreadItem = { ...question, id: "second-question" };
    const finalAnswer = agent("final", "Ready");
    const result = reconcileTurnItems([question], [repeatedQuestion, finalAnswer]);

    expect(result).toEqual([question, repeatedQuestion, finalAnswer]);
    expect(reconcileTurnItems(result, [question, repeatedQuestion, finalAnswer])).toEqual(result);
    expect(reconcileActiveTurnItems([finalAnswer], [question])).toEqual([finalAnswer, question]);
  });

  it("matches reconstructed chat boundaries when their item ids rotate", () => {
    const result = reconcileTurnItems(
      [user("live-user", "command"), agent("live-agent")],
      [user("history-user", null), agent("history-agent")],
    );

    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      clientId: "command",
      id: "history-user",
      type: "userMessage",
    });
    expect(result[1]).toMatchObject({ id: "history-agent", text: "Done", type: "agentMessage" });
  });

  it("preserves the multiplicity of legitimate repeated agent messages", () => {
    const result = reconcileTurnItems(
      [agent("cached", "Again")],
      [agent("first", "Again"), agent("second", "Again")],
    );

    expect(result.filter((item) => item.type === "agentMessage")).toHaveLength(2);
  });

  it("matches compactions by their order when projections give them different ids", () => {
    const result = reconcileTurnItems(
      [
        user("user", null),
        { id: "live-1", type: "contextCompaction" },
        { id: "live-2", type: "contextCompaction" },
      ],
      [
        { id: "generated:1", type: "contextCompaction" },
        { id: "generated:2", type: "contextCompaction" },
      ],
    );

    expect(result.map((item) => item.id)).toEqual(["user", "generated:1", "generated:2"]);
  });

  it("preserves the pre-turn marker when canonical history replaces a live item", () => {
    const cached = {
      ...({ id: "compaction", type: "contextCompaction" } as const),
      codewideLifecyclePhase: "started" as const,
      codewidePreTurn: true,
    };
    const incoming: ThreadItem = { id: "compaction", type: "contextCompaction" };

    expect(reconcileTurnItems([cached], [incoming])).toEqual([
      expect.objectContaining({ codewidePreTurn: true }),
    ]);
    expect(reconcileTurnItems([cached], [incoming])[0]).not.toHaveProperty(
      "codewideLifecyclePhase",
    );
  });

  it("preserves lifecycle phase when an active snapshot replaces a live item", () => {
    const cached = {
      ...({ id: "compaction", type: "contextCompaction" } as const),
      codewideLifecyclePhase: "started" as const,
      codewidePreTurn: true,
    };
    const incoming: ThreadItem = { id: "compaction", type: "contextCompaction" };

    expect(reconcileActiveTurnItems([cached], [incoming])).toEqual([
      expect.objectContaining({
        codewideLifecyclePhase: "started",
        codewidePreTurn: true,
      }),
    ]);
  });

  it("preserves richer streamed agent text across a bounded active snapshot", () => {
    const cached = [agent("agent", "A complete streamed update")];
    const incoming = [agent("agent", "A complete")];

    expect(reconcileActiveTurnItems(cached, incoming)).toEqual([
      expect.objectContaining({ text: "A complete streamed update" }),
    ]);
  });
});

import type { Thread } from "@codewide/codex-protocol/v0.155.1/v2";
import { describe, expect, it } from "vitest";
import wireReference from "../../codex-protocol/test/content-reference.json";
import { commandOutputReferences } from "../src/command-output";

import {
  projectedQuestionHistory,
  applyThreadEvent,
  applyThreadEventsImmutable,
  applyThreadProjectionPatchesImmutable,
  MAX_LIVE_FIELD_CHARS,
  preserveProjectedTurnMetadata,
  projectedThreadExecutionSettings,
  projectedTurnMetadata,
  seedThreadExecutionSettings,
  threadProjectionNeedsAuthoritativeRepair,
  type TurnUsageProjection,
} from "../src/index.js";

describe("thread event projection", () => {
  it("preserves rollout question receipts when full App Server history omits the extension", () => {
    const cached = thread();
    const questions = [
      {
        itemId: "question-call",
        outcome: {
          answers: [{ answer: { kind: "text", values: ["Here"] }, questionId: "q" }],
          status: "answered",
        },
        questions: [{ id: "q", options: [], secret: false, title: "Where?" }],
      },
    ];
    cached.turns = cached.turns.map((turn) => ({ ...turn, codewide: { questions } }));
    const merged = preserveProjectedTurnMetadata(thread(), cached);
    expect(merged.turns.flatMap(projectedQuestionHistory)).toEqual(questions);
  });

  it("keeps lazy output references in order, including repeated chunks, until the final item replaces them", () => {
    const value = thread();
    const reference = {
      byteLength: 4,
      contentType: "text/plain; charset=utf-8",
      encoding: "utf8",
      id: "a".repeat(64),
    };
    const delta = event("item/commandExecution/outputDelta", {
      codewideContent: {
        fields: { "/delta": { ...reference, encoding: wireReference.encoding } },
        version: 1,
      },
      delta: "",
      itemId: "command",
    });
    const next = applyThreadEventsImmutable(value, [delta, delta]);
    const command = next.turns[0]?.items.find((item) => item.id === "command");
    expect(commandOutputReferences(command)).toEqual([reference, reference]);
    expect(
      commandOutputReferences(value.turns[0]?.items.find((item) => item.id === "command")),
    ).toEqual([]);
    expect(command).toMatchObject({ aggregatedOutput: "a\n" });

    const finalReference = { ...reference, byteLength: 8, id: "b".repeat(64) };
    applyThreadEvent(
      next,
      event("item/completed", {
        item: {
          ...command,
          aggregatedOutput: "",
          codewideContent: { fields: { "/aggregatedOutput": finalReference }, version: 1 },
          codewideOutputDeltas: undefined,
          status: "completed",
        },
      }),
    );
    expect(
      commandOutputReferences(next.turns[0]?.items.find((item) => item.id === "command")),
    ).toEqual([finalReference]);
  });
  it("applies companion patches without interpreting the conflicting raw event", () => {
    const value = thread();
    const next = applyThreadProjectionPatchesImmutable(value, [
      {
        operation: { kind: "threadName", threadName: "Companion name" },
        threadId: "thread",
        version: 1,
      },
    ]);

    expect(next.name).toBe("Companion name");
  });

  it("locks and releases direct input from companion status changes", () => {
    const status = (params: Record<string, unknown>) => ({
      codewideThreadPatch: { operation: { kind: "threadStatus" }, threadId: "thread", version: 1 },
      method: "thread/status/changed",
      params: { status: { type: "idle" }, threadId: "thread", ...params },
    });
    const locked = applyThreadEventsImmutable(thread(), [status({ canAcceptDirectInput: false })]);
    expect(locked.canAcceptDirectInput).toBe(false);
    expect(applyThreadEventsImmutable(locked, [status({})]).canAcceptDirectInput).toBe(false);
    expect(
      applyThreadEventsImmutable(locked, [status({ canAcceptDirectInput: true })])
        .canAcceptDirectInput,
    ).toBe(true);
  });

  it("does not report a missing delta prerequisite as projected", () => {
    const value = thread();
    const beforeUpdatedAt = value.updatedAt;

    expect(
      applyThreadEvent(
        value,
        event("item/agentMessage/delta", {
          delta: "lost",
          itemId: "missing-agent",
        }),
      ),
    ).toBe(false);
    expect(value.updatedAt).toBe(beforeUpdatedAt);
  });
  it("preserves the complete agent response while bounding hidden live output", () => {
    const value = thread();
    const hugeDelta = "x".repeat(MAX_LIVE_FIELD_CHARS);
    for (let index = 0; index < 20; index += 1) {
      applyThreadEvent(
        value,
        event("item/commandExecution/outputDelta", { delta: hugeDelta, itemId: "command" }),
      );
      applyThreadEvent(
        value,
        event("item/agentMessage/delta", { delta: hugeDelta, itemId: "agent" }),
      );
    }
    const command = value.turns[0]?.items.find((item) => item.type === "commandExecution");
    const agent = value.turns[0]?.items.find((item) => item.type === "agentMessage");
    expect(
      command?.type === "commandExecution" ? command.aggregatedOutput?.length : 0,
    ).toBeLessThanOrEqual(MAX_LIVE_FIELD_CHARS);
    expect(agent?.type === "agentMessage" ? agent.text : "").toBe(`hello${hugeDelta.repeat(20)}`);
  });

  it("streams agent, plan, command and reasoning deltas into the cached thread", () => {
    const value = thread();
    const events: Array<Record<string, unknown>> = [
      event("item/agentMessage/delta", { delta: " world", itemId: "agent" }),
      event("item/plan/delta", { delta: " two", itemId: "plan" }),
      event("item/commandExecution/outputDelta", { delta: "b\n", itemId: "command" }),
      event("item/reasoning/summaryPartAdded", { itemId: "reasoning", summaryIndex: 0 }),
      event("item/reasoning/summaryTextDelta", {
        delta: "summary",
        itemId: "reasoning",
        summaryIndex: 0,
      }),
      event("item/reasoning/textDelta", { contentIndex: 0, delta: "detail", itemId: "reasoning" }),
      event("item/mcpToolCall/progress", { itemId: "mcp", message: "Reading 12 files" }),
      event("turn/plan/updated", {
        explanation: "Ship safely",
        plan: [{ status: "inProgress", step: "Test" }],
      }),
      event("turn/diff/updated", { diff: "--- a/x\n+++ b/x\n+done\n" }),
      usageEvent(turnUsageProjection()),
    ];
    expect(events.every((payload) => applyThreadEvent(value, payload))).toBe(true);
    expect(value.turns[0]?.items).toMatchObject([
      { clientId: "client-1", type: "userMessage" },
      { text: "hello world", type: "agentMessage" },
      { text: "one two", type: "plan" },
      { aggregatedOutput: "a\nb\n", type: "commandExecution" },
      { content: ["detail"], summary: ["summary"], type: "reasoning" },
      { progress: ["Reading 12 files"], type: "mcpToolCall" },
    ]);
    expect(value.turns[0]?.items).toContainEqual(
      expect.objectContaining({ clientId: "client-1", type: "userMessage" }),
    );
    expect(value.turns[0]).toMatchObject({
      codewide: {
        diff: "--- a/x\n+++ b/x\n+done\n",
        plan: { explanation: "Ship safely", steps: [{ status: "inProgress", step: "Test" }] },
        usage: { modelContextWindow: 200_000, turn: { tokens: { totalTokens: 12 } } },
      },
    });
  });

  it("repairs missing reasoning arrays before applying stream deltas", () => {
    const value = thread();
    const reasoning = value.turns[0]?.items.find((item) => item.type === "reasoning");
    if (reasoning?.type !== "reasoning") {
      throw new Error("Reasoning fixture is missing");
    }
    Reflect.deleteProperty(reasoning, "summary");
    Reflect.deleteProperty(reasoning, "content");

    expect(
      applyThreadEvent(
        value,
        event("item/reasoning/summaryTextDelta", {
          delta: "summary",
          itemId: "reasoning",
          summaryIndex: 0,
        }),
      ),
    ).toBe(true);
    expect(
      applyThreadEvent(
        value,
        event("item/reasoning/textDelta", {
          contentIndex: 0,
          delta: "detail",
          itemId: "reasoning",
        }),
      ),
    ).toBe(true);
    expect(reasoning.summary).toEqual(["summary"]);
    expect(reasoning.content).toEqual(["detail"]);
  });

  it("names the server's model only while the thread still runs that model", () => {
    const thread = { id: "thread-1", turns: [] } as unknown as Parameters<
      typeof seedThreadExecutionSettings
    >[0];
    const base = {
      approvalPolicy: "never",
      effort: null,
      permissions: ":workspace",
      sandboxPolicy: "workspaceWrite",
    };
    seedThreadExecutionSettings(thread, {
      ...base,
      model: "claude-opus-5-5",
      modelLabel: "Opus 5.5",
    });
    expect(projectedThreadExecutionSettings(thread)?.modelLabel).toBe("Opus 5.5");
    // An update without a label keeps it for the same model and drops it for another.
    seedThreadExecutionSettings(thread, { ...base, model: "claude-opus-5-5" });
    expect(projectedThreadExecutionSettings(thread)?.modelLabel).toBe("Opus 5.5");
    seedThreadExecutionSettings(thread, { ...base, model: "sonnet" });
    expect(projectedThreadExecutionSettings(thread)?.modelLabel).toBeNull();
  });

  it("ignores events for another thread", () => {
    const value = thread();
    expect(
      applyThreadEvent(value, {
        method: "thread/name/updated",
        params: { name: "Wrong", threadId: "other" },
      }),
    ).toBe(false);
    expect(value.name).toBe("Thread");
  });

  it("projects the current threadName field from the generated protocol", () => {
    const value = thread();
    expect(applyThreadEvent(value, event("thread/name/updated", { threadName: "Renamed" }))).toBe(
      true,
    );
    expect(value.name).toBe("Renamed");
  });

  it("preserves usage when turn/completed replaces the live turn", () => {
    const value = thread();
    const usage = turnUsageProjection();
    applyThreadEvent(value, usageEvent(usage));
    const completed = structuredClone(value.turns[0]!);
    completed.status = "completed";
    completed.completedAt = 2;
    delete (completed as typeof completed & { codewide?: unknown }).codewide;

    applyThreadEvent(value, event("turn/completed", { turn: completed }));

    expect(projectedTurnMetadata(value.turns[0]!)?.usage).toEqual(usage);
  });

  it("replaces usage with the authoritative companion projection", () => {
    const value = thread();
    const first = turnUsageProjection();
    const second = {
      ...turnUsageProjection(),
      turn: {
        ...turnUsageProjection().turn,
        tokens: { ...turnUsageProjection().turn.tokens, totalTokens: 30 },
      },
    };
    applyThreadEvent(value, usageEvent(first));
    applyThreadEvent(value, usageEvent(second));
    expect(projectedTurnMetadata(value.turns[0]!)?.usage).toEqual(second);
  });

  it("does not erase the live user prompt when completion contains only the final answer", () => {
    const value = thread();
    const completed = {
      ...structuredClone(value.turns[0]!),
      completedAt: 2,
      items: [structuredClone(value.turns[0]!.items[1]!)],
      status: "completed",
    } as Thread["turns"][number];

    applyThreadEvent(value, event("turn/completed", { turn: completed }));

    expect(value.turns[0]?.items.map((item) => item.type)).toEqual([
      "userMessage",
      "agentMessage",
      "plan",
      "commandExecution",
      "reasoning",
      "mcpToolCall",
    ]);
    expect(value.turns[0]?.items[0]).toMatchObject({ clientId: "client-1", type: "userMessage" });
  });

  it("does not stack live and completed chat boundaries when their item ids rotate", () => {
    const value = thread();
    const completed = {
      ...structuredClone(value.turns[0]!),
      completedAt: 2,
      items: [
        {
          clientId: null,
          content: [{ text: "go", text_elements: [], type: "text" }],
          id: "history-user",
          type: "userMessage",
        },
        {
          delivery: null,
          id: "history-agent",
          memoryCitation: null,
          phase: "final_answer",
          questions: null,
          text: "hello",
          type: "agentMessage",
        },
      ],
      status: "completed",
    } as Thread["turns"][number];

    applyThreadEvent(value, event("turn/completed", { turn: completed }));

    expect(value.turns[0]?.items.filter((item) => item.type === "userMessage")).toEqual([
      expect.objectContaining({ clientId: "client-1", id: "history-user" }),
    ]);
    expect(value.turns[0]?.items.filter((item) => item.type === "agentMessage")).toEqual([
      expect.objectContaining({ id: "history-agent", text: "hello" }),
    ]);
    expect(value.turns[0]?.items.some((item) => item.type === "commandExecution")).toBe(true);
  });

  it("replaces a rollout summary placeholder as soon as the live agent text catches up", () => {
    const value = thread();
    value.turns[0]!.items = [
      value.turns[0]!.items[0]!,
      {
        delivery: null,
        id: "turn:agent",
        memoryCitation: null,
        phase: null,
        questions: null,
        text: "Fresh progress",
        type: "agentMessage",
      },
    ];

    applyThreadEvent(
      value,
      event("item/started", {
        item: {
          delivery: null,
          id: "live-agent",
          memoryCitation: null,
          phase: null,
          questions: null,
          text: "",
          type: "agentMessage",
        },
      }),
    );
    applyThreadEvent(
      value,
      event("item/agentMessage/delta", { delta: "Fresh ", itemId: "live-agent" }),
    );
    expect(value.turns[0]!.items.filter((item) => item.type === "agentMessage")).toHaveLength(2);
    applyThreadEvent(
      value,
      event("item/agentMessage/delta", { delta: "progress", itemId: "live-agent" }),
    );

    expect(value.turns[0]!.items.filter((item) => item.type === "agentMessage")).toEqual([
      expect.objectContaining({ id: "live-agent", text: "Fresh progress" }),
    ]);

    applyThreadEvent(
      value,
      event("item/completed", {
        item: {
          delivery: null,
          id: "live-agent",
          memoryCitation: null,
          phase: null,
          questions: null,
          text: "Fresh progress",
          type: "agentMessage",
        },
      }),
    );
    applyThreadEvent(
      value,
      event("item/completed", {
        item: {
          delivery: null,
          id: "live-agent",
          memoryCitation: null,
          phase: null,
          questions: null,
          text: "Fresh progress",
          type: "agentMessage",
        },
      }),
    );

    expect(value.turns[0]!.items.filter((item) => item.type === "agentMessage")).toEqual([
      expect.objectContaining({ id: "live-agent", text: "Fresh progress" }),
    ]);
  });

  it("preserves item lifecycle phase for live pre-turn rendering", () => {
    const value = thread();
    value.turns[0]!.items = [];
    applyThreadEvent(
      value,
      event("item/started", {
        item: { id: "compaction", type: "contextCompaction" },
      }),
    );

    expect(value.turns[0]?.items.find((item) => item.id === "compaction")).toEqual(
      expect.objectContaining({ codewideLifecyclePhase: "started", codewidePreTurn: true }),
    );

    applyThreadEvent(
      value,
      event("item/started", {
        item: {
          clientId: "client",
          content: [{ text: "go", text_elements: [], type: "text" }],
          id: "user",
          type: "userMessage",
        },
      }),
    );
    applyThreadEvent(
      value,
      event("item/completed", {
        item: { id: "compaction", type: "contextCompaction" },
      }),
    );
    expect(value.turns[0]?.items.find((item) => item.id === "compaction")).toEqual(
      expect.objectContaining({ codewideLifecyclePhase: "completed", codewidePreTurn: true }),
    );
  });

  it("does not stack one user prompt when live item ids rotate", () => {
    const value = thread();
    applyThreadEvent(
      value,
      event("item/started", {
        item: {
          clientId: null,
          content: [{ text: "go", text_elements: [], type: "text" }],
          id: "live-user-with-another-id",
          type: "userMessage",
        },
      }),
    );

    expect(value.turns[0]?.items.filter((item) => item.type === "userMessage")).toEqual([
      expect.objectContaining({ clientId: "client-1", id: "live-user-with-another-id" }),
    ]);
  });

  it("hydrates persisted turn usage without changing protocol items", () => {
    const value = thread();
    const usage = turnUsageProjection();
    applyThreadEvent(value, usageEvent(usage));
    expect(projectedTurnMetadata(value.turns[0]!)?.usage).toEqual(usage);
    expect(value.turns[0]!.items).toHaveLength(6);
  });

  it("preserves live metadata across a full thread refresh", () => {
    const cached = thread();
    applyThreadEvent(cached, event("turn/diff/updated", { diff: "+live" }));
    const incoming = structuredClone(cached);
    delete (incoming.turns[0] as (typeof incoming.turns)[0] & { codewide?: unknown }).codewide;

    const merged = preserveProjectedTurnMetadata(incoming, cached);

    expect(projectedTurnMetadata(merged.turns[0]!)?.diff).toBe("+live");
  });

  it("preserves active item lifecycle until a terminal snapshot replaces the turn", () => {
    const cached = thread();
    cached.turns[0]!.items = [];
    applyThreadEvent(
      cached,
      event("item/started", {
        item: { id: "compaction", type: "contextCompaction" },
      }),
    );
    const incoming = structuredClone(cached);
    const incomingCompaction = incoming.turns[0]!.items[0]!;
    Reflect.deleteProperty(incomingCompaction, "codewideLifecyclePhase");
    Reflect.deleteProperty(incomingCompaction, "codewidePreTurn");
    const terminalIncoming = structuredClone(incoming);

    const active = preserveProjectedTurnMetadata(incoming, cached);
    expect(active.turns[0]?.items[0]).toEqual(
      expect.objectContaining({
        codewideLifecyclePhase: "started",
        codewidePreTurn: true,
      }),
    );
    applyThreadEvent(
      active,
      event("item/completed", {
        item: { id: "compaction", type: "contextCompaction" },
      }),
    );
    expect(active.turns[0]?.items[0]).toEqual(
      expect.objectContaining({ codewideLifecyclePhase: "completed" }),
    );

    terminalIncoming.turns[0]!.status = "completed";
    terminalIncoming.turns[0]!.completedAt = 2;
    const terminal = preserveProjectedTurnMetadata(terminalIncoming, active);
    expect(terminal.turns[0]?.items[0]).not.toHaveProperty("codewideLifecyclePhase");
  });

  it("preserves metadata without reading absent items from a recovery envelope", () => {
    const cached = thread();
    applyThreadEvent(cached, event("turn/diff/updated", { diff: "+live" }));
    const incoming = structuredClone(cached);
    Reflect.deleteProperty(incoming.turns[0]!, "items");
    Reflect.deleteProperty(incoming.turns[0]!, "codewide");

    const merged = preserveProjectedTurnMetadata(incoming, cached);

    expect(merged.turns[0]).not.toHaveProperty("items");
    expect(projectedTurnMetadata(merged.turns[0]!)?.diff).toBe("+live");
  });

  it("does not present historical turn execution as current thread settings", () => {
    const value = thread();
    Object.assign(value.turns[0]!, {
      codewide: {
        execution: {
          effort: "high",
          model: "gpt-cached",
          modelSource: "settings",
          permissions: ":workspace",
        },
      },
    });
    expect(projectedThreadExecutionSettings(value)).toBeNull();
  });

  it("reads current model and effort from the App Server thread, ahead of old projected settings", () => {
    const value = seedThreadExecutionSettings(thread(), {
      effort: "medium",
      model: "gpt-5.6-sol",
      permissions: null,
    });
    Object.assign(value, {
      model: "gpt-6-astra",
      reasoningEffort: "high",
      serviceTier: "priority",
    });
    expect(projectedThreadExecutionSettings(value)).toMatchObject({
      effort: "high",
      model: "gpt-6-astra",
      serviceTier: "priority",
    });
  });

  it("does not replace a null or missing server effort with an old effort", () => {
    const value = seedThreadExecutionSettings(thread(), {
      effort: "high",
      model: "gpt-5.6-sol",
      permissions: null,
    });
    Object.assign(value, { model: "gpt-6-astra", reasoningEffort: null });
    expect(projectedThreadExecutionSettings(value)?.effort).toBeNull();
    Reflect.deleteProperty(value, "reasoningEffort");
    expect(projectedThreadExecutionSettings(value)?.effort).toBeNull();
  });

  it("keeps an explicit standard tier from the thread ahead of cached Fast settings", () => {
    const value = seedThreadExecutionSettings(thread(), {
      effort: "high",
      model: "gpt-6-sol",
      permissions: null,
      serviceTier: "priority",
    });
    Object.assign(value, { serviceTier: null });
    expect(projectedThreadExecutionSettings(value)?.serviceTier).toBeNull();
  });

  it("rejects invalid direct model fields instead of falling back to an older model", () => {
    const value = seedThreadExecutionSettings(thread(), {
      effort: "high",
      model: "gpt-5.6-sol",
      permissions: null,
    });
    for (const model of [null, undefined, "", 42, {}]) {
      Object.assign(value, { model });
      expect(projectedThreadExecutionSettings(value)).toBeNull();
    }
  });

  it("updates direct settings when a newer App Server settings notification arrives", () => {
    const value = Object.assign(thread(), { model: "gpt-5.6-sol", reasoningEffort: "medium" });
    applyThreadEvent(
      value,
      event("thread/settings/updated", {
        threadSettings: { effort: "high", model: "gpt-6-astra", serviceTier: "priority" },
      }),
    );
    expect(projectedThreadExecutionSettings(value)).toMatchObject({
      effort: "high",
      model: "gpt-6-astra",
      serviceTier: "priority",
    });
  });

  it("takes the server's name of a model from a live settings change and snapshots it per turn", () => {
    const value = Object.assign(thread(), { model: "gpt-5.6-sol", reasoningEffort: "medium" });
    applyThreadEvent(
      value,
      event("thread/settings/updated", {
        threadSettings: { effort: "high", model: "claude-opus-5-5", modelLabel: "Opus 5.5" },
      }),
    );
    expect(projectedThreadExecutionSettings(value)?.modelLabel).toBe("Opus 5.5");
  });

  it("does not inherit old execution authority across authoritative snapshot replacement", () => {
    const cached = seedThreadExecutionSettings(thread(), {
      effort: "high",
      model: "gpt-5.6-sol",
      permissions: null,
    });
    expect(
      projectedThreadExecutionSettings(preserveProjectedTurnMetadata(thread(), cached)),
    ).toBeNull();
    const incoming = Object.assign(thread(), { model: "gpt-6-astra", reasoningEffort: "max" });
    expect(
      projectedThreadExecutionSettings(preserveProjectedTurnMetadata(incoming, cached)),
    ).toMatchObject({ effort: "max", model: "gpt-6-astra" });
  });

  it("snapshots authoritative thread settings when a turn starts", () => {
    const value = thread();
    value.turns = [];
    applyThreadEvent(
      value,
      event("thread/settings/updated", {
        threadSettings: {
          activePermissionProfile: { extends: null, id: ":workspace" },
          approvalPolicy: "on-request",
          effort: "high",
          model: "gpt-5.6-sol",
          sandboxPolicy: { type: "workspaceWrite" },
        },
      }),
    );
    expect(projectedThreadExecutionSettings(value)).toMatchObject({
      approvalPolicy: "on-request",
      permissions: ":workspace",
      sandboxPolicy: "workspaceWrite",
    });
    const started = thread().turns[0]!;
    applyThreadEvent(value, event("turn/started", { turn: started }));

    expect(projectedTurnMetadata(value.turns[0]!)?.execution).toEqual({
      effort: "high",
      model: "gpt-5.6-sol",
      modelLabel: null,
      modelSource: "settings",
      permissions: ":workspace",
    });

    applyThreadEvent(
      value,
      event("thread/settings/updated", {
        threadSettings: { activePermissionProfile: null, effort: "medium", model: "gpt-5.6-terra" },
      }),
    );
    expect(projectedTurnMetadata(value.turns[0]!)?.execution?.model).toBe("gpt-5.6-sol");
  });

  it("normalizes a metadata-only started turn before live items arrive", () => {
    const value = thread();
    const sparseTurn = structuredClone(value.turns[0]!) as unknown as Record<string, unknown>;
    delete sparseTurn["items"];
    delete sparseTurn["itemsView"];
    value.turns = [];

    const started = applyThreadEventsImmutable(value, [
      event("turn/started", { turn: sparseTurn }),
    ]);

    expect(started.turns[0]).toMatchObject({ id: "turn", items: [], itemsView: "full" });
    expect(() => started.turns[0]?.items.length).not.toThrow();

    const withUserMessage = applyThreadEventsImmutable(started, [
      event("item/started", {
        item: {
          clientId: "live-client",
          content: [{ text: "hello", text_elements: [], type: "text" }],
          id: "live-user",
          type: "userMessage",
        },
      }),
    ]);
    expect(withUserMessage.turns[0]?.items).toEqual([
      expect.objectContaining({ id: "live-user", type: "userMessage" }),
    ]);
  });

  it("applies a model reroute only to the addressed turn", () => {
    const value = seedThreadExecutionSettings(thread(), {
      effort: "high",
      model: "gpt-5.6-sol",
      permissions: ":workspace",
    });
    const older = structuredClone(value.turns[0]!);
    older.id = "older";
    value.turns.unshift(older);

    applyThreadEvent(value, event("model/rerouted", { toModel: "gpt-5.6-terra" }));

    expect(projectedTurnMetadata(value.turns[1]!)?.execution).toMatchObject({
      model: "gpt-5.6-terra",
      modelSource: "reroute",
    });
    expect(projectedTurnMetadata(value.turns[0]!)?.execution?.model).toBe("gpt-5.6-sol");
  });

  it("does not invent execution provenance for completed history", () => {
    const value = thread();
    value.turns[0]!.status = "completed";
    seedThreadExecutionSettings(value, { effort: null, model: "current-model", permissions: null });
    expect(projectedTurnMetadata(value.turns[0]!)?.execution).toBeUndefined();
  });

  it("projects live deltas immutably without cloning unrelated turns", () => {
    const value = thread();
    const unrelated = structuredClone(value.turns[0]!);
    unrelated.id = "older-turn";
    value.turns.unshift(unrelated);

    const updated = applyThreadEventsImmutable(value, [
      event("item/agentMessage/delta", { delta: " live", itemId: "agent" }),
    ]);

    expect(updated).not.toBe(value);
    expect(updated.turns[0]).toBe(value.turns[0]);
    expect(updated.turns[1]).not.toBe(value.turns[1]);
    expect(updated.turns[1]?.items[0]).toBe(value.turns[1]?.items[0]);
    expect(updated.turns[1]?.items[1]).not.toBe(value.turns[1]?.items[1]);
    expect(updated.turns[1]?.items[1]).toMatchObject({ text: "hello live", type: "agentMessage" });
    expect(value.turns[1]?.items[1]).toMatchObject({ text: "hello", type: "agentMessage" });

    const continued = applyThreadEventsImmutable(updated, [
      event("item/agentMessage/delta", { delta: " again", itemId: "agent" }),
    ]);
    expect(continued.turns[1]?.items[1]).toMatchObject({
      text: "hello live again",
      type: "agentMessage",
    });
  });

  it("detects a delta whose item prerequisite was lost", () => {
    expect(
      threadProjectionNeedsAuthoritativeRepair(thread(), [
        {
          operation: {
            delta: "tail",
            itemId: "missing",
            itemType: "agentMessage",
            kind: "itemTextDelta",
            turnId: "turn",
          },
          threadId: "thread",
          version: 1,
        },
      ]),
    ).toBe(true);
  });

  it("accepts a contiguous delta whose item is already projected", () => {
    expect(
      threadProjectionNeedsAuthoritativeRepair(thread(), [
        {
          operation: {
            delta: " tail",
            itemId: "agent",
            itemType: "agentMessage",
            kind: "itemTextDelta",
            turnId: "turn",
          },
          threadId: "thread",
          version: 1,
        },
      ]),
    ).toBe(false);
  });

  it("does not require authoritative detail repair for thread-list progress", () => {
    expect(
      threadProjectionNeedsAuthoritativeRepair(thread(), [
        {
          operation: {
            kind: "threadProgress",
            summary: {
              activity: true,
              conversationMessage: true,
              finalAgentResponse: false,
              previewText: "Partial answer",
            },
          },
          threadId: "thread",
          version: 1,
        },
      ]),
    ).toBe(false);
  });

  it("accepts a self-contained full completion and repairs a sparse completion", () => {
    const value = thread();
    const full = {
      operation: { kind: "turnCompleted", turn: { ...value.turns[0]!, status: "completed" } },
      threadId: "thread",
      version: 1,
    } as const;
    expect(threadProjectionNeedsAuthoritativeRepair(value, [full])).toBe(false);
    expect(
      threadProjectionNeedsAuthoritativeRepair(value, [
        {
          ...full,
          operation: {
            kind: "turnCompleted",
            turn: { ...value.turns[0]!, itemsView: "summary", status: "completed" },
          },
        },
      ]),
    ).toBe(true);
  });
});

function event(method: string, params: Record<string, unknown>): Record<string, unknown> {
  const operation = semanticOperation(method);
  return {
    codewideThreadPatch: { operation, threadId: "thread", version: 1 },
    method,
    params: { threadId: "thread", turnId: "turn", ...params },
  };
}

function semanticOperation(method: string): Record<string, unknown> {
  switch (method) {
    case "thread/name/updated":
      return { kind: "threadName" };
    case "thread/settings/updated":
      return { kind: "threadSettings" };
    case "turn/started":
      return { kind: "turnStarted" };
    case "turn/completed":
      return { kind: "turnCompleted" };
    case "model/rerouted":
      return { kind: "modelRerouted" };
    case "item/started":
      return { itemPhase: "started", kind: "itemUpsert" };
    case "item/completed":
      return { itemPhase: "completed", kind: "itemUpsert" };
    case "item/agentMessage/delta":
      return { itemType: "agentMessage", kind: "itemTextDelta" };
    case "item/plan/delta":
      return { itemType: "plan", kind: "itemTextDelta" };
    case "item/commandExecution/outputDelta":
      return { itemType: "commandExecution", kind: "itemTextDelta" };
    case "item/mcpToolCall/progress":
      return { kind: "mcpProgress" };
    case "turn/plan/updated":
      return { kind: "turnPlan" };
    case "turn/diff/updated":
      return { kind: "turnDiff" };
    case "item/reasoning/summaryPartAdded":
      return { field: "summary", kind: "reasoningPart" };
    case "item/reasoning/summaryTextDelta":
      return { field: "summary", kind: "reasoningDelta" };
    case "item/reasoning/textDelta":
      return { field: "content", kind: "reasoningDelta" };
    default:
      throw new Error(`Missing semantic test operation for ${method}`);
  }
}

function usageEvent(usage: TurnUsageProjection): Record<string, unknown> {
  return {
    codewideThreadPatch: {
      operation: { kind: "tokenUsage", usage },
      threadId: "thread",
      version: 1,
    },
    method: "thread/tokenUsage/updated",
    params: { threadId: "thread", tokenUsage: {}, turnId: "turn" },
  };
}

function turnUsageProjection(): TurnUsageProjection {
  const tokens = {
    cachedInputTokens: 4,
    cacheWriteInputTokens: 0,
    inputTokens: 8,
    outputTokens: 4,
    reasoningOutputTokens: 1,
    totalTokens: 12,
  };
  return {
    latestRequest: tokens,
    modelContextWindow: 200_000,
    status: "live",
    thread: {
      cost: null,
      tokens: {
        ...tokens,
        cachedInputTokens: 20,
        inputTokens: 30,
        outputTokens: 12,
        reasoningOutputTokens: 4,
        totalTokens: 42,
      },
    },
    turn: { cost: null, tokens },
    version: 1,
  };
}

function thread(): Thread {
  return {
    agentNickname: null,
    agentRole: null,
    canAcceptDirectInput: true,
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
    id: "thread",
    model: null,
    modelProvider: "openai",
    name: "Thread",
    originator: null,
    parentThreadId: null,
    path: null,
    preview: "preview",
    projectId: null,
    reasoningEffort: null,
    recencyAt: 1,
    section: null,
    sectionEnteredAt: null,
    sessionId: "thread",
    source: "appServer",
    status: { activeFlags: [], type: "active" },
    threadSource: null,
    turns: [
      {
        completedAt: null,
        durationMs: null,
        error: null,
        id: "turn",
        items: [
          {
            clientId: "client-1",
            content: [{ text: "go", text_elements: [], type: "text" }],
            id: "user",
            type: "userMessage",
          },
          {
            delivery: null,
            id: "agent",
            memoryCitation: null,
            phase: null,
            questions: null,
            text: "hello",
            type: "agentMessage",
          },
          { id: "plan", text: "one", type: "plan" },
          {
            aggregatedOutput: "a\n",
            command: "x",
            commandActions: [],
            cwd: "/workspace",
            durationMs: null,
            exitCode: null,
            id: "command",
            pluginId: null,
            processId: null,
            scriptPath: null,
            source: "agent",
            status: "inProgress",
            type: "commandExecution",
          },
          { content: [], id: "reasoning", summary: [], type: "reasoning" },
          {
            appContext: null,
            arguments: {},
            durationMs: null,
            error: null,
            id: "mcp",
            pluginId: null,
            readOnlyHint: true,
            result: null,
            server: "repo",
            status: "inProgress",
            tool: "search",
            type: "mcpToolCall",
          },
        ],
        itemsView: "full",
        startedAt: 1,
        status: "inProgress",
      },
    ],
    updatedAt: 1,
  };
}

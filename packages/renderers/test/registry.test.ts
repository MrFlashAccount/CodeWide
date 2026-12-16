import { performance } from "node:perf_hooks";

import {
  connectionId,
  KNOWN_ITEM_TYPES,
  normalizeThread,
  normalizeThreadItem,
} from "@codewide/domain";
import type { Thread } from "@codewide/codex-protocol/v0.155.1/v2";
import { createLargeFixtureThread } from "@codewide/fixtures";
import { describe, expect, it } from "vitest";

import wireReference from "../../codex-protocol/test/content-reference.json";
import { renderRegistry, toRenderBlock } from "../src/index.js";

describe("renderer registry", () => {
  it.each([wireReference.encoding, "utf8", "utf16"])(
    "validates the message reference encoding %s",
    (encoding) => {
      const reference = { ...wireReference, encoding };
      const item = normalizeThreadItem(
        connectionId("server"),
        "thread",
        "turn",
        {
          codewideContent: { fields: { "/text": reference }, version: 1 },
          id: "answer",
          text: "prefix",
          type: "agentMessage",
        },
        0,
      );
      expect(toRenderBlock(item).content?.fields["/text"]).toStrictEqual(
        encoding === "utf16" ? undefined : { ...reference, encoding: "utf8" },
      );
    },
  );

  it("has an explicit renderer for every known App Server item", () => {
    expect(new Set(Object.keys(renderRegistry))).toEqual(KNOWN_ITEM_TYPES);
  });

  it("renders every item in a large deterministic fixture", () => {
    const fixture = createLargeFixtureThread(1000);
    const server = connectionId("renderer-fixture");
    const items = normalizeThread(server, fixture).turns.flatMap((turn) => turn.items);
    const started = performance.now();
    const blocks = items.map(toRenderBlock);
    const elapsedMs = performance.now() - started;

    expect(blocks).toHaveLength(2000);
    expect(blocks.filter((block) => block.kind === "unknown")).toEqual([]);
    expect(blocks.every((block) => block.title.length > 0)).toBe(true);
    expect(elapsedMs).toBeLessThan(2000);
  });

  it("uses a bounded inspectable fallback for future items", () => {
    const block = toRenderBlock({
      connectionId: connectionId("server"),
      itemId: "item",
      key: "server/thread/turn/item",
      payload: { content: "x".repeat(20_000), id: "item", type: "futureThing" },
      threadId: "thread",
      turnId: "turn",
      type: "futureThing",
      unknown: true,
    });
    expect(block.kind).toBe("unknown");
    expect(block.body?.length).toBeLessThan(8300);
    expect(block.raw).toEqual(expect.objectContaining({ type: "futureThing" }));
  });

  it("titles a dynamic tool call with its primary argument", () => {
    const block = (tool: string, args: unknown) =>
      toRenderBlock({
        connectionId: connectionId("server"),
        itemId: tool,
        key: `server/thread/turn/${tool}`,
        payload: { arguments: args, id: tool, status: "completed", tool, type: "dynamicToolCall" },
        threadId: "thread",
        turnId: "turn",
        type: "dynamicToolCall",
        unknown: false,
      });
    expect(block("Read", { file_path: "src/a.ts", limit: 20 }).title).toBe("Read src/a.ts");
    expect(block("Grep", { path: "src", pattern: "TODO" }).title).toBe("Grep TODO");
    expect(block("LS", { path: "/repo" }).title).toBe("LS /repo");
    expect(block("Agent", { prompt: "summarize" }).title).toBe("Agent");
    expect(block("Read", "src/a.ts").title).toBe("Read");
  });

  it("projects hook prompt fragments as Markdown instead of JSON", () => {
    const block = toRenderBlock({
      connectionId: connectionId("server"),
      itemId: "hook",
      key: "server/thread/turn/hook",
      payload: {
        fragments: [
          { hookRunId: "one", text: "## Verify" },
          { hookRunId: "two", text: "- [x] Tests" },
        ],
        id: "hook",
        type: "hookPrompt",
      },
      threadId: "thread",
      turnId: "turn",
      type: "hookPrompt",
      unknown: false,
    });
    expect(block.body).toBe("## Verify\n\n- [x] Tests");
  });

  it("keeps the latest thinking text when the server streams content without a summary", () => {
    const block = toRenderBlock({
      connectionId: connectionId("server"),
      itemId: "reasoning",
      key: "server/thread/turn/reasoning",
      payload: {
        content: ["Inspecting history", "Planning pagination repair…"],
        id: "reasoning",
        summary: [],
        type: "reasoning",
      },
      threadId: "thread",
      turnId: "turn",
      type: "reasoning",
      unknown: false,
    });
    expect(block.body).toBe("Inspecting history\nPlanning pagination repair…");
  });

  it("renders context compaction as a running lifecycle state until completion", () => {
    const running = toRenderBlock({
      connectionId: connectionId("server"),
      itemId: "compaction",
      key: "server/thread/turn/compaction",
      payload: { codewideLifecyclePhase: "started", id: "compaction", type: "contextCompaction" },
      threadId: "thread",
      turnId: "turn",
      type: "contextCompaction",
      unknown: false,
    });
    expect(running).toEqual(
      expect.objectContaining({
        status: "inProgress",
        title: "Compacting context",
      }),
    );

    const completed = toRenderBlock({
      connectionId: connectionId("server"),
      itemId: "compaction",
      key: "server/thread/turn/compaction-completed",
      payload: { codewideLifecyclePhase: "completed", id: "compaction", type: "contextCompaction" },
      threadId: "thread",
      turnId: "turn",
      type: "contextCompaction",
      unknown: false,
    });
    expect(completed).toEqual(
      expect.objectContaining({
        status: "completed",
        title: "Context compacted",
      }),
    );
  });

  it("projects a synthetic 20,000-item thread without dropping blocks", () => {
    const synthetic: Thread = {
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
      id: "synthetic-20k",
      model: null,
      modelProvider: "openai",
      name: "20k renderer stress",
      originator: null,
      parentThreadId: null,
      path: null,
      preview: "stress",
      projectId: null,
      reasoningEffort: null,
      recencyAt: 1,
      section: null,
      sectionEnteredAt: null,
      sessionId: "synthetic-20k",
      source: "appServer",
      status: { type: "idle" },
      threadSource: null,
      turns: [
        {
          completedAt: 2,
          durationMs: 1000,
          error: null,
          id: "turn",
          items: Array.from({ length: 20_000 }, (_, index) => ({
            delivery: null,
            id: `item-${index}`,
            memoryCitation: null,
            phase: null,
            questions: null,
            text: `Result ${index}`,
            type: "agentMessage" as const,
          })),
          itemsView: "full",
          startedAt: 1,
          status: "completed",
        },
      ],
      updatedAt: 1,
    };
    const started = performance.now();
    const blocks =
      normalizeThread(connectionId("synthetic-renderer"), synthetic).turns[0]?.items.map(
        toRenderBlock,
      ) ?? [];
    const elapsedMs = performance.now() - started;
    expect(blocks).toHaveLength(20_000);
    expect(blocks.every((block) => block.kind === "agentMessage")).toBe(true);
    expect(elapsedMs).toBeLessThan(2000);
  });
});

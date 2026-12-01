import type { Thread } from "@codewide/codex-protocol/v0.155.1/v2";
import { describe, expect, it } from "vitest";

import {
  MAX_CACHED_THREAD_JSON_CHARS,
  MAX_CACHED_THREAD_TURNS,
  latestThreadMessagePreview,
  serializeThreadForCache,
} from "../src/data/thread-cache";

function threadWithTurns(turns: unknown[]): Thread {
  return { id: "thread", preview: "fixture", turns } as unknown as Thread;
}

describe("Android thread cache bounds", () => {
  it("projects the latest received message instead of the thread's first prompt", () => {
    const value = latestThreadMessagePreview(
      threadWithTurns([
        {
          id: "turn-1",
          items: [
            {
              content: [{ text: "First prompt", text_elements: [], type: "text" }],
              type: "userMessage",
            },
          ],
        },
        {
          id: "turn-2",
          items: [
            {
              content: [{ text: "Latest prompt", text_elements: [], type: "text" }],
              type: "userMessage",
            },
            { text: "Latest answer", type: "agentMessage" },
          ],
        },
      ]),
    );

    expect(value).toBe("Latest answer");
  });

  it("projects Markdown as a compact plain-text thread subtitle", () => {
    const value = latestThreadMessagePreview(
      threadWithTurns([
        {
          id: "turn-1",
          items: [
            {
              text: "## Result\n\n- **Fixed** [renderer](https://example.test) with `LegendList`",
              type: "agentMessage",
            },
          ],
        },
      ]),
    );

    expect(value).toBe("Result Fixed renderer with LegendList");
  });

  it("keeps active progress in the subtitle until the phased final answer completes", () => {
    const active = latestThreadMessagePreview(
      threadWithTurns([
        {
          id: "turn",
          items: [
            { phase: "commentary", text: "Still working", type: "agentMessage" },
            { phase: "final_answer", text: "Final answer", type: "agentMessage" },
          ],
          status: "inProgress",
        },
      ]),
    );
    const completed = latestThreadMessagePreview(
      threadWithTurns([
        {
          id: "turn",
          items: [
            { phase: "final_answer", text: "Final answer", type: "agentMessage" },
            { phase: "commentary", text: "Late progress", type: "agentMessage" },
          ],
          status: "completed",
        },
      ]),
    );

    expect(active).toBe("Still working");
    expect(completed).toBe("Final answer");
  });

  it("keeps only the latest turn window", () => {
    const raw = serializeThreadForCache(
      threadWithTurns(
        Array.from({ length: 10 }, (_, index) => ({ id: `turn-${index}`, items: [] })),
      ),
    );
    const parsed = JSON.parse(raw) as { turns: Array<{ id: string }> };

    expect(parsed.turns).toHaveLength(MAX_CACHED_THREAD_TURNS);
    expect(parsed.turns[0]?.id).toBe("turn-4");
  });

  it("drops old turns until the serialized row is below the hard cap", () => {
    const raw = serializeThreadForCache(
      threadWithTurns(
        Array.from({ length: 8 }, (_, index) => ({
          id: `turn-${index}`,
          items: [{ text: "x".repeat(250_000) }],
        })),
      ),
    );
    const parsed = JSON.parse(raw) as { turns: unknown[] };

    expect(raw.length).toBeLessThanOrEqual(MAX_CACHED_THREAD_JSON_CHARS);
    expect(parsed.turns.length).toBeGreaterThan(0);
    expect(parsed.turns.length).toBeLessThan(MAX_CACHED_THREAD_TURNS);
  });

  it("does not persist a single pathological turn", () => {
    const raw = serializeThreadForCache(
      threadWithTurns([
        { id: "huge", items: [{ text: "x".repeat(MAX_CACHED_THREAD_JSON_CHARS + 1) }] },
      ]),
    );
    const parsed = JSON.parse(raw) as { turns: unknown[] };

    expect(parsed.turns).toEqual([]);
    expect(raw.length).toBeLessThan(MAX_CACHED_THREAD_JSON_CHARS);
  });

  it("keeps a contiguous recent window instead of rescanning oversized history", () => {
    const raw = serializeThreadForCache(
      threadWithTurns([
        { id: "old-small", items: [{ text: "old" }] },
        { id: "new-huge", items: [{ text: "x".repeat(MAX_CACHED_THREAD_JSON_CHARS + 1) }] },
      ]),
    );
    const parsed = JSON.parse(raw) as { turns: unknown[] };

    expect(parsed.turns).toEqual([]);
  });
});

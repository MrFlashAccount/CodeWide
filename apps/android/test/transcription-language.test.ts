import type { Thread } from "@codewide/codex-protocol/v0.155.1/v2";
import { describe, expect, it } from "vitest";

import { transcriptionLanguageHint } from "../src/data/transcription-language";

describe("transcription language hint", () => {
  it("keeps technical Russian in Russian despite English identifiers", () => {
    expect(
      transcriptionLanguageHint(
        thread("Почини streaming renderer и OpenTelemetry таблицы в Android приложении"),
      ),
    ).toBe("ru");
  });

  it("selects English for an English conversation", () => {
    expect(
      transcriptionLanguageHint(
        thread("Please fix the streaming renderer and table layout in the Android application"),
      ),
    ).toBe("en");
  });

  it("leaves ambiguous short context to automatic detection", () => {
    expect(transcriptionLanguageHint(thread("Ок"))).toBeNull();
  });
});

function thread(text: string): Thread {
  return {
    agentNickname: null,
    agentRole: null,
    cliVersion: "test",
    createdAt: 0,
    cwd: "/workspace",
    daybreakEnabled: null,
    environments: null,
    gitInfo: null,
    id: "thread",
    model: null,
    modelProvider: "openai",
    name: null,
    originator: null,
    path: "/workspace",
    preview: "",
    projectId: null,
    reasoningEffort: null,
    source: "test",
    status: { type: "idle" },
    turns: [
      {
        completedAt: 1,
        durationMs: 1,
        error: null,
        id: "turn",
        items: [
          {
            clientId: null,
            content: [{ text, text_elements: [], type: "text" }],
            id: "user",
            type: "userMessage",
          },
        ],
        itemsView: "full",
        startedAt: 0,
        status: "completed",
      },
    ],
    updatedAt: 0,
  } as unknown as Thread;
}

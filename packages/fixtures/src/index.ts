import type { Thread, ThreadItem, Turn } from "@codewide/codex-protocol/v0.155.1/v2";

export function fixtureUserMessage(id: string, text: string): ThreadItem {
  return {
    clientId: `client-${id}`,
    content: [{ text, text_elements: [], type: "text" }],
    id,
    type: "userMessage",
  };
}

export function fixtureAgentMessage(id: string, text: string): ThreadItem {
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

export function fixtureTurn(id: string, userText: string, agentText: string): Turn {
  return {
    completedAt: 1_787_000_001,
    durationMs: 1000,
    error: null,
    id,
    items: [
      fixtureUserMessage(`${id}-user`, userText),
      fixtureAgentMessage(`${id}-agent`, agentText),
    ],
    itemsView: "full",
    startedAt: 1_787_000_000,
    status: "completed",
  };
}

export function createFixtureThread(
  turns: Turn[] = [
    fixtureTurn(
      "fixture-turn",
      "Render the deterministic fixture.",
      "## Fixture response\n\n- [x] Markdown\n- [x] Stable protocol data\n\n| Surface | State |\n| --- | --- |\n| Renderer | Ready |",
    ),
  ],
): Thread {
  return {
    agentNickname: null,
    agentRole: null,
    canAcceptDirectInput: true,
    cliVersion: "0.155.1",
    createdAt: 1_787_000_000,
    cwd: "/workspace/project",
    daybreakEnabled: null,
    environments: null,
    ephemeral: true,
    extra: null,
    forkedFromId: null,
    gitInfo: {
      branch: "test/fixture",
      originUrl: "https://example.test/codewide.git",
      sha: "0123456789abcdef",
    },
    historyMode: "paginated",
    id: "fixture-thread",
    model: null,
    modelProvider: "openai",
    name: "Deterministic fixture",
    originator: null,
    parentThreadId: null,
    path: null,
    preview: "Deterministic protocol fixture",
    projectId: null,
    reasoningEffort: null,
    recencyAt: 1_787_000_001,
    section: null,
    sectionEnteredAt: null,
    sessionId: "fixture-session",
    source: "appServer",
    status: { type: "idle" },
    threadSource: "fixture",
    turns,
    updatedAt: 1_787_000_001,
  };
}

export function createLargeFixtureThread(turnCount = 320): Thread {
  return createFixtureThread(
    Array.from({ length: turnCount }, (_, index) =>
      fixtureTurn(
        `fixture-turn-${index}`,
        `Fixture request ${index}`,
        `## Result ${index}\n\nDeterministic response ${index}.\n\n- item one\n- item two\n\n\`inline-${index}\``,
      ),
    ),
  );
}

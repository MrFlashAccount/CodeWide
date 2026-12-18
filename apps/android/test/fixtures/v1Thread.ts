import type { Thread, Turn } from "@codewide/codex-protocol/v0.155.1/v2";

/** A complete current V1 wire fixture; callers choose only the semantic history under test. */
export function createV1TestThread(
  id: string,
  parentThreadId: string | null,
  createdAt: number,
  turns: Turn[],
): Thread {
  return {
    agentNickname: null,
    agentRole: null,
    canAcceptDirectInput: null,
    cliVersion: "test",
    createdAt,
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
    parentThreadId,
    path: null,
    preview: "",
    projectId: null,
    reasoningEffort: null,
    recencyAt: null,
    section: null,
    sectionEnteredAt: null,
    sessionId: "test-session",
    source: "appServer",
    status: { type: "idle" },
    threadSource: null,
    turns,
    updatedAt: createdAt,
  };
}

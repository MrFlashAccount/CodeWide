import { DatabaseSync } from "node:sqlite";
import type { SqliteExecutor, SqliteValue } from "@codewide/tanstack-db-sqlite";
import type { Thread } from "@codewide/codex-protocol/v0.155.1/v2";

export function sqliteFixture() {
  const native = new DatabaseSync(":memory:");
  const executor = {
    async execute(sql: string, params: readonly SqliteValue[] = []) {
      const values = params.map((value) => {
        if (value === null || typeof value === "string" || typeof value === "number") {
          return value;
        }
        throw new Error("Unexpected SQLite parameter");
      });
      const statement = native.prepare(sql);
      return statement.columns().length > 0
        ? { rows: statement.all(...values) }
        : statement.run(...values);
    },
  };
  let tail = Promise.resolve();
  const database = {
    ...executor,
    transaction<T>(operation: (executor: SqliteExecutor) => Promise<T>): Promise<T> {
      const result = tail.then(async () => {
        native.exec("BEGIN");
        try {
          const value = await operation(executor);
          native.exec("COMMIT");
          return value;
        } catch (error) {
          native.exec("ROLLBACK");
          throw error;
        }
      });
      tail = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    },
  };
  return { database, native, settled: () => tail };
}

export function catalogThread(index: number): Thread {
  return {
    agentNickname: null,
    agentRole: null,
    canAcceptDirectInput: null,
    cliVersion: "test",
    createdAt: 1,
    cwd: "/repo",
    daybreakEnabled: null,
    environments: null,
    ephemeral: false,
    extra: null,
    forkedFromId: null,
    gitInfo: null,
    historyMode: "default",
    id: `thread-${index}`,
    model: null,
    modelProvider: "openai",
    name: `Chat ${index}`,
    originator: null,
    parentThreadId: null,
    path: null,
    preview: "",
    projectId: null,
    reasoningEffort: null,
    recencyAt: 1000 - index,
    section: null,
    sectionEnteredAt: null,
    sessionId: `session-${index}`,
    source: "cli",
    status: { type: "idle" },
    threadSource: null,
    turns: [],
    updatedAt: 1000 - index,
  };
}

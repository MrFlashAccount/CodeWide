import type { ThreadGoal } from "@codewide/codex-protocol/v0.155.1/v2";
import type { QueryClient, QueryFilters } from "@tanstack/react-query";
import { appLogger } from "../observability/logger";
import { threadResourceKey } from "./workspace-resource-keys";

const GOAL_QUERY = "thread/goal";

/** Query identity shared by the composer, the editor and ordered sync events. */
export function threadGoalKey(resourceId: string | null): readonly [string, string | null] {
  return [GOAL_QUERY, resourceId];
}

function connectionGoals(connectionId: string): QueryFilters {
  const prefix = threadResourceKey(connectionId, "");
  return {
    predicate: ({ queryKey }) => typeof queryKey[1] === "string" && queryKey[1].startsWith(prefix),
    queryKey: [GOAL_QUERY],
  };
}

function cancelRead(client: QueryClient, filters: QueryFilters): void {
  // TanStack cancels synchronously. Its Promise waits for the cancelled work to settle.
  client.cancelQueries(filters).catch((error: unknown) => {
    appLogger.warnCaught({ error, event: "thread_goal.cancel_failed" });
  });
}

/** A read started before an external change cannot answer for the new goal, even on first load. */
function refresh(client: QueryClient, filters: QueryFilters): void {
  cancelRead(client, filters);
  client.invalidateQueries(filters).catch((error: unknown) => {
    appLogger.warnCaught({ error, event: "thread_goal.invalidate_failed" });
  });
}

/** One in-memory source for goal reads, mutation receipts and reconnection repair. */
export type ThreadGoalQueries = {
  readonly client: QueryClient;
  readonly forgetConnection: (connectionId: string) => void;
  readonly publish: (connectionId: string, threadId: string, goal: ThreadGoal | null) => void;
  readonly refreshConnection: (connectionId: string) => void;
  readonly refreshThread: (connectionId: string, threadId: string) => void;
};

/** Shares the workspace client without adding objectives to the persisted Forge cache. */
export function createThreadGoalQueries(
  client: QueryClient,
  removed: ReadonlySet<string>,
): ThreadGoalQueries {
  return {
    client,
    forgetConnection(connectionId) {
      client.removeQueries(connectionGoals(connectionId));
    },
    publish(connectionId, threadId, goal) {
      if (removed.has(connectionId)) {
        return;
      }
      const queryKey = threadGoalKey(threadResourceKey(connectionId, threadId));
      cancelRead(client, { exact: true, queryKey });
      client.setQueryData(queryKey, goal);
    },
    refreshConnection(connectionId) {
      refresh(client, connectionGoals(connectionId));
    },
    refreshThread(connectionId, threadId) {
      refresh(client, {
        exact: true,
        queryKey: threadGoalKey(threadResourceKey(connectionId, threadId)),
      });
    },
  };
}

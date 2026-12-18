import type { ThreadGoal } from "@codewide/codex-protocol/v0.155.1/v2";
import type { QueryState } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { eq, useLiveQuery } from "@tanstack/react-db";

import { threadGoalKey } from "./threadGoalQueries";
import type {
  BackgroundTerminalsRow,
  ThreadGoalRow,
  TurnControlsRow,
  WorkspaceResourceDatabase,
} from "./workspace-resource-database";

export function useTurnControlsRow(
  database: WorkspaceResourceDatabase | null,
  resourceId: string | null,
): TurnControlsRow | null {
  const query = useLiveQuery(
    (builder) =>
      database === null || resourceId === null
        ? undefined
        : builder.from({ row: database.turnControls }).where(({ row }) => eq(row.id, resourceId)),
    [database, resourceId],
  );
  return query.data?.[0] ?? null;
}

export function useBackgroundTerminalsRow(
  database: WorkspaceResourceDatabase | null,
  resourceId: string | null,
): BackgroundTerminalsRow | null {
  const query = useLiveQuery(
    (builder) =>
      database === null || resourceId === null
        ? undefined
        : builder
            .from({ row: database.backgroundTerminals })
            .where(({ row }) => eq(row.id, resourceId)),
    [database, resourceId],
  );
  return query.data?.[0] ?? null;
}

/** The route-owned editor observes the conversation query without overriding its loader. */
export function useThreadGoalRow(
  database: WorkspaceResourceDatabase | null,
  resourceId: string | null,
): ThreadGoalRow | null {
  const client = database?.threadGoals.client;
  const key = threadGoalKey(resourceId);
  const snapshot = () => client?.getQueryState<ThreadGoal | null>(key);
  const state = useSyncExternalStore(
    (listener) => client?.getQueryCache().subscribe(listener) ?? unsubscribeEmpty,
    snapshot,
    snapshot,
  );
  return threadGoalRow(state);
}

/** Shared goal presentation for the conversation and the editor, retaining data during refresh. */
export function threadGoalRow(
  state: Pick<QueryState<ThreadGoal | null>, "data" | "error" | "status"> | undefined,
): ThreadGoalRow | null {
  if (state === undefined || state.status === "pending") {
    return null;
  }
  return { error: state.error?.message ?? null, goal: state.data ?? null };
}

function unsubscribeEmpty(): void {}

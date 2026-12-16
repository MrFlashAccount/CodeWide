import type { ThreadGoal } from "@codewide/codex-protocol/v0.155.1/v2";
import { skipToken, useQuery } from "@tanstack/react-query";
import { threadGoalKey } from "../../data/threadGoalQueries";
import { threadGoalRow } from "../../data/use-workspace-resource-row";
import type {
  ThreadGoalRow,
  WorkspaceResourceDatabase,
} from "../../data/workspace-resource-database";

// Repair missed provider events while a conversation remains open in the foreground.
const GOAL_RESYNC_MS = 60_000;

/** The selected conversation refreshes its own goal, including previously empty results. */
export function useGoalResource(
  workspaceResources: WorkspaceResourceDatabase | null,
  goalResourceId: string | null,
  onGetGoal: (() => Promise<ThreadGoal | null>) | undefined,
): ThreadGoalRow | null {
  const available =
    workspaceResources !== null && goalResourceId !== null && onGetGoal !== undefined;
  const query = useQuery<ThreadGoal | null>(
    {
      queryFn: available ? onGetGoal : skipToken,
      queryKey: threadGoalKey(available ? goalResourceId : null),
      refetchInterval: GOAL_RESYNC_MS,
      refetchIntervalInBackground: false,
      staleTime: 0,
    },
    workspaceResources?.threadGoals.client,
  );
  return available ? threadGoalRow(query) : null;
}

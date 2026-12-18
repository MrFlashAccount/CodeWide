import type {
  ThreadGoal,
  ThreadGoalGetResponse,
  ThreadGoalSetResponse,
  ThreadGoalStatus,
} from "@codewide/codex-protocol/v0.155.1/v2";
import type {
  ThreadGoalInput,
  WorkspaceResourceDatabase,
} from "../../data/workspace-resource-database";
import type { WorkspaceSyncSession, createWorkspaceSession } from "../../data/workspace-session";

import type { GoalWorkspaceCapabilities } from "./workspaceCapabilities";

const MAX_OBJECTIVE_LENGTH = 100_000;

type GoalAuthority = {
  getResources: () => WorkspaceResourceDatabase;
  getSession: (connectionId: string) => WorkspaceSyncSession | undefined;
  rpcAfterAttach: ReturnType<typeof createWorkspaceSession>["rpcAfterAttach"];
};

/** Converts goal intents using retained lower authorities. */
export function createGoalWorkspaceAdapter({
  getResources,
  getSession,
  rpcAfterAttach,
}: GoalAuthority): GoalWorkspaceCapabilities {
  const getThreadGoal = async (
    connectionId: string,
    threadId: string,
  ): Promise<ThreadGoal | null> => {
    const session = getSession(connectionId);
    if (session === undefined) {
      throw new Error("Connection is not enabled");
    }
    const response = await rpcAfterAttach<ThreadGoalGetResponse>(session, "thread/goal/get", {
      threadId,
    });
    return response.goal === null ? null : requireMatchingGoal(response.goal, threadId);
  };

  const setThreadGoal = async (
    connectionId: string,
    threadId: string,
    input: ThreadGoalInput,
  ): Promise<ThreadGoal> => {
    const objective = input.objective.trim();
    if (objective.length < 1 || objective.length > MAX_OBJECTIVE_LENGTH) {
      throw new Error("Goal objective must be 1–100000 characters");
    }
    if (
      input.tokenBudget !== undefined &&
      input.tokenBudget !== null &&
      (!Number.isSafeInteger(input.tokenBudget) || input.tokenBudget < 1)
    ) {
      throw new Error("Token budget must be a positive integer");
    }
    const session = getSession(connectionId);
    if (session === undefined) {
      throw new Error("Connection is not enabled");
    }
    const response = await rpcAfterAttach<ThreadGoalSetResponse>(session, "thread/goal/set", {
      objective,
      status: input.status,
      threadId,
      // JSON transport omits undefined (keep) while preserving null (clear).
      tokenBudget: input.tokenBudget,
    });
    const goal = requireMatchingGoal(response.goal, threadId);
    getResources().threadGoals.publish(connectionId, threadId, goal);
    return goal;
  };

  const setThreadGoalStatus = async (
    connectionId: string,
    threadId: string,
    status: ThreadGoalStatus,
  ): Promise<ThreadGoal> => {
    const session = getSession(connectionId);
    if (session === undefined) {
      throw new Error("Connection is not enabled");
    }
    const response = await rpcAfterAttach<ThreadGoalSetResponse>(session, "thread/goal/set", {
      status,
      threadId,
    });
    const goal = requireMatchingGoal(response.goal, threadId);
    getResources().threadGoals.publish(connectionId, threadId, goal);
    return goal;
  };

  const clearThreadGoal = async (connectionId: string, threadId: string): Promise<boolean> => {
    const session = getSession(connectionId);
    if (session === undefined) {
      throw new Error("Connection is not enabled");
    }
    const response = await rpcAfterAttach<{ cleared: boolean }>(session, "thread/goal/clear", {
      threadId,
    });
    if (response.cleared) {
      getResources().threadGoals.publish(connectionId, threadId, null);
    }
    return response.cleared;
  };
  return { clearThreadGoal, getThreadGoal, setThreadGoal, setThreadGoalStatus };
}

function requireMatchingGoal(goal: ThreadGoal, threadId: string): ThreadGoal {
  if (goal.threadId !== threadId) {
    throw new Error("Goal belongs to another thread");
  }
  return goal;
}

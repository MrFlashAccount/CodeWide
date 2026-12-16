import type { ThreadGoal, ThreadGoalStatus } from "@codewide/codex-protocol/v0.155.1/v2";
import type { ThreadGoalInput } from "../../data/workspace-resource-database";
import { useEvent } from "../../react/useEvent";
import type { ConversationGoalCapabilities } from "./conversationGoalCapabilities";
import type { GoalLifecycleCommands } from "./goalLifecycleCommands";

/** Remote commands available to the thread-goal feature. */
export type GoalCommands = {
  clearThreadGoal: (connectionId: string, threadId: string) => Promise<boolean>;
  getThreadGoal: (connectionId: string, threadId: string) => Promise<ThreadGoal | null>;
  setThreadGoal: (
    connectionId: string,
    threadId: string,
    input: ThreadGoalInput,
  ) => Promise<ThreadGoal>;
  setThreadGoalStatus: (
    connectionId: string,
    threadId: string,
    status: ThreadGoalStatus,
  ) => Promise<ThreadGoal>;
};

type BoundGoalCommands = {
  [K in Exclude<keyof ConversationGoalCapabilities, "goalResourceId">]: NonNullable<
    ConversationGoalCapabilities[K]
  >;
};

/** Binds query reads to their original thread and UI actions to the current selection. */
export function useGoalCommands(
  remote: GoalCommands,
  activeConnectionId: string,
  activeRemoteThreadId: string | null,
): BoundGoalCommands {
  function requireThreadId(): string {
    if (activeRemoteThreadId === null) {
      throw new Error("No thread selected");
    }
    return activeRemoteThreadId;
  }
  // Query retries belong to this selection, even after the UI switches to another thread.
  const onGetGoal = async (): Promise<ThreadGoal | null> =>
    remote.getThreadGoal(activeConnectionId, requireThreadId());
  const onSetGoal = useEvent(async (input: ThreadGoalInput) =>
    remote.setThreadGoal(activeConnectionId, requireThreadId(), input),
  );
  const onSetGoalStatus = useEvent(async (status: ThreadGoalStatus) =>
    remote.setThreadGoalStatus(activeConnectionId, requireThreadId(), status),
  );
  const onClearGoal = useEvent(async () =>
    remote.clearThreadGoal(activeConnectionId, requireThreadId()),
  );
  const captureGoalLifecycle = useEvent((): GoalLifecycleCommands => {
    const connectionId = activeConnectionId;
    const threadId = requireThreadId();
    const commands = remote;
    return {
      clear: async () => commands.clearThreadGoal(connectionId, threadId),
      setStatus: async (status) => commands.setThreadGoalStatus(connectionId, threadId, status),
    };
  });
  return { captureGoalLifecycle, onClearGoal, onGetGoal, onSetGoal, onSetGoalStatus };
}

import type { RpcClient } from "@codewide/sync-client";
import { listNativeCommands } from "../native/native-transport";
import { parseHostQueueSnapshot } from "./queue-event";
import type { ThreadDetailDatabase } from "./thread-detail-database";
import { unknownRecord } from "./unknownRecord";
import type { createWorkspaceSession } from "./workspace-session";

/** Reconciles host delivery after missed queue events, preserving unacknowledged local puts. */
export async function refreshThreadQueue(input: {
  readonly connectionId: string;
  readonly details: ThreadDetailDatabase;
  readonly isCurrent: () => boolean;
  readonly rpcAfterAttach: ReturnType<typeof createWorkspaceSession>["rpcAfterAttach"];
  readonly session: RpcClient;
  readonly threadId: string;
}): Promise<void> {
  const { connectionId, details, isCurrent, rpcAfterAttach, session, threadId } = input;
  const mirrored = await rpcAfterAttach<unknown>(session, "companion/queue/list", {
    threadId,
  });
  const commands = parseHostQueueSnapshot(unknownRecord(mirrored)?.["data"]);
  if (commands === null) {
    throw new Error("Companion queue snapshot is invalid");
  }
  const nativeCommands = await listNativeCommands();
  if (!isCurrent()) {
    return;
  }
  await details.replaceQueued(
    connectionId,
    threadId,
    commands,
    pendingLocalPuts(nativeCommands, connectionId, threadId),
  );
}

function pendingLocalPuts(
  nativeCommands: Awaited<ReturnType<typeof listNativeCommands>>,
  connectionId: string,
  threadId: string,
): Set<string> {
  const pending = new Set<string>();
  for (const delivery of nativeCommands) {
    if (
      delivery.connectionId === connectionId &&
      delivery.threadId === threadId &&
      delivery.method === "companion/queue/put" &&
      delivery.state !== "delivered" &&
      delivery.targetCommandId !== null
    ) {
      pending.add(delivery.targetCommandId);
    }
  }
  return pending;
}

import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { act, cleanup, render, waitFor } from "@testing-library/react-native";
import { NativeModules, Text, View } from "react-native";
import type { Turn } from "@codewide/codex-protocol/v0.155.1/v2";

const mockNative = NativeModules["CodeWideNative"];
let mockSqlite: DatabaseSync;
let mockTransaction = Promise.resolve();

// WHY: Only Android's bridge and JSI SQLite are replaced. The actual protocol
// adapter, ordered projection, SQL, shared models and React consumer run below.
jest.mock("react-native", () => {
  const runtime = jest.requireActual("react-native");
  runtime.NativeModules.CodeWideNative = {
    attachSocket: jest.fn(async () => undefined),
    acknowledgeProjection: jest.fn(),
    readCommittedFrames: jest.fn(),
    engineRpc: jest.fn(),
    engineEnqueueCommand: jest.fn(),
    engineListCommands: jest.fn(async () => JSON.stringify({ ok: true, result: [] })),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
  };
  return runtime;
});
jest.mock("@op-engineering/op-sqlite", () => {
  const execute = async (sql: string, params: SQLInputValue[] = []) => ({
    rows: mockSqlite.prepare(sql).all(...params),
  });
  return {
    open: () => ({
      execute,
      executeSync: (sql: string) => ({ rows: mockSqlite.prepare(sql).all() }),
      transaction: async (operation: (executor: { execute: typeof execute }) => Promise<void>) => {
        const pending = mockTransaction.then(async () => {
          mockSqlite.exec("BEGIN IMMEDIATE");
          try {
            await operation({ execute });
            mockSqlite.exec("COMMIT");
          } catch (error) {
            mockSqlite.exec("ROLLBACK");
            throw error;
          }
        });
        mockTransaction = pending.catch(() => undefined);
        await pending;
      },
    }),
  };
});
jest.mock("expo-file-system/legacy", () => ({
  cacheDirectory: "/cache/",
  getInfoAsync: async () => ({ exists: false }),
}));

import { NativeEngineSession } from "../src/native/native-engine.native";
import { randomUUID } from "expo-crypto";
import { createCommandDelivery } from "../src/data/command-delivery";
import { nativeCommandSettlements } from "../src/data/nativeCommandSettlement";
import type { HostQueuedPrompt } from "../src/data/queue-event";
import { createQueueWorkspaceAdapter } from "../src/features/queue/workspaceAdapter";
import { createConnectionStateModel } from "../src/data/connection-state-model";
import { createThreadDetailDatabase } from "../src/data/thread-detail-database.native";
import { createThreadSyncRuntime } from "../src/data/thread-sync-runtime";
import { createThreadSyncRemoteLoader } from "../src/data/thread-sync-remote-loader";
import { createThreadSyncReconnect } from "../src/data/thread-sync-reconnect";
import { useThreadChatWindow } from "../src/data/use-thread-chat-window";
import { projectThreadChatWindow } from "../src/data/thread-chat-projection";
import { createV1TestThread } from "./fixtures/v1Thread";

const request = { anchorTurnId: null, connectionId: "server", threadId: "thread" };
const answer: Turn = {
  completedAt: null,
  durationMs: null,
  error: null,
  id: "turn",
  items: [
    {
      delivery: null,
      id: "answer",
      memoryCitation: null,
      phase: null,
      questions: null,
      text: "Recovered",
      type: "agentMessage",
    },
  ],
  itemsView: "full",
  startedAt: 1,
  status: "inProgress",
};

function wireSnapshot(throughCursor: number) {
  return {
    readModelVersion: 3,
    throughCursor,
    thread: createV1TestThread("thread", null, 1, []),
    activeTurn: answer,
    history: { hasMore: false, headTurnId: null, kind: "reset", olderCursor: null, turns: [] },
  };
}

function Conversation({ details }: { details: ReturnType<typeof createThreadDetailDatabase> }) {
  const window = useThreadChatWindow(details, request, "progressive");
  const projection =
    window === null ? null : projectThreadChatWindow(details, window, "server", "thread", false);
  return (
    <View>
      {projection?.timeline.flatMap((entry) =>
        entry.kind === "turn"
          ? entry.turn.items.flatMap((item) =>
              item.type === "agentMessage" ? [<Text key={item.id}>{item.text}</Text>] : [],
            )
          : [
              <Text key={entry.delivery.commandId}>
                {entry.delivery.lastError ?? entry.delivery.state}
              </Text>,
            ],
      )}
    </View>
  );
}

async function setup(
  resident: boolean,
  declareInterest: (
    connectionId: string,
    threadIds: readonly string[],
  ) => Promise<void> = async () => undefined,
) {
  const details = createThreadDetailDatabase();
  await details.prepare();
  await details.importThreadSnapshot(
    "server",
    createV1TestThread("thread", null, 1, resident ? [answer] : []),
    "initial",
    null,
  );
  await details.windowResource(request).ready$.peek();
  const model = createConnectionStateModel();
  model.reconcileProfiles([{ connectionId: "server", enabled: true, id: "server" }]);
  const session = new NativeEngineSession({
    connection: { enabled: true, endpoint: "https://example.test", id: "server", token: "test" },
    connectionState: { setConnectionPath: model.setPath, setConnectionState: model.setState },
    projection: details,
  });
  const sync = createThreadSyncRuntime({
    clearInvalidationArchived() {},
    declareInterest,
    getDetails: () => details,
    getSession: () => session,
    getSummaries: () => null,
    readInvalidationArchived: () => undefined,
    refreshSubagents: async () => undefined,
    refreshThreadCatalog: async () => undefined,
    rpcAfterAttach: (rpc, method, params) => rpc.rpc(method, params),
    transferAccess: async () => {
      throw new Error("Not needed");
    },
  });
  details.setRemoteLoader(createThreadSyncRemoteLoader(details, sync));
  await sync.observeThread("server", "thread");
  const reads = jest.spyOn(sync, "readThread");
  const refreshAgentProviders = jest.fn(async (_connectionId: string) => undefined);
  const reconnect = createThreadSyncReconnect({
    catalog: { refreshVisibleCatalog: async () => undefined },
    details,
    readConnection: () => model.rows$.peek()[0],
    refreshAccountRateLimits: async () => undefined,
    refreshAgentProviders,
    refreshGoals: () => undefined,
    sync,
  });
  const subscription = model.subscribeChanges(reconnect.accept);
  const state = (
    rpcAvailable: boolean,
    epoch: number,
    status = "unvalidated",
    projectionState = rpcAvailable ? "live" : "connecting",
  ) => {
    session.receive({
      connectionId: "server",
      contractVersion: 2,
      data: JSON.stringify({
        state: projectionState,
        rpcAvailable,
        path: {
          appServer: rpcAvailable ? "live" : "unknown",
          companion: rpcAvailable ? "connected" : "backoff",
          network: { epoch, status },
        },
      }),
      type: "state",
    });
  };
  const event = (cursor: number, delta: string) => {
    const payload = {
      codewideThreadPatch: {
        operation: {
          delta,
          itemId: "answer",
          itemType: "agentMessage",
          kind: "itemTextDelta",
          turnId: "turn",
        },
        threadId: "thread",
        version: 1,
      },
      method: "item/agentMessage/delta",
      params: { delta, itemId: "answer", threadId: "thread", turnId: "turn" },
    };
    mockNative.readCommittedFrames.mockResolvedValueOnce({
      baseCursor: cursor - 1,
      headCursor: cursor,
      frames: [{ cursor, payload: JSON.stringify({ type: "event", cursor, payload }) }],
    });
    session.receive({
      connectionId: "server",
      contractVersion: 2,
      data: "{}",
      projectionCursor: cursor,
      type: "journalAdvanced",
    });
  };
  return {
    async close() {
      subscription.unsubscribe();
      reconnect.close();
      session.stop();
      model.close();
      await details.close();
    },
    details,
    event,
    model,
    reads,
    refreshAgentProviders,
    state,
    sync,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSqlite = new DatabaseSync(":memory:");
  mockTransaction = Promise.resolve();
  mockNative.engineRpc.mockImplementation(async (_id, method) =>
    JSON.stringify({
      ok: true,
      result: method === "companion/thread/sync" ? wireSnapshot(1) : { data: [], nextCursor: null },
    }),
  );
});
afterEach(() => {
  cleanup();
  mockSqlite.close();
  jest.useRealTimers();
});

it("declares an interest set rejected before the engine existed ahead of the repair thread sync", async () => {
  const order: string[] = [];
  let engineRunning = false;
  const test = await setup(true, async (_connectionId, threadIds) => {
    order.push(`interest:${threadIds.join(",")}`);
    if (!engineRunning) {
      throw new Error("Workspace sync supervisor is not running");
    }
  });
  mockNative.engineRpc.mockImplementation(async (_id, method) => {
    order.push(method);
    return JSON.stringify({
      ok: true,
      result: method === "companion/thread/sync" ? wireSnapshot(1) : { data: [], nextCursor: null },
    });
  });
  test.sync.interest.update("server", "thread", true);
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
  expect(test.sync.interest.threadIds("server")).toEqual(["thread"]);
  engineRunning = true;
  // The reconnect and foreground repair path: an authoritative read without a window.
  await test.sync.readThread("server", "thread", undefined, true);
  // The rejected declaration, its retry, then the sync that the retry fences.
  expect(order.slice(0, order.indexOf("companion/thread/sync") + 1)).toEqual([
    "interest:thread",
    "interest:thread",
    "companion/thread/sync",
  ]);
  await test.close();
});

it("recovers a rejected prompt from Companion after a missed event and a pruned phone receipt", async () => {
  const test = await setup(true);
  const prompt = test.details.createPending({
    attachments: [],
    attempts: 1,
    commandId: "pending",
    connectionId: "server",
    createdAt: 1005,
    lastError: null,
    method: "turn/start",
    presentation: "delivery",
    state: "companionAccepted",
    text: "Continue",
    threadId: "thread",
    updatedAt: 1010,
  });
  await test.details.commitPending(prompt, { durable: true });
  const rejected = {
    commandId: "pending",
    createdAt: 1000,
    lastError: "All accounts exhausted",
    order: 0,
    params: { input: [{ text: "Continue", type: "text" }] },
    presentation: "delivery",
    remoteThreadId: "thread",
    state: "failed",
    updatedAt: 1002,
  };
  mockNative.engineRpc.mockImplementation(async (_id, method) =>
    JSON.stringify({
      ok: true,
      result:
        method === "companion/queue/list"
          ? { data: [rejected] }
          : method === "companion/thread/sync"
            ? wireSnapshot(1)
            : { data: [], nextCursor: null },
    }),
  );
  await test.sync.readThread("server", "thread", undefined, true);
  const view = render(<Conversation details={test.details} />);
  await waitFor(() => {
    expect(view.getByText("All accounts exhausted")).toBeVisible();
  });
  expect(view.queryByText("companionAccepted")).toBeNull();
  view.unmount();
  await test.close();
});

it("can retry and delete a rejected queued prompt, then send the same text as new messages", async () => {
  const test = await setup(true);
  const { details } = test;
  const delivery = createCommandDelivery(() => details, randomUUID);
  const queue = createQueueWorkspaceAdapter({
    getDetails: () => details,
    getSession: () => undefined,
    rpcAfterAttach: (rpc, method, params) => rpc.rpc(method, params),
  });
  const text = "Continue";
  const rejected = (
    commandId: string,
    presentation: HostQueuedPrompt["presentation"],
  ): HostQueuedPrompt => ({
    commandId,
    createdAt: 100,
    lastError: "All accounts exhausted",
    order: 1,
    params: { input: [{ text, type: "text" }] },
    presentation,
    remoteThreadId: "thread",
    state: "failed",
    updatedAt: 110,
    workspaceRequestId: null,
  });
  const retryTargets: string[] = [];
  mockNative.engineEnqueueCommand.mockImplementation(
    async (connectionId, commandId, method, params) => {
      if (method === "companion/queue/retry") {
        retryTargets.push(JSON.parse(params).commandId);
        nativeCommandSettlements.observe({
          attachments: [],
          attempts: 1,
          commandId,
          connectionId,
          createdAt: 100,
          lastError: null,
          method,
          state: "delivered",
          targetCommandId: null,
          text: "",
          threadId: "thread",
          updatedAt: 110,
        });
      }
      return JSON.stringify({ ok: true });
    },
  );

  const first = await delivery.sendText("server", "thread", text, { type: "queue" });
  const firstFailure = rejected(first, "queue");
  await details.replaceQueued("server", "thread", [firstFailure]);
  await delivery.retryFailedMessage("server", first);
  await details.replaceQueued("server", "thread", [{ ...firstFailure, updatedAt: 120 }]);
  expect(details.listQueued("server", "thread")).toMatchObject([
    { commandId: first, state: "failed" },
  ]);
  await queue.cancelQueuedPrompt("server", first);
  await details.replaceQueued("server", "thread", []);
  expect(details.listQueued("server", "thread")).toEqual([]);

  const second = await delivery.sendText("server", "thread", text);
  const secondFailure = rejected(second, "delivery");
  await details.replaceQueued("server", "thread", [secondFailure]);
  await delivery.retryFailedMessage("server", second);
  await details.replaceQueued("server", "thread", [{ ...secondFailure, updatedAt: 120 }]);
  expect(retryTargets).toEqual([first, second]);

  const third = await delivery.sendText("server", "thread", text);
  expect(new Set([first, second, third]).size).toBe(3);
  await details.replaceQueued("server", "thread", [
    { ...secondFailure, updatedAt: 120 },
    { ...rejected(third, "delivery"), lastError: null, state: "delivered", updatedAt: 130 },
  ]);
  await details.reconcileNativeCommands("server", "thread", []);
  const view = render(<Conversation details={details} />);
  await waitFor(() => {
    expect(view.getByText("appServerAccepted")).toBeVisible();
  });
  expect(view.getAllByText("All accounts exhausted")).toHaveLength(1);
  expect(view.queryByText(/^(sending|queued|companionAccepted)$/)).toBeNull();
  view.unmount();
  await test.close();
});

it("repairs an incoming frame with Companion v3, publishes text, ACKs only after projection and reopens", async () => {
  const test = await setup(false);
  const view = render(<Conversation details={test.details} />);
  const repair = Promise.withResolvers<string>();
  mockNative.engineRpc.mockReturnValueOnce(repair.promise);
  await act(async () => {
    test.event(1, "already in snapshot");
  });
  expect(mockNative.acknowledgeProjection).not.toHaveBeenCalled();
  expect(view.queryByText("Recovered")).toBeNull();
  await act(async () => {
    repair.resolve(JSON.stringify({ ok: true, result: wireSnapshot(1) }));
  });
  await waitFor(() => {
    expect(view.getByText("Recovered")).toBeVisible();
  });
  await waitFor(() => {
    expect(mockNative.acknowledgeProjection).toHaveBeenCalledWith("server", 1);
  });
  await act(async () => {
    test.event(2, " incoming");
  });
  await waitFor(() => {
    expect(view.getByText("Recovered incoming")).toBeVisible();
  });
  expect(test.details.getThread("server", "thread")?.turns[0]?.items[0]).toMatchObject({
    text: "Recovered incoming",
  });
  view.unmount();
  const reopened = render(<Conversation details={test.details} />);
  await waitFor(() => {
    expect(reopened.getByText("Recovered incoming")).toBeVisible();
  });
  reopened.unmount();
  await test.close();
});

it("does not supersede a healthy history read when projection status changes but RPC stays usable", async () => {
  jest.useFakeTimers();
  const test = await setup(true);
  test.state(true, 1);
  await jest.advanceTimersByTimeAsync(1000);
  expect(test.reads).toHaveBeenCalledTimes(1);
  const response = Promise.withResolvers<string>();
  mockNative.engineRpc.mockReturnValueOnce(response.promise);
  const pending = test.sync.readThread("server", "thread");
  for (let index = 0; index < 50; index += 1) {
    test.state(true, 1, index % 2 ? "validated" : "unvalidated", index % 2 ? "live" : "syncing");
  }
  response.resolve(JSON.stringify({ ok: true, result: wireSnapshot(1) }));
  await expect(pending).resolves.toBeDefined();
  expect(test.details.getThread("server", "thread")?.turns[0]?.items[0]).toMatchObject({
    text: "Recovered",
  });
  await jest.advanceTimersByTimeAsync(1000);
  expect(test.reads).toHaveBeenCalledTimes(2);
  await test.close();
});

it("coalesces repeated capabilities and a real RPC loss without dropping the pending incoming message", async () => {
  jest.useFakeTimers();
  const test = await setup(true);
  const view = render(<Conversation details={test.details} />);
  await act(async () => {
    test.state(true, 1);
  });
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1000);
  });
  expect(test.reads).toHaveBeenCalledTimes(1);
  expect(test.reads).toHaveBeenLastCalledWith("server", "thread", undefined, true);
  // The provider list (sign-ins, limits, pool owner) is read with every recovery.
  expect(test.refreshAgentProviders).toHaveBeenLastCalledWith("server");
  const old = Promise.withResolvers<string>();
  mockNative.engineRpc.mockReturnValueOnce(old.promise);
  const pending = test.sync.readThread("server", "thread");
  const obsolete = expect(pending).rejects.toThrow("History read was superseded");
  await act(async () => {
    for (let i = 0; i < 50; i += 1) {
      test.state(true, 1, i % 2 ? "validated" : "unvalidated");
    }
    test.event(2, " delivered");
    test.state(false, 2, "noDefaultNetwork");
    test.state(true, 3);
    test.state(false, 4, "noDefaultNetwork");
    test.state(true, 5);
    old.resolve(JSON.stringify({ ok: true, result: wireSnapshot(1) }));
    await obsolete;
  });
  await act(async () => {
    await jest.advanceTimersByTimeAsync(999);
  });
  expect(test.reads).toHaveBeenCalledTimes(2);
  expect(view.getByText("Recovered delivered")).toBeVisible();
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1);
  });
  expect(test.reads).toHaveBeenCalledTimes(3);
  expect(test.reads).toHaveBeenLastCalledWith("server", "thread", undefined, true);
  expect(mockNative.acknowledgeProjection).toHaveBeenCalledWith("server", 2);
  expect(test.model.rows$.peek()[0]).toMatchObject({ rpcAvailable: true, state: "live" });
  view.unmount();
  await test.close();
});

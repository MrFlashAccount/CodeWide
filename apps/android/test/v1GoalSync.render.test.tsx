import type { ThreadGoal, ThreadGoalGetResponse } from "@codewide/codex-protocol/v0.155.1/v2";
import { focusManager } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react-native";

jest.mock("expo-file-system/legacy", () => ({
  cacheDirectory: "/cache/",
  getInfoAsync: jest.fn().mockResolvedValue({ exists: false }),
}));

import { useThreadGoalRow } from "../src/data/use-workspace-resource-row";
import { createWorkspaceResourceDatabase } from "../src/data/workspace-resource-database";
import { threadResourceKey } from "../src/data/workspace-resource-keys";
import { useGoalResource } from "../src/features/goal/goalResource";
import { createGoalWorkspaceAdapter } from "../src/features/goal/workspaceAdapter";

type ThreadSelection = { readonly id: string };

const active: ThreadGoal = {
  createdAt: 1,
  objective: "Verify the project",
  status: "active",
  threadId: "thread",
  timeUsedSeconds: 0,
  tokenBudget: null,
  tokensUsed: 0,
  updatedAt: 1,
};

function fixture(first: Promise<ThreadGoalGetResponse> = Promise.resolve({ goal: null })) {
  const resources = createWorkspaceResourceDatabase();
  const rpc = jest.fn().mockResolvedValue({ goal: null });
  rpc.mockReturnValueOnce(first);
  const adapter = createGoalWorkspaceAdapter({
    getResources: () => resources,
    getSession: () => ({ rpc: jest.fn(), stop: () => undefined }),
    rpcAfterAttach: rpc,
  });
  const hook = renderHook(
    ({ id }: ThreadSelection) =>
      useGoalResource(resources, threadResourceKey("server", id), async () =>
        adapter.getThreadGoal("server", id),
      ),
    { initialProps: { id: "thread" } },
  );
  return { adapter, hook, resources, rpc };
}

it("discovers an external goal on return after the thread previously had no goal", async () => {
  const { hook, rpc } = fixture();
  await waitFor(() => {
    expect(rpc).toHaveBeenCalledTimes(1);
  });
  hook.rerender({ id: "other" });
  const readsForBothThreads = 2;
  await waitFor(() => {
    expect(rpc).toHaveBeenCalledTimes(readsForBothThreads);
  });
  rpc.mockResolvedValue({ goal: active });
  hook.rerender({ id: "thread" });
  await waitFor(() => {
    expect(hook.result.current?.goal).toEqual(active);
  });
});

it("refreshes an open goal on its server only and removes the chip data when cleared", async () => {
  const { hook, resources, rpc } = fixture();
  await waitFor(() => {
    expect(hook.result.current).toEqual({ error: null, goal: null });
  });
  rpc.mockResolvedValue({ goal: active });
  resources.threadGoals.refreshConnection("other-server");
  resources.threadGoals.refreshThread("server", "other-thread");
  expect(rpc).toHaveBeenCalledTimes(1);
  resources.threadGoals.refreshThread("server", "thread");
  await waitFor(() => {
    expect(hook.result.current?.goal).toEqual(active);
  });
  rpc.mockResolvedValue({ goal: null });
  resources.threadGoals.refreshConnection("server");
  await waitFor(() => {
    expect(hook.result.current?.goal).toBeNull();
  });
});

it("ignores an old empty response after a newer goal event, even during the first read", async () => {
  const first = Promise.withResolvers<ThreadGoalGetResponse>();
  const { hook, resources, rpc } = fixture(first.promise);
  await waitFor(() => {
    expect(rpc).toHaveBeenCalledTimes(1);
  });
  rpc.mockResolvedValue({ goal: active });
  resources.threadGoals.refreshThread("server", "thread");
  await waitFor(() => {
    expect(hook.result.current?.goal).toEqual(active);
  });
  await act(async () => {
    first.resolve({ goal: null });
    await first.promise;
  });
  expect(hook.result.current?.goal).toEqual(active);
});

it("keeps a successful pause when a slower refresh returns the old active status", async () => {
  const first = Promise.withResolvers<ThreadGoalGetResponse>();
  const { adapter, hook, rpc } = fixture(first.promise);
  await waitFor(() => {
    expect(rpc).toHaveBeenCalledTimes(1);
  });
  const paused: ThreadGoal = { ...active, status: "paused", updatedAt: active.updatedAt + 1 };
  rpc.mockResolvedValue({ goal: paused });
  await adapter.setThreadGoalStatus("server", "thread", "paused");
  await waitFor(() => {
    expect(hook.result.current?.goal).toEqual(paused);
  });
  await act(async () => {
    first.resolve({ goal: active });
    await first.promise;
  });
  expect(hook.result.current?.goal).toEqual(paused);
});

it("keeps live refresh working while the goal editor is also observing this thread", async () => {
  const { hook, resources, rpc } = fixture();
  await waitFor(() => {
    expect(hook.result.current?.goal).toBeNull();
  });
  const editor = renderHook(() =>
    useThreadGoalRow(resources, threadResourceKey("server", "thread")),
  );
  expect(editor.result.current?.goal).toBeNull();
  expect(rpc).toHaveBeenCalledTimes(1);
  rpc.mockResolvedValue({ goal: active });
  act(() => {
    resources.threadGoals.refreshThread("server", "thread");
  });
  await waitFor(() => {
    expect(hook.result.current?.goal).toEqual(active);
  });
  expect(editor.result.current?.goal).toEqual(active);
});

it("does not publish another thread's goal from a misrouted response", async () => {
  const { adapter, hook, rpc } = fixture();
  await waitFor(() => {
    expect(hook.result.current?.goal).toBeNull();
  });
  rpc.mockResolvedValue({ goal: { ...active, threadId: "other" } });
  await expect(adapter.getThreadGoal("server", "thread")).rejects.toThrow("another thread");
  await expect(adapter.setThreadGoalStatus("server", "thread", "paused")).rejects.toThrow(
    "another thread",
  );
  expect(hook.result.current?.goal).toBeNull();
});

it("repairs a missed external change on foreground without remounting the conversation", async () => {
  const { hook, resources, rpc } = fixture();
  const client = resources.threadGoals.client;
  client.mount();
  try {
    await waitFor(() => {
      expect(hook.result.current?.goal).toBeNull();
    });
    focusManager.setFocused(false);
    rpc.mockResolvedValue({ goal: active });
    focusManager.setFocused(true);
    await waitFor(() => {
      expect(hook.result.current?.goal).toEqual(active);
    });
  } finally {
    client.unmount();
    focusManager.setFocused(undefined);
  }
});

it("does not fetch or expose an existing goal when the agent has no goal capability", () => {
  const resources = createWorkspaceResourceDatabase();
  resources.threadGoals.publish("server", "thread", active);
  const hook = renderHook(() =>
    useGoalResource(resources, threadResourceKey("server", "thread"), undefined),
  );
  expect(hook.result.current).toBeNull();
});

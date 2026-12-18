import { describe, expect, it, vi } from "vitest";
import type { ThreadStartResponse } from "@codewide/codex-protocol/v0.155.1/v2";
import { projectedThreadExecutionSettings } from "@codewide/sync-client";
import { parseAgentProviderId } from "../src/data/threadAgent";
import { createProjectsWorkspaceAdapter } from "../src/features/projects/workspaceAdapter";
import type { TurnControlsValue } from "../src/data/turn-controls-types";
import { createV1TestThread } from "./fixtures/v1Thread";

function started(cwd: string): ThreadStartResponse {
  const thread = createV1TestThread("created", null, 1, []);
  thread.cwd = cwd;
  return {
    activePermissionProfile: null,
    approvalPolicy: "on-request",
    approvalsReviewer: "user",
    cwd,
    instructionSources: [],
    model: "selected-model",
    modelProvider: "openai",
    multiAgentMode: "explicitRequestOnly",
    reasoningEffort: "high",
    runtimeWorkspaceRoots: [],
    sandbox: { networkAccess: false, type: "readOnly" },
    serviceTier: null,
    thread,
  };
}
function binding() {
  const rpcAfterAttach = vi.fn();
  const imported = vi.fn().mockResolvedValue(undefined);
  const summarized = vi.fn().mockResolvedValue(undefined);
  const controls = Promise.withResolvers<TurnControlsValue>();
  const loadTurnControls = vi.fn().mockReturnValue(controls.promise);
  const session = { rpc: vi.fn(), stop: vi.fn() };
  const adapter = createProjectsWorkspaceAdapter({
    getDetails: () => ({ importThreadSnapshot: imported }),
    getSession: () => session,
    getSummaries: () => ({ insertStartedThread: summarized }),
    loadTurnControls,
    rpcAfterAttach,
  });
  return { adapter, imported, loadTurnControls, rpcAfterAttach, summarized };
}
describe("projects workspace command adapter", () => {
  it("makes project addition an explicit pin command", async () => {
    const test = binding();
    const project = {
      addedAt: 1,
      lastUsedAt: 1,
      name: "project",
      path: "/project",
      pinned: true,
    };
    test.rpcAfterAttach.mockResolvedValue({ project });

    await expect(test.adapter.addProject("server", "/project")).resolves.toEqual(project);
    expect(test.rpcAfterAttach).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      "companion/project/add",
      { path: "/project", pinned: true },
    );
  });
  it("publishes the authoritative empty thread and settings before control catalogs finish", async () => {
    const test = binding();
    test.rpcAfterAttach.mockResolvedValue(started("/project"));
    expect(await test.adapter.startThread("server", "/project")).toBe("created");
    expect(test.imported).toHaveBeenCalledOnce();
    expect(test.summarized).toHaveBeenCalledOnce();
    const importedThread = test.imported.mock.calls[0]?.[1];
    expect(projectedThreadExecutionSettings(importedThread)).toMatchObject({
      approvalPolicy: "on-request",
      effort: "high",
      model: "selected-model",
      sandboxPolicy: "readOnly",
    });
    expect(test.summarized.mock.calls[0]?.[1]).toBe(importedThread);
    expect(test.imported.mock.invocationCallOrder[0]).toBeLessThan(
      test.summarized.mock.invocationCallOrder[0]!,
    );
    expect(test.loadTurnControls).toHaveBeenCalledWith("server", "/project");
  });
  it("starts the thread in the provider's effective workspace and preserves the request id", async () => {
    const test = binding();
    test.rpcAfterAttach
      .mockResolvedValueOnce({
        workspace: {
          capability: "workspace.create@1",
          created: true,
          cwd: "/isolated",
          provider: "git",
          repositoryRoot: "/project",
        },
      })
      .mockResolvedValueOnce(started("/isolated"));
    expect(
      await test.adapter.startThreadInWorkspace("server", "/project", {
        agent: null,
        requestId: "activation",
      }),
    ).toBe("created");
    expect(test.rpcAfterAttach.mock.calls.map((call) => [call[1], call[2]])).toEqual([
      ["companion/workspace/create", { requestId: "activation", workspace: "/project" }],
      ["thread/start", { cwd: "/isolated" }],
    ]);
  });
  it("names the chosen model and its provider in thread/start", async () => {
    const test = binding();
    test.rpcAfterAttach.mockResolvedValue(started("/project"));
    const provider = parseAgentProviderId("claude");
    await test.adapter.startThread("server", "/project", { model: "claude-sonnet", provider });
    await test.adapter.startThread("server", "/project", { model: "legacy-model", provider: null });
    expect(test.rpcAfterAttach.mock.calls.map((call) => call[2])).toEqual([
      { codewideAgentProvider: "claude", cwd: "/project", model: "claude-sonnet" },
      { cwd: "/project", model: "legacy-model" },
    ]);
  });
  it("stops before thread creation when the provider's workspace result is invalid", async () => {
    const test = binding();
    test.rpcAfterAttach.mockResolvedValue({ workspace: { cwd: "" } });
    await expect(
      test.adapter.startThreadInWorkspace("server", "/project", {
        agent: null,
        requestId: "activation",
      }),
    ).rejects.toThrow("invalid created workspace");
    expect(test.rpcAfterAttach).toHaveBeenCalledOnce();
    expect(test.imported).not.toHaveBeenCalled();
    expect(test.summarized).not.toHaveBeenCalled();
  });
});

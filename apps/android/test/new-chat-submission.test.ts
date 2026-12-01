import { describe, expect, it, vi } from "vitest";
import { parseAgentProviderId } from "../src/data/threadAgent";
import { createNewChatSubmission } from "../src/features/projects/newChatSubmission";
import type { NewThreadDraft } from "../src/services/threads/newThreadService";
import { parseThreadSelectionKey } from "../src/services/threads/threadRouteParams";

const draft: NewThreadDraft = {
  connectionId: "server",
  cwd: "/project",
  id: "activation",
  workspaceMode: "isolated",
};
describe("new-chat admission binding", () => {
  it("keeps the original workspace activation through creation and publishes navigation only after admission", async () => {
    const created = Promise.withResolvers<string>();
    const admitted = Promise.withResolvers<string>();
    const commands = {
      startThread: vi.fn().mockResolvedValue("unused"),
      startThreadInWorkspace: vi.fn().mockReturnValue(created.promise),
      sendText: vi.fn().mockReturnValue(admitted.promise),
    };
    const select = vi.fn();
    const closeDraft = vi.fn();
    const submit = createNewChatSubmission({
      catalogModels: () => [],
      closeDraft,
      commands,
      draftChat: draft,
      setActiveThreadId: select,
    });
    const sent = submit("message", { type: "start" }, {});
    expect(commands.startThreadInWorkspace).toHaveBeenCalledWith("server", "/project", {
      agent: null,
      requestId: "activation",
    });
    expect(select).not.toHaveBeenCalled();
    created.resolve("thread");
    await vi.waitFor(() => {
      expect(commands.sendText).toHaveBeenCalledWith(
        "server",
        "thread",
        "message",
        { type: "start" },
        { workspaceRequestId: "activation" },
      );
    });
    expect(select).not.toHaveBeenCalled();
    admitted.resolve("command");
    expect(await sent).toBe("command");
    expect(parseThreadSelectionKey(select.mock.calls[0]?.[0])).toEqual({
      connectionId: { kind: "connectionId", value: "server" },
      threadId: { kind: "threadId", value: "thread" },
    });
    expect(select).toHaveBeenCalledTimes(1);
    expect(closeDraft).toHaveBeenCalledWith("activation");
  });
  it("retains the draft destination when first-message admission fails", async () => {
    const commands = {
      startThread: vi.fn().mockResolvedValue("thread"),
      startThreadInWorkspace: vi.fn().mockResolvedValue("thread"),
      sendText: vi.fn().mockRejectedValue(new Error("admission failed")),
    };
    const select = vi.fn();
    const closeDraft = vi.fn();
    await expect(
      createNewChatSubmission({
        catalogModels: () => [],
        closeDraft,
        commands,
        draftChat: draft,
        setActiveThreadId: select,
      })("message", { type: "start" }, {}),
    ).rejects.toThrow("admission failed");
    expect(select).not.toHaveBeenCalled();
    expect(closeDraft).not.toHaveBeenCalled();
  });
  it("passes existing submission options by reference when no isolated workspace is created", async () => {
    const commands = {
      startThread: vi.fn().mockResolvedValue("thread"),
      startThreadInWorkspace: vi.fn(),
      sendText: vi.fn().mockResolvedValue("command"),
    };
    const options = { model: "selected" };
    await createNewChatSubmission({
      catalogModels: () => [],
      closeDraft: vi.fn(),
      commands,
      draftChat: { ...draft, workspaceMode: "current" },
      setActiveThreadId: vi.fn(),
    })("message", { type: "start" }, options);
    expect(commands.sendText.mock.calls[0]?.[4]).toBe(options);
    expect(commands.startThreadInWorkspace).not.toHaveBeenCalled();
  });
  it("binds a new chat to the provider of the catalog row that offered the chosen model", async () => {
    const commands = {
      startThread: vi.fn().mockResolvedValue("thread"),
      startThreadInWorkspace: vi.fn(),
      sendText: vi.fn().mockResolvedValue("command"),
    };
    const models = [
      catalogModel("gpt-default", "codex", true),
      catalogModel("claude-sonnet", "claude", false),
    ];
    const submit = createNewChatSubmission({
      catalogModels: () => models,
      closeDraft: vi.fn(),
      commands,
      draftChat: { ...draft, workspaceMode: "current" },
      setActiveThreadId: vi.fn(),
    });
    await submit("message", { type: "start" }, { model: "claude-sonnet" });
    await submit("message", { type: "start" }, {});
    expect(commands.startThread.mock.calls).toEqual([
      ["server", "/project", { model: "claude-sonnet", provider: "claude" }],
      ["server", "/project", undefined],
    ]);
  });
});

function catalogModel(id: string, provider: string, isDefault: boolean) {
  return {
    defaultEffort: "high",
    efforts: ["high"],
    id,
    isDefault,
    label: id,
    provider: parseAgentProviderId(provider),
    supportsPersonality: false,
  };
}

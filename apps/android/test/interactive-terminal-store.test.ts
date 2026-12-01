import { beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({
  close: vi.fn(),
  open: vi.fn(async () => undefined),
  releaseRenderer: vi.fn(async () => undefined),
  listener: null as
    | null
    | ((event: {
        connectionId: string;
        message?: string;
        offset?: number;
        sessionId: string;
        threadId: string;
        type: "connecting" | "open" | "output" | "closed" | "error" | "removed";
      }) => void),
  nextId: 1,
}));

vi.mock("expo-crypto", () => ({
  randomUUID: () => `00000000-0000-4000-8000-${String(native.nextId++).padStart(12, "0")}`,
}));

vi.mock("expo-libghostty", () => ({
  releasePersistentTerminalSession: native.releaseRenderer,
}));

vi.mock("../src/native/native-transport", () => ({
  closeNativeTerminal: native.close,
  openNativeTerminal: native.open,
  subscribeNativeTerminal: (listener: typeof native.listener) => {
    native.listener = listener;
    return () => undefined;
  },
}));

import {
  closeInteractiveTerminalTab,
  closeInteractiveTerminalSession,
  closeInteractiveTerminalWorkspace,
  commitInteractiveTerminalRenderedOffset,
  createInteractiveTerminalTab,
  focusInteractiveTerminalSession,
  readInteractiveTerminalRenderedOffset,
  readInteractiveTerminalWorkspace,
  selectInteractiveTerminalTab,
} from "../src/data/interactive-terminal-store.native";

describe("interactive terminal store", () => {
  beforeEach(() => {
    closeInteractiveTerminalWorkspace("server", "thread-a");
    closeInteractiveTerminalWorkspace("server", "thread-b");
    native.close.mockClear();
    native.open.mockClear();
    native.releaseRenderer.mockClear();
  });

  it("owns tabs per thread and creates them in the thread cwd", () => {
    const first = createInteractiveTerminalTab({
      connectionId: "server",
      cwd: "/repo/a",
      threadId: "thread-a",
    });
    const second = createInteractiveTerminalTab({
      connectionId: "server",
      cwd: "/repo/a",
      threadId: "thread-a",
    });
    createInteractiveTerminalTab({ connectionId: "server", cwd: "/repo/b", threadId: "thread-b" });

    expect(readInteractiveTerminalWorkspace("server", "thread-a")).toMatchObject({
      activeId: second,
      tabs: [
        { cwd: "/repo/a", id: first, threadId: "thread-a", title: "Terminal 1" },
        { cwd: "/repo/a", id: second, threadId: "thread-a", title: "Terminal 2" },
      ],
    });
    expect(readInteractiveTerminalWorkspace("server", "thread-b").tabs).toHaveLength(1);
    expect(native.open).toHaveBeenCalledWith(
      expect.objectContaining({ cwd: "/repo/a", threadId: "thread-a" }),
    );
  });

  it("keeps completed tabs until explicit close and selects a neighbor", () => {
    const first = createInteractiveTerminalTab({
      connectionId: "server",
      cwd: "/repo",
      threadId: "thread-a",
    });
    const second = createInteractiveTerminalTab({
      connectionId: "server",
      cwd: "/repo",
      threadId: "thread-a",
    });
    selectInteractiveTerminalTab("server", "thread-a", first);

    native.listener?.({
      connectionId: "server",
      sessionId: first,
      threadId: "thread-a",
      type: "open",
    });
    native.listener?.({
      connectionId: "server",
      sessionId: first,
      threadId: "thread-a",
      type: "closed",
    });
    expect(readInteractiveTerminalWorkspace("server", "thread-a").tabs[0]?.status).toBe("closed");

    closeInteractiveTerminalTab("server", "thread-a", first);
    expect(readInteractiveTerminalWorkspace("server", "thread-a")).toMatchObject({
      activeId: second,
      tabs: [{ id: second }],
    });
    expect(native.close).toHaveBeenCalledWith(first);
  });

  it("focuses and closes a native-owned session without opening a replacement", () => {
    const sessionId = "terminal-00000000-0000-4000-8000-000000000099";
    focusInteractiveTerminalSession({
      connectionId: "server",
      cwd: "/repo",
      sessionId,
      status: "open",
      threadId: "thread-a",
    });

    expect(readInteractiveTerminalWorkspace("server", "thread-a")).toMatchObject({
      activeId: sessionId,
      tabs: [{ id: sessionId, status: "open" }],
    });
    expect(native.open).not.toHaveBeenCalled();

    closeInteractiveTerminalSession(sessionId);
    expect(native.close).toHaveBeenCalledWith(sessionId);
    expect(readInteractiveTerminalWorkspace("server", "thread-a").tabs).toHaveLength(0);
  });

  it("closes a native-owned session that is absent from the reloaded JS projection", () => {
    const sessionId = "terminal-00000000-0000-4000-8000-000000000098";

    closeInteractiveTerminalSession(sessionId);

    expect(native.close).toHaveBeenCalledWith(sessionId);
    expect(native.releaseRenderer).toHaveBeenCalledWith(sessionId);
    expect(native.open).not.toHaveBeenCalled();
  });

  it("removes tabs discarded by the native connection lifecycle", () => {
    const id = createInteractiveTerminalTab({
      connectionId: "server",
      cwd: "/repo",
      threadId: "thread-a",
    });
    native.listener?.({
      connectionId: "server",
      sessionId: id,
      threadId: "thread-a",
      type: "removed",
    });
    expect(readInteractiveTerminalWorkspace("server", "thread-a").tabs).toHaveLength(0);
  });

  it("keeps a monotonic renderer offset across workspace remounts", () => {
    const id = createInteractiveTerminalTab({
      connectionId: "server",
      cwd: "/repo",
      threadId: "thread-a",
    });
    expect(readInteractiveTerminalRenderedOffset(id)).toBe(0);
    commitInteractiveTerminalRenderedOffset(id, 120);
    expect(readInteractiveTerminalRenderedOffset(id)).toBe(120);
    expect(() => {
      commitInteractiveTerminalRenderedOffset(id, 119);
    }).toThrow("Terminal render offset is invalid");
    closeInteractiveTerminalTab("server", "thread-a", id);
    expect(readInteractiveTerminalRenderedOffset(id)).toBe(0);
    expect(native.releaseRenderer).toHaveBeenCalledWith(id);
  });
});

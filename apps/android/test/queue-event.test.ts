import { describe, expect, it } from "vitest";

import {
  hasAppServerAcceptedPendingDelivery,
  hasUnresolvedDeliveredCommand,
  parseHostQueueSnapshot,
} from "../src/data/queue-event";

describe("companion queue events", () => {
  it("accepts an authoritative delivered receipt", () => {
    expect(
      parseHostQueueSnapshot([
        {
          commandId: "queued-1",
          createdAt: 10,
          lastError: null,
          order: 1,
          params: { input: [{ text: "next", type: "text" }], threadId: "thread-1" },
          remoteThreadId: "thread-1",
          state: "delivered",
        },
      ]),
    ).toMatchObject([{ commandId: "queued-1", state: "delivered", updatedAt: 10 }]);
  });

  it("keeps transport delivery separate from the explicit user queue", () => {
    expect(
      parseHostQueueSnapshot([
        {
          commandId: "direct-1",
          createdAt: 10,
          lastError: null,
          order: 1,
          params: { input: [{ text: "direct", type: "text" }], threadId: "thread-1" },
          presentation: "delivery",
          remoteThreadId: "thread-1",
          state: "queued",
          workspaceRequestId: "workspace-1",
        },
      ]),
    ).toMatchObject([
      {
        commandId: "direct-1",
        presentation: "delivery",
        workspaceRequestId: "workspace-1",
      },
    ]);
  });

  it("rejects a malformed snapshot instead of poisoning the local projection", () => {
    expect(parseHostQueueSnapshot([{ commandId: "queued-1", state: "delivered" }])).toBeNull();
    expect(parseHostQueueSnapshot({ data: [] })).toBeNull();
  });

  it("drops a model-only notice row without invalidating the rest of the event", () => {
    const commands = parseHostQueueSnapshot([
      {
        commandId: "child-result",
        createdAt: 10,
        lastError: null,
        order: 1,
        params: { input: [{ text: "<child agent result>", type: "text" }], threadId: "thread-1" },
        presentation: "notice",
        remoteThreadId: "thread-1",
        state: "queued",
      },
      { commandId: "future-notice", presentation: "notice" },
      {
        commandId: "queued-1",
        createdAt: 20,
        lastError: null,
        order: 2,
        params: { input: [{ text: "next", type: "text" }], threadId: "thread-1" },
        presentation: "queue",
        remoteThreadId: "thread-1",
        state: "queued",
      },
    ]);

    expect(commands?.map(({ commandId, presentation }) => [commandId, presentation])).toEqual([
      ["queued-1", "queue"],
    ]);
  });

  it("reconciles only an accepted delivery that still has a local receipt", () => {
    const commands = parseHostQueueSnapshot([
      {
        commandId: "historical",
        createdAt: 10,
        lastError: null,
        order: 1,
        params: { input: [{ text: "old", type: "text" }], threadId: "thread-1" },
        presentation: "delivery",
        remoteThreadId: "thread-1",
        state: "delivered",
      },
      {
        commandId: "current",
        createdAt: 20,
        lastError: null,
        order: 2,
        params: { input: [{ text: "new", type: "text" }], threadId: "thread-1" },
        presentation: "delivery",
        remoteThreadId: "thread-1",
        state: "delivered",
      },
    ]);
    expect(commands).not.toBeNull();
    expect(
      hasAppServerAcceptedPendingDelivery(commands!, (commandId) => commandId === "current"),
    ).toBe(true);
    expect(hasAppServerAcceptedPendingDelivery(commands!, () => false)).toBe(false);
  });

  it("treats a delivered explicit queue row as an accepted chat handoff", () => {
    const commands = parseHostQueueSnapshot([
      {
        commandId: "queued-handoff",
        createdAt: 10,
        lastError: null,
        order: 1,
        params: { input: [{ text: "next", type: "text" }], threadId: "thread-1" },
        presentation: "queue",
        remoteThreadId: "thread-1",
        state: "delivered",
      },
    ]);

    expect(commands).not.toBeNull();
    expect(
      hasAppServerAcceptedPendingDelivery(commands!, (commandId) => commandId === "queued-handoff"),
    ).toBe(true);
  });

  it("forces catch-up only for a terminal native receipt without canonical replacement", () => {
    const delivery = {
      commandId: "direct-1",
      connectionId: "server",
      method: "turn/start",
      state: "delivered",
      threadId: "thread-1",
    } as never;

    expect(
      hasUnresolvedDeliveredCommand(
        [delivery],
        "server",
        "thread-1",
        (commandId) => commandId === "direct-1",
      ),
    ).toBe(true);
    expect(hasUnresolvedDeliveredCommand([delivery], "server", "thread-1", () => false)).toBe(
      false,
    );
    expect(hasUnresolvedDeliveredCommand([delivery], "server", "another-thread", () => true)).toBe(
      false,
    );
  });
});

import { beforeEach, expect, it, vi } from "vitest";
import { createCommandDelivery } from "../src/data/command-delivery";
import { nativeCommandSettlements } from "../src/data/nativeCommandSettlement";
import {
  enqueueNativeCommand,
  listNativeCommands,
  retryNativeCommand,
} from "../src/native/native-transport";
import type { NativeCommandDelivery } from "../src/native/native-transport-contract";

vi.mock("../src/native/native-transport", () => ({
  enqueueNativeCommand: vi.fn(),
  listNativeCommands: vi.fn(),
  retryNativeCommand: vi.fn(),
}));

const receipt: NativeCommandDelivery = {
  attachments: [],
  attempts: 1,
  commandId: "message",
  connectionId: "server",
  createdAt: 1,
  lastError: null,
  method: "turn/start",
  state: "delivered",
  targetCommandId: null,
  text: "draft",
  threadId: "thread",
  updatedAt: 2,
};
const delivery = createCommandDelivery(
  () => null,
  () => "attempt",
);
beforeEach(() => vi.resetAllMocks());

it.each([
  { rows: [], scenario: "pruned" },
  { rows: [receipt], scenario: "delivered" },
  { rows: [{ ...receipt, connectionId: "other" }], scenario: "other connection" },
])(
  "retries the host prompt by its original identity with a $scenario receipt",
  async ({ rows }) => {
    vi.mocked(listNativeCommands).mockResolvedValue(rows);
    vi.mocked(enqueueNativeCommand).mockImplementation(async (connectionId, commandId) => {
      nativeCommandSettlements.observe({
        ...receipt,
        commandId,
        connectionId,
        method: "companion/queue/retry",
      });
    });
    await delivery.retryFailedMessage("server", "message");
    expect(enqueueNativeCommand).toHaveBeenCalledExactlyOnceWith(
      "server",
      "queue-retry-attempt",
      "companion/queue/retry",
      { commandId: "message" },
    );
    expect(retryNativeCommand).not.toHaveBeenCalled();
  },
);

it.each(["turn/start", "turn/steer", "companion/queue/put"])(
  "retries a failed local %s before handoff",
  async (method) => {
    const wrapped = method === "companion/queue/put";
    const original = {
      ...receipt,
      commandId: wrapped ? "put" : "message",
      method,
      state: "failed" as const,
      targetCommandId: wrapped ? "message" : null,
    };
    vi.mocked(listNativeCommands).mockResolvedValue([original]);
    vi.mocked(retryNativeCommand).mockResolvedValue({ ...original, state: "uncertain" });
    await delivery.retryFailedMessage("server", "message");
    expect(retryNativeCommand).toHaveBeenCalledExactlyOnceWith("server", original.commandId);
    expect(enqueueNativeCommand).not.toHaveBeenCalled();
  },
);

it.each(["queued", "sending", "uncertain"] as const)(
  "leaves a %s local send with the native outbox without duplicating it",
  async (state) => {
    vi.mocked(listNativeCommands).mockResolvedValue([{ ...receipt, state }]);
    await delivery.retryFailedMessage("server", "message");
    expect(retryNativeCommand).not.toHaveBeenCalled();
    expect(enqueueNativeCommand).not.toHaveBeenCalled();
  },
);

it("surfaces a host retry rejection without declaring the message sent", async () => {
  vi.mocked(listNativeCommands).mockResolvedValue([]);
  vi.mocked(enqueueNativeCommand).mockImplementation(async (connectionId, commandId) => {
    nativeCommandSettlements.observe({
      ...receipt,
      commandId,
      connectionId,
      lastError: "Retry refused",
      state: "failed",
    });
  });
  await expect(delivery.retryFailedMessage("server", "message")).rejects.toThrow("Retry refused");
});

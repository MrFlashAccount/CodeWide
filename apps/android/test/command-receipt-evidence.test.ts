import { describe, expect, it } from "vitest";

import {
  commandReceiptsFromOperation,
  commandReceiptsFromTurn,
  operationConfirmsDeliveredCommand,
} from "../src/data/command-receipt-evidence";

describe("native command receipt evidence", () => {
  it("extracts only scoped identifiers from canonical user items", () => {
    const item = {
      clientId: "command",
      content: ["private text"],
      id: "item",
      type: "userMessage",
    };
    const expected = [{ commandId: "command", itemId: "item", threadId: "thread", turnId: "turn" }];
    expect(
      commandReceiptsFromOperation("thread", { item, kind: "itemUpsert", turnId: "turn" }),
    ).toEqual(expected);
    expect(commandReceiptsFromTurn("thread", { id: "turn", items: [item] })).toEqual(expected);
    expect(
      commandReceiptsFromOperation("thread", {
        kind: "turnCompleted",
        turn: { id: "turn", items: [item] },
      }),
    ).toEqual(expected);
  });

  it("does not infer receipts from empty turns, deltas or incomplete identities", () => {
    expect(
      commandReceiptsFromOperation("thread", {
        kind: "turnStarted",
        turn: { id: "turn", items: [] },
      }),
    ).toEqual([]);
    expect(
      commandReceiptsFromOperation("thread", {
        delta: "text",
        itemId: "item",
        kind: "itemTextDelta",
        turnId: "turn",
      }),
    ).toEqual([]);
    for (const item of [
      null,
      { id: "item", type: "userMessage" },
      { clientId: "command", id: "item", type: "agentMessage" },
      { clientId: "command", id: "", type: "userMessage" },
    ]) {
      expect(commandReceiptsFromTurn("thread", { id: "turn", items: [item] })).toEqual([]);
    }
    expect(
      commandReceiptsFromTurn("thread", {
        items: [{ clientId: "command", id: "item", type: "userMessage" }],
      }),
    ).toEqual([]);
  });
  it("does not scan receipts for streaming deltas", () => {
    expect(
      operationConfirmsDeliveredCommand({
        delta: "hello",
        itemId: "agent",
        itemType: "agentMessage",
        kind: "itemTextDelta",
        turnId: "turn",
      }),
    ).toBe(false);
  });

  it("recognizes a user item with a stable client id", () => {
    expect(
      operationConfirmsDeliveredCommand({
        item: { clientId: "command", content: [], id: "user", type: "userMessage" },
        kind: "itemUpsert",
        turnId: "turn",
      }),
    ).toBe(true);
  });

  it("ignores user items without the delivery identity", () => {
    expect(
      operationConfirmsDeliveredCommand({
        kind: "turnStarted",
        turn: { id: "turn", items: [{ content: [], id: "user", type: "userMessage" }] },
      }),
    ).toBe(false);
  });
});

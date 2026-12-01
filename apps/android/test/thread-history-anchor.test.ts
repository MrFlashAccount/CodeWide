import { describe, expect, it } from "vitest";

import {
  isPersistableHistoryAnchor,
  sanitizeHistoryAnchorOffset,
} from "../src/data/thread-history-anchor";

describe("sanitizeHistoryAnchorOffset", () => {
  it("preserves an exact offset deep inside a very tall row", () => {
    expect(sanitizeHistoryAnchorOffset(-25_432.75)).toBe(-25_432.75);
  });

  it("rejects non-finite offsets", () => {
    expect(sanitizeHistoryAnchorOffset(Number.NaN)).toBeNull();
    expect(sanitizeHistoryAnchorOffset(Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe("history anchor ownership", () => {
  it("never persists the mutable live tail", () => {
    expect(
      isPersistableHistoryAnchor({
        activeTurnId: "turn-live",
        anchorTurnId: "turn-live",
        anchorTurnStatus: "inProgress",
        atEnd: true,
      }),
    ).toBe(false);
    expect(
      isPersistableHistoryAnchor({
        activeTurnId: "turn-live",
        anchorTurnId: "turn-previous",
        anchorTurnStatus: "completed",
        atEnd: true,
      }),
    ).toBe(false);
  });

  it("persists only an immutable turn in a historical window", () => {
    expect(
      isPersistableHistoryAnchor({
        activeTurnId: "turn-live",
        anchorTurnId: "turn-history",
        anchorTurnStatus: "completed",
        atEnd: false,
      }),
    ).toBe(true);
    expect(
      isPersistableHistoryAnchor({
        activeTurnId: "turn-live",
        anchorTurnId: "turn-live",
        anchorTurnStatus: "inProgress",
        atEnd: false,
      }),
    ).toBe(false);
  });
});

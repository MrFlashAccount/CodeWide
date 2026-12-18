import { describe, expect, it, vi } from "vitest";

import {
  connectionDisplayState,
  createConnectionStateModel,
} from "../src/data/connection-state-model";

describe("connection state model", () => {
  it("starts enabled profiles as connecting instead of restoring a durable live state", () => {
    const model = createConnectionStateModel();

    model.reconcileProfiles([{ connectionId: "buddy", enabled: true, id: "buddy" }]);

    expect(model.rows$.peek()).toEqual([
      {
        connectionId: "buddy",
        enabled: true,
        id: "buddy",
        lastError: null,
        lastErrorAt: null,
        rpcAvailable: false,
        state: "connecting",
      },
    ]);
  });

  it("normalizes protocol catch-up once foreground RPC is available", () => {
    const model = createConnectionStateModel();
    model.reconcileProfiles([{ connectionId: "buddy", enabled: true, id: "buddy" }]);

    model.setState("buddy", "syncing", undefined, true);
    model.setState("buddy", "live", null, true);

    expect(model.rows$.peek()[0]).toMatchObject({ rpcAvailable: true, state: "live" });
  });

  it("never presents syncing or live without RPC availability as connected", () => {
    expect(connectionDisplayState({ rpcAvailable: false, state: "live" })).toBe("connecting");
    expect(connectionDisplayState({ rpcAvailable: false, state: "syncing" })).toBe("connecting");
    expect(connectionDisplayState({ rpcAvailable: true, state: "syncing" })).toBe("live");
    expect(connectionDisplayState({ rpcAvailable: true, state: "degraded" })).toBe("live");
    expect(connectionDisplayState({ rpcAvailable: true, state: "authRequired" })).toBe(
      "authRequired",
    );
    expect(connectionDisplayState({ rpcAvailable: true, state: "live" })).toBe("live");
  });

  it("publishes runtime changes without persistence or duplicate notifications", () => {
    const model = createConnectionStateModel();
    model.reconcileProfiles([{ connectionId: "buddy", enabled: true, id: "buddy" }]);
    const listener = vi.fn();
    const subscription = model.subscribeChanges(listener, { includeInitialState: true });

    model.setState("buddy", "connecting", null, false);
    model.setState("buddy", "live", null, true);
    model.setState("buddy", "live", null, true);

    expect(listener).toHaveBeenCalledTimes(2);
    expect(listener.mock.calls[1]?.[0]).toMatchObject({ rpcAvailable: true, state: "live" });
    subscription.unsubscribe();
  });

  it("resets a re-enabled profile to connecting with RPC unavailable", () => {
    const model = createConnectionStateModel();
    model.reconcileProfiles([{ connectionId: "buddy", enabled: true, id: "buddy" }]);
    model.setState("buddy", "live", null, true);

    model.reconcileProfiles([{ connectionId: "buddy", enabled: false, id: "buddy" }]);
    model.reconcileProfiles([{ connectionId: "buddy", enabled: true, id: "buddy" }]);

    expect(model.rows$.peek()[0]).toMatchObject({
      enabled: true,
      rpcAvailable: false,
      state: "connecting",
    });
  });

  it("preserves existing connection order and appends newly discovered profiles", () => {
    const model = createConnectionStateModel();
    model.reconcileProfiles([
      { connectionId: "first", enabled: true, id: "first" },
      { connectionId: "second", enabled: true, id: "second" },
    ]);

    model.reconcileProfiles([
      { connectionId: "second", enabled: true, id: "second" },
      { connectionId: "first", enabled: true, id: "first" },
      { connectionId: "third", enabled: true, id: "third" },
    ]);

    expect(model.rows$.peek().map((row) => row.id)).toEqual(["first", "second", "third"]);
  });
});

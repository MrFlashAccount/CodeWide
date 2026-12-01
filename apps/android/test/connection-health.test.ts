import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createConnectionStateModel } from "../src/data/connection-state-model";
import { parseConnectionPath, type NetworkObservation } from "../src/data/connectionPath";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function fixture() {
  const model = createConnectionStateModel();
  model.reconcileProfiles([{ connectionId: "home", enabled: true, id: "home" }]);
  return {
    down: () => {
      model.setState("home", "connecting", undefined, false);
    },
    health: () => model.health$.peek()["home"],
    live: () => {
      model.setState("home", "live", null, true);
    },
    model,
    path(status: NetworkObservation["status"], companion = "backoff", appServer = "unknown") {
      model.setPath(
        "home",
        parseConnectionPath({ appServer, companion, network: { epoch: 1, status } }),
      );
    },
  };
}

describe("event-driven connection presentation", () => {
  it("shows loss immediately and has no polling or presentation timers", () => {
    const input = fixture();
    input.live();
    expect(input.health()).toBe("online");
    input.path("noDefaultNetwork", "waitingForNetwork");
    input.down();
    expect(input.health()).toBe("noConnection");
    input.path("validated", "connecting");
    expect(input.health()).toBe("reconnecting");
    input.path("validated", "backoff");
    expect(input.health()).toBe("serviceUnavailable");
    input.live();
    expect(input.health()).toBe("online");
    expect(vi.getTimerCount()).toBe(0);
    input.model.close();
  });

  it("does not call an unvalidated but working LAN/VPN offline", () => {
    const input = fixture();
    input.path("unvalidated", "connected", "live");
    input.live();
    expect(input.health()).toBe("online");
    input.model.setState("home", "syncing", null, true);
    expect(input.health()).toBe("online");
    input.path("unvalidated", "connected", "reconnecting");
    input.down();
    expect(input.health()).toBe("serviceUnavailable");
    input.model.close();
  });

  it("preserves authorization but trusts working RPC over stale degraded state", () => {
    const input = fixture();
    input.model.setState("home", "authRequired", null, false);
    expect(input.health()).toBe("authRequired");
    input.model.setState("home", "degraded", "Transport state lagged", true);
    expect(input.health()).toBe("online");
    expect(input.model.rows$.peek()[0]?.lastError).toBe("Transport state lagged");
    input.model.close();
  });

  it("validates additive native facts while old binaries remain explicitly unknown", () => {
    expect(parseConnectionPath(undefined)).toBeNull();
    for (const input of [
      null,
      {},
      { network: { epoch: -1, status: "validated" } },
      { appServer: "live", companion: "connected", network: { epoch: 0, status: "madeUp" } },
      { appServer: "madeUp", companion: "connected", network: { epoch: 0, status: "validated" } },
    ]) {
      expect(() => parseConnectionPath(input)).toThrow();
    }
  });

  it("publishes repeated capabilities only to presentation, with no reconnect notification", () => {
    const input = fixture();
    const changes = vi.fn();
    input.model.subscribeChanges(changes);
    for (let index = 0; index < 100; index += 1) {
      input.path(index % 2 === 0 ? "unvalidated" : "validated");
    }
    input.path("noDefaultNetwork", "waitingForNetwork");
    expect(input.health()).toBe("noConnection");
    expect(changes).not.toHaveBeenCalled();
    input.model.remove("home");
    expect(input.health()).toBeUndefined();
    input.model.reconcileProfiles([{ connectionId: "home", enabled: true, id: "home" }]);
    expect(input.health()).toBe("reconnecting");
    input.model.close();
    input.path("noDefaultNetwork", "waitingForNetwork");
    expect(input.model.health$.peek()).toEqual({});
    expect(vi.getTimerCount()).toBe(0);
  });
});

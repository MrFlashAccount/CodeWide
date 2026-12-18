import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RemoteConnectionState, SyncEvent } from "@codewide/sync-client";

const native = vi.hoisted(() => ({
  attachSocket: vi.fn(async () => undefined),
  acknowledgeProjection: vi.fn(),
  readCommittedFrames: vi.fn(),
  engineRpc: vi.fn(),
}));

// WHY: React Native's native module registry cannot run in Node. Only the
// platform boundary is replaced; the real session and projection queues run.
vi.mock("react-native", () => ({
  NativeEventEmitter: class {
    addListener() {
      return { remove() {} };
    }
  },
  NativeModules: { CodeWideNative: native },
  PermissionsAndroid: {},
  Platform: { OS: "android" },
}));

import { NativeEngineSession } from "../src/native/native-engine.native";
import { createConnectionStateModel } from "../src/data/connection-state-model";
import { ThreadHistoryReadAuthority } from "../src/data/thread-history-read-authority";
import type { NetworkObservation } from "../src/data/connectionPath";

const sessions: NativeEngineSession[] = [];
const models: ReturnType<typeof createConnectionStateModel>[] = [];
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function setupConnectionModel() {
  const model = createConnectionStateModel();
  models.push(model);
  model.reconcileProfiles([{ connectionId: "server", enabled: true, id: "server" }]);
  const session = new NativeEngineSession({
    connection: { enabled: true, endpoint: "https://example.test", id: "server", token: "test" },
    connectionState: {
      setConnectionPath: model.setPath,
      setConnectionState: model.setState,
    },
    projection: {
      applyEvents: async () => ({ checkpoint: Promise.resolve(), threads: new Map() }),
      applySnapshot: async () => undefined,
    },
  });
  sessions.push(session);
  const publish = (state: RemoteConnectionState, network: NetworkObservation) => {
    session.receive({
      connectionId: "server",
      contractVersion: 1,
      data: JSON.stringify({
        state,
        rpcAvailable: state === "live",
        path: {
          appServer: state === "live" ? "live" : "unknown",
          companion: state === "live" ? "connected" : "backoff",
          network,
        },
      }),
      type: "state",
    });
  };
  return { model, publish };
}

function setup() {
  const states: RemoteConnectionState[] = [];
  const applied: number[] = [];
  const session = new NativeEngineSession({
    connection: { enabled: true, endpoint: "https://example.test", id: "server", token: "test" },
    connectionState: {
      setConnectionState: (_id, state) => {
        states.push(state);
      },
    },
    projection: {
      applyEvents: async (_id, events: SyncEvent[]) => {
        for (const event of events) {
          applied.push(event.cursor);
        }
        return { checkpoint: Promise.resolve(), threads: new Map() };
      },
      applySnapshot: async () => undefined,
    },
  });
  sessions.push(session);
  const state = (value: RemoteConnectionState) => {
    session.receive({
      connectionId: "server",
      contractVersion: 1,
      data: JSON.stringify({ state: value, rpcAvailable: value === "live" }),
      type: "state",
    });
  };
  const journal = (cursor: number) => {
    session.receive({
      contractVersion: 1,
      connectionId: "server",
      type: "journalAdvanced",
      projectionCursor: cursor,
      data: JSON.stringify({ recovery: true }),
    });
  };
  return { applied, journal, session, state, states };
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  for (const session of sessions.splice(0)) {
    session.stop();
  }
  for (const model of models.splice(0)) {
    model.close();
  }
  vi.useRealTimers();
});

describe("warm foreground recovery", () => {
  it("preserves an in-flight history read across repeated native facts and a healthy route change", async () => {
    const { model, publish } = setupConnectionModel();
    publish("live", { epoch: 1, status: "validated" });
    await settle();
    const authority = new ThreadHistoryReadAuthority();
    const changes = vi.fn(() => {
      authority.invalidate("server");
    });
    model.subscribeChanges(changes);
    const readIsCurrent = authority.capture("server");

    publish("live", { epoch: 1, status: "validated" });
    publish("live", { epoch: 2, status: "unvalidated" });
    publish("live", { epoch: 2, status: "validated" });
    await settle();

    expect(readIsCurrent()).toBe(true);
    expect(changes).not.toHaveBeenCalled();
    expect(model.rows$.peek()[0]).toMatchObject({ rpcAvailable: true, state: "live" });
  });

  it("publishes real RPC loss without a phantom live notification from its path metadata", async () => {
    const { model, publish } = setupConnectionModel();
    publish("live", { epoch: 1, status: "validated" });
    await settle();
    const changes = vi.fn();
    model.subscribeChanges(changes);

    publish("connecting", { epoch: 2, status: "noDefaultNetwork" });

    expect(changes).toHaveBeenCalledTimes(1);
    expect(changes).toHaveBeenLastCalledWith(
      expect.objectContaining({
        rpcAvailable: false,
        state: "connecting",
      }),
    );
    publish("live", { epoch: 3, status: "validated" });
    await settle();
    expect(model.rows$.peek()[0]).toMatchObject({ rpcAvailable: true, state: "live" });
  });

  it("rejects an RPC response when its native session was replaced before delivery", async () => {
    const test = setup();
    const response = Promise.withResolvers<string>();
    native.engineRpc.mockReturnValueOnce(response.promise);
    const pending = test.session.rpc("companion/thread/history/after", {
      afterTurnId: "turn",
      threadId: "thread",
    });
    test.session.stop();
    response.resolve(JSON.stringify({ ok: true, result: { data: [], hasMore: false } }));
    await expect(pending).rejects.toThrow("Native connection session was replaced");
    await expect(test.session.rpc("companion/thread/history/after", {})).rejects.toThrow(
      "Native connection session was replaced",
    );
    expect(native.engineRpc).toHaveBeenCalledOnce();
  });

  it("does not turn an unchanged live connection into a fresh syncing/live transition", async () => {
    const test = setup();
    test.state("live");
    await settle();
    expect(test.states).toEqual(["live"]);
    await test.session.reattachRuntime();
    test.state("live");
    await settle();
    expect(native.attachSocket).toHaveBeenCalledWith("server");
    expect(test.states).toEqual(["live"]);
  });

  it("still publishes a genuine reconnect", async () => {
    const test = setup();
    test.state("live");
    await settle();
    test.state("connecting");
    test.state("live");
    await settle();
    expect(test.states).toEqual(["live", "connecting", "live"]);
  });

  it("does not hide recovery after an invalid native state", async () => {
    const test = setup();
    test.state("live");
    await settle();
    test.session.receive({
      connectionId: "server",
      contractVersion: 1,
      data: "{}",
      type: "state",
    });
    test.state("live");
    await settle();
    expect(test.states).toEqual(["live", "degraded", "live"]);
  });

  it("keeps transport live while a new authoritative snapshot is projected", async () => {
    const test = setup();
    test.state("live");
    await settle();
    test.session.receive({
      connectionId: "server",
      contractVersion: 1,
      data: JSON.stringify({ cursor: 20, threads: [] }),
      projectionCursor: 20,
      type: "snapshot",
    });
    test.state("live");
    await settle();
    expect(native.acknowledgeProjection).toHaveBeenCalledWith("server", 20);
    expect(test.states).toEqual(["live"]);
  });

  it("keeps transport live while a failed projection checkpoint recovers", async () => {
    vi.useFakeTimers();
    const states: RemoteConnectionState[] = [];
    const checkpoint = Promise.withResolvers<void>();
    const session = new NativeEngineSession({
      connection: { enabled: true, endpoint: "https://example.test", id: "server", token: "test" },
      connectionState: {
        setConnectionState: (_id, state) => {
          states.push(state);
        },
      },
      projection: {
        applyEvents: async () => ({ checkpoint: checkpoint.promise, threads: new Map() }),
        applySnapshot: async () => undefined,
      },
    });
    sessions.push(session);
    session.receive({
      connectionId: "server",
      contractVersion: 1,
      data: JSON.stringify({ state: "live", rpcAvailable: true }),
      type: "state",
    });
    session.receive({
      connectionId: "server",
      contractVersion: 1,
      data: JSON.stringify([
        { frame: { cursor: 1, payload: { method: "turn/completed" }, type: "event" } },
      ]),
      projectionCursor: 1,
      type: "events",
    });
    await vi.advanceTimersByTimeAsync(0);
    checkpoint.reject(new Error("thread/read failed"));
    await vi.advanceTimersByTimeAsync(0);
    expect(states).toEqual(["live"]);
    expect(native.attachSocket).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);
    expect(native.attachSocket).toHaveBeenCalledExactlyOnceWith("server");
    expect(states).toEqual(["live"]);
  });

  it("drains missing background events but does not re-read an already consumed journal head", async () => {
    const test = setup();
    native.readCommittedFrames.mockResolvedValue({ baseCursor: 10, frames: [], headCursor: 10 });
    native.readCommittedFrames.mockResolvedValueOnce({
      baseCursor: 9,
      frames: [
        {
          cursor: 10,
          payload: JSON.stringify({
            type: "event",
            cursor: 10,
            payload: { method: "turn/completed", params: {} },
          }),
        },
      ],
      headCursor: 10,
    });
    test.state("live");
    await settle();
    test.journal(10);
    test.state("live");
    await settle();
    expect(test.applied).toEqual([10]);
    expect(native.acknowledgeProjection).toHaveBeenCalledWith("server", 10);
    expect(test.states).toEqual(["live"]);
    test.journal(10);
    test.state("live");
    await settle();
    expect(native.readCommittedFrames).toHaveBeenCalledTimes(1);
    expect(test.applied).toEqual([10]);
    expect(test.states).toEqual(["live"]);
  });
});
